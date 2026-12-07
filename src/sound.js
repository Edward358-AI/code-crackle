import { MUTE_STORAGE_KEY } from './state.js';

let audioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioCtx) {
    audioCtx = new AudioContextClass();
  }
  return audioCtx;
}

function withAudioContext(callback) {
  if (isMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    ctx
      .resume()
      .then(() => {
        if (!isMuted()) {
          callback(ctx);
        }
      })
      .catch(() => {});
    return;
  }

  callback(ctx);
}

export function isMuted() {
  try {
    return localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setMuted(muted) {
  try {
    localStorage.setItem(MUTE_STORAGE_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore storage unavailability
  }
}

/**
 * Play a crisp short mechanical tumbler click.
 */
export function playTick() {
  withAudioContext((ctx) => {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(720, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.032);

    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.04);
  });
}

/**
 * Play a soft low double-thud when Unlock fails.
 */
export function playError() {
  withAudioContext((ctx) => {
    const now = ctx.currentTime;
    [0, 0.11].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(165, now + offset);
      osc.frequency.exponentialRampToValueAtTime(95, now + offset + 0.09);

      gain.gain.setValueAtTime(0.14, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.095);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + offset);
      osc.stop(now + offset + 0.1);
    });
  });
}

/**
 * Play a mechanical latch snap + ascending chime when unlocked.
 */
export function playUnlock() {
  withAudioContext((ctx) => {
    const now = ctx.currentTime;

    // Two-beat mechanical release: latch click + spring-pop clack
    [
      { delay: 0, startFreq: 520, endFreq: 980, gainPeak: 0.12 },
      { delay: 0.095, startFreq: 760, endFreq: 1240, gainPeak: 0.1 },
    ].forEach(({ delay, startFreq, endFreq, gainPeak }) => {
      const t = now + delay;
      const snapOsc = ctx.createOscillator();
      const snapGain = ctx.createGain();
      snapOsc.type = 'triangle';
      snapOsc.frequency.setValueAtTime(startFreq, t);
      snapOsc.frequency.exponentialRampToValueAtTime(endFreq, t + 0.045);
      snapGain.gain.setValueAtTime(gainPeak, t);
      snapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      snapOsc.connect(snapGain);
      snapGain.connect(ctx.destination);
      snapOsc.start(t);
      snapOsc.stop(t + 0.06);
    });

    // Ascending triad chime
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const start = now + 0.135 + i * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      osc.stop(start + 0.3);
    });
  });
}
