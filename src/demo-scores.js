// ============================================================================
// 1. 内置 4 首标准双声部 MusicXML 示例（支持 <arpeggiate> 琶音标记）
// ============================================================================
export function buildPianoMusicXML({ title, composer, fifths = 0, beats = 4, beatType = 4, divisions = 2, tempo = 100, measures }) {
  const stepAlter = (noteStr) => {
    if (noteStr === 'R') return null;
    const m = /^([A-G])(#|b)?(\d)$/.exec(noteStr);
    if (!m) return null;
    return {
      step: m[1],
      alter: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0,
      octave: Number(m[3])
    };
  };

  const durType = (dur) => {
    if (dur === 1) return { type: 'eighth', dot: false };
    if (dur === 2) return { type: 'quarter', dot: false };
    if (dur === 3) return { type: 'quarter', dot: true };
    if (dur === 4) return { type: 'half', dot: false };
    if (dur === 6) return { type: 'half', dot: true };
    if (dur === 8) return { type: 'whole', dot: false };
    return { type: 'quarter', dot: false };
  };

  const renderEvents = (events, voice, staff) => {
    return events.map(ev => {
      const pitches = Array.isArray(ev.p) ? ev.p : [ev.p];
      const dt = durType(ev.d);
      return pitches.map((pStr, idx) => {
        const info = stepAlter(pStr);
        const isChord = idx > 0;
        const chordXml = isChord ? '<chord/>' : '';
        const dotXml = dt.dot ? '<dot/>' : '';

        const notationChildren = [];
        if (!isChord && ev.f) {
          notationChildren.push(`<technical><fingering>${ev.f}</fingering></technical>`);
        }
        if (ev.arp) {
          const dirAttr = ev.arp === 'down' ? ' direction="down"' : ev.arp === 'up' ? ' direction="up"' : '';
          const numAttr = ev.arpNum ? ` number="${ev.arpNum}"` : '';
          notationChildren.push(`<arpeggiate${dirAttr}${numAttr}/>`);
        }
        const notationsXml = notationChildren.length ? `<notations>${notationChildren.join('')}</notations>` : '';

        if (!info) {
          return `<note><rest/><duration>${ev.d}</duration><voice>${voice}</voice><type>${dt.type}</type>${dotXml}<staff>${staff}</staff></note>`;
        }
        const alterXml = info.alter !== 0 ? `<alter>${info.alter}</alter>` : '';
        return `<note>${chordXml}<pitch><step>${info.step}</step>${alterXml}<octave>${info.octave}</octave></pitch><duration>${ev.d}</duration><voice>${voice}</voice><type>${dt.type}</type>${dotXml}<staff>${staff}</staff>${notationsXml}</note>`;
      }).join('');
    }).join('');
  };

  const measureDur = beats * divisions;
  const measuresXml = measures.map((m, i) => {
    const attrs = i === 0 ? `
      <attributes>
        <divisions>${divisions}</divisions>
        <key><fifths>${fifths}</fifths></key>
        <time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo}</per-minute></metronome></direction-type>
        <sound tempo="${tempo}"/>
      </direction>` : '';
    return `<measure number="${i + 1}">
      ${attrs}
      ${renderEvents(m.rh, 1, 1)}
      <backup><duration>${measureDur}</duration></backup>
      ${renderEvents(m.lh, 2, 2)}
    </measure>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtd/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>${title}</work-title></work>
  <identification><creator type="composer">${composer}</creator></identification>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">${measuresXml}</part>
</score-partwise>`;
}

export const DEMO_SCORES = {
  twinkle: buildPianoMusicXML({
    title: '小星星变奏曲 (Twinkle Variations)',
    composer: 'W.A. Mozart 主题改编',
    fifths: 0, beats: 4, beatType: 4, divisions: 2, tempo: 104,
    measures: [
      { rh: [{p:'C4',d:2,f:1},{p:'C4',d:2,f:1},{p:'G4',d:2,f:5},{p:'G4',d:2,f:5}], lh: [{p:'C3',d:2,f:5},{p:'G3',d:2,f:1},{p:'E3',d:2,f:3},{p:'G3',d:2,f:1}] },
      { rh: [{p:'A4',d:2,f:5},{p:'A4',d:2,f:5},{p:'G4',d:4,f:4}], lh: [{p:'F3',d:2,f:4},{p:'C4',d:2,f:1},{p:'C3',d:2,f:5},{p:'G3',d:2,f:1}] },
      { rh: [{p:'F4',d:2,f:4},{p:'F4',d:2,f:4},{p:'E4',d:2,f:3},{p:'E4',d:2,f:3}], lh: [{p:'D3',d:2,f:4},{p:'G3',d:2,f:1},{p:'C3',d:2,f:5},{p:'G3',d:2,f:1}] },
      { rh: [{p:'D4',d:2,f:2},{p:'D4',d:2,f:2},{p:'C4',d:4,f:1}], lh: [{p:'G2',d:2,f:5},{p:'D3',d:2,f:2},{p:'C3',d:4,f:3}] },
      { rh: [{p:'G4',d:2,f:5},{p:'G4',d:2,f:5},{p:'F4',d:2,f:4},{p:'F4',d:2,f:4}], lh: [{p:'E3',d:2},{p:'G3',d:2},{p:'D3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'E4',d:2,f:3},{p:'E4',d:2,f:3},{p:'D4',d:4,f:2}], lh: [{p:'C3',d:2},{p:'G3',d:2},{p:'G2',d:4}] },
      { rh: [{p:'G4',d:1},{p:'A4',d:1},{p:'G4',d:1},{p:'E4',d:1},{p:'F4',d:1},{p:'G4',d:1},{p:'F4',d:1},{p:'D4',d:1}], lh: [{p:'C3',d:2},{p:'G3',d:2},{p:'D3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'E4',d:2},{p:'D4',d:2},{p:'C4',d:4}], lh: [{p:'G2',d:2},{p:'B2',d:2},{p:'C3',d:4}] },
      { rh: [{p:'C5',d:2},{p:'C5',d:2},{p:'G5',d:2},{p:'G5',d:2}], lh: [{p:['C3','E3','G3'],d:4},{p:['C3','E3','G3'],d:4}] },
      { rh: [{p:'A5',d:2},{p:'A5',d:2},{p:'G5',d:4}], lh: [{p:['F3','A3','C4'],d:4},{p:['E3','G3','C4'],d:4}] },
      { rh: [{p:'F5',d:1},{p:'E5',d:1},{p:'D5',d:1},{p:'C5',d:1},{p:'E5',d:1},{p:'D5',d:1},{p:'C5',d:1},{p:'B4',d:1}], lh: [{p:['D3','F3','A3'],d:4},{p:['G2','D3','G3'],d:4}] },
      { rh: [{p:'C5',d:4},{p:['C4','E4','G4','C5'],d:4,arp:'up',arpNum:1}], lh: [{p:['C3','G3'],d:4},{p:['C2','G2','C3'],d:4,arp:'up',arpNum:1}] }
    ]
  }),

  arpeggio: buildPianoMusicXML({
    title: '梦幻琶音前奏曲 (Arpeggio Etude)',
    composer: '上行 / 下行 / 跨谱表大琶音演示',
    fifths: 0, beats: 4, beatType: 4, divisions: 2, tempo: 84,
    measures: [
      {
        rh: [{p:['C4','E4','G4','C5'],d:4,arp:'up',arpNum:1},{p:['E4','G4','C5','E5'],d:4,arp:'up'}],
        lh: [{p:['C3','G3'],d:4,arp:'up',arpNum:1},{p:['C3','G3'],d:4}]
      },
      {
        rh: [{p:['F4','A4','C5','F5'],d:4,arp:'up'},{p:['D4','G4','B4','D5'],d:4,arp:'down'}],
        lh: [{p:['F3','C4'],d:4,arp:'up'},{p:['G2','D3','G3'],d:4,arp:'down'}]
      },
      {
        rh: [{p:['A4','C5','E5','A5'],d:4,arp:'up',arpNum:1},{p:['G4','B4','D5','G5'],d:4,arp:'down',arpNum:1}],
        lh: [{p:['A2','E3','A3'],d:4,arp:'up',arpNum:1},{p:['G2','D3','G3'],d:4,arp:'down',arpNum:1}]
      },
      {
        rh: [{p:['F4','A4','C5','F5'],d:4,arp:'up'},{p:['E4','G4','C5','E5'],d:4,arp:'up'}],
        lh: [{p:['F2','C3','F3'],d:4,arp:'up'},{p:['G2','C3','G3'],d:4,arp:'up'}]
      },
      {
        rh: [{p:['D4','F4','A4','D5'],d:4,arp:'up'},{p:['D4','F4','G4','B4'],d:4,arp:'down'}],
        lh: [{p:['D2','A2','F3'],d:4,arp:'up'},{p:['G2','D3','G3'],d:4,arp:'down'}]
      },
      {
        rh: [{p:['E4','G4','C5','E5'],d:4,arp:'up',arpNum:1},{p:'D5',d:2},{p:'G4',d:2}],
        lh: [{p:['C3','G3','C4'],d:4,arp:'up',arpNum:1},{p:['G2','D3','B3'],d:4,arp:'up'}]
      },
      {
        rh: [{p:['C4','E4','G4','C5','E5'],d:8,arp:'up',arpNum:1}],
        lh: [{p:['C2','G2','C3','G3'],d:8,arp:'up',arpNum:1}]
      }
    ]
  }),

  ode: buildPianoMusicXML({
    title: '欢乐颂 (Ode to Joy)',
    composer: 'L. van Beethoven',
    fifths: 0, beats: 4, beatType: 4, divisions: 2, tempo: 112,
    measures: [
      { rh: [{p:'E4',d:2},{p:'E4',d:2},{p:'F4',d:2},{p:'G4',d:2}], lh: [{p:'C3',d:4},{p:'G3',d:4}] },
      { rh: [{p:'G4',d:2},{p:'F4',d:2},{p:'E4',d:2},{p:'D4',d:2}], lh: [{p:'G3',d:4},{p:'G2',d:4}] },
      { rh: [{p:'C4',d:2},{p:'C4',d:2},{p:'D4',d:2},{p:'E4',d:2}], lh: [{p:'C3',d:4},{p:'E3',d:4}] },
      { rh: [{p:'E4',d:3},{p:'D4',d:1},{p:'D4',d:4}], lh: [{p:'G3',d:4},{p:'G2',d:4}] },
      { rh: [{p:'E4',d:2},{p:'E4',d:2},{p:'F4',d:2},{p:'G4',d:2}], lh: [{p:'C3',d:2},{p:'G3',d:2},{p:'E3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'G4',d:2},{p:'F4',d:2},{p:'E4',d:2},{p:'D4',d:2}], lh: [{p:'B2',d:2},{p:'G3',d:2},{p:'D3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'C4',d:2},{p:'C4',d:2},{p:'D4',d:2},{p:'E4',d:2}], lh: [{p:'C3',d:2},{p:'G3',d:2},{p:'E3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'D4',d:3},{p:'C4',d:1},{p:'C4',d:4}], lh: [{p:'G2',d:4},{p:'C3',d:4}] },
      { rh: [{p:'D4',d:2},{p:'D4',d:2},{p:'E4',d:2},{p:'C4',d:2}], lh: [{p:'G2',d:2},{p:'G3',d:2},{p:'C3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'D4',d:2},{p:'E4',d:1},{p:'F4',d:1},{p:'E4',d:2},{p:'C4',d:2}], lh: [{p:'G2',d:2},{p:'G3',d:2},{p:'C3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'D4',d:2},{p:'E4',d:1},{p:'F4',d:1},{p:'E4',d:2},{p:'D4',d:2}], lh: [{p:'G2',d:2},{p:'G3',d:2},{p:'D3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'C4',d:2},{p:'D4',d:2},{p:'G3',d:4}], lh: [{p:'A2',d:4},{p:'G2',d:4}] },
      { rh: [{p:'E4',d:2},{p:'E4',d:2},{p:'F4',d:2},{p:'G4',d:2}], lh: [{p:'C3',d:2},{p:'G3',d:2},{p:'E3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'G4',d:2},{p:'F4',d:2},{p:'E4',d:2},{p:'D4',d:2}], lh: [{p:'G2',d:2},{p:'D3',d:2},{p:'G3',d:2},{p:'F3',d:2}] },
      { rh: [{p:'C4',d:2},{p:'C4',d:2},{p:'D4',d:2},{p:'E4',d:2}], lh: [{p:'E3',d:2},{p:'G3',d:2},{p:'F3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'D4',d:3},{p:'C4',d:1},{p:['E4','G4','C5'],d:4,arp:'up',arpNum:1}], lh: [{p:'G2',d:4},{p:['C3','E3','G3'],d:4,arp:'up',arpNum:1}] }
    ]
  }),

  minuet: buildPianoMusicXML({
    title: 'G大调小步舞曲 (Minuet in G, BWV Anh. 114)',
    composer: 'Christian Petzold / J.S. Bach',
    fifths: 1, beats: 3, beatType: 4, divisions: 2, tempo: 118,
    measures: [
      { rh: [{p:'D5',d:2},{p:'G4',d:1},{p:'A4',d:1},{p:'B4',d:1},{p:'C5',d:1}], lh: [{p:['G3','B3','D4'],d:4},{p:'A3',d:2}] },
      { rh: [{p:'D5',d:2},{p:'G4',d:2},{p:'G4',d:2}], lh: [{p:'B3',d:6}] },
      { rh: [{p:'E5',d:2},{p:'C5',d:1},{p:'D5',d:1},{p:'E5',d:1},{p:'F#5',d:1}], lh: [{p:'C4',d:6}] },
      { rh: [{p:'G5',d:2},{p:'G4',d:2},{p:'G4',d:2}], lh: [{p:'B3',d:6}] },
      { rh: [{p:'C5',d:2},{p:'D5',d:1},{p:'C5',d:1},{p:'B4',d:1},{p:'A4',d:1}], lh: [{p:'A3',d:6}] },
      { rh: [{p:'B4',d:2},{p:'C5',d:1},{p:'B4',d:1},{p:'A4',d:1},{p:'G4',d:1}], lh: [{p:'G3',d:6}] },
      { rh: [{p:'F#4',d:2},{p:'G4',d:1},{p:'A4',d:1},{p:'B4',d:1},{p:'G4',d:1}], lh: [{p:'D4',d:2},{p:'B3',d:2},{p:'G3',d:2}] },
      { rh: [{p:'A4',d:6}], lh: [{p:'D4',d:2},{p:'A3',d:2},{p:'D3',d:2}] },
      { rh: [{p:'D5',d:2},{p:'G4',d:1},{p:'A4',d:1},{p:'B4',d:1},{p:'C5',d:1}], lh: [{p:'G3',d:6}] },
      { rh: [{p:'D5',d:2},{p:'G4',d:2},{p:'G4',d:2}], lh: [{p:'B3',d:6}] },
      { rh: [{p:'E5',d:2},{p:'C5',d:1},{p:'D5',d:1},{p:'E5',d:1},{p:'F#5',d:1}], lh: [{p:'C4',d:6}] },
      { rh: [{p:'G5',d:2},{p:'G4',d:2},{p:'G4',d:2}], lh: [{p:'B3',d:6}] },
      { rh: [{p:'C5',d:2},{p:'D5',d:1},{p:'C5',d:1},{p:'B4',d:1},{p:'A4',d:1}], lh: [{p:'A3',d:6}] },
      { rh: [{p:'B4',d:2},{p:'C5',d:1},{p:'B4',d:1},{p:'A4',d:1},{p:'G4',d:1}], lh: [{p:'G3',d:4},{p:'B3',d:2}] },
      { rh: [{p:'A4',d:2},{p:'B4',d:1},{p:'A4',d:1},{p:'G4',d:1},{p:'F#4',d:1}], lh: [{p:'C4',d:2},{p:'D4',d:2},{p:'D3',d:2}] },
      { rh: [{p:'G4',d:6}], lh: [{p:['G2','G3'],d:6}] }
    ]
  })
};
