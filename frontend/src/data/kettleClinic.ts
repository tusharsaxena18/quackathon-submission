export interface AgentHeroItem {
  n: string;
  claim: string;
  v: 'ok' | 'ask' | 'no';
  score: number;
  note: string;
  act: string;
  s: number;
  e: number;
}

export const HERO_AGENTS: AgentHeroItem[] = [
  ['Market Intelligence', '$4B market', 'no', 41, '$1.1B', 'is counting real buyers'],
  ['Founder DNA', 'Ran two clinics', 'ok', 82, '', 'is reading the public record'],
  ['Financial Forensics', '40% growth', 'no', 44, '12%', 'is comparing the deck to the statements'],
  ['Business Model', '$99 a month', 'ok', 78, '', 'is rebuilding the margins'],
  ['Tech Diligence', 'Our own AI', 'ask', 57, 'rented', 'is looking for the AI model'],
  ['Traction', '12 customers', 'ok', 74, '9 found', 'is matching customers'],
  ['Risk Radar', 'No legal risk', 'ask', 59, 'plan?', 'is checking health rules'],
].map((a, i) => ({
  n: a[0] as string,
  claim: a[1] as string,
  v: a[2] as 'ok' | 'ask' | 'no',
  score: a[3] as number,
  note: a[4] as string,
  act: a[5] as string,
  s: 0.45 + i * 0.65,
  e: 0.95 + i * 0.65,
}));

export const DISAGREEMENTS: [string, string, string, string, string, string][] = [
  [
    'Is the money running out?',
    'Financial Forensics',
    'Cash lasts eight months. That’s a problem.',
    'Traction',
    'Demand is climbing. That spending is working.',
    'Both are true. At 12% growth the cash just about lasts, so the verdict is Conditional until monthly revenue proves the pace.',
  ],
  [
    'Is there a moat?',
    'Tech Diligence',
    'The AI is rented. Anyone can rent it too.',
    'Business Model',
    'Clinics rarely leave once their forms are in.',
    'The protection is the form library, not the AI. Score the moat as moderate and change the slide.',
  ],
  [
    'Is the market big enough?',
    'Market Intelligence',
    'It’s $1.1B, not $4B.',
    'Founder DNA',
    'She knows exactly which clinics buy.',
    '$1.1B is still enough for a seed round. Claiming $4B costs more trust than it adds.',
  ],
];

export const HOTSEAT_MINI_TRIES: [string, string][] = [
  ['We’re growing really fast, it’s around 40%.', 'Around? Your own statements say 12%. Try again.'],
  ['40% was our best month. The average is 12%.', 'Good. Put 12% on the slide and keep 40% for the story.'],
  ['I’d have to check with our finance person.', 'It’s your headline number. I need you to know it.'],
];

export const AGENT_SUMMARY: [string, string, string, string][] = [
  ['Market Intelligence', '$1.1B market, not $4B', '#FF6A3D', 'Doesn’t hold'],
  ['Financial Forensics', '12% monthly growth, not 40%', '#FF6A3D', 'Doesn’t hold'],
  ['Tech Diligence', 'The AI model is rented', '#FFC03D', 'Needs proof'],
  ['Risk Radar', 'No plan yet for patient data', '#FFC03D', 'Needs proof'],
  ['Traction', '9 of 12 clinic groups confirmed', '#22B573', 'Holds up'],
  ['Founder DNA', 'Ran two clinics, record agrees', '#22B573', 'Holds up'],
  ['Business Model', 'Each customer pays back in 6 months', '#22B573', 'Holds up'],
];

export const FAQS: [string, string][] = [
  ['What happens to my deck?', 'We delete the PDF within a day, but keep your report and the text we read from the deck. Your report only opens in the browser you used, for 30 days. AI services, mainly Google’s Gemini, read the deck, and Google may use it to improve its products. Leave out anything confidential.'],
  ['Can the agents be wrong?', 'Yes. Findings name the agent and link to sources where there are any, so you can check for yourself. The report also lists what we couldn’t check.'],
  ['What does it cost?', 'Nothing. UnderLay is an early version, and everything in it is free.'],
  ['How long does it take?', 'Usually a few minutes, and sometimes up to 20. If someone is ahead of you, yours starts when theirs is done. You can close the page and come back in the same browser.'],
  ['Is it only for founders?', 'No. Investors can use the same report to check a pitch before a meeting.'],
  ['Will it tell me to invest?', 'No. It shows what holds up and what doesn’t. The decision stays with you.'],
];

export const REPORT_AGENTS: [string, string, number, number, string, string, number, number][] = [
  ['Market Intelligence', 'Market', 41, 55, 'no', '$1.1B market, not $4B', 21, 20],
  ['Founder DNA', 'Founder', 82, 60, 'ok', 'Ran two clinics, and the record agrees', 17, 56],
  ['Business Model', 'Business', 78, 58, 'ok', 'Earns back its cost in 6.3 months', 81, 55],
  ['Financial Forensics', 'Finance', 44, 52, 'no', '12% monthly growth, not 40%', 53, 14],
  ['Tech Diligence', 'Tech', 57, 56, 'ask', 'The AI model is rented, the form library isn’t', 83, 20],
  ['Risk Radar', 'Risk', 59, 61, 'ask', 'No plan yet for patient data rules', 68, 86],
  ['Traction', 'Traction', 74, 50, 'ok', '9 of 12 clinic groups confirmed', 35, 85],
];

export const REPORT_NOTES = [
  null,
  'Not hospitals. $1.1B.',
  'The record agrees.',
  'Lead with this slide.',
  '12%. Say so first.',
  'The forms are yours.',
  'Who owns the data?',
  '9 of 12 found.',
];

export const RISKS: [string, number, number, string, string][] = [
  ['Patient data rules', 3, 2, 'The app stores patient records, and the deck has no privacy plan.', 'Write a one-page data plan and name one person who owns it.'],
  ['One engineer holds the code', 2, 1, 'Most of the code comes from one of three people.', 'Document the core system and hire a second senior engineer.'],
  ['Customers come from friends', 2, 3, 'Most clinic groups arrived through the founder’s own contacts.', 'Open a second route to customers before raising.'],
  ['The AI supplier raises prices', 1, 2, 'AI and hosting already take $17 of every $99.', 'Test a second model so you can switch.'],
];

export const TODOS: [string, string][] = [
  ['Change $4B to $1.1B', 'First 30 days. Market Intelligence'],
  ['Show 12%, then prove it', 'First 30 days. Financial Forensics'],
  ['Write the patient data plan', 'By day 60. Risk Radar'],
  ['Swap “our own AI” for the form library', 'By day 60. Tech Diligence'],
  ['Win three clinics without an introduction', 'By day 90. Traction'],
  ['Put the real cost to win a customer in the deck', 'By day 90. Business Model'],
];

export const CODE_WEEKS = [22, 30, 26, 38, 34, 28, 40, 36, 44, 30, 42, 38, 46, 40, 34, 48, 58, 66, 60, 74, 70, 84, 78, 90];

export const STATUS_WORDS: Record<string, string> = {
  ok: 'Holds up',
  ask: 'Needs proof',
  no: 'Doesn’t hold',
};

export const HOTSEAT_ROUND = [
  {
    ev: { aFrom: 'Pitch deck', a: '40% a month', bFrom: 'Financial statements', b: '12% a month' },
    ask: [
      'Can you help me understand the gap between 40% in your deck and 12% in your statements?',
      'Your deck says you grow 40% a month. Your statements say 12%. Which is right?',
      '40% on the slide, 12% in the statements. Which one were you hoping I’d miss?',
    ],
    fix: 'put 12% on the slide before anyone else finds it',
    answers: [
      { text: 'We’re growing really fast, so it’s around 40%.', back: 'Around? Which months, and what did you collect?', s: [0, 1, 0] },
      { text: 'I’d have to check with our finance person.', back: 'It’s your headline number. I need you to know it.', s: [0, 0, 1] },
      { text: '40% was our best month. The average is 12%.', back: 'Thank you. Say exactly that on the slide.', s: [2, 2, 2] },
    ],
  },
  {
    ev: { aFrom: 'Pitch deck', a: 'Our own AI', bFrom: 'What the agents found', b: 'A rented model' },
    ask: [
      'Can you walk me through what’s yours in “our own AI”?',
      'You say it’s your own AI. The model looks rented. What did you build?',
      'You rent the AI. So could anyone. Why do I need you?',
    ],
    fix: 'lead with the 1,200 clinic forms, not the AI',
    answers: [
      { text: 'Our AI is much smarter than anyone else’s.', back: 'Smarter how? You rent the same model they can.', s: [0, 0, 0] },
      { text: 'We rent the model. The 1,200 clinic forms are ours.', back: 'Good. That’s your moat. Put it on the slide.', s: [2, 2, 2] },
      { text: 'We’ve written a lot of custom instructions.', back: 'I could copy those in a week. What can’t I copy?', s: [1, 1, 1] },
    ],
  },
  {
    ev: { aFrom: 'Pitch deck', a: '$4B market', bFrom: 'Clinics that could buy it', b: '$1.1B' },
    ask: [
      'How did you work out the $4B market?',
      'Your deck says $4B. We count $1.1B. Who’s in the other $2.9B?',
      '$4B includes hospitals. Have you ever sold to a hospital?',
    ],
    fix: 'count only the clinics you can sell to',
    answers: [
      { text: '$1.1B is small clinics. The rest is hospitals, later.', back: 'Then say $1.1B first. It’s still big enough.', s: [2, 2, 2] },
      { text: 'Healthcare is huge, so it’s probably even more.', back: 'I didn’t ask about healthcare. Who buys this?', s: [0, 0, 0] },
      { text: 'We got it from a market report.', back: 'Which report, and which customers did it count?', s: [1, 0, 1] },
    ],
  },
];

export const SCORECARD_ROWS = [
  { name: 'Growth', cells: [1, 2, 0] },
  { name: 'Our own AI', cells: [2, 1, 1] },
  { name: 'Market size', cells: [2, 2, 2] },
];
