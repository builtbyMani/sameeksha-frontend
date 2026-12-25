import {
  dedupeSentences,
  getDisplayCards,
  getEvaluationCompleteness,
  getEvaluationSourceLabel,
  isSameDetail,
  type NormalizedCard,
  type NormalizedEvaluation,
} from './apiAdapter';

/**
 * Patient-simple result layer (middle-aged / elderly reader).
 *
 * Exactly four states, in priority order:
 *   dangerous       🔴 major alert
 *   check           🟡 moderate or minor alert (never green if any alert)
 *   could_not_check ⚪ unassessed / unknown / coverage gap / variant to
 *                      confirm / unmapped item / incomplete check
 *   no_problem      🟢 ONLY a complete assessed check with no graded
 *                      alerts and no gaps. Never the word "safe" as a
 *                      verdict, and never green with gaps.
 *
 * The patient layer carries no technical words and no counts. All
 * technical detail (pair names, severity per pair, source/provenance,
 * unknown + coverage counts, mechanism, action, lab check, disclaimer)
 * lives in the doctor & pharmacist expandable built here as
 * `doctor` — presentation only, nothing is re-graded or hidden from
 * that layer.
 */
export type PatientState =
  | 'dangerous'
  | 'check'
  | 'could_not_check'
  | 'no_problem';

export const PATIENT_STATE_COPY: Record<
  PatientState,
  { emoji: string; headline: string }
> = {
  dangerous: { emoji: '🔴', headline: 'Dangerous — ask doctor first' },
  check: { emoji: '🟡', headline: 'Check with doctor' },
  could_not_check: {
    emoji: '⚪',
    headline: 'Could not check — ask pharmacist',
  },
  no_problem: {
    emoji: '🟢',
    headline: 'No problem found in the pairs we could check',
  },
};

export const PATIENT_GAPS_LINE =
  'Some combinations could not be checked — ask pharmacist.';

/** Words that must never reach the patient layer. */
export const PATIENT_BANNED_WORDS = [
  'ddinter',
  'severity',
  'unknown-severity',
  'coverage',
  'mechanism',
  'provenance',
  'unassessed',
  'delta',
  'baseline',
  'salt',
  'salts',
  'inn',
  'faers',
  'omega',
  'syndrome',
  'egfr',
  'safe',
  'safely',
  'safety',
  // Salt (generic) names: the patient knows brands, not salts. A backend
  // patient_line naming a salt is dropped for the plain fallback.
  'telmisartan',
  'pantoprazole',
  'atorvastatin',
  'hydrochlorothiazide',
  'diphenhydramine',
  'potassium chloride',
  'sodium citrate',
  'glimepiride',
  'metformin',
  'aspirin',
] as const;

export function containsTechnicalWords(text: string): boolean {
  // "body salt" is plain language (e.g. magnesium, an important body
  // salt) and must not trip the 'salt' ban; any other 'salt' still does.
  const cleaned = text.toLowerCase().replace(/\bbody salts?\b/g, 'body mineral');
  const lower = ` ${cleaned} `;
  if (
    PATIENT_BANNED_WORDS.some((w) =>
      new RegExp(
        `[^a-z]${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z]`
      ).test(lower)
    )
  )
    return true;
  // No counts in the patient layer ("3 pairs", "2 alerts").
  if (/\b\d+\s*(?:pairs?|alerts?)\b/.test(cleaned)) return true;
  if (/\b(?:pairs?|alerts?)\s*[:=]?\s*\d+\b/.test(cleaned)) return true;
  // No directive / all-clear phrasing from the backend line: the patient
  // layer only ever says ask/check with doctor or pharmacist.
  if (/\b(?:stop|start)\b/.test(cleaned)) return true;
  if (/\bdo(?:\s+not|n't)\s+take\b/.test(cleaned)) return true;
  if (/\byou\s+can\s+take\b/.test(cleaned)) return true;
  if (/\bno\s+conflicts?\b/.test(cleaned)) return true;
  if (/\ball[-\s]clear\b/.test(cleaned)) return true;
  return false;
}

export interface DoctorPairRow {
  pairLabel: string;
  severity: NormalizedCard['severity'];
  mechanism: string;
  action: string | null;
  source: string | null;
  cardTitle: string;
  /** Mechanism-overlay detail, doctor drawer only. */
  overlayCaveat?: string | null;
  overlayBadge?: string | null;
  overlayEvidenceStrength?: string | null;
  overlaySources?: string[];
}

export interface DoctorDetails {
  pairs: DoctorPairRow[];
  /** Cards with no pair rows (lab / duplication / grouped without sub_alerts). */
  cardRows: Array<{
    title: string;
    severity: NormalizedCard['severity'];
    mechanism: string;
    action: string;
    labToOrder: string | null;
    salts: string[];
    provenance: NormalizedCard['provenance'];
  }>;
  counts: {
    major: number;
    moderate: number;
    minor: number;
    unknownCards: number;
    unknownSeverityPairs: number;
    coverageGapPairs: number;
    otherUnassessed: number;
  };
  unassessed: NormalizedEvaluation['unassessed'];
  missingLabs: string[];
  labGateReasons: string[];
  sourceLabel: string;
  status: string;
  evidenceStatus: string;
  degradedWarning: string | null;
  baselineSummary: string | null;
  disclaimer: string;
  completenessReasons: string[];
}

export interface PatientView {
  state: PatientState;
  emoji: string;
  headline: string;
  /** One plain-language line naming the added / regular medicines where known. */
  patientLine: string;
  /** Plain gaps line when a graded alert also has unchecked combinations. */
  gapsLine: string | null;
  hasGaps: boolean;
  doctor: DoctorDetails;
}

function titleCaseName(name: string): string {
  const t = name.trim();
  if (!t) return t;
  // Keep brand casing (Pan 40, ORS, Glycomet-GP 1); only lift a plain
  // lower-case generic name to a capital first letter.
  return t === t.toLowerCase() ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

function joinNames(names: string[]): string {
  const clean = Array.from(new Set(names.map(titleCaseName).filter(Boolean)));
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
}

/**
 * Added-medicine and regular-medicine names for the plain line, derived
 * from evaluation salts (origin + source brand) and the alert pairs.
 * Falls back to pair names themselves; never invents a medicine.
 */
function medicineNames(
  evaluation: NormalizedEvaluation,
  cards: NormalizedCard[]
): {
  added: string[];
  regular: string[];
  hasAdded: boolean;
  regularNameUnknown: boolean;
} {
  const addedBrands: string[] = [];
  const addedSaltNames: string[] = [];
  const regularBrands: string[] = [];
  const brandBySalt = new Map<string, string>();
  const addedSalts = new Set<string>();
  for (const s of evaluation.salts) {
    if (s.sourceBrand) brandBySalt.set(s.name.toLowerCase(), s.sourceBrand);
    if (s.origin === 'addition') {
      addedSalts.add(s.name.toLowerCase());
      addedSaltNames.push(s.name);
      if (s.sourceBrand) addedBrands.push(s.sourceBrand);
    } else if (s.origin === 'baseline' && s.sourceBrand) {
      regularBrands.push(s.sourceBrand);
    }
  }
  const regularFromPairs: string[] = [];
  let regularNameUnknown = false;
  for (const card of cards) {
    for (const sub of card.subAlerts ?? []) {
      for (const name of sub.pair) {
        const key = name.toLowerCase();
        if (addedSalts.has(key)) continue;
        const brand = brandBySalt.get(key);
        // Name the regular medicine the way the patient knows it (brand
        // on their strip) when we can map it. When source_brand is null
        // the pair name is a salt (e.g. telmisartan) — never put that in
        // the patient line; the fallback says "one of your regular
        // medicines" instead.
        if (brand && !addedBrands.includes(brand)) regularFromPairs.push(brand);
        else if (!brand && addedSalts.size > 0) regularNameUnknown = true;
      }
    }
  }
  const regular = regularFromPairs.length > 0 ? regularFromPairs : [];
  // Added medicine: brand when known. With source_brand null the added
  // name the patient supplied is the generic itself, so a single added
  // salt name is still named (never dropped); several brand-less added
  // salts (an FDC) fall back to "this new medicine" in the template.
  const uniqueAddedSalts = Array.from(new Set(addedSaltNames));
  const added =
    addedBrands.length > 0
      ? Array.from(new Set(addedBrands))
      : uniqueAddedSalts.length === 1
      ? uniqueAddedSalts
      : [];
  return {
    added,
    regular: Array.from(new Set(regular)),
    hasAdded: addedSalts.size > 0,
    regularNameUnknown: regularNameUnknown && regular.length === 0,
  };
}

function fallbackPatientLine(
  state: PatientState,
  severity: NormalizedCard['severity'] | null,
  added: string[],
  regular: string[],
  opts?: { hasAdded?: boolean; regularNameUnknown?: boolean }
): string {
  const addedText =
    joinNames(added) || (opts?.hasAdded ? 'This new medicine' : '');
  const regularText = joinNames(regular.slice(0, 3));
  // Regular medicine known only by its salt name: say this, never the salt.
  const regularPhrase = opts?.regularNameUnknown
    ? 'one of your regular medicines'
    : 'your regular medicines';
  if (state === 'dangerous') {
    if (addedText && regularText)
      return `${addedText} may clash with your regular ${regularText}. Please ask your doctor before taking it.`;
    if (addedText)
      return `${addedText} may clash with ${regularPhrase}. Please ask your doctor before taking it.`;
    if (regularText)
      return `${regularText} may clash when taken together. Please ask your doctor first.`;
    return 'One of these medicines may clash with your regular medicines. Please ask your doctor first.';
  }
  if (state === 'check') {
    if (severity === 'minor') {
      if (addedText && regularText)
        return `${addedText} may have a small effect with your regular ${regularText}. Please mention it to your doctor.`;
      if (addedText)
        return `${addedText} may have a small effect with ${regularPhrase}. Please mention it to your doctor.`;
      return 'There is a small effect to mention to your doctor at your next visit.';
    }
    if (addedText && regularText)
      return `${addedText} may not suit your regular ${regularText}. Please check with your doctor.`;
    if (addedText)
      return `${addedText} may not suit ${regularPhrase}. Please check with your doctor.`;
    if (regular.length >= 2)
      return `${regularText} may not suit each other. Please check with your doctor.`;
    if (regularText)
      return `${regularText} may not suit one of your other regular medicines. Please check with your doctor.`;
    return 'One of these medicines may not suit your regular medicines. Please check with your doctor.';
  }
  if (state === 'could_not_check') {
    if (addedText)
      return `We could not check ${
        addedText === 'This new medicine' ? 'this new medicine' : addedText
      } fully against your regular medicines. Please ask your pharmacist.`;
    return 'We could not check some combinations fully. Please ask your pharmacist.';
  }
  return 'Still confirm any new medicine with your doctor or pharmacist before taking it.';
}

const PAIR_GAP_TYPES = new Set(['unknown_severity_pairs', 'pair_coverage_gap']);

function pairCountOf(item: NormalizedEvaluation['unassessed'][number]): number {
  if (typeof item.pairCount === 'number' && item.pairCount > 0)
    return item.pairCount;
  const match = item.input.match(/\((\d+)\s+pairs?\)/i);
  return match ? Number(match[1]) : 1;
}

export function buildPatientView(
  evaluation: NormalizedEvaluation,
  options?: { topicalCount?: number }
): PatientView {
  const topicalCount = options?.topicalCount ?? 0;
  const cards = getDisplayCards(evaluation);
  const completeness = getEvaluationCompleteness(evaluation, { topicalCount });

  const major = cards.filter((c) => c.severity === 'major');
  const moderate = cards.filter((c) => c.severity === 'moderate');
  const minor = cards.filter((c) => c.severity === 'minor');
  const unknownCards = cards.filter((c) => c.severity === 'unknown');
  const graded = [...major, ...moderate, ...minor];

  const hasGaps =
    evaluation.unassessed.length > 0 ||
    unknownCards.length > 0 ||
    topicalCount > 0 ||
    evaluation.missingLabsForCollapse.length > 0 ||
    completeness.isIncomplete;

  const state: PatientState =
    major.length > 0
      ? 'dangerous'
      : moderate.length > 0 || minor.length > 0
      ? 'check'
      : hasGaps || !completeness.isAssessedClear
      ? 'could_not_check'
      : 'no_problem';

  const topCard = major[0] ?? moderate[0] ?? minor[0] ?? unknownCards[0] ?? null;
  const { added, regular, hasAdded, regularNameUnknown } = medicineNames(
    evaluation,
    graded.length ? graded : cards
  );

  // Backend plain line wins only if it is actually plain: a line carrying
  // technical words is dropped in favour of the generic template, never
  // shown to the patient as-is.
  const backendLine = topCard?.patientLine?.trim() ?? '';
  const patientLine =
    backendLine && !containsTechnicalWords(backendLine)
      ? dedupeSentences(backendLine)
      : fallbackPatientLine(state, topCard?.severity ?? null, added, regular, {
          hasAdded,
          regularNameUnknown,
        });

  const gapsLine =
    (state === 'dangerous' || state === 'check') && hasGaps
      ? PATIENT_GAPS_LINE
      : null;

  // ---- Doctor & pharmacist layer: everything technical, once. ----
  const pairs: DoctorPairRow[] = [];
  const seenPairKeys = new Set<string>();
  for (const card of cards) {
    for (const sub of card.subAlerts ?? []) {
      if (sub.pair.length === 0) continue;
      const pairLabel = sub.pair.map(titleCaseName).join(' + ');
      const key = `${pairLabel.toLowerCase()}|${sub.severity}`;
      if (seenPairKeys.has(key)) continue;
      seenPairKeys.add(key);
      pairs.push({
        pairLabel,
        severity: sub.severity,
        // Sub-alert mechanism, de-duplicated; if it merely repeats the
        // card mechanism it is still shown here once, on the pair row,
        // and the card row below then omits its copy.
        mechanism: dedupeSentences(sub.mechanism),
        action: sub.action,
        source: sub.source,
        cardTitle: card.title,
        overlayCaveat: sub.overlayCaveat ?? null,
        overlayBadge: sub.overlayBadge ?? null,
        overlayEvidenceStrength: sub.overlayEvidenceStrength ?? null,
        overlaySources: sub.overlaySources ?? [],
      });
    }
  }
  const pairMechanisms = pairs.map((p) => p.mechanism).filter(Boolean);
  const cardRows = cards.map((card) => {
    const mechanism = dedupeSentences(card.mechanism);
    const repeatedOnPair = pairMechanisms.some((m) => isSameDetail(m, mechanism));
    return {
      title: card.title,
      severity: card.severity,
      mechanism: repeatedOnPair ? '' : mechanism,
      action: card.action,
      labToOrder: card.labToOrder,
      salts: card.salts,
      // Provenance notes that just repeat the mechanism are dropped so
      // the same sentence never renders twice in the drawer.
      provenance: card.provenance.filter(
        (p) =>
          !p.detail ||
          (!isSameDetail(p.detail, mechanism) &&
            !pairMechanisms.some((m) => isSameDetail(m, p.detail)))
      ),
    };
  });

  let unknownSeverityPairs = 0;
  let coverageGapPairs = 0;
  let otherUnassessed = 0;
  for (const item of evaluation.unassessed) {
    if (item.type === 'unknown_severity_pairs')
      unknownSeverityPairs += pairCountOf(item);
    else if (item.type === 'pair_coverage_gap')
      coverageGapPairs += pairCountOf(item);
    else otherUnassessed += 1;
  }

  return {
    state,
    emoji: PATIENT_STATE_COPY[state].emoji,
    headline: PATIENT_STATE_COPY[state].headline,
    patientLine,
    gapsLine,
    hasGaps,
    doctor: {
      pairs,
      cardRows,
      counts: {
        major: major.length,
        moderate: moderate.length,
        minor: minor.length,
        unknownCards: unknownCards.length,
        unknownSeverityPairs,
        coverageGapPairs,
        otherUnassessed,
      },
      unassessed: evaluation.unassessed,
      missingLabs: evaluation.missingLabsForCollapse,
      labGateReasons: evaluation.labGateReasons,
      sourceLabel: getEvaluationSourceLabel(evaluation),
      status: evaluation.status,
      evidenceStatus: evaluation.evidenceStatus,
      degradedWarning: evaluation.degradedWarning,
      baselineSummary: evaluation.baselineSummary,
      disclaimer: evaluation.disclaimer,
      completenessReasons: completeness.reasons,
    },
  };
}
