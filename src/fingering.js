import { KEY_LAYOUT } from './piano-utils.js';

// ============================================================================
// 4. 动态规划 (DP) 指法规划器（兼顾齐奏和弦与琶音整体手型）
// ============================================================================
const FINGER_REST_X = {
  right: { 1: -0.52, 2: -0.28, 3: -0.06, 4: 0.16, 5: 0.38 },
  left:  { 5: -0.38, 4: -0.16, 3: 0.06,  2: 0.28, 1: 0.52 }
};

function generateFingerCombos(k, hand) {
  const pool = hand === 'right' ? [1, 2, 3, 4, 5] : [5, 4, 3, 2, 1];
  const res = [];
  const walk = (startIdx, acc) => {
    if (acc.length === k) { res.push([...acc]); return; }
    for (let i = startIdx; i < pool.length; i++) {
      acc.push(pool[i]);
      walk(i + 1, acc);
      acc.pop();
    }
  };
  walk(0, []);
  return res;
}

function enforceOverlappingFingerOrder(notes, hand) {
  const sorted = [...notes].sort((a, b) => a.startTime - b.startTime || a.midi - b.midi);
  const anatomicalOrder = hand === 'right' ? [1, 2, 3, 4, 5] : [5, 4, 3, 2, 1];

  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i];
    const sameEndingGroup = sorted.filter((note, index) => (
      index <= i
      && note.endTime >= current.startTime - 0.02
      && Math.abs(note.endTime - current.endTime) <= 0.12
    ));
    if (sameEndingGroup.length < 2) continue;

    sameEndingGroup.sort((a, b) => a.midi - b.midi);
    const orderedFingers = sameEndingGroup
      .map(note => note.finger)
      .sort((a, b) => anatomicalOrder.indexOf(a) - anatomicalOrder.indexOf(b));
    sameEndingGroup.forEach((note, index) => { note.finger = orderedFingers[index]; });
  }
}

function assignFingerings(notes, hand) {
  if (!notes.length) return;
  const sorted = [...notes].sort((a, b) => a.startTime - b.startTime || a.midi - b.midi);
  const slices = [];

  for (const n of sorted) {
    const last = slices[slices.length - 1];
    const sameTimestamp = last && Math.abs(n.startTime - last.time) < 0.025;
    const sameCompactArp = last && n.arpGroupId && last.arpGroupId === n.arpGroupId && last.notes.length < 5;

    if (sameTimestamp || sameCompactArp) {
      let minX = KEY_LAYOUT.get(n.midi)?.x ?? 0;
      let maxX = minX;
      for (const ln of last.notes) {
        const lx = KEY_LAYOUT.get(ln.midi)?.x ?? 0;
        if (lx < minX) minX = lx;
        if (lx > maxX) maxX = lx;
      }
      // 同一只手在九度跨度内(<=2.25 单位)的琶音聚合成一个顺滑指法手型；超大跨度琶音则拆为连续换把弹奏
      if (sameTimestamp || (maxX - minX <= 2.25)) {
        last.notes.push(n);
        continue;
      }
    }
    slices.push({ time: n.startTime, arpGroupId: n.arpGroupId, notes: [n] });
  }

  const restMap = FINGER_REST_X[hand];
  const sliceCandidates = slices.map((slice) => {
    slice.notes.sort((a, b) => a.midi - b.midi);
    const k = Math.min(5, slice.notes.length);
    const combos = generateFingerCombos(k, hand);

    const pitchSpan = slice.notes[k - 1].midi - slice.notes[0].midi;
    return combos.map(combo => {
      let localCost = 0;
      let wristSum = 0;
      if (pitchSpan >= 7 && k > 1) {
        if (!combo.includes(1)) localCost += 4.5;
        if (!combo.includes(5)) localCost += 2.5;
      }
      if (pitchSpan >= 11 && !combo.includes(1)) localCost += 4.0;
      for (let i = 0; i < k; i++) {
        const note = slice.notes[i];
        const f = combo[i];
        const keyInfo = KEY_LAYOUT.get(note.midi) || { x: 0, isBlack: false };
        wristSum += (keyInfo.x - restMap[f]);
        if (note.xmlFinger && note.xmlFinger !== f) localCost += 1.15;
        if (keyInfo.isBlack && f === 1 && k === 1) localCost += 2.2;
        if (keyInfo.isBlack && f === 5 && k === 1) localCost += 0.7;
        if (i > 0) {
          const prevKey = KEY_LAYOUT.get(slice.notes[i - 1].midi) || { x: 0 };
          const actualDx = keyInfo.x - prevKey.x;
          const restDx = restMap[f] - restMap[combo[i - 1]];
          const stretch = Math.abs(actualDx - restDx);
          if (stretch > 0.85) localCost += (stretch - 0.85) * 4.5;
          if (actualDx > 1.85) localCost += 5.0;
        }
      }
      return {
        combo,
        wristX: wristSum / k,
        avgMidi: slice.notes.reduce((s, n) => s + n.midi, 0) / k,
        localCost
      };
    });
  });

  const backptrs = [];
  let prevStates = sliceCandidates[0].map((cand) => ({ cost: cand.localCost, cand }));
  for (let s = 1; s < slices.length; s++) {
    const dt = slices[s].time - slices[s - 1].time;
    const nextStates = [];
    const ptrRow = [];
    for (let j = 0; j < sliceCandidates[s].length; j++) {
      const curr = sliceCandidates[s][j];
      let bestCost = Infinity;
      let bestPrevIdx = 0;
      for (let i = 0; i < prevStates.length; i++) {
        const prev = prevStates[i];
        let trans = curr.localCost + Math.abs(curr.wristX - prev.cand.wristX) * 1.45;
        if (slices[s].notes.length === 1 && slices[s - 1].notes.length === 1) {
          const fPrev = prev.cand.combo[0], fCurr = curr.combo[0];
          const mPrev = prev.cand.avgMidi, mCurr = curr.avgMidi;
          const pitchDelta = mCurr - mPrev;
          const pitchDistance = Math.abs(pitchDelta);
          const fingerDistance = Math.abs(fCurr - fPrev);

          if (pitchDistance > 0 && fCurr === fPrev && dt < 0.7) trans += 3.8;
          if (pitchDistance > 0) {
            const pitchDir = Math.sign(pitchDelta);
            const fingerDiff = hand === 'right' ? (fCurr - fPrev) : (fPrev - fCurr);
            if (Math.sign(fingerDiff) === pitchDir) trans -= 0.35;
            else if (fCurr === 1 && pitchDir === (hand === 'right' ? 1 : -1) && (fPrev === 3 || fPrev === 4)) trans -= 0.15;
            else trans += 1.6;

            if (pitchDistance <= 4 && fingerDistance >= 3) trans += 2.6;
            else if (pitchDistance <= 2 && fingerDistance >= 2) trans += 1.0;
          }
        }
        const total = prev.cost + trans;
        if (total < bestCost) { bestCost = total; bestPrevIdx = i; }
      }
      nextStates.push({ cost: bestCost, cand: curr });
      ptrRow.push(bestPrevIdx);
    }
    backptrs.push(ptrRow);
    prevStates = nextStates;
  }

  let bestLast = 0;
  for (let i = 1; i < prevStates.length; i++) {
    if (prevStates[i].cost < prevStates[bestLast].cost) bestLast = i;
  }
  let ptr = bestLast;
  const chosen = new Array(slices.length);
  for (let s = slices.length - 1; s >= 0; s--) {
    chosen[s] = sliceCandidates[s][ptr].combo;
    if (s > 0) ptr = backptrs[s - 1][ptr];
  }
  for (let s = 0; s < slices.length; s++) {
    slices[s].notes.forEach((n, idx) => { n.finger = chosen[s][Math.min(idx, chosen[s].length - 1)]; });
  }

  enforceOverlappingFingerOrder(notes, hand);
}

export { FINGER_REST_X, generateFingerCombos, assignFingerings, enforceOverlappingFingerOrder };
