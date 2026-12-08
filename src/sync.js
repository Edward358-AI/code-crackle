import {
  applySnapshot,
  buildSnapshot,
  mergeSnapshots,
  sanitizeSnapshot,
  SYNC_META_STORAGE_KEY,
} from './state.js';

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const PUSH_DEBOUNCE_MS = 1500;
const VISIBILITY_THROTTLE_MS = 30000;

let gisLoadPromise = null;

function loadGisScript() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('No browser document'));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve(window.google);
  }
  if (!gisLoadPromise) {
    gisLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GIS_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (window.google?.accounts?.id) resolve(window.google);
        else reject(new Error('Google Identity Services failed to initialize'));
      };
      script.onerror = () => {
        gisLoadPromise = null;
        reject(new Error('Could not load Google Sign-In script'));
      };
      document.head.appendChild(script);
    });
  }
  return gisLoadPromise;
}

function readSyncMeta(storage) {
  try {
    const raw = storage?.getItem(SYNC_META_STORAGE_KEY);
    if (!raw) return { rev: 0, dirty: false, lastSyncedAt: null, accountSub: null };
    const p = JSON.parse(raw);
    return {
      rev: Number.isInteger(p?.rev) && p.rev >= 0 ? p.rev : 0,
      dirty: Boolean(p?.dirty),
      lastSyncedAt: Number.isFinite(p?.lastSyncedAt) ? p.lastSyncedAt : null,
      accountSub: typeof p?.accountSub === 'string' ? p.accountSub : null,
    };
  } catch {
    return { rev: 0, dirty: false, lastSyncedAt: null, accountSub: null };
  }
}

function writeSyncMeta(storage, meta) {
  try {
    storage?.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage unavailability
  }
}

function clearSyncMeta(storage) {
  try {
    storage?.removeItem?.(SYNC_META_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

function hasProgress(snapshot) {
  return (
    snapshot.cracked > 0 ||
    Object.keys(snapshot.stats).length > 0 ||
    Object.keys(snapshot.daily.entries).length > 0 ||
    snapshot.daily.totalSolved > 0
  );
}

function snapshotsEqualContent(a, b) {
  if (!a || !b) return false;
  const strip = ({ updatedAt: _u, ...rest }) => rest;
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

export function createSyncManager({ storage, getTodayKey, onRemoteApplied, onStatusChange }) {
  let configured = false;
  let googleClientId = null;
  let user = null;
  let status = '';
  let statusError = false;
  let meta = readSyncMeta(storage);
  let debounceTimer = null;
  let pendingForce = false;
  let pushInFlight = null;
  let pushQueued = false;
  let pullInFlight = null;
  let lastVisibilityPullMs = 0;
  let listenersAttached = false;
  let gisInitializedFor = null;
  let sessionEpoch = 0;

  function setStatus(nextStatus, isError = false) {
    status = nextStatus;
    statusError = isError;
    onStatusChange?.(getState());
  }

  function getState() {
    return {
      configured,
      user,
      status,
      statusError,
      lastSyncedAt: meta.lastSyncedAt,
      dirty: meta.dirty,
    };
  }

  function clearPendingPush() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingForce = false;
    pushQueued = false;
  }

  function attachListeners() {
    if (listenersAttached || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    listenersAttached = true;

    window.addEventListener('online', () => {
      if (!user) return;
      if (meta.dirty) pushNow();
      else pullAndMerge();
    });

    document.addEventListener('visibilitychange', () => {
      if (!user || document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastVisibilityPullMs < VISIBILITY_THROTTLE_MS) return;
      lastVisibilityPullMs = now;
      if (meta.dirty) pushNow();
      else pullAndMerge();
    });
  }

  async function sendPut(baseRev, snapshot, force) {
    return fetch('/api/state', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseRev, state: snapshot, force }),
    });
  }

  async function pushNow() {
    if (!user) return false;
    if (pushInFlight) {
      pushQueued = true;
      return pushInFlight;
    }

    const epoch = sessionEpoch;
    const activeUser = user;
    const force = pendingForce;
    pendingForce = false;

    pushInFlight = (async () => {
      setStatus('Syncing…');
      const snapshot = buildSnapshot(storage, { updatedAt: Date.now() });
      const baseRev = meta.accountSub === activeUser.sub ? meta.rev : 0;

      try {
        let res = await sendPut(baseRev, snapshot, force);
        if (epoch !== sessionEpoch || !user) return false;

        if (res.status === 409) {
          const conflict = await res.json().catch(() => ({}));
          if (epoch !== sessionEpoch || !user) return false;
          const conflictRev = Number.isInteger(conflict?.rev) ? conflict.rev : 0;

          if (force) {
            res = await sendPut(conflictRev, snapshot, true);
          } else if (conflict?.state) {
            const merged = mergeSnapshots(buildSnapshot(storage), conflict.state, getTodayKey());
            if (merged) {
              merged.updatedAt = Date.now();
              applySnapshot(storage, merged);
              onRemoteApplied?.();
              res = await sendPut(conflictRev, merged, false);
            }
          } else {
            res = await sendPut(0, snapshot, false);
          }
          if (epoch !== sessionEpoch || !user) return false;
        }

        if (res.status === 401) {
          sessionEpoch += 1;
          user = null;
          clearPendingPush();
          setStatus('Session expired — sign in again', true);
          return false;
        }

        if (!res.ok) {
          meta = { ...meta, dirty: true, accountSub: activeUser.sub };
          writeSyncMeta(storage, meta);
          setStatus('Sync failed — saved locally', true);
          return false;
        }

        const data = await res.json();
        if (epoch !== sessionEpoch || !user) return false;
        meta = {
          rev: Number.isInteger(data?.rev) ? data.rev : meta.rev + 1,
          dirty: false,
          lastSyncedAt: Date.now(),
          accountSub: activeUser.sub,
        };
        writeSyncMeta(storage, meta);
        setStatus('Synced');
        return true;
      } catch {
        if (epoch !== sessionEpoch || !user) return false;
        meta = { ...meta, dirty: true, accountSub: activeUser.sub };
        writeSyncMeta(storage, meta);
        setStatus('Offline — saved locally');
        return false;
      } finally {
        pushInFlight = null;
        if (pushQueued && user && epoch === sessionEpoch) {
          pushQueued = false;
          pushNow();
        }
      }
    })();

    return pushInFlight;
  }

  function schedulePush({ immediate = false, force = false } = {}) {
    if (!user) return;
    meta = {
      ...meta,
      dirty: true,
      accountSub: user.sub,
    };
    writeSyncMeta(storage, meta);
    if (force) pendingForce = true;

    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    if (immediate) {
      pushNow();
    } else {
      setStatus('Saving…');
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        pushNow();
      }, PUSH_DEBOUNCE_MS);
    }
  }

  async function pullAndMerge() {
    if (!user) return false;
    if (pullInFlight) return pullInFlight;

    const epoch = sessionEpoch;
    const activeUser = user;

    pullInFlight = (async () => {
      setStatus('Syncing…');
      try {
        const res = await fetch('/api/state', {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (epoch !== sessionEpoch || !user) return false;

        if (res.status === 401) {
          sessionEpoch += 1;
          user = null;
          clearPendingPush();
          setStatus('Session expired — sign in again', true);
          return false;
        }
        if (!res.ok) {
          setStatus('Offline — saved locally');
          return false;
        }

        const remote = await res.json();
        if (epoch !== sessionEpoch || !user) return false;
        const local = buildSnapshot(storage);

        if (!remote.exists) {
          const needsInitialPush = hasProgress(local) || meta.dirty;
          meta = {
            rev: 0,
            dirty: needsInitialPush,
            lastSyncedAt: Date.now(),
            accountSub: activeUser.sub,
          };
          writeSyncMeta(storage, meta);
          if (needsInitialPush) {
            return await pushNow();
          }
          setStatus('Synced');
          return true;
        }

        const sameAccount = meta.accountSub === activeUser.sub;
        if (sameAccount && !meta.dirty && meta.rev === remote.rev) {
          meta = { ...meta, lastSyncedAt: Date.now() };
          writeSyncMeta(storage, meta);
          setStatus('Synced');
          return true;
        }

        const merged = mergeSnapshots(local, remote.state, getTodayKey());
        if (merged) {
          applySnapshot(storage, merged);
          onRemoteApplied?.();
        }

        const cleanRemote = sanitizeSnapshot(remote.state);
        const needsPush = Boolean(merged && !snapshotsEqualContent(merged, cleanRemote));
        meta = {
          rev: Number.isInteger(remote.rev) ? remote.rev : 0,
          dirty: needsPush,
          lastSyncedAt: Date.now(),
          accountSub: activeUser.sub,
        };
        writeSyncMeta(storage, meta);

        if (needsPush) {
          return await pushNow();
        }

        setStatus('Synced');
        return true;
      } catch {
        if (epoch !== sessionEpoch || !user) return false;
        setStatus('Offline — saved locally');
        return false;
      } finally {
        pullInFlight = null;
      }
    })();

    return pullInFlight;
  }

  async function handleCredential(credentialResponse) {
    const credential = credentialResponse?.credential;
    if (!credential) return;
    setStatus('Signing in…');
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setStatus(err?.error || 'Google sign-in failed.', true);
        return;
      }
      const data = await res.json();
      user = data.user ?? null;
      if (!user) {
        setStatus('Google sign-in failed.', true);
        return;
      }
      attachListeners();
      await pullAndMerge();
    } catch {
      setStatus('Network error during sign-in.', true);
    }
  }

  async function mountGoogleButton(containerEl) {
    if (!containerEl) return;
    if (!configured || user || !googleClientId) {
      containerEl.innerHTML = '';
      return;
    }
    try {
      const google = await loadGisScript();
      if (!configured || user) return;
      if (gisInitializedFor !== googleClientId) {
        google.accounts.id.initialize({
          client_id: googleClientId,
          callback: handleCredential,
          auto_select: false,
        });
        gisInitializedFor = googleClientId;
      }
      containerEl.innerHTML = '';
      const isDark = document.documentElement.dataset.theme === 'dark';
      google.accounts.id.renderButton(containerEl, {
        theme: isDark ? 'filled_black' : 'outline',
        size: 'large',
        shape: 'rectangular',
        text: 'signin_with',
        width: 240,
      });
    } catch {
      containerEl.textContent = 'Google Sign-In unavailable.';
    }
  }

  async function init() {
    try {
      const res = await fetch('/api/auth/session', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
        configured = false;
        onStatusChange?.(getState());
        return;
      }
      const data = await res.json();
      configured = Boolean(data?.configured);
      googleClientId = typeof data?.googleClientId === 'string' ? data.googleClientId : null;
      user = data?.user ?? null;
      onStatusChange?.(getState());

      if (configured && user) {
        attachListeners();
        await pullAndMerge();
      }
    } catch {
      configured = false;
      onStatusChange?.(getState());
    }
  }

  async function syncNow() {
    if (!user) return false;
    if (meta.dirty) return pushNow();
    return pullAndMerge();
  }

  async function signOut() {
    sessionEpoch += 1;
    clearPendingPush();
    user = null;
    if (pushInFlight) {
      await pushInFlight.catch(() => {});
    }
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // Clear local session state even if offline
    }
    meta = { rev: 0, dirty: false, lastSyncedAt: null, accountSub: null };
    clearSyncMeta(storage);
    setStatus('');
  }

  async function resetCloud() {
    const prevEpoch = sessionEpoch;
    const prevUser = user;
    sessionEpoch += 1;
    clearPendingPush();
    user = null;
    if (pushInFlight) {
      await pushInFlight.catch(() => {});
    }
    try {
      const res = await fetch('/api/state', { method: 'DELETE', credentials: 'same-origin' });
      if (!res.ok) {
        if (sessionEpoch === prevEpoch + 1) {
          user = prevUser;
        }
        const err = await res.json().catch(() => ({}));
        setStatus(err?.error || 'Could not delete cloud data.', true);
        return { ok: false, error: err?.error || 'Could not delete cloud data.' };
      }
      meta = { rev: 0, dirty: false, lastSyncedAt: null, accountSub: null };
      clearSyncMeta(storage);
      setStatus('');
      return { ok: true };
    } catch {
      if (sessionEpoch === prevEpoch + 1) {
        user = prevUser;
      }
      setStatus('Network error deleting cloud data.', true);
      return { ok: false, error: 'Network error deleting cloud data.' };
    }
  }

  return {
    init,
    getState,
    mountGoogleButton,
    pullAndMerge,
    schedulePush,
    syncNow,
    signOut,
    resetCloud,
  };
}
