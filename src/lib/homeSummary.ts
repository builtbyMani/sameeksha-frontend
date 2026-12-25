import {
  getDisplayCards,
  getEvaluationCompleteness,
  type NormalizedEvaluation,
} from './apiAdapter';
import { buildPatientView } from './patientView';

/**
 * Calm one-card status summary for the Home result section.
 *
 * Presentation only — this never re-grades or clears anything:
 * - unknown-severity / unassessed items stay explicitly UNASSESSED,
 * - a green ("clear") tone is possible only via the shared
 *   getEvaluationCompleteness() assessed-clear gate,
 * - "degraded" is reserved for a genuinely untrusted/incomplete engine
 *   result (offline fallback, backend fallback, unknown source, DDInter
 *   unconfirmed, non-FULL evidence, or the backend's own degraded flag).
 *   A complete live-engine check that merely has unknown-severity pairs
 *   is incomplete-but-graded, NOT degraded, and gets no degraded banner.
 */
export type HomeSummaryTone = 'clear' | 'major' | 'caution' | 'unassessed';

export interface HomeStatusSummary {
  tone: HomeSummaryTone;
  headline: string;
  /** Patient-simple segments: one plain line, plus a plain gaps line when needed. No counts, no technical words. */
  segments: string[];
  /** Single degraded/offline line, present only when truly degraded. */
  degradedLine: string | null;
  isAssessedClear: boolean;
  isTrulyDegraded: boolean;
  gradedCount: number;
  majorCount: number;
  moderateCount: number;
  minorCount: number;
  unknownSeverityCardCount: number;
  /** Pairs inside unknown-severity / pair-coverage unassessed items. */
  unknownSeverityPairCount: number;
  /** Unassessed items that are not pair-count items (named medicines etc.). */
  otherUnassessedCount: number;
  topicalCount: number;
  missingLabCount: number;
  /** Number of detail rows waiting behind the expand toggle. */
  detailCount: number;
  /** Auto-expand when a newly added medicine / lab drift raised graded cards. */
  hasNewGradedAlerts: boolean;
  /** Stable signature of the new graded alerts, for auto-expand-once logic. */
  newGradedSignature: string;
}

const PAIR_TYPES = new Set(['unknown_severity_pairs', 'pair_coverage_gap']);

/** Pair count encoded in labels like "Unknown-severity pairs (8 pairs)". */
function pairCountFromLabel(input: string): number {
  const match = input.match(/\((\d+)\s+pairs?\)/i);
  return match ? Number(match[1]) : 0;
}

function plural(n: number, singular: string, pluralForm?: string): string {
  return n === 1 ? singular : pluralForm ?? `${singular}s`;
}

export function buildHomeStatusSummary(
  evaluation: NormalizedEvaluation,
  topicalCount: number = 0
): HomeStatusSummary {
  const cards = getDisplayCards(evaluation);
  const completeness = getEvaluationCompleteness(evaluation, { topicalCount });

  const majorCount = cards.filter((c) => c.severity === 'major').length;
  const moderateCount = cards.filter((c) => c.severity === 'moderate').length;
  const minorCount = cards.filter((c) => c.severity === 'minor').length;
  const unknownSeverityCardCount = cards.filter(
    (c) => c.severity === 'unknown'
  ).length;
  const gradedCount = majorCount + moderateCount + minorCount;

  let unknownSeverityPairCount = 0;
  let otherUnassessedCount = 0;
  for (const item of evaluation.unassessed) {
    if (PAIR_TYPES.has(item.type)) {
      // A pair item with no parseable count still counts as at least one
      // unassessed pair group — never silently zero.
      unknownSeverityPairCount += Math.max(1, pairCountFromLabel(item.input));
    } else {
      otherUnassessedCount += 1;
    }
  }

  const missingLabCount = evaluation.missingLabsForCollapse.length;

  // Truly degraded = the engine result itself cannot be fully trusted.
  // Unknown-severity pairs / topical items / missing labs make the check
  // incomplete, but on a complete live-engine result they are graded
  // findings to summarise calmly, not a degraded/offline banner.
  const isTrulyDegraded =
    evaluation.source !== 'backend_engine' ||
    evaluation.degraded ||
    evaluation.ddinterAvailable !== true ||
    evaluation.evidenceStatus !== 'FULL';

  // Patient-simple layer: headline + one plain line (+ plain gaps line).
  // Counts / unknown / coverage detail move to the doctor layer
  // (buildPatientView().doctor); segments never carry technical words.
  const patient = buildPatientView(evaluation, { topicalCount });
  const degradedLine = !isTrulyDegraded
    ? null
    : evaluation.source === 'offline_demo_fallback'
    ? 'We could not reach the checking service, so this check is not complete. Please ask your pharmacist.'
    : 'This check is not complete. Please ask your pharmacist.';
  const isAssessedClear = completeness.isAssessedClear && !isTrulyDegraded;

  const tone: HomeSummaryTone =
    patient.state === 'no_problem'
      ? 'clear'
      : patient.state === 'dangerous'
      ? 'major'
      : patient.state === 'check'
      ? 'caution'
      : 'unassessed';

  const headline = `${patient.emoji} ${patient.headline}`;
  const segments: string[] = [patient.patientLine];
  if (patient.gapsLine) segments.push(patient.gapsLine);

  const newGraded = cards.filter(
    (c) =>
      c.severity !== 'unknown' &&
      (c.deltaStatus === 'new_delta' || c.deltaStatus === 'lab_drift')
  );

  return {
    tone,
    headline,
    segments,
    degradedLine,
    isAssessedClear,
    isTrulyDegraded,
    gradedCount,
    majorCount,
    moderateCount,
    minorCount,
    unknownSeverityCardCount,
    unknownSeverityPairCount,
    otherUnassessedCount,
    topicalCount,
    missingLabCount,
    detailCount:
      cards.length +
      evaluation.unassessed.length +
      topicalCount +
      (missingLabCount > 0 ? 1 : 0),
    hasNewGradedAlerts: newGraded.length > 0,
    newGradedSignature: newGraded.map((c) => c.id).sort().join('|'),
  };
}
