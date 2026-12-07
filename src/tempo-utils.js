export function buildTempoTimeline(measures, tempoEvents, defaultBpm) {
  const scoreEnd = measures.reduce((maxEnd, measure) => {
    const start = measure.AbsoluteTimestamp?.RealValue ?? 0;
    const duration = measure.Duration?.RealValue ?? 0;
    return Math.max(maxEnd, start + duration);
  }, 0);

  const points = [{ frac: 0, bpm: Number(defaultBpm) || 100 }];
  if (tempoEvents.length) {
    for (const event of tempoEvents) {
      const measure = measures[event.measureIndex];
      if (!measure) continue;
      const measureStart = measure.AbsoluteTimestamp?.RealValue ?? 0;
      const measureDuration = measure.Duration?.RealValue ?? 0;
      const frac = measureStart + Math.max(0, Math.min(measureDuration, event.offsetWhole));
      points.push({ frac, bpm: event.bpm });
    }
  } else {
    for (const measure of measures) {
      if (measure.TempoInBpm > 0) {
        points.push({
          frac: measure.AbsoluteTimestamp?.RealValue ?? 0,
          bpm: measure.TempoInBpm
        });
      }
    }
  }

  points.sort((a, b) => a.frac - b.frac);
  const uniquePoints = [];
  for (const point of points) {
    if (point.frac < 0 || point.frac > scoreEnd + 1e-6) continue;
    const previous = uniquePoints[uniquePoints.length - 1];
    if (previous && Math.abs(previous.frac - point.frac) < 1e-6) uniquePoints[uniquePoints.length - 1] = point;
    else uniquePoints.push(point);
  }

  const segments = [];
  let seconds = 0;
  for (let i = 0; i < uniquePoints.length; i++) {
    const startFrac = uniquePoints[i].frac;
    const endFrac = uniquePoints[i + 1]?.frac ?? scoreEnd;
    if (endFrac <= startFrac) continue;
    const bpm = uniquePoints[i].bpm;
    const secPerWhole = (60 / bpm) * 4;
    const segment = { startFrac, endFrac, startSec: seconds, bpm, secPerWhole };
    seconds += (endFrac - startFrac) * secPerWhole;
    segment.endSec = seconds;
    segments.push(segment);
  }
  return { segments, totalSeconds: seconds };
}

export function findTempoSegment(segments, seconds) {
  if (!segments.length) return null;
  return segments.find((segment) => seconds >= segment.startSec && seconds <= segment.endSec) ?? segments[segments.length - 1];
}

export function findTempoSegmentByFraction(segments, frac) {
  if (!segments.length) return null;
  return segments.find((segment) => frac >= segment.startFrac && frac <= segment.endFrac) ?? segments[segments.length - 1];
}

export function getArpeggioRollStep(bpm, minDurationSec, noteCount) {
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 100;
  const quarterSec = 60 / safeBpm;
  const idealStep = quarterSec * 0.075;
  const maxRollWindow = Math.min(
    quarterSec * 0.70,
    Math.max(quarterSec * 0.12, (Number(minDurationSec) || quarterSec) * 0.62)
  );
  const spreadStep = maxRollWindow / Math.max(1, noteCount - 1);
  return Math.max(0.008, Math.min(0.11, idealStep, spreadStep));
}
