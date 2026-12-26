export interface Opportunity {
  readonly symbol: string;
  readonly name: string;
  readonly sector: string;
  readonly conviction: number;
  readonly thesis: string;
  readonly risk: 'Low' | 'Moderate' | 'High';
  readonly horizon: string;
}

interface MomentumCompany {
  readonly name: string;
  readonly priorRank: number;
  readonly currentRank: number;
  readonly streakDays: number;
  readonly weeklyGain: number;
}

interface Founder {
  readonly name: string;
  readonly formerEmployer: string;
  readonly formerRole: string;
  readonly company: string;
}

export const OPPORTUNITIES: readonly Opportunity[] = [
  {
    symbol: 'KVST',
    name: 'Kestrel Voltage',
    sector: 'Energy',
    conviction: 96,
    thesis: 'Utility contracts give its grid storage business a clear path to recurring revenue.',
    risk: 'Moderate',
    horizon: '2–4 yrs',
  },
  {
    symbol: 'CLAT',
    name: 'Cinder Lattice',
    sector: 'Technology',
    conviction: 94,
    thesis: 'Lower power costs could help its inference chips win repeat orders from data centers.',
    risk: 'High',
    horizon: '3–5 yrs',
  },
  {
    symbol: 'HLRX',
    name: 'Harborline Diagnostics',
    sector: 'Healthcare',
    conviction: 92,
    thesis: 'A growing network of hospital labs could lift sales of recurring test consumables.',
    risk: 'Moderate',
    horizon: '2–3 yrs',
  },
  {
    symbol: 'ABPY',
    name: 'Alderbridge Payments',
    sector: 'Financials',
    conviction: 91,
    thesis: 'Embedded invoicing helps retain small business customers and grow payment volume.',
    risk: 'Moderate',
    horizon: '1–3 yrs',
  },
  {
    symbol: 'SSYS',
    name: 'Sable Transit Systems',
    sector: 'Industrials',
    conviction: 89,
    thesis: 'Rail modernization projects support a multiyear backlog for signaling equipment.',
    risk: 'Low',
    horizon: '2–4 yrs',
  },
  {
    symbol: 'NLCY',
    name: 'Northlight Cyber',
    sector: 'Technology',
    conviction: 88,
    thesis: 'A single console for identity and access reviews gives security teams a reason to consolidate.',
    risk: 'Moderate',
    horizon: '1–3 yrs',
  },
  {
    symbol: 'VWTR',
    name: 'Vale Water Works',
    sector: 'Industrials',
    conviction: 86,
    thesis: 'Municipal leak detection contracts drive demand for sensors and ongoing maintenance.',
    risk: 'Low',
    horizon: '2–4 yrs',
  },
  {
    symbol: 'MTHR',
    name: 'Meridian Therapeutics',
    sector: 'Healthcare',
    conviction: 84,
    thesis: 'An oral formulation could expand access if upcoming trial results confirm tolerability.',
    risk: 'High',
    horizon: '3–5 yrs',
  },
  {
    symbol: 'SHEN',
    name: 'Solhaven Renewables',
    sector: 'Energy',
    conviction: 83,
    thesis: 'Pairing batteries with contracted solar capacity could raise revenue during peak hours.',
    risk: 'Moderate',
    horizon: '2–4 yrs',
  },
  {
    symbol: 'FNCF',
    name: 'Foundry Credit',
    sector: 'Financials',
    conviction: 81,
    thesis: 'Automation cuts servicing costs on small equipment loans as the portfolio grows.',
    risk: 'High',
    horizon: '1–3 yrs',
  },
];

export const MOMENTUM_COMPANIES: readonly MomentumCompany[] = [
  { name: 'Cobalt Relay', priorRank: 1, currentRank: 3, streakDays: 15, weeklyGain: 12.4 },
  { name: 'Arcline Robotics', priorRank: 2, currentRank: 4, streakDays: 13, weeklyGain: 10.8 },
  { name: 'Vela Materials', priorRank: 3, currentRank: 6, streakDays: 12, weeklyGain: 9.6 },
  { name: 'Pinecrest Grid', priorRank: 4, currentRank: 7, streakDays: 11, weeklyGain: 8.7 },
  { name: 'Lumenwell Health', priorRank: 5, currentRank: 8, streakDays: 10, weeklyGain: 7.9 },
  { name: 'Everfield Sensors', priorRank: 6, currentRank: 9, streakDays: 12, weeklyGain: 7.3 },
  { name: 'Brookline Capital', priorRank: 7, currentRank: 10, streakDays: 9, weeklyGain: 6.8 },
  { name: 'Ternwave Networks', priorRank: 8, currentRank: 12, streakDays: 10, weeklyGain: 6.1 },
  { name: 'Juniper Alloy', priorRank: 9, currentRank: 14, streakDays: 8, weeklyGain: 5.7 },
  { name: 'Marshlight Bio', priorRank: 10, currentRank: 15, streakDays: 8, weeklyGain: 5.2 },
];

export const FOUNDERS: readonly Founder[] = [
  {
    name: 'Maya Ren',
    formerEmployer: 'Google',
    formerRole: 'Director of Cloud Infrastructure',
    company: 'Cinder Lattice',
  },
  {
    name: 'Elias Voss',
    formerEmployer: 'Microsoft',
    formerRole: 'VP of Identity Engineering',
    company: 'Northlight Cyber',
  },
  {
    name: 'Priya Sethi',
    formerEmployer: 'Meta',
    formerRole: 'Director of Applied Research',
    company: 'Harborline Diagnostics',
  },
  {
    name: 'Jordan Hale',
    formerEmployer: 'Amazon',
    formerRole: 'GM of Fulfillment Automation',
    company: 'Arcline Robotics',
  },
];
