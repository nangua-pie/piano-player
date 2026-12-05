import { midiToFreq } from './piano-utils.js';
import { SALAMANDER_SAMPLE_ROOT_MIDIS, getSalamanderSampleForMidi } from './piano-samples.js';

const SAMPLE_BASE_URL = `${import.meta.env.BASE_URL}audio/salamander`;

// ============================================================================
// 3. 钢琴音色引擎（本地 Salamander 采样 + Web Audio 合成备援）
// ============================================================================
class PianoSoundEngine {
  constructor(badgeEl) {
    this.badgeEl = badgeEl;
    this.ctx = null;
    this.sampleBuffers = new Map();
    this.sampleLoadPromise = null;
    this.sampleReady = false;
    this.loadingStarted = false;
    this.activeVoices = new Set();
    this.activeSampleVoices = new Set();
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
      void this.initSamples();
    }
    return this.ctx;
  }

  async initSamples() {
    if (this.sampleLoadPromise) return this.sampleLoadPromise;

    this.sampleLoadPromise = (async () => {
      let loaded = 0;
      const failures = [];

      this.badgeEl.textContent = `加载钢琴采样 0/${SALAMANDER_SAMPLE_ROOT_MIDIS.length}`;

      const results = await Promise.allSettled(SALAMANDER_SAMPLE_ROOT_MIDIS.map(async (rootMidi) => {
        const { fileName } = getSalamanderSampleForMidi(rootMidi, [rootMidi]);
        const response = await fetch(`${SAMPLE_BASE_URL}/${fileName}`);
        if (!response.ok) {
          throw new Error(`${fileName}: HTTP ${response.status}`);
        }
        const encoded = await response.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(encoded);
        this.sampleBuffers.set(rootMidi, decoded);
        loaded++;
        this.badgeEl.textContent = `加载钢琴采样 ${loaded}/${SALAMANDER_SAMPLE_ROOT_MIDIS.length}`;
      }));

      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          failures.push(`${sampleFileForError(index)}: ${result.reason?.message || result.reason}`);
        }
      });

      if (failures.length) {
        console.warn('部分 Salamander 钢琴采样加载失败:', failures);
      }

      if (!this.sampleBuffers.size) {
        throw new Error('本地 Salamander 钢琴采样全部加载失败');
      }

      this.sampleReady = true;
      this.badgeEl.textContent = this.sampleBuffers.size === SALAMANDER_SAMPLE_ROOT_MIDIS.length
        ? 'Salamander 钢琴音色'
        : `Salamander 钢琴音色 (${this.sampleBuffers.size}/${SALAMANDER_SAMPLE_ROOT_MIDIS.length})`;
      this.badgeEl.classList.add('ready');
    })().catch((err) => {
      console.warn('Salamander 钢琴采样加载失败，切换为内置合成音色:', err);
      this.badgeEl.textContent = '内置合成钢琴';
    });

    return this.sampleLoadPromise;
  }

  triggerNote(midi, velocity = 86, whenAudioTime = null, durationSec = 0.6) {
    const ctx = this.ensureContext();
    const startTime = Math.max(ctx.currentTime, whenAudioTime ?? ctx.currentTime);

    if (this.sampleReady && this.playSalamanderSample(midi, velocity, startTime, durationSec)) {
      return;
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

  playSalamanderSample(midi, velocity, startTime, durationSec) {
    if (!this.sampleBuffers.size) return false;

    const availableRoots = [...this.sampleBuffers.keys()];
    const sample = getSalamanderSampleForMidi(midi, availableRoots);
    const buffer = this.sampleBuffers.get(sample.rootMidi);
    if (!buffer) return false;

    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.setValueAtTime(sample.playbackRate, startTime);

    const amp = Math.max(0.08, Math.pow(velocity / 127, 1.5) * 0.62);
    const releaseAt = startTime + Math.max(0.12, durationSec);
    const releaseEnd = releaseAt + 0.20;
    const sampleEnd = startTime + buffer.duration / sample.playbackRate;
    const stopAt = Math.min(sampleEnd, releaseEnd);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(amp, startTime + 0.004);
    gain.gain.setValueAtTime(amp, releaseAt);
    gain.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

    source.connect(gain);
    gain.connect(this.masterGain);
    source.start(startTime);
    source.stop(Math.max(startTime + 0.02, stopAt));

    const voice = { source, gain };
    this.activeSampleVoices.add(voice);
    source.onended = () => this.activeSampleVoices.delete(voice);
    return true;
  }

  stopAll() {
    if (this.ctx) {
      const now = this.ctx.currentTime;
      for (const voice of this.activeSampleVoices) {
        try {
          voice.gain.gain.cancelScheduledValues(now);
          voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
          voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
          voice.source.stop(now + 0.06);
        } catch (_) {}
      }
      this.activeSampleVoices.clear();

      for (const voice of this.activeVoices) {
        try {
          voice.noteGain.gain.cancelScheduledValues(now);
          voice.noteGain.gain.setValueAtTime(Math.max(0.0001, voice.noteGain.gain.value), now);
          voice.noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
          voice.oscs.forEach((oscillator) => oscillator.stop(now + 0.06));
        } catch (_) {}
      }
      this.activeVoices.clear();
    }
  }
}

function sampleFileForError(index) {
  return `C${Math.floor(SALAMANDER_SAMPLE_ROOT_MIDIS[index] / 12) - 1}.mp3`;
}

export { PianoSoundEngine, SAMPLE_BASE_URL };
