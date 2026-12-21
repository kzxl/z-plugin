import { els, state } from './state.js';

let audioCtx = null;

export function syncSfxButton() {
  els.sfxToggleBtn.classList.toggle('is-active', state.sfxEnabled);
  els.sfxToggleBtn.setAttribute('aria-pressed', String(state.sfxEnabled));
}

function playTone(ctx, type, freqStart, freqEnd, startOffset, duration, volume = 0.04) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  const t0 = ctx.currentTime + startOffset;
  osc.frequency.setValueAtTime(freqStart, t0);
  if (freqEnd !== freqStart) osc.frequency.exponentialRampToValueAtTime(freqEnd, t0 + duration);
  gain.gain.setValueAtTime(volume, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.01);
}

export function playSfx(kind) {
  if (!state.sfxEnabled) return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) audioCtx = new AudioCtor();
    if (kind === 'launch') {
      playTone(audioCtx, 'triangle', 360, 620, 0, 0.12, 0.04);
    } else if (kind === 'complete') {
      playTone(audioCtx, 'sine', 523, 523, 0, 0.09, 0.035);
      playTone(audioCtx, 'sine', 659, 659, 0.08, 0.14, 0.04);
    } else if (kind === 'merge') {
      playTone(audioCtx, 'triangle', 440, 440, 0, 0.08, 0.035);
      playTone(audioCtx, 'triangle', 554, 554, 0.07, 0.08, 0.035);
      playTone(audioCtx, 'triangle', 659, 880, 0.14, 0.18, 0.045);
    } else if (kind === 'levelup') {
      playTone(audioCtx, 'triangle', 523, 523, 0, 0.07, 0.04);
      playTone(audioCtx, 'triangle', 659, 659, 0.07, 0.07, 0.04);
      playTone(audioCtx, 'triangle', 784, 784, 0.14, 0.08, 0.04);
      playTone(audioCtx, 'sine', 1046, 1046, 0.22, 0.24, 0.045);
    } else if (kind === 'failover') {
      playTone(audioCtx, 'sawtooth', 420, 260, 0, 0.09, 0.03);
      playTone(audioCtx, 'triangle', 300, 520, 0.09, 0.12, 0.035);
    } else {
      playTone(audioCtx, 'sawtooth', 220, 140, 0, 0.15, 0.035);
    }
  } catch {
    // Ignore autoplay or Web Audio errors
  }
}
