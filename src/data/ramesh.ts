import { colors } from '../theme/tokens';

export interface BaselineMed {
  brand: string;
  composition: string;
  tag: string;
  careLabel: string;
  salts: string[];
  cardBg: string;
  cardBorder: string;
  accentInk: string;
}

export const RAMESH_PATIENT = {
  caseId: 'RAMESH_PROFILE_01',
  displayName: 'Ramesh Rao',
  ageLabel: '68 yrs',
  ward: 'Regular daily medicines',
  // UI display only — NEVER send BP to api_v2.Labs (extra="forbid" rejects it).
  displayBloodPressure: '128/80',
  defaultLabs: {
    egfr: 62,
    // Required for backend lab-gated baseline collapse alongside eGFR and age.
    potassium: 4.2,
    age: 68,
  },
  staticBaselineLabel: '1 moderate, 4 minor',
} as const;

export const RAMESH_BASELINE_MEDS: BaselineMed[] = [
  {
    brand: 'Telma-H',
    composition: 'Telmisartan 40 mg + Hydrochlorothiazide 12.5 mg',
    tag: 'Blood pressure',
    careLabel: 'Blood pressure',
    salts: ['telmisartan', 'hydrochlorothiazide'],
    cardBg: colors.pastelBlue,
    cardBorder: colors.pastelBlueBorder,
    accentInk: colors.brandBlueInk,
  },
  {
    brand: 'Glycomet-GP 1',
    composition: 'Glimepiride 1 mg + Metformin 500 mg',
    tag: 'Blood sugar',
    careLabel: 'Blood sugar',
    salts: ['glimepiride', 'metformin'],
    cardBg: colors.pastelMint,
    cardBorder: colors.pastelMintBorder,
    accentInk: colors.safeInk,
  },
  {
    brand: 'Atorva 20',
    composition: 'Atorvastatin 20 mg',
    tag: 'Cholesterol',
    careLabel: 'Cholesterol',
    salts: ['atorvastatin'],
    cardBg: colors.pastelSand,
    cardBorder: colors.pastelSandBorder,
    accentInk: colors.ink,
  },
  {
    brand: 'Ecosprin 75',
    composition: 'Aspirin 75 mg',
    tag: 'Heart care',
    careLabel: 'Heart care',
    salts: ['aspirin'],
    cardBg: colors.pastelLavender,
    cardBorder: colors.pastelLavenderBorder,
    accentInk: '#5B3E7A',
  },
];

export const RAMESH_BASELINE_BRANDS = RAMESH_BASELINE_MEDS.map((m) => m.brand);

export const QUICK_STRIP_CHIPS = [
  'Zerodol-P',
  'Combiflam',
  'Dolo-650',
  'Volini Gel',
] as const;

export const SANDBOX_QUICK_CHIPS = [
  { label: 'Digoxin + Amiodarone', drugs: ['Digoxin', 'Amiodarone'] },
  { label: 'Telma-H + Combiflam', drugs: ['Telma-H', 'Combiflam'] },
  { label: 'Ashwagandha + Telma-H', drugs: ['Ashwagandha', 'Telma-H'] },
] as const;

export const DEFAULT_BASELINE_NOTES = [
  'Ecosprin 75 + Glycomet-GP 1 — mild blood sugar effect to watch with your doctor.',
  'Telma-H + Glycomet-GP 1 — water tablet may slightly raise blood sugar.',
  'Ecosprin 75 + Telma-H — low-dose aspirin is usually fine when regularly reviewed.',
];
