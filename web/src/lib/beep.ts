import type { Severity } from '../types.js';

export interface BeepPattern {
  /** Square wave frequency in Hz. Real pagers sat around 2 to 4 kHz. */
  frequency: number;
  count: number;
  onMs: number;
  offMs: number;
}

/** More beeps, faster and higher, the worse it is. */
export function beepPattern(severity: Severity): BeepPattern {
  switch (severity) {
    case 'P1':
      return { frequency: 2900, count: 4, onMs: 110, offMs: 70 };
    case 'P2':
      return { frequency: 2400, count: 2, onMs: 160, offMs: 110 };
    case 'P3':
      return { frequency: 2000, count: 1, onMs: 220, offMs: 0 };
  }
}

/** Total length of a pattern in milliseconds. */
export function patternLength(p: BeepPattern): number {
  return p.count * p.onMs + Math.max(0, p.count - 1) * p.offMs;
}

/** Schedules the pattern on a WebAudio context. Quiet on purpose: 1996, not a smoke alarm. */
export function playPattern(ctx: AudioContext, p: BeepPattern, volume = 0.05): void {
  const start = ctx.currentTime + 0.02;
  for (let i = 0; i < p.count; i++) {
    const at = start + (i * (p.onMs + p.offMs)) / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = p.frequency;
    gain.gain.setValueAtTime(volume, at);
    gain.gain.setValueAtTime(0, at + p.onMs / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + p.onMs / 1000 + 0.01);
  }
}

/** Vibration on phones that support it: one buzz per beep, same rhythm. */
export function vibratePattern(severity: Severity): number[] {
  const p = beepPattern(severity);
  const out: number[] = [];
  for (let i = 0; i < p.count; i++) {
    out.push(p.onMs * 2);
    if (i < p.count - 1) out.push(p.offMs * 2);
  }
  return out;
}
