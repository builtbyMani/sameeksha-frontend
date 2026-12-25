import {
  getDisplayCards,
  getEvaluationCompleteness,
  type NormalizedEvaluation,
} from './apiAdapter';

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
  /** Calm one-line segments, e.g. "5 graded alerts • 8 unknown-severity pairs UNASSESSED …". */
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

  const degradedLine = !isTrulyDegraded
    ? null
    : evaluation.source === 'offline_demo_fallback'
    ? 'Offline — live engine unreachable, so this check is incomplete and UNASSESSED for many combinations. Absence of a warning is not proof of safety.'
    : evaluation.source === 'backend_fallback'
    ? 'Degraded result from the backend — this check may be incomplete. Absence of a warning is not proof of safety.'
    : evaluation.source === 'unknown'
    ? 'Result source unknown — treat this check as UNASSESSED. Absence of a warning is not proof of safety.'
    : 'Degraded check — part of the evidence layer could not run, so absence of a warning is not proof of safety.';

  const hasUnassessed =
    unknownSeverityPairCount > 0 ||
    otherUnassessedCount > 0 ||
    unknownSeverityCardCount > 0 ||
    topicalCount > 0;
  const isAssessedClear = completeness.isAssessedClear && !isTrulyDegraded;

  const tone: HomeSummaryTone = isAssessedClear
    ? 'clear'
    : majorCount > 0
    ? 'major'
    : gradedCount > 0 || missingLabCount > 0
    ? 'caution'
    : 'unassessed';

  const headline = isAssessedClear
    ? 'No new conflicts found in this check'
    : gradedCount > 0
    ? `${gradedCount} graded ${plural(gradedCount, 'alert')} to review`
    : unknownSeverityCardCount > 0
    ? `${unknownSeverityCardCount} ${plural(
        unknownSeverityCardCount,
        'alert'
      )} with unknown severity — UNASSESSED`
    : hasUnassessed || isTrulyDegraded || completeness.isIncomplete
    ? 'No graded alerts shown — check incomplete (UNASSESSED)'
    : 'Check complete';

  const segments: string[] = [];
  if (majorCount > 0)
    segments.push(`${majorCount} important ${plural(majorCount, 'warning')}`);
  if (moderateCount > 0)
    segments.push(`${moderateCount} check-with-doctor`);
  if (minorCount > 0) segments.push(`${minorCount} minor`);
  if (unknownSeverityCardCount > 0 && gradedCount > 0)
    segments.push(
      `${unknownSeverityCardCount} unknown-severity ${plural(
        unknownSeverityCardCount,
        'alert'
      )} — UNASSESSED`
    );
  if (unknownSeverityPairCount > 0)
    segments.push(
      `${unknownSeverityPairCount} unknown-severity ${plural(
        unknownSeverityPairCount,
        'pair'
      )} UNASSESSED — need clinical judgment`
    );
  if (otherUnassessedCount > 0)
    segments.push(
      `${otherUnassessedCount} ${plural(
        otherUnassessedCount,
        'item'
      )} could not be checked (UNASSESSED)`
    );
  if (topicalCount > 0)
    segments.push(
      `${topicalCount} skin-applied ${plural(
        topicalCount,
        'item'
      )} UNASSESSED for tablet interactions`
    );
  if (missingLabCount > 0)
    segments.push(
      `lab values missing (${evaluation.missingLabsForCollapse.join(', ')})`
    );
  if (isAssessedClear)
    segments.push('live engine assessed this list — not a guarantee of safety');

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
