export const SALAMANDER_SAMPLE_ROOT_MIDIS = Object.freeze([24, 36, 48, 60, 72, 84, 96, 108]);

export function sampleNameForRootMidi(rootMidi) {
  return `C${Math.floor(rootMidi / 12) - 1}`;
}

export function getNearestSampleRootMidi(midi, rootMidis = SALAMANDER_SAMPLE_ROOT_MIDIS) {
  if (!Number.isFinite(midi)) throw new TypeError('midi must be a finite number');
  if (!rootMidis.length) return null;

  return rootMidis.reduce((nearest, rootMidi) => (
    Math.abs(rootMidi - midi) < Math.abs(nearest - midi) ? rootMidi : nearest
  ));
}

export function getSalamanderSampleForMidi(midi, rootMidis = SALAMANDER_SAMPLE_ROOT_MIDIS) {
  const rootMidi = getNearestSampleRootMidi(midi, rootMidis);
  if (rootMidi === null) throw new RangeError('No piano samples are available');

  return {
    rootMidi,
    fileName: `${sampleNameForRootMidi(rootMidi)}.mp3`,
    playbackRate: 2 ** ((midi - rootMidi) / 12)
  };
}
