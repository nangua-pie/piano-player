// ============================================================================
// 2. 钢琴 88 键布局与音高工具
// ============================================================================
const WHITE_W = 0.230;
const WHITE_PITCH = 0.242;
const WHITE_D = 1.50;
const WHITE_H = 0.20;

const BLACK_W = 0.132;
const BLACK_D = 0.94;
const BLACK_H = 0.145;

const STRIKE_LINE_Z = -0.745;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function isBlackKey(midi) { return BLACK_PITCH_CLASSES.has(((midi % 12) + 12) % 12); }
function midiToName(midi) {
  const pc = ((midi % 12) + 12) % 12;
  return `${NOTE_NAMES[pc]}${Math.floor(midi / 12) - 1}`;
}
function midiToFreq(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

const KEY_LAYOUT = new Map();
{
  let whiteIdx = 0;
  const whiteCenters = {};
  for (let m = 21; m <= 108; m++) {
    if (!isBlackKey(m)) {
      const x = (whiteIdx - 25.5) * WHITE_PITCH;
      whiteCenters[m] = x;
      KEY_LAYOUT.set(m, { midi: m, isBlack: false, x, strikeY: WHITE_H * 0.5, strikeZ: 0.42 });
      whiteIdx++;
    }
  }
  const blackOffset = { 1: -0.018, 3: 0.018, 6: -0.022, 8: 0.0, 10: 0.022 };
  for (let m = 21; m <= 108; m++) {
    if (isBlackKey(m)) {
      const x = (whiteCenters[m - 1] + whiteCenters[m + 1]) * 0.5 + blackOffset[m % 12];
      KEY_LAYOUT.set(m, { midi: m, isBlack: true, x, strikeY: WHITE_H * 0.5 + BLACK_H, strikeZ: -0.18 });
    }
  }
}

export {
  WHITE_W,
  WHITE_PITCH,
  WHITE_D,
  WHITE_H,
  BLACK_W,
  BLACK_D,
  BLACK_H,
  STRIKE_LINE_Z,
  BLACK_PITCH_CLASSES,
  NOTE_NAMES,
  isBlackKey,
  midiToName,
  midiToFreq,
  KEY_LAYOUT
};
