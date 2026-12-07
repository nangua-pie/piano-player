export const DYNAMIC_VELOCITIES = Object.freeze({
  ppp: 20,
  pp: 32,
  p: 48,
  mp: 64,
  mf: 82,
  f: 98,
  ff: 112,
  fff: 124,
  fp: 72,
  sfz: 112
});

export function dynamicVelocityFromMark(dynamicName, soundDynamics) {
  if (dynamicName && DYNAMIC_VELOCITIES[dynamicName]) return DYNAMIC_VELOCITIES[dynamicName];
  const numeric = Number(soundDynamics);
  if (Number.isFinite(numeric)) return Math.max(1, Math.min(127, Math.round(numeric * 1.27)));
  return null;
}

function noteMarkKey(frac, midi) {
  return `${Number(frac).toFixed(5)}:${midi}`;
}

export function applyExpressionMarks(notes, expression, measures, hand, baselineVelocity = 80) {
  if (!notes.length) return;

  const measureStart = (measureIndex) => measures[measureIndex]?.AbsoluteTimestamp?.RealValue ?? 0;
  const dynamics = (expression.dynamics || [])
    .map((event) => ({ ...event, frac: measureStart(event.measureIndex) + event.offsetWhole }))
    .sort((a, b) => a.frac - b.frac);
  const wedgeStarts = (expression.wedges || [])
    .filter((event) => event.type === 'crescendo' || event.type === 'diminuendo')
    .map((event) => ({ ...event, frac: measureStart(event.measureIndex) + event.offsetWhole }))
    .sort((a, b) => a.frac - b.frac);
  const wedgeStops = (expression.wedges || [])
    .filter((event) => event.type === 'stop')
    .map((event) => ({ ...event, frac: measureStart(event.measureIndex) + event.offsetWhole }))
    .sort((a, b) => a.frac - b.frac);

  const wedges = wedgeStarts.map((start) => {
    const stop = wedgeStops.find((candidate) => (
      candidate.number === start.number && candidate.frac >= start.frac
    ));
    return { ...start, endFrac: stop?.frac ?? null };
  });

  const noteMarks = new Map();
  for (const mark of expression.noteMarks || []) {
    const key = noteMarkKey(measureStart(mark.measureIndex) + mark.offsetWhole, mark.midi);
    const existing = noteMarks.get(key) || { articulations: [], slurs: [] };
    existing.articulations.push(...(mark.articulations || []));
    existing.slurs.push(...(mark.slurs || []));
    noteMarks.set(key, existing);
  }

  const velocityAt = (frac, fallback) => {
    let velocity = fallback;
    for (const event of dynamics) {
      if (event.frac > frac + 1e-6) break;
      velocity = event.velocity ?? dynamicVelocityFromMark(event.dynamic, event.soundDynamics) ?? velocity;
    }
    return velocity;
  };

  for (const note of notes) {
    const mark = noteMarks.get(noteMarkKey(note.tsFrac, note.midi));
    let velocity = velocityAt(note.tsFrac, baselineVelocity);

    const activeWedge = wedges
      .filter((wedge) => wedge.frac <= note.tsFrac + 1e-6 && (wedge.endFrac === null || note.tsFrac <= wedge.endFrac + 1e-6))
      .sort((a, b) => b.frac - a.frac)[0];
    if (activeWedge) {
      const startVelocity = velocityAt(activeWedge.frac, baselineVelocity);
      const stopEvent = dynamics.find((event) => event.frac >= (activeWedge.endFrac ?? Infinity) - 1e-6);
      const targetVelocity = stopEvent
        ? (stopEvent.velocity ?? dynamicVelocityFromMark(stopEvent.dynamic, stopEvent.soundDynamics) ?? startVelocity)
        : startVelocity + (activeWedge.type === 'crescendo' ? 24 : -24);
      const span = Math.max(1e-6, (activeWedge.endFrac ?? activeWedge.frac + 1) - activeWedge.frac);
      const progress = Math.max(0, Math.min(1, (note.tsFrac - activeWedge.frac) / span));
      velocity = startVelocity + (targetVelocity - startVelocity) * progress;
    }

    const articulations = mark?.articulations || [];
    if (articulations.includes('accent')) velocity += 16;
    if (articulations.includes('tenuto')) velocity += 5;
    note.velocity = Math.max(1, Math.min(127, Math.round(velocity)));
    note.articulations = articulations;
    note.slurs = mark?.slurs || [];
    note.playDuration = note.duration;
  }

  const handNotes = [...notes].sort((a, b) => a.startTime - b.startTime || a.midi - b.midi);
  for (let i = 0; i < handNotes.length; i++) {
    const note = handNotes[i];
    const starts = (note.slurs || []).filter((slur) => slur.type === 'start');
    if (!starts.length) continue;
    const startNumbers = new Set(starts.map((slur) => slur.number || '1'));
    const next = handNotes.slice(i + 1).find((candidate) => (
      candidate.startTime > note.startTime
      && (candidate.slurs || []).some((slur) => slur.type === 'stop' && startNumbers.has(slur.number || '1'))
    ));
    if (next && next.startTime - note.endTime <= 0.25) {
      note.endTime = Math.max(note.endTime, next.startTime + 0.015);
      note.duration = note.endTime - note.startTime;
      note.playDuration = note.duration;
    }
  }

  for (const note of notes) {
    if ((note.articulations || []).includes('staccato')) {
      note.playDuration = Math.min(note.duration, Math.max(0.08, note.duration * 0.45));
    } else if ((note.articulations || []).includes('tenuto')) {
      note.playDuration = Math.max(note.playDuration || note.duration, note.duration + 0.02);
    }
  }
}
