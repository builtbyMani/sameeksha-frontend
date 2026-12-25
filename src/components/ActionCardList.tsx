import React, { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Droplets,
  HelpCircle,
  X,
} from 'lucide-react-native';
import {
  getDisplayCards,
  getEvaluationCompleteness,
  getEvaluationSourceLabel,
  type NormalizedCard,
  type NormalizedEvaluation,
} from '../lib/apiAdapter';
import { buildHomeStatusSummary } from '../lib/homeSummary';
import type { TopicalNotice } from '../state/AppContext';
import { colors, fonts, radii, spacing } from '../theme/tokens';

interface CardProps {
  card: NormalizedCard;
}

function SeverityCard({ card }: CardProps) {
  const [open, setOpen] = useState(false);
  const isMajor = card.severity === 'major';
  const isMod = card.severity === 'moderate';
  const isUnknown = card.severity === 'unknown';

  const bg = isMajor
    ? colors.dangerBg
    : isMod || isUnknown
    ? colors.warningBg
    : colors.surfaceSubtle;
  const border = isMajor
    ? colors.dangerBorder
    : isMod || isUnknown
    ? colors.warningBorder
    : colors.border;
  const badgeColor = isMajor
    ? colors.dangerInk
    : isMod || isUnknown
    ? colors.warningInk
    : colors.inkSecondary;
  const badgeLabel = isMajor
    ? 'Important warning'
    : isMod
    ? 'Check with doctor'
    : isUnknown
    ? 'Severity unknown — could not check'
    : 'Minor — for awareness';
  const Icon = isMajor ? AlertCircle : isUnknown ? HelpCircle : AlertTriangle;

  return (
    <View
      accessibilityRole={isMajor || isUnknown ? 'alert' : undefined}
      accessibilityLabel={`${badgeLabel}: ${card.title}`}
      style={[
        styles.actionCard,
        { backgroundColor: bg, borderColor: border },
      ]}
    >
      <View style={styles.sevRow}>
        <Icon size={18} strokeWidth={2} color={badgeColor} />
        <Text style={[styles.sevLabel, { color: badgeColor }]}>{badgeLabel}</Text>
      </View>

      <Text style={styles.cardTitle}>{card.title}</Text>

      <Text style={styles.whyText}>{card.mechanism}</Text>

      <View style={styles.actionBox}>
        <Text style={styles.actionHeading}>What to do</Text>
        <Text style={styles.actionLine}>{card.action}</Text>
        {card.labToOrder ? (
          <Text style={styles.monitorLine}>
            <Text style={styles.monitorKey}>Suggested check: </Text>
            {card.labToOrder}
          </Text>
        ) : null}
      </View>

      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Hide' : 'Show'} doctor and pharmacist details for ${card.title}`}
        accessibilityState={{ expanded: open }}
        style={styles.provToggle}
        hitSlop={6}
      >
        {open ? (
          <ChevronDown size={16} strokeWidth={1.85} color={colors.inkSecondary} />
        ) : (
          <ChevronRight size={16} strokeWidth={1.85} color={colors.inkSecondary} />
        )}
        <Text style={styles.provToggleText}>
          {open ? 'Hide doctor details' : 'Doctor & pharmacist details'}
        </Text>
      </Pressable>

      {open ? (
        <View style={styles.provDrawer}>
          {card.salts.length > 0 ? (
            <View style={styles.saltRow}>
              {card.salts.map((s) => (
                <View key={s} style={styles.saltPill}>
                  <Text style={styles.saltPillText}>{s}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {card.provenance.length === 0 ? (
            <Text style={styles.provDetail}>No extra medical notes attached.</Text>
          ) : (
            card.provenance.map((p, idx) => (
              <View key={`${p.type}-${idx}`} style={styles.provItem}>
                <Text style={styles.provLabel}>{p.label}</Text>
                {p.detail ? <Text style={styles.provDetail}>{p.detail}</Text> : null}
                {p.omegaLegs && p.omegaLegs.length > 0
                  ? p.omegaLegs.map((leg) => (
                      <View key={leg.legId} style={styles.omegaRow}>
                        <Text style={styles.omegaTitle}>
                          {leg.omegaSignal
                            ? 'FAERS disproportionality signal'
                            : 'FAERS disproportionality non-signal'}{' '}
                          · {leg.eventPt}
                        </Text>
                        <Text style={styles.omegaMeta}>
                          {leg.legId}
                          {leg.omega != null ? ` · Ω ${leg.omega.toFixed(2)}` : ''}
                          {leg.omega025 != null ? ` · Ω025 ${leg.omega025.toFixed(2)}` : ''}
                          {leg.classProxyInvolved ? ' · class proxy involved' : ''}
                        </Text>
                        {leg.interpretation ? (
                          <Text style={styles.provDetail}>{leg.interpretation}</Text>
                        ) : null}
                        {leg.context ? (
                          <Text style={styles.provDetail}>{leg.context}</Text>
                        ) : null}
                        <Text style={styles.provDetail}>
                          Omega is a FAERS reporting-disproportionality measure only. A signal
                          is not proof of cause or risk, and a non-signal is not proof of
                          safety.
                        </Text>
                      </View>
                    ))
                  : null}
              </View>
            ))
          )}
        </View>
      ) : null}
    </View>
  );
}

interface Props {
  evaluation: NormalizedEvaluation;
  topicalNotices?: TopicalNotice[];
  onDismissTopical?: (brand: string) => void;
  showBaselineEmpty?: boolean;
  egfr?: number;
  /**
   * 'detailed' (default, Compare tab): every banner/card stacked.
   * 'summary' (Home): one calm status card; graded cards, UNASSESSED
   * items and topical notices live behind one expand toggle. Safety
   * states are summarised, never hidden or re-graded — unknown stays
   * UNASSESSED and only an assessed-clear check may look green.
   */
  presentation?: 'detailed' | 'summary';
}

function SummaryActionCardList({
  evaluation,
  topicalNotices,
  onDismissTopical,
  egfr,
}: {
  evaluation: NormalizedEvaluation;
  topicalNotices: TopicalNotice[];
  onDismissTopical?: (brand: string) => void;
  egfr: number;
}) {
  const summary = buildHomeStatusSummary(evaluation, topicalNotices.length);
  const cardsToShow = getDisplayCards(evaluation);
  const hasGroupedLabDrift = evaluation.groupedCards.some(
    (c) => c.syndrome === 'lab_drift'
  );
  const [open, setOpen] = useState(false);
  const autoExpandedSigRef = useRef('');

  // A newly added medicine (or lab drift) raising graded alerts is the
  // moment the details matter: expand once per new-alert signature.
  // Baseline/unknown-only results stay calmly collapsed, and a manual
  // collapse is never overridden for the same signature.
  useEffect(() => {
    if (!summary.hasNewGradedAlerts) {
      autoExpandedSigRef.current = '';
      return;
    }
    if (autoExpandedSigRef.current !== summary.newGradedSignature) {
      autoExpandedSigRef.current = summary.newGradedSignature;
      setOpen(true);
    }
  }, [summary.hasNewGradedAlerts, summary.newGradedSignature]);

  const toneStyle =
    summary.tone === 'clear'
      ? { bg: colors.pastelMint, border: colors.pastelMintBorder, ink: colors.safeInk, Icon: CheckCircle2 }
      : summary.tone === 'major'
      ? { bg: colors.dangerBg, border: colors.dangerBorder, ink: colors.dangerInk, Icon: AlertCircle }
      : summary.tone === 'caution'
      ? { bg: colors.warningBg, border: colors.warningBorder, ink: colors.warningInk, Icon: AlertTriangle }
      : { bg: colors.pastelSand, border: colors.unassessedBorder, ink: colors.unassessedInk, Icon: HelpCircle };
  const ToneIcon = toneStyle.Icon;
  const segmentLine = summary.segments.join(' • ');

  return (
    <View style={styles.list}>
      <View
        accessibilityRole={
          summary.tone === 'major' || summary.isTrulyDegraded
            ? 'alert'
            : 'summary'
        }
        accessibilityLabel={[
          summary.headline,
          segmentLine,
          summary.degradedLine ?? '',
        ]
          .filter(Boolean)
          .join('. ')}
        style={[
          styles.summaryCard,
          { backgroundColor: toneStyle.bg, borderColor: toneStyle.border },
        ]}
      >
        <View style={styles.safeHeader}>
          <ToneIcon size={22} strokeWidth={1.9} color={toneStyle.ink} />
          <Text style={[styles.summaryTitle, { color: toneStyle.ink }]}>
            {summary.headline}
          </Text>
        </View>
        {segmentLine ? (
          <Text style={styles.summarySegments}>{segmentLine}</Text>
        ) : null}
        {summary.isAssessedClear ? (
          <Text style={styles.safeBody}>
            Assessed at kidney reading {egfr} mL/min/1.73m². Always confirm any
            new medicine with your doctor or pharmacist.
          </Text>
        ) : null}
        {summary.degradedLine ? (
          <Text style={styles.summaryDegraded}>{summary.degradedLine}</Text>
        ) : null}

        {summary.detailCount > 0 ? (
          <Pressable
            onPress={() => setOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={`${
              open ? 'Hide' : 'Show'
            } result details: ${summary.detailCount} item${
              summary.detailCount === 1 ? '' : 's'
            }`}
            accessibilityState={{ expanded: open }}
            style={styles.summaryToggle}
            hitSlop={6}
          >
            {open ? (
              <ChevronDown size={17} strokeWidth={1.85} color={colors.inkSecondary} />
            ) : (
              <ChevronRight size={17} strokeWidth={1.85} color={colors.inkSecondary} />
            )}
            <Text style={styles.summaryToggleText}>
              {open
                ? 'Hide details'
                : `Show details (${summary.detailCount})`}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {open ? (
        <>
          {evaluation.missingLabsForCollapse.length > 0 ? (
            <View style={styles.detailBox}>
              <Text style={styles.detailHeading}>More lab details needed</Text>
              <Text style={styles.detailBody}>
                Missing: {evaluation.missingLabsForCollapse.join(', ')}. Please
                review with your doctor.
              </Text>
              {evaluation.labGateReasons.map((r) => (
                <Text key={r} style={styles.detailBody}>
                  {r}
                </Text>
              ))}
            </View>
          ) : null}

          {cardsToShow.map((card) => (
            <SeverityCard key={card.id} card={card} />
          ))}

          {evaluation.labAlerts.length > 1 && hasGroupedLabDrift ? (
            <View style={styles.subFindingsBox}>
              <Text style={styles.subFindingsHeading}>
                All {evaluation.labAlerts.length} things to review with your
                doctor
              </Text>
              {evaluation.labAlerts.map((la) => (
                <Text key={la.id} style={styles.subFindingLine}>
                  • {la.title}
                </Text>
              ))}
            </View>
          ) : null}

          {evaluation.unassessed.length > 0 ? (
            <View style={styles.detailBox}>
              <Text style={styles.detailHeading}>
                UNASSESSED — could not check
              </Text>
              {evaluation.unassessed.map((u, idx) => (
                <Text key={`${u.input}-${idx}`} style={styles.detailBody}>
                  • {u.input}
                  {u.detail ? ` — ${u.detail}` : ''}
                </Text>
              ))}
              <Text style={styles.detailBody}>
                Unknown is not safe: please ask your doctor or pharmacist
                before taking anything listed here.
              </Text>
            </View>
          ) : null}

          {topicalNotices.map((notice) => (
            <View key={notice.brand} style={styles.detailBox}>
              <View style={styles.topicalHeader}>
                <View style={styles.topicalTitleRow}>
                  <Droplets size={18} strokeWidth={1.85} color={colors.topicalInk} />
                  <Text style={styles.detailHeading}>
                    {notice.brand} — applied on skin
                  </Text>
                </View>
                {onDismissTopical ? (
                  <Pressable
                    onPress={() => onDismissTopical(notice.brand)}
                    hitSlop={12}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${notice.brand}`}
                    style={styles.dismissBtn}
                  >
                    <X size={18} strokeWidth={1.75} color={colors.topicalInk} />
                  </Pressable>
                ) : null}
              </View>
              <Text style={styles.detailBody}>
                UNASSESSED for tablet interactions: creams and gels are not
                swallowed like tablets, so they were not checked against
                regular medicines.
                {notice.note ? ` ${notice.note}` : ''}
                {notice.saltsText ? ` Salts: ${notice.saltsText}.` : ''}
              </Text>
            </View>
          ))}

          <View style={styles.sourceLine}>
            <Text style={styles.sourceText}>
              Source: {getEvaluationSourceLabel(evaluation)} · Status:{' '}
              {evaluation.status}
              {evaluation.evidenceStatus
                ? ` · Evidence: ${evaluation.evidenceStatus}`
                : ''}
            </Text>
            {evaluation.baselineSummary ? (
              <Text style={styles.sourceText}>{evaluation.baselineSummary}</Text>
            ) : null}
            {evaluation.disclaimer ? (
              <Text style={styles.sourceText}>{evaluation.disclaimer}</Text>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}

export function ActionCardList({
  evaluation,
  topicalNotices = [],
  onDismissTopical,
  showBaselineEmpty = true,
  egfr = 62,
  presentation = 'detailed',
}: Props) {
  if (presentation === 'summary') {
    return (
      <SummaryActionCardList
        evaluation={evaluation}
        topicalNotices={topicalNotices}
        onDismissTopical={onDismissTopical}
        egfr={egfr}
      />
    );
  }
  const cardsToShow = getDisplayCards(evaluation);
  const hasGroupedLabDrift = evaluation.groupedCards.some((c) => c.syndrome === 'lab_drift');
  const hasMissingLabs = evaluation.missingLabsForCollapse.length > 0;
  const hasUnassessed = evaluation.unassessed.length > 0;
  const isOffline = evaluation.source === 'offline_demo_fallback';
  // Shared fail-closed logic (also used by care-link + PDF): topical
  // notices block the green card even when the systemic check is complete.
  const completeness = getEvaluationCompleteness(evaluation, {
    topicalCount: topicalNotices.length,
  });
  const isIncomplete = completeness.isIncomplete;
  const isAssessedClear = completeness.isAssessedClear;
  const incompleteReasons =
    completeness.reasons.length > 0
      ? completeness.reasons
      : ['this check did not return an assessed-clear result'];

  return (
    <View style={styles.list}>
      {isIncomplete ? (
        <View style={styles.degradedBanner} accessibilityRole="alert">
          <View style={styles.bannerHead}>
            <AlertTriangle size={20} strokeWidth={1.85} color={colors.warningInk} />
            <Text style={styles.bannerTitle}>
              {isOffline
                ? 'Offline demo fallback — UNASSESSED'
                : evaluation.source === 'unknown'
                ? 'Unknown result source — UNASSESSED'
                : hasUnassessed
                ? 'Incomplete check — some items UNASSESSED'
                : 'Degraded result — check may be incomplete'}
            </Text>
          </View>
          <Text style={styles.bannerBody}>
            {evaluation.degradedWarning ||
              'Part of this check could not run, so absence of a warning here is not proof that a combination is safe.'}
          </Text>
          <Text style={styles.bannerMeta}>
            Source: {getEvaluationSourceLabel(evaluation)} · Status: {evaluation.status}
            {evaluation.evidenceStatus ? ` · Evidence: ${evaluation.evidenceStatus}` : ''}
          </Text>
          {evaluation.disclaimer ? (
            <Text style={styles.bannerBody}>{evaluation.disclaimer}</Text>
          ) : null}
        </View>
      ) : (
        <View style={styles.sourceLine}>
          <Text style={styles.sourceText}>
            Source: {getEvaluationSourceLabel(evaluation)} · Status: {evaluation.status}
          </Text>
          {evaluation.disclaimer ? (
            <Text style={styles.sourceText}>{evaluation.disclaimer}</Text>
          ) : null}
        </View>
      )}

      {hasMissingLabs ? (
        <View style={styles.infoWarnCard} accessibilityRole="alert">
          <AlertTriangle size={20} strokeWidth={1.85} color={colors.warningInk} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.infoWarnTitle}>More lab details needed</Text>
            <Text style={styles.infoWarnBody}>
              Missing: {evaluation.missingLabsForCollapse.join(', ')}. Please review with your doctor.
            </Text>
            {evaluation.labGateReasons.map((r) => (
              <Text key={r} style={styles.infoWarnBody}>
                {r}
              </Text>
            ))}
          </View>
        </View>
      ) : null}

      {topicalNotices.map((notice) => (
        <View key={notice.brand} style={styles.topicalCard}>
          <View style={styles.topicalHeader}>
            <View style={styles.topicalTitleRow}>
              <Droplets size={20} strokeWidth={1.85} color={colors.topicalInk} />
              <Text style={styles.topicalTitle}>{notice.brand} — applied on skin</Text>
            </View>
            {onDismissTopical ? (
              <Pressable
                onPress={() => onDismissTopical(notice.brand)}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${notice.brand}`}
                style={styles.dismissBtn}
              >
                <X size={18} strokeWidth={1.75} color={colors.topicalInk} />
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.topicalBody}>
            UNASSESSED for systemic interactions: creams and gels are not swallowed like
            tablets, so they are kept separate and were not checked against regular
            medicines. Ask your pharmacist if you are unsure about using it alongside
            regular medicines.
          </Text>
          {notice.note ? <Text style={styles.topicalBody}>{notice.note}</Text> : null}
          {notice.saltsText ? (
            <Text style={styles.topicalBody}>Salts: {notice.saltsText}</Text>
          ) : null}
          {notice.sourceLabel ? (
            <Text style={styles.topicalBody}>{notice.sourceLabel}</Text>
          ) : null}
        </View>
      ))}

      {cardsToShow.length === 0 && showBaselineEmpty ? (
        isAssessedClear ? (
          <View style={styles.safeCard} accessibilityRole="summary" accessibilityLabel="No new conflicts found in this assessed check. This is not a guarantee of safety.">
            <View style={styles.safeHeader}>
              <CheckCircle2 size={22} strokeWidth={2} color={colors.safeInk} />
              <Text style={styles.safeTitle}>No new conflicts found in this check</Text>
            </View>
            <Text style={styles.safeBody}>
              The live engine assessed this list at kidney reading {egfr} mL/min/1.73m² and
              returned no new alerts. This is not a guarantee of safety — always confirm
              any new medicine with your doctor or pharmacist.
            </Text>
            {evaluation.baselineSummary ? (
              <Text style={styles.safeBody}>{evaluation.baselineSummary}</Text>
            ) : null}
          </View>
        ) : (
          <View style={styles.incompleteCard} accessibilityRole="alert">
            <View style={styles.safeHeader}>
              <HelpCircle size={22} strokeWidth={1.85} color={colors.warningInk} />
              <Text style={styles.incompleteTitle}>
                {topicalNotices.length > 0 && !isIncomplete
                  ? 'No systemic conflicts shown — skin-applied items UNASSESSED'
                  : 'No conflicts shown — but this check is incomplete'}
              </Text>
            </View>
            <Text style={styles.safeBody}>
              Do not read this as &quot;all clear&quot;: {incompleteReasons.join('; ')}. Please
              ask your doctor or pharmacist before taking a new medicine.
            </Text>
            {evaluation.baselineSummary ? (
              <Text style={styles.safeBody}>{evaluation.baselineSummary}</Text>
            ) : null}
          </View>
        )
      ) : (
        cardsToShow.map((card) => <SeverityCard key={card.id} card={card} />)
      )}

      {evaluation.labAlerts.length > 1 && hasGroupedLabDrift ? (
        <View style={styles.subFindingsBox}>
          <Text style={styles.subFindingsHeading}>
            All {evaluation.labAlerts.length} things to review with your doctor
          </Text>
          {evaluation.labAlerts.map((la) => (
            <Text key={la.id} style={styles.subFindingLine}>
              • {la.title}
            </Text>
          ))}
        </View>
      ) : null}

      {evaluation.unassessed.map((u, idx) => (
        <View key={`${u.input}-${idx}`} style={styles.unassessedCard} accessibilityRole="alert">
          <View style={styles.unassessedHead}>
            <HelpCircle size={20} strokeWidth={1.85} color={colors.unassessedInk} />
            <Text style={styles.unassessedTitle}>UNASSESSED — could not check {u.input}</Text>
          </View>
          {u.banner ? <Text style={styles.unassessedBody}>{u.banner}</Text> : null}
          <Text style={styles.unassessedBody}>
            {u.detail ||
              'We do not have enough information on this medicine yet. Please ask your doctor or pharmacist before taking it.'}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.md,
  },
  summaryCard: {
    borderWidth: 1,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  summaryTitle: {
    flex: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 19,
    lineHeight: 25,
  },
  summarySegments: {
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 21,
    color: colors.ink,
  },
  summaryDegraded: {
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 21,
    color: colors.ink,
  },
  summaryToggle: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  summaryToggleText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.inkSecondary,
  },
  detailBox: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.panel,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  detailHeading: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
    flexShrink: 1,
  },
  detailBody: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 21,
    color: colors.inkSecondary,
  },
  degradedBanner: {
    backgroundColor: colors.warningBg,
    borderWidth: 1.5,
    borderColor: colors.warningBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  bannerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  bannerTitle: {
    flex: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    lineHeight: 24,
    color: colors.warningInk,
  },
  bannerBody: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  bannerMeta: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkSecondary,
  },
  sourceLine: {
    gap: 2,
    paddingHorizontal: spacing.xs,
  },
  sourceText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkSecondary,
  },
  incompleteCard: {
    backgroundColor: colors.warningBg,
    borderWidth: 1.5,
    borderColor: colors.warningBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  incompleteTitle: {
    flex: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 19,
    lineHeight: 25,
    color: colors.warningInk,
  },
  actionCard: {
    borderWidth: 1,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.md,
  },
  sevRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  sevLabel: {
    fontFamily: fonts.bold,
    fontSize: 13,
    letterSpacing: 0.2,
  },
  cardTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 20,
    lineHeight: 26,
    color: colors.ink,
  },
  whyText: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 23,
    color: colors.inkSecondary,
  },
  actionBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.control,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  actionHeading: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.ink,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  actionLine: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  monitorLine: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 21,
    color: colors.inkSecondary,
    marginTop: 4,
  },
  monitorKey: {
    fontFamily: fonts.semibold,
    color: colors.ink,
  },
  provToggle: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  provToggleText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.inkSecondary,
  },
  provDrawer: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(17, 24, 39, 0.1)',
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  saltRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  saltPill: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  saltPillText: {
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    color: colors.inkSecondary,
  },
  provItem: {
    gap: 4,
  },
  provLabel: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.ink,
  },
  provDetail: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkSecondary,
  },
  omegaRow: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    marginTop: 4,
    gap: 2,
  },
  omegaTitle: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.ink,
  },
  omegaMeta: {
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    color: colors.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  infoWarnCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.warningBg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
  },
  infoWarnTitle: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.warningInk,
  },
  infoWarnBody: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  topicalCard: {
    backgroundColor: colors.pastelBlue,
    borderWidth: 1,
    borderColor: colors.pastelBlueBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  topicalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  topicalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  topicalTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.topicalInk,
    flexShrink: 1,
  },
  dismissBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topicalBody: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  safeCard: {
    backgroundColor: colors.pastelMint,
    borderWidth: 1,
    borderColor: colors.pastelMintBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  safeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  safeTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 20,
    color: colors.safeInk,
    flexShrink: 1,
  },
  safeBody: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 23,
    color: colors.ink,
  },
  subFindingsBox: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.panel,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  subFindingsHeading: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.ink,
  },
  subFindingLine: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 21,
    color: colors.inkSecondary,
  },
  unassessedCard: {
    backgroundColor: colors.pastelSand,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.unassessedBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  unassessedHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  unassessedTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.ink,
    flexShrink: 1,
  },
  unassessedBody: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.inkSecondary,
  },
});
