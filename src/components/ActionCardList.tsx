import React, { useState } from 'react';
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
import { DEFAULT_BASELINE_NOTES } from '../data/ramesh';
import {
  getDisplayCards,
  type NormalizedCard,
  type NormalizedEvaluation,
} from '../lib/apiAdapter';
import type { TopicalNotice } from '../state/AppContext';
import { colors, fonts, layout, radii, spacing } from '../theme/tokens';

interface CardProps {
  card: NormalizedCard;
}

function SeverityCard({ card }: CardProps) {
  const [open, setOpen] = useState(false);
  const isMajor = card.severity === 'major';
  const isMod = card.severity === 'moderate';

  const bg = isMajor
    ? colors.dangerBg
    : isMod
    ? colors.warningBg
    : colors.surfaceSubtle;
  const border = isMajor
    ? colors.dangerBorder
    : isMod
    ? colors.warningBorder
    : colors.border;
  const badgeColor = isMajor
    ? colors.dangerInk
    : isMod
    ? colors.warningInk
    : colors.inkSecondary;
  const badgeLabel = isMajor
    ? 'Important warning'
    : isMod
    ? 'Check with doctor'
    : 'Good to know';
  const Icon = isMajor ? AlertCircle : AlertTriangle;

  return (
    <View
      accessibilityRole={isMajor ? 'alert' : undefined}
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
                          {leg.omegaSignal ? 'Safety report signal' : 'No strong signal'} · {leg.eventPt}
                        </Text>
                        <Text style={styles.omegaMeta}>
                          {leg.legId}
                          {leg.omega != null ? ` · Ω ${leg.omega.toFixed(2)}` : ''}
                          {leg.omega025 != null ? ` · Ω025 ${leg.omega025.toFixed(2)}` : ''}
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
}

export function ActionCardList({
  evaluation,
  topicalNotices = [],
  onDismissTopical,
  showBaselineEmpty = true,
  egfr = 62,
}: Props) {
  const [notesOpen, setNotesOpen] = useState(false);

  const cardsToShow = getDisplayCards(evaluation);
  const hasGroupedLabDrift = evaluation.groupedCards.some((c) => c.syndrome === 'lab_drift');
  const hasMissingLabs = evaluation.missingLabsForCollapse.length > 0;
  const isOfflineOrDegraded = evaluation.degraded || evaluation.source !== 'backend_engine';
  const realUnassessed = evaluation.unassessed.filter(
    (u) => u.type !== 'offline_fallback' && u.type !== 'topical_not_systemic'
  );
  const hasUnassessedMedicines = realUnassessed.length > 0;
  const topicalUnassessed = evaluation.unassessed.filter((u) => u.type === 'topical_not_systemic');
  const showLimitedBanner = isOfflineOrDegraded;
  const visibleUnassessed = evaluation.unassessed.filter(
    (u) => u.type !== 'offline_fallback' && u.type !== 'topical_not_systemic'
  );

  return (
    <View style={styles.list}>
      {showLimitedBanner ? (
        <View style={styles.infoWarnCard} accessibilityRole="alert">
          <AlertTriangle size={20} strokeWidth={1.85} color={colors.warningInk} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.infoWarnTitle}>Limited offline check</Text>
            <Text style={styles.infoWarnBody}>
              We couldn&apos;t reach the full medicine checker right now, so only basic safety
              checks are shown. Please reconnect or ask your pharmacist to confirm.
            </Text>
          </View>
        </View>
      ) : null}

      {hasMissingLabs ? (
        <View style={styles.infoWarnCard} accessibilityRole="alert">
          <AlertTriangle size={20} strokeWidth={1.85} color={colors.warningInk} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.infoWarnTitle}>More lab details needed</Text>
            <Text style={styles.infoWarnBody}>
              Missing: {evaluation.missingLabsForCollapse.join(', ')}. Please review with your doctor.
            </Text>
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
            Creams and gels are not swallowed like tablets, so they are kept separate. Ask your
            pharmacist if you are unsure about using it alongside regular medicines.
          </Text>
        </View>
      ))}

      {cardsToShow.length === 0 && showBaselineEmpty ? (
        hasMissingLabs ? null : hasUnassessedMedicines || isOfflineOrDegraded ? (
          <View style={styles.limitedEmptyCard}>
            <View style={styles.safeHeader}>
              <AlertTriangle size={21} strokeWidth={2} color={colors.warningInk} />
              <Text style={styles.limitedEmptyTitle}>
                {hasUnassessedMedicines
                  ? 'Ask a pharmacist about checked medicines'
                  : 'Basic offline check complete'}
              </Text>
            </View>
            <Text style={styles.safeBody}>
              {hasUnassessedMedicines
                ? 'One or more medicines could not be checked automatically. Please show them to your doctor or pharmacist before taking them.'
                : `No basic conflicts stood out at kidney reading ${egfr}, but the full database could not be checked offline. Always confirm with your doctor or pharmacist.`}
            </Text>
          </View>
        ) : (
          <View style={styles.safeCard}>
            <View style={styles.safeHeader}>
              <CheckCircle2 size={22} strokeWidth={2} color={colors.safeInk} />
              <Text style={styles.safeTitle}>No new conflicts found</Text>
            </View>
            <Text style={styles.safeBody}>
              Your regular medicines look steady at kidney reading {egfr}. Always confirm any new
              medicine with your doctor or pharmacist.
            </Text>

            <Pressable
              onPress={() => setNotesOpen((v) => !v)}
              accessibilityRole="button"
              style={styles.notesToggle}
            >
              {notesOpen ? (
                <ChevronDown size={16} strokeWidth={1.85} color={colors.safeInk} />
              ) : (
                <ChevronRight size={16} strokeWidth={1.85} color={colors.safeInk} />
              )}
              <Text style={styles.notesToggleText}>
                {notesOpen ? 'Hide routine reminders' : `View ${DEFAULT_BASELINE_NOTES.length} routine reminders`}
              </Text>
            </Pressable>

            {notesOpen ? (
              <View style={styles.notesList}>
                {DEFAULT_BASELINE_NOTES.map((n) => (
                  <Text key={n} style={styles.noteLine}>
                    • {n}
                  </Text>
                ))}
              </View>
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

      {topicalUnassessed.map((t, idx) => (
        <View key={`topical-u-${t.input}-${idx}`} style={styles.topicalCard}>
          <View style={styles.topicalHeader}>
            <View style={styles.topicalTitleRow}>
              <Droplets size={20} strokeWidth={1.85} color={colors.topicalInk} />
              <Text style={styles.topicalTitle}>{t.input} — applied on skin</Text>
            </View>
          </View>
          <Text style={styles.topicalBody}>
            Creams and gels are not swallowed like tablets, so they are kept separate. Ask your
            pharmacist if you are unsure about using it alongside regular medicines.
          </Text>
        </View>
      ))}

      {visibleUnassessed.map((u, idx) => (
        <View key={`${u.input}-${idx}`} style={styles.unassessedCard}>
          <View style={styles.unassessedHead}>
            <HelpCircle size={20} strokeWidth={1.85} color={colors.unassessedInk} />
            <Text style={styles.unassessedTitle}>Could not check {u.input}</Text>
          </View>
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
  limitedEmptyCard: {
    backgroundColor: colors.warningBg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  limitedEmptyTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 19,
    color: colors.warningInk,
    flexShrink: 1,
  },
  safeBody: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 23,
    color: colors.ink,
  },
  notesToggle: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  notesToggleText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.safeInk,
  },
  notesList: {
    gap: spacing.xs,
    paddingLeft: spacing.xs,
  },
  noteLine: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 21,
    color: colors.inkSecondary,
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
