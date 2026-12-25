import React, { useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Droplets,
  FileText,
  HelpCircle,
  Phone,
  X,
} from 'lucide-react-native';
import { RAMESH_BASELINE_MEDS, RAMESH_PATIENT } from '../../src/data/ramesh';
import {
  getActiveEscalationCount,
  getCareLinkAlertState,
} from '../../src/lib/apiAdapter';
import { exportReconciliationPdf } from '../../src/lib/pdfExport';
import { useAppState } from '../../src/state/AppContext';
import { LabDriftCard } from '../../src/components/LabDriftCard';
import { TrajectoryChart } from '../../src/components/TrajectoryChart';
import { colors, fonts, layout, radii, spacing } from '../../src/theme/tokens';

export default function MedicinesScreen() {
  const {
    addedStrips,
    topicalNotices,
    clearTopicalNotice,
    egfr,
    potassium,
    setEgfr,
    evaluation,
    evalLoading,
    evalError,
  } = useAppState();

  const [trendOpen, setTrendOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  const [exportStatus, setExportStatus] = useState<{
    kind: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  const { hasNewDrugConflict, hasLabDriftAlert } = getCareLinkAlertState(evaluation);
  const activeEscalations = getActiveEscalationCount(evaluation);
  const unassessedAdded = evaluation.unassessed.filter((u) =>
    addedStrips.some((s) => s.toLowerCase() === u.input.toLowerCase())
  );
  const newStripLabel = addedStrips.join(', ') || 'this new medicine';

  const handleCallDoctor = () => {
    Alert.alert(
      'Call your doctor or pharmacist',
      'Please show this medicine list to your doctor or pharmacist before making any changes.',
      [{ text: 'Okay', style: 'default' }]
    );
  };

  const doExportPdf = async (stale: boolean) => {
    // Ref guard: state alone lets a same-tick double-tap through.
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    setExportStatus(null);
    try {
      const outcome = await exportReconciliationPdf({
        addedStrips,
        topicalNotices,
        egfr,
        potassium,
        evaluation,
        stale,
      });
      // Only the share path proves a PDF exists. The print dialog resolving
      // (Android: on display) does not prove the user saved anything, and a
      // cancelled dialog is a neutral choice, not an error.
      setExportStatus(
        outcome.kind === 'shared'
          ? { kind: 'success', message: 'Summary PDF ready.' }
          : outcome.kind === 'print_cancelled'
          ? {
              kind: 'info',
              message:
                'Print cancelled — no PDF was saved. Tap “Save summary as PDF” to try again.',
            }
          : {
              kind: 'info',
              message:
                'Print dialog opened — choose “Save as PDF” there to finish saving. If you close it without saving, no PDF is saved yet.',
            }
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not save the summary PDF. Please try again.';
      // Inline banner (Alert alone is easy to miss / no-op on some surfaces).
      setExportStatus({ kind: 'error', message });
      Alert.alert('Could not save summary PDF', message);
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  const handleExportPdf = () => {
    if (exportingRef.current) return;
    if (evalLoading) {
      Alert.alert(
        'Check still running',
        'Wait for the current medicine check to finish so the summary matches the list on screen.',
        [{ text: 'Okay', style: 'default' }]
      );
      return;
    }
    if (evalError) {
      Alert.alert(
        'Last check failed',
        'The findings may be stale or offline. Export anyway with a STALE/OFFLINE stamp?',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Export stamped', onPress: () => void doExportPdf(true) },
        ]
      );
      return;
    }
    void doExportPdf(false);
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.heroBlock}>
        <Text style={styles.heading}>{RAMESH_PATIENT.displayName}</Text>
        <Text style={styles.subtitle}>
          {RAMESH_PATIENT.ageLabel} · {RAMESH_BASELINE_MEDS.length} daily medicines
        </Text>
      </View>

      <View style={styles.pastelGrid}>
        {RAMESH_BASELINE_MEDS.map((med) => (
          <View
            key={med.brand}
            style={[
              styles.pastelCard,
              {
                backgroundColor: med.cardBg,
                borderColor: med.cardBorder,
              },
            ]}
          >
            <Text style={[styles.medTag, { color: med.accentInk }]}>
              {med.careLabel}
            </Text>
            <Text style={styles.medBrand}>{med.brand}</Text>
            <Text style={styles.medComp}>{med.composition}</Text>
          </View>
        ))}
      </View>

      {hasNewDrugConflict ? (
        <View style={styles.alertCard} accessibilityRole="alert">
          <View style={styles.alertHead}>
            <AlertCircle size={22} strokeWidth={2} color={colors.dangerInk} />
            <Text style={styles.alertTitle}>Please pause before taking {newStripLabel}</Text>
          </View>
          <Text style={styles.alertBody}>
            This may not mix well with {RAMESH_PATIENT.displayName}&apos;s regular medicines.
            Do not stop or change regular tablets on your own — show this screen to your doctor or
            pharmacist first.
          </Text>
          <Pressable
            onPress={handleCallDoctor}
            accessibilityRole="button"
            style={styles.callBtn}
          >
            <Phone size={18} strokeWidth={1.9} color={colors.surface} />
            <Text style={styles.callBtnText}>Call doctor or pharmacist</Text>
          </Pressable>
        </View>
      ) : null}

      {hasLabDriftAlert ? (
        <View style={styles.warnCard} accessibilityRole="alert">
          <View style={styles.alertHead}>
            <AlertTriangle size={22} strokeWidth={2} color={colors.warningInk} />
            <Text style={styles.warnTitle}>
              {egfr < 45 ? 'Kidney test needs a doctor check' : 'Lab results need review'}
            </Text>
          </View>
          <Text style={styles.alertBody}>
            {egfr < 45
              ? `The kidney reading (${egfr}) is lower than usual. Do not stop regular medicines on your own — please review this with your doctor or pharmacist.`
              : 'Recent lab results are flagged for review. Please check them with your doctor or pharmacist alongside regular medicines.'}
          </Text>
        </View>
      ) : null}

      {unassessedAdded.length > 0 ? (
        <View style={styles.unassessedCard} accessibilityRole="alert">
          <View style={styles.alertHead}>
            <HelpCircle size={22} strokeWidth={1.85} color={colors.unassessedInk} />
            <Text style={styles.unassessedTitle}>
              Ask about {unassessedAdded.map((u) => u.input).join(', ')}
            </Text>
          </View>
          <Text style={styles.alertBody}>
            We do not have enough information on this medicine. Show the strip to your doctor or
            pharmacist before taking it.
          </Text>
        </View>
      ) : null}

      {topicalNotices.map((notice) => (
        <View key={notice.brand} style={styles.topicalCard}>
          <View style={styles.topicalHeader}>
            <View style={styles.topicalTitleRow}>
              <Droplets size={20} strokeWidth={1.85} color={colors.topicalInk} />
              <Text style={styles.topicalTitle}>{notice.brand} — skin cream/gel</Text>
            </View>
            <Pressable
              onPress={() => clearTopicalNotice(notice.brand)}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${notice.brand}`}
              style={styles.dismissBtn}
            >
              <X size={18} strokeWidth={1.75} color={colors.topicalInk} />
            </Pressable>
          </View>
          <Text style={styles.alertBody}>
            Used on the skin rather than swallowed. Check with your pharmacist if you have
            questions about using it with regular medicines.
          </Text>
        </View>
      ))}

      <LabDriftCard egfr={egfr} onChangeEgfr={setEgfr} />

      <Pressable
        onPress={() => setTrendOpen((v) => !v)}
        accessibilityRole="button"
        style={styles.trendToggle}
      >
        {trendOpen ? (
          <ChevronDown size={18} strokeWidth={1.85} color={colors.ink} />
        ) : (
          <ChevronRight size={18} strokeWidth={1.85} color={colors.ink} />
        )}
        <Text style={styles.trendToggleText}>
          {trendOpen ? 'Hide kidney trend chart' : 'View kidney trend chart'}
        </Text>
      </Pressable>

      {trendOpen ? (
        <TrajectoryChart egfr={egfr} activeEscalations={activeEscalations} />
      ) : null}

      <Pressable
        onPress={handleExportPdf}
        disabled={exporting}
        accessibilityRole="button"
        accessibilityLabel={
          exporting
            ? 'Creating PDF summary'
            : evalLoading
            ? 'Save summary as PDF, wait for the current check to finish'
            : 'Save summary as PDF'
        }
        accessibilityState={{ disabled: exporting, busy: exporting }}
        style={styles.pdfBtn}
      >
        <FileText size={19} strokeWidth={1.85} color={colors.ink} />
        <Text style={styles.pdfBtnText}>
{exporting
            ? 'Creating PDF…'
            : evalLoading
            ? 'Save summary as PDF — wait for check'
            : 'Save summary as PDF'}
        </Text>
      </Pressable>

      {exportStatus ? (
        <View
          style={exportStatus.kind === 'error' ? styles.warnCard : styles.topicalCard}
          accessibilityRole="alert"
        >
          <Text style={styles.alertBody}>{exportStatus.message}</Text>
        </View>
      ) : null}

      <Text style={styles.footerNote}>
        Keep this list handy for doctor visits and pharmacy trips.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing['2xl'],
    gap: spacing.lg,
  },
  heroBlock: {
    gap: spacing.xs,
  },
  heading: {
    fontFamily: fonts.displayMedium,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.6,
    color: colors.ink,
  },
  subtitle: {
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 24,
    color: colors.inkSecondary,
  },
  pastelGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  pastelCard: {
    width: '47.5%',
    flexGrow: 1,
    minHeight: 146,
    borderRadius: 22,
    borderWidth: 1,
    padding: spacing.lg,
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  medTag: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    letterSpacing: 0.2,
  },
  medBrand: {
    fontFamily: fonts.displaySemibold,
    fontSize: 20,
    lineHeight: 24,
    color: colors.ink,
  },
  medComp: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
    color: colors.inkSecondary,
  },
  alertCard: {
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.md,
  },
  warnCard: {
    backgroundColor: colors.warningBg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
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
  topicalCard: {
    backgroundColor: colors.pastelBlue,
    borderWidth: 1,
    borderColor: colors.pastelBlueBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  alertHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  alertTitle: {
    flex: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 19,
    lineHeight: 25,
    color: colors.dangerInk,
  },
  warnTitle: {
    flex: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 19,
    color: colors.warningInk,
  },
  unassessedTitle: {
    flex: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 19,
    color: colors.ink,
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
    flex: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.topicalInk,
  },
  dismissBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertBody: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 23,
    color: colors.ink,
  },
  callBtn: {
    minHeight: layout.primaryCtaHeight,
    backgroundColor: colors.cta,
    borderRadius: radii.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  callBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.surface,
  },
  trendToggle: {
    minHeight: layout.minTouch,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  trendToggleText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  pdfBtn: {
    minHeight: layout.primaryCtaHeight,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  pdfBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.ink,
  },
  footerNote: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: colors.inkMutedOnWhite,
    textAlign: 'center',
  },
});
