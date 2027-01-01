import { Stroke, T, L, O, tick, arrow } from './draw';

export const BOARD_AGENT_LABELS = [
  'Market Intelligence',
  'Financial Forensics',
  'Traction',
  'Founder DNA',
  'Business Model',
  'Tech Diligence',
  'Risk Radar',
];

export const BOARD_AGENT_SAY = [
  '$1.1B market, not $4B',
  'Growth is 12%, not 40%',
  '9 of 12 clinic groups confirmed',
  'Public record agrees',
  'Each customer pays back in 6 months',
  'The AI model is rented',
  'No patient data plan',
];

export const BOARD_AGENT_ACT = [
  'Counting real buyers',
  'Comparing the deck to the statements',
  'Matching customers',
  'Reading the public record',
  'Rebuilding the margins',
  'Looking for the AI model',
  'Checking health rules',
];

export const BOARD_AGENT_COL = ['r', 'r', 'g', 'g', 'g', 'o', 'o'] as const;

export interface BoardClaim {
  id: number;
  name: string;
  say: string;
  who: string;
  box: number[];
  mark: Stroke[];
}

export function getBoardClaims(small: boolean): BoardClaim[] {
  const N = BOARD_AGENT_LABELS;
  const names = [
    '$4B market',
    '40% a month',
    '12 clinic groups',
    'Ran two clinics',
    '$99 a month',
    'Our own AI',
    'No legal risk',
  ];
  if (small) {
    const note = [
      '$1.1B. No hospitals.',
      '12%, say the statements',
      '9 confirmed',
      'record agrees',
      'pays back in 6 months',
      'rented. forms are yours',
      'where’s the data plan?',
    ];
    return names.map((n, i) => {
      const y = 136 + i * 78;
      const w = n.length * 12.6;
      const c = BOARD_AGENT_COL[i];
      const a = N[i];
      let m = T(note[i], 40, y + 33, 25, c, { who: a, max: 310 });
      if (c === 'r') m = L([26, y - 7, 36 + w, y - 11], c, 3.5, a).concat(m);
      if (c === 'g') m = tick(48 + w, y - 6, 24, c, a).concat(m);
      if (c === 'o') {
        m = L([30, y + 6, 30 + w * 0.33, y + 3, 30 + w * 0.66, y + 7, 30 + w, y + 4], c, 3.5, a).concat(m);
      }
      return { id: i, name: n, say: BOARD_AGENT_SAY[i], who: a, box: [20, y - 34, w + 40, 56], mark: m };
    });
  }

  const v = [
    {
      box: [270, 160, 330, 190],
      mark: L([272, 268, 448, 246], 'r', 6, N[0]).concat(
        T('$1.1B', 52, 236, 56, 'r', { who: N[0] }),
        T('hospitals don’t', 52, 276, 27, 'r', { who: N[0] }),
        T('buy this', 52, 308, 27, 'r', { who: N[0] }),
        arrow([190, 222, 226, 226, 262, 240], 'r', 3.5, N[0])
      ),
    },
    {
      box: [640, 160, 390, 215],
      mark: L([644, 208, 812, 198], 'r', 5, N[1]).concat(
        L([652, 361, 780, 354, 900, 338, 1008, 312], 'r', 4.5, N[1]),
        T('12%', 1084, 262, 56, 'r', { who: N[1] }),
        T('say the', 1086, 300, 27, 'r', { who: N[1] }),
        T('statements', 1086, 330, 27, 'r', { who: N[1] }),
        arrow([1080, 282, 1052, 290, 1020, 306], 'r', 3.5, N[1])
      ),
    },
    {
      box: [270, 410, 230, 100],
      mark: tick(496, 470, 30, 'g', N[2]).concat(
        T('9 confirmed', 66, 454, 28, 'g', { who: N[2] }),
        T('3 not found', 66, 486, 28, 'g', { who: N[2] }),
        L([232, 468, 264, 466], 'g', 3, N[2])
      ),
    },
    {
      box: [545, 410, 230, 100],
      mark: tick(752, 470, 30, 'g', N[3]).concat(T('record agrees', 552, 510, 26, 'g', { who: N[3] })),
    },
    {
      box: [810, 410, 220, 100],
      mark: tick(992, 470, 30, 'g', N[4]).concat(
        T('pays back', 1086, 454, 28, 'g', { who: N[4] }),
        T('in 6 months', 1086, 486, 28, 'g', { who: N[4] })
      ),
    },
    {
      box: [270, 535, 330, 100],
      mark: L([280, 602, 310, 597, 340, 604, 372, 597, 412, 602], 'o', 4, N[5]).concat(
        T('rented. the', 66, 574, 28, 'o', { who: N[5] }),
        T('forms are', 66, 606, 28, 'o', { who: N[5] }),
        T('the asset', 66, 638, 28, 'o', { who: N[5] }),
        L([192, 590, 262, 590], 'o', 3, N[5])
      ),
    },
    {
      box: [670, 535, 330, 100],
      mark: O(772, 586, 100, 30, 'o', 4, N[6]).concat(
        T('where’s the', 1086, 574, 28, 'o', { who: N[6] }),
        T('patient data', 1086, 606, 28, 'o', { who: N[6] }),
        T('plan?', 1086, 638, 28, 'o', { who: N[6] }),
        L([1078, 588, 884, 588], 'o', 3, N[6])
      ),
    },
  ];
  return v.map((q, i) => ({ ...q, id: i, name: names[i], say: BOARD_AGENT_SAY[i], who: N[i] }));
}

export function fitBoard(W: number, H: number, small: boolean) {
  const vw = small ? 390 : 1300;
  const vh = small ? 762 : 756;
  const room = H - (small ? 72 : 78);
  const k = Math.min(W / vw, (room - 14) / vh);
  return { k, x: (W - vw * k) / 2, y: 14 + (room - 14 - vh * k) / 2 };
}

export function getBoardPrints(small: boolean, name = 'Kettle Clinic') {
  if (small) {
    return [{ x: 32, y: 26, l: '', v: name, s: 34 }].concat(
      ['$4B market', '40% a month', '12 clinic groups', 'Ran two clinics', '$99 a month', 'Our own AI', 'No legal risk'].map(
        (v, i) => ({ x: 32, y: 112 + i * 78, l: '', v, s: 25 })
      )
    );
  }
  return [
    { x: 280, y: 40, l: '', v: name, s: 40 },
    { x: 280, y: 92, l: 'Paperwork software for small clinics. Seed round, $1.5M.', v: '', s: 1 },
    { x: 280, y: 160, l: 'Market', v: '$4B', s: 92 },
    { x: 280, y: 322, l: 'Every clinic and hospital', v: '', s: 1 },
    { x: 650, y: 156, l: 'Growth', v: '40% a month', s: 32 },
    { x: 280, y: 424, l: 'Customers', v: '12 clinic groups', s: 27 },
    { x: 552, y: 424, l: 'Team', v: 'Ran two clinics', s: 27 },
    { x: 822, y: 424, l: 'Price', v: '$99 a month', s: 27 },
    { x: 280, y: 548, l: 'Technology', v: 'Our own AI', s: 27 },
    { x: 690, y: 548, l: 'Legal', v: 'No known risk', s: 27 },
  ];
}
