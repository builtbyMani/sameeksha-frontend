import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown, ChevronRight, Droplets, X } from 'lucide-react-native';
import type { NormalizedEvaluation } from '../lib/apiAdapter';
import { buildPatientView, type PatientState } from '../lib/patientView';
import type { TopicalNotice } from '../state/AppContext';
import { colors, fonts, radii, spacing } from '../theme/tokens';

/**
 * Patient-simple result: ONE calm card in exactly one of four states
 * (🔴 dangerous / 🟡 check with doctor / ⚪ could not check /
 * 🟢 no problem found in the pairs we could check), one plain-language
 * line, and — when a graded alert also has unchecked combinations —
 * one plain gaps line. No technical words, no counts up here.
 *
 * Everything technical (pair names, severity per pair, source /
 * provenance, unknown + coverage counts, mechanism, clinician action,
 * lab check, disclaimer) lives behind "Doctor & pharmacist details".
 */
const STATE_STYLE: Record<
  PatientState,
  { bg: string; border: string; ink: string; accent: string }
> = {
  dangerous: {
    bg: colors.dangerBg,
    border: colors.dangerBorder,
    ink: colors.dangerInk,
    accent: colors.dangerAccent,
  },
  check: {
    bg: colors.warningBg,
    border: colors.warningBorder,
    ink: colors.warningInk,
    accent: colors.warningAccent,
  },
  could_not_check: {
    bg: colors.pastelSand,
    border: colors.unassessedBorder,
    ink: colors.unassessedInk,
    accent: colors.unassessedBorder,
  },
  no_problem: {
    bg: colors.pastelMint,
    border: colors.pastelMintBorder,
    ink: colors.safeInk,
    accent: colors.safeInk,
  },
};

interface Props {
  evaluation: NormalizedEvaluation;
  topicalNotices?: TopicalNotice[];
  onDismissTopical?: (brand: string) => void;
  showBaselineEmpty?: boolean;
  egfr?: number;
  /** Kept for call-site compatibility; both presentations are the same
   * patient-simple card now (Home summary and Compare detailed). */
  presentation?: 'detailed' | 'summary';
}

export function ActionCardList({
  evaluation,
  topicalNotices = [],
  onDismissTopical,
}: Props) {
  const [open, setOpen] = useState(false);
  const view = buildPatientView(evaluation, {
    topicalCount: topicalNotices.length,
  });
  const tone = STATE_STYLE[view.state];
  const doctor = view.doctor;
  const hasDoctorDetail =
    doctor.pairs.length > 0 ||
    doctor.cardRows.length > 0 ||
    doctor.unassessed.length > 0 ||
    topicalNotices.length > 0 ||
    doctor.missingLabs.length > 0;

  return (
    <View style={styles.list}>
      <View
        accessibilityRole={
          view.state === 'dangerous' || view.state === 'could_not_check'
            ? 'alert'
            : 'summary'
        }
        accessibilityLabel={[view.headline, view.patientLine, view.gapsLine ?? '']
          .filter(Boolean)
          .join('. ')}
        style={[
          styles.patientCard,
          { backgroundColor: tone.bg, borderColor: tone.border },
        ]}
      >
        <View style={[styles.accentBar, { backgroundColor: tone.accent }]} />
        <View style={styles.patientBody}>
          <View style={styles.headlineRow}>
            <View style={styles.emojiCircle}>
              <Text style={styles.emoji}>{view.emoji}</Text>
            </View>
            <Text style={[styles.headline, { color: tone.ink }]}>
              {view.headline}
            </Text>
          </View>
          <Text style={styles.patientLine}>{view.patientLine}</Text>
          {view.gapsLine ? (
            <Text style={styles.gapsLine}>{view.gapsLine}</Text>
          ) : null}

          <Pressable
            onPress={() => setOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={`${
              open ? 'Hide' : 'Show'
            } doctor and pharmacist details`}
            accessibilityState={{ expanded: open }}
            style={styles.doctorToggle}
            hitSlop={6}
          >
            <Text style={styles.doctorToggleText}>
              Doctor &amp; pharmacist details
            </Text>
            {open ? (
              <ChevronDown size={19} strokeWidth={2} color={colors.ink} />
            ) : (
              <ChevronRight size={19} strokeWidth={2} color={colors.ink} />
            )}
          </Pressable>
        </View>
      </View>

      {open ? (
        <View style={styles.doctorDrawer}>
          <Text style={styles.doctorHeading}>Doctor &amp; pharmacist details</Text>

          <Text style={styles.doctorMeta}>
            Alerts: {doctor.counts.major} major · {doctor.counts.moderate}{' '}
            moderate · {doctor.counts.minor} minor
            {doctor.counts.unknownCards > 0
              ? ` · ${doctor.counts.unknownCards} unknown-severity card(s)`
              : ''}
            {doctor.counts.unknownSeverityPairs > 0
              ? ` · ${doctor.counts.unknownSeverityPairs} unknown-severity pair(s) UNASSESSED`
              : ''}
            {doctor.counts.coverageGapPairs > 0
              ? ` · ${doctor.counts.coverageGapPairs} pair coverage gap(s) UNASSESSED`
              : ''}
            {doctor.counts.otherUnassessed > 0
              ? ` · ${doctor.counts.otherUnassessed} other UNASSESSED item(s)`
              : ''}
          </Text>

          {doctor.pairs.length > 0 ? (
            <View style={styles.doctorSection}>
              <Text style={styles.doctorSectionTitle}>Pairs checked</Text>
              {doctor.pairs.map((pair, idx) => (
                <View key={`${pair.pairLabel}-${idx}`} style={styles.pairRow}>
                  <View style={styles.pairTop}>
                    <Text style={styles.pairLabel}>{pair.pairLabel}</Text>
                    <Text
                      style={[
                        styles.severityPill,
                        pair.severity === 'major' && styles.severityMajor,
                        pair.severity === 'moderate' && styles.severityModerate,
                      ]}
                    >
                      {pair.severity}
                    </Text>
                  </View>
                  {pair.mechanism ? (
                    <Text style={styles.doctorBody}>{pair.mechanism}</Text>
                  ) : null}
                  {pair.overlayCaveat ? (
                    <Text style={styles.doctorBody}>
                      Caveat: {pair.overlayCaveat}
                    </Text>
                  ) : null}
                  {pair.action ? (
                    <Text style={styles.doctorBody}>
                      Clinician to consider: {pair.action}
                    </Text>
                  ) : null}
                  {pair.overlayBadge || pair.overlayEvidenceStrength ? (
                    <Text style={styles.doctorMeta}>
                      {[
                        pair.overlayBadge,
                        pair.overlayEvidenceStrength
                          ? `evidence: ${pair.overlayEvidenceStrength}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  ) : null}
                  {pair.source ? (
                    <Text style={styles.doctorMeta}>Source: {pair.source}</Text>
                  ) : null}
                  {(pair.overlaySources ?? []).map((s, sIdx) => (
                    <Text key={`${s}-${sIdx}`} style={styles.doctorMeta}>
                      Overlay source: {s}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          ) : null}

          {doctor.cardRows.length > 0 ? (
            <View style={styles.doctorSection}>
              <Text style={styles.doctorSectionTitle}>Findings</Text>
              {doctor.cardRows.map((card, idx) => (
                <View key={`${card.title}-${idx}`} style={styles.pairRow}>
                  <View style={styles.pairTop}>
                    <Text style={styles.pairLabel}>{card.title}</Text>
                    <Text
                      style={[
                        styles.severityPill,
                        card.severity === 'major' && styles.severityMajor,
                        card.severity === 'moderate' && styles.severityModerate,
                      ]}
                    >
                      {card.severity}
                    </Text>
                  </View>
                  {card.mechanism ? (
                    <Text style={styles.doctorBody}>{card.mechanism}</Text>
                  ) : null}
                  <Text style={styles.doctorBody}>
                    Clinician to consider: {card.action}
                  </Text>
                  {card.labToOrder ? (
                    <Text style={styles.doctorBody}>
                      Suggested lab check: {card.labToOrder}
                    </Text>
                  ) : null}
                  {card.salts.length > 0 ? (
                    <Text style={styles.doctorMeta}>
                      Salts: {card.salts.join(', ')}
                    </Text>
                  ) : null}
                  {card.provenance.map((p, pIdx) => (
                    <View key={`${p.type}-${pIdx}`}>
                      <Text style={styles.doctorMeta}>
                        {p.label}
                        {p.level ? ` · level ${p.level}` : ''}
                      </Text>
                      {p.detail ? (
                        <Text style={styles.doctorBody}>{p.detail}</Text>
                      ) : null}
                      {p.omegaLegs?.map((leg) => (
                        <Text key={leg.legId} style={styles.doctorMeta}>
                          {leg.omegaSignal
                            ? 'FAERS disproportionality signal'
                            : 'FAERS disproportionality non-signal'}{' '}
                          · {leg.eventPt} · {leg.legId}
                          {leg.omega != null ? ` · Ω ${leg.omega.toFixed(2)}` : ''}
                          {leg.omega025 != null
                            ? ` · Ω025 ${leg.omega025.toFixed(2)}`
                            : ''}
                          {leg.classProxyInvolved ? ' · class proxy involved' : ''}
                          {leg.interpretation ? ` — ${leg.interpretation}` : ''}
                          {leg.context ? ` ${leg.context}` : ''} Omega is a FAERS
                          reporting-disproportionality measure only; a signal is
                          not proof of cause or risk, and a non-signal is not
                          proof of safety.
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              ))}
            </View>
          ) : null}

          {doctor.unassessed.length > 0 ? (
            <View style={styles.doctorSection}>
              <Text style={styles.doctorSectionTitle}>
                Could not check (UNASSESSED)
              </Text>
              {doctor.unassessed.map((u, idx) => (
                <Text key={`${u.input}-${idx}`} style={styles.doctorBody}>
                  • {u.input}
                  {u.detail ? ` — ${u.detail}` : ''}
                  {u.banner ? ` (${u.banner})` : ''}
                </Text>
              ))}
              <Text style={styles.doctorBody}>
                Unknown is never treated as safe: clinical judgment required
                before use.
              </Text>
            </View>
          ) : null}

          {doctor.missingLabs.length > 0 ? (
            <View style={styles.doctorSection}>
              <Text style={styles.doctorSectionTitle}>More lab details needed</Text>
              <Text style={styles.doctorBody}>
                Missing: {doctor.missingLabs.join(', ')}. Please review with
                the doctor.
              </Text>
              {doctor.labGateReasons.map((r) => (
                <Text key={r} style={styles.doctorBody}>
                  {r}
                </Text>
              ))}
            </View>
          ) : null}

          {topicalNotices.map((notice) => (
            <View key={notice.brand} style={styles.topicalRow}>
              <Droplets size={17} strokeWidth={1.85} color={colors.topicalInk} />
              <Text style={[styles.doctorBody, styles.topicalText]}>
                {notice.brand} — applied on skin. UNASSESSED for tablet
                interactions: creams and gels are not swallowed like tablets,
                so they were not checked against regular medicines.
                {notice.note ? ` ${notice.note}` : ''}
                {notice.saltsText ? ` Salts: ${notice.saltsText}.` : ''}
                {notice.sourceLabel ? ` ${notice.sourceLabel}` : ''}
              </Text>
              {onDismissTopical ? (
                <Pressable
                  onPress={() => onDismissTopical(notice.brand)}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${notice.brand}`}
                  style={styles.dismissBtn}
                >
                  <X size={17} strokeWidth={1.75} color={colors.topicalInk} />
                </Pressable>
              ) : null}
            </View>
          ))}

          {!hasDoctorDetail ? (
            <Text style={styles.doctorBody}>
              No alert cards or unchecked items were returned for this check.
            </Text>
          ) : null}

          {doctor.degradedWarning ? (
            <Text style={styles.doctorBody}>{doctor.degradedWarning}</Text>
          ) : null}
          {doctor.completenessReasons.length > 0 ? (
            <Text style={styles.doctorMeta}>
              Completeness: {doctor.completenessReasons.join('; ')}
            </Text>
          ) : null}
          <Text style={styles.doctorMeta}>
            Source: {doctor.sourceLabel} · Status: {doctor.status}
            {doctor.evidenceStatus ? ` · Evidence: ${doctor.evidenceStatus}` : ''}
          </Text>
          {doctor.baselineSummary ? (
            <Text style={styles.doctorMeta}>{doctor.baselineSummary}</Text>
          ) : null}
          {doctor.disclaimer ? (
            <Text style={styles.doctorMeta}>{doctor.disclaimer}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  patientCard: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: radii.card,
    overflow: 'hidden',
  },
  accentBar: { width: 6 },
  patientBody: {
    flex: 1,
    padding: spacing.xl,
    gap: spacing.md,
  },
  headlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  emojiCircle: {
    width: 52,
    height: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emoji: { fontSize: 26, lineHeight: 32 },
  headline: {
    flex: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 25,
    lineHeight: 31,
  },
  patientLine: {
    fontFamily: fonts.medium,
    fontSize: 18,
    lineHeight: 27,
    color: colors.ink,
  },
  gapsLine: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    lineHeight: 24,
    color: colors.inkSecondary,
  },
  doctorToggle: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
  },
  doctorToggleText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.ink,
  },
  doctorDrawer: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.md,
  },
  doctorHeading: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.ink,
  },
  doctorSection: { gap: spacing.sm },
  doctorSectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 13,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.inkSecondary,
  },
  pairRow: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.control,
    padding: spacing.lg,
    gap: 4,
  },
  pairTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  pairLabel: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink,
  },
  severityPill: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.inkSecondary,
    textTransform: 'uppercase',
  },
  severityMajor: { color: colors.dangerInk },
  severityModerate: { color: colors.warningInk },
  doctorBody: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 21,
    color: colors.inkSecondary,
  },
  doctorMeta: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkSecondary,
  },
  topicalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  topicalText: { flex: 1 },
  dismissBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
