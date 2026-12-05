import { midiToFreq } from './piano-utils.js';

// ============================================================================
// 3. 钢琴音色引擎 (smplr 斯坦威采样 + Web Audio 合成备援)
// ============================================================================
class PianoSoundEngine {
  constructor(badgeEl) {
    this.badgeEl = badgeEl;
    this.ctx = null;
    this.sampler = null;
    this.samplerReady = false;
    this.loadingStarted = false;
    this.activeVoices = new Set();
    this.masterGain = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.80;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (!this.loadingStarted) {
      this.loadingStarted = true;
      this.initSmplr();
    }
    return this.ctx;
  }

  async initSmplr() {
    try {
      this.badgeEl.textContent = '加载斯坦威采样…';
      const smplr = await import('smplr');
      const { SplendidGrandPiano, Reverb } = smplr;
      const piano = SplendidGrandPiano(this.ctx, {
        volume: 108,
        decayTime: 0.45,
        onLoadProgress: ({ loaded, total }) => {
          if (!this.samplerReady) this.badgeEl.textContent = `钢琴采样 ${loaded}/${total}`;
        }
      });
      if (Reverb) {
        try { piano.output.addEffect('reverb', Reverb(this.ctx), 0.22); } catch (_) {}
      }
      await piano.ready;
      this.sampler = piano;
      this.samplerReady = true;
      this.badgeEl.textContent = 'Steinway 钢琴音色';
      this.badgeEl.classList.add('ready');
    } catch (err) {
      console.warn('smplr 采样加载失败，切换为内置合成音色:', err);
      this.badgeEl.textContent = '内置合成钢琴';
    }
  }

  triggerNote(midi, velocity = 86, whenAudioTime = null, durationSec = 0.6) {
    const ctx = this.ensureContext();
    const startTime = whenAudioTime ?? ctx.currentTime;

    if (this.samplerReady && this.sampler) {
      try {
        this.sampler.start({ note: midi, velocity, time: startTime, duration: Math.max(0.12, durationSec) });
        return;
      } catch (_) {}
    }

    const freq = midiToFreq(midi);
    const amp = (velocity / 127) * 0.24;
    const end = startTime + Math.max(0.22, durationSec) + 0.35;

    const noteGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(9500, freq * 7.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 2.1), startTime + Math.min(1.1, durationSec + 0.2));

    noteGain.gain.setValueAtTime(0.0001, startTime);
    noteGain.gain.linearRampToValueAtTime(amp, startTime + 0.006);
    noteGain.gain.exponentialRampToValueAtTime(amp * 0.45, startTime + 0.14);
    noteGain.gain.setValueAtTime(amp * 0.45, Math.max(startTime + 0.15, startTime + durationSec * 0.85));
    noteGain.gain.exponentialRampToValueAtTime(0.0001, end);

    filter.connect(noteGain);
    noteGain.connect(this.masterGain);

    const partials = [
      { ratio: 1, type: 'triangle', gain: 0.72 },
      { ratio: 2, type: 'sine', gain: 0.28 },
      { ratio: 3, type: 'sine', gain: 0.11 },
      { ratio: 4, type: 'sine', gain: 0.04 }
    ];
    const oscs = [];
    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(freq * p.ratio, startTime);
      osc.detune.setValueAtTime((Math.random() - 0.5) * 4, startTime);
      g.gain.value = p.gain;
      osc.connect(g);
      g.connect(filter);
      osc.start(startTime);
      osc.stop(end + 0.02);
      oscs.push(osc);
    }

    const voiceRecord = { oscs, noteGain };
    this.activeVoices.add(voiceRecord);
    oscs[0].onended = () => this.activeVoices.delete(voiceRecord);
  }

  stopAll() {
    if (this.sampler) { try { this.sampler.stop(); } catch (_) {} }
    if (this.ctx) {
      const now = this.ctx.currentTime;
      for (const v of this.activeVoices) {
        try {
          v.noteGain.gain.cancelScheduledValues(now);
          v.noteGain.gain.setValueAtTime(Math.max(0.0001, v.noteGain.gain.value), now);
          v.noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
          v.oscs.forEach(o => o.stop(now + 0.06));
        } catch (_) {}
      }
      this.activeVoices.clear();
    }
  }
}

export { PianoSoundEngine };
