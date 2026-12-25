import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  Check,
  Droplets,
  HelpCircle,
  X,
} from 'lucide-react-native';
import type { ScanCandidate, ScanStripResult } from '../lib/apiClient';
import { colors, fonts, layout, radii, spacing } from '../theme/tokens';

interface Props {
  visible: boolean;
  result: ScanStripResult | null;
  confirming: boolean;
  /** Inline confirm re-POST failure; prior candidates + selection are preserved. */
  confirmError?: string | null;
  onClose: () => void;
  /** Called when closing while a confirm request is in flight, to abort it. */
  onCancelConfirm?: () => void;
  onConfirmBrands: (brands: string[]) => void;
}

function saltLabel(inn: string, doseMg: number | null): string {
  return doseMg != null ? `${inn} ${doseMg} mg` : inn;
}

function getSharedSaltLabels(candidates: ScanCandidate[]): Set<string> {
  if (candidates.length < 2) return new Set();
  const sets = candidates.map(
    (c) => new Set(c.salts.map((s) => `${s.inn}:${s.dose_mg ?? ''}`))
  );
  const shared = new Set<string>();
  for (const key of sets[0]) {
    if (sets.every((s) => s.has(key))) shared.add(key);
  }
  return shared;
}

export function ConfirmStripSheet({
  visible,
  result,
  confirming,
  confirmError,
  onClose,
  onCancelConfirm,
  onConfirmBrands,
}: Props) {
  const [selectedBrand, setSelectedBrand] = useState<string | null>(null);
  const [checkedMentions, setCheckedMentions] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedBrand(null);
    setCheckedMentions({});
  }, [result]);

  const systemicMentions = useMemo(() => {
    const raw = (result?.mentions || []).filter((m) => m.systemic);
    const brands = raw.filter((m) => m.kind === 'brand');
    // Prefer brand matches over composition salts when brands exist, sorted by match score.
    const pool = brands.length > 0 ? brands : raw;
    return [...pool].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }, [result]);
  const topicalMentions = useMemo(
    () => (result?.mentions || []).filter((m) => !m.systemic),
    [result]
  );

  const isMultiStrip = systemicMentions.length > 1;
  const isTopicalOnly =
    result?.status === 'TOPICAL_NOT_SYSTEMIC' ||
    (systemicMentions.length === 0 &&
      (topicalMentions.length > 0 || (result?.topicalNotAssessed.length || 0) > 0));
  const isUnassessed =
    result?.status === 'UNASSESSED' ||
    (result?.candidates.length === 0 && !isTopicalOnly);

  const confirmedSystemicCount = systemicMentions.filter(
    (m) => checkedMentions[m.mention_key]
  ).length;
  // Allow confirming 1+ real strip(s) instead of blocking on noisy foil words (e.g. "Daily", "Colors").
  const canConfirmMulti = confirmedSystemicCount >= 1;

  const usableCandidates = (result?.candidates || []).filter(
    (c) => c.tier !== 'unassessed'
  );
  const hasSystemicBrandCandidate = usableCandidates.some(
    (c) => c.kind === 'brand' && c.systemic
  );
  const sharedSaltKeys = useMemo(
    () => getSharedSaltLabels(usableCandidates),
    [usableCandidates]
  );
  const isHttpError = Boolean(result?.error && result.candidates.length === 0);

  const canSubmit = isMultiStrip ? canConfirmMulti : Boolean(selectedBrand);

  const handleSubmit = () => {
    if (confirming || !canSubmit) return;
    void Haptics.selectionAsync().catch(() => {});
    if (isMultiStrip) {
      const chosen = systemicMentions
        .filter((m) => checkedMentions[m.mention_key])
        .map((m) => m.brand);
      onConfirmBrands(chosen);
    } else if (selectedBrand) {
      onConfirmBrands([selectedBrand]);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={confirming && onCancelConfirm ? onCancelConfirm : onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>Confirm this medicine</Text>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <X size={22} strokeWidth={1.75} color={colors.inkSecondary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {confirmError ? (
              <View style={styles.errorBox} accessibilityRole="alert">
                <AlertTriangle size={20} color={colors.dangerInk} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.errorTitle}>Could not finish the check</Text>
                  <Text style={styles.errorText}>{confirmError}</Text>
                  <Text style={styles.errorText}>
                    Nothing was added yet. Your selection below is kept — please try again.
                  </Text>
                </View>
              </View>
            ) : null}
            {isHttpError && result?.error ? (
              <View style={styles.errorBox} accessibilityRole="alert">
                <AlertTriangle size={20} color={colors.dangerInk} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.errorTitle}>Could not read the photo</Text>
                  <Text style={styles.errorText}>
                    {result.detail ||
                      'Please retake the photo in bright light, or type the medicine name instead.'}
                  </Text>
                </View>
              </View>
            ) : isTopicalOnly && result?.status === 'TOPICAL_NOT_SYSTEMIC' ? (
              <View style={styles.topicalBox}>
                <Droplets size={20} color={colors.topicalInk} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.topicalTitle}>Applied on skin — not swallowed</Text>
                  <Text style={styles.topicalTextBlock}>
                    Creams and gels are kept separate from tablets. Check with your pharmacist if
                    you are unsure.
                  </Text>
                </View>
              </View>
            ) : isUnassessed ? (
              <View style={styles.unassessedBox}>
                <HelpCircle size={20} color={colors.unassessedInk} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.unassessedTitle}>Could not match this strip</Text>
                  <Text style={styles.unassessedText}>
                    Try taking another photo, or search for the medicine name manually.
                  </Text>
                </View>
              </View>
            ) : (
              <>
                <View
                  style={isTopicalOnly ? styles.topicalBox : styles.warnBox}
                >
                  {isTopicalOnly ? (
                    <Droplets size={18} color={colors.topicalInk} />
                  ) : (
                    <AlertTriangle size={18} color={colors.warningInk} />
                  )}
                  <Text style={isTopicalOnly ? styles.topicalText : styles.warnText}>
                    {isTopicalOnly
                      ? 'Confirm this looks like your cream or gel.'
                      : isMultiStrip
                      ? `Select the medicine${systemicMentions.length === 1 ? '' : '(s)'} on your strip (${confirmedSystemicCount} selected). Ignore unrelated words.`
                      : 'Tap the exact name printed on your strip before we check it.'}
                  </Text>
                </View>

                {isMultiStrip ? (
                  <View style={styles.optionsList}>
                    {systemicMentions.map((m) => {
                      const checked = Boolean(checkedMentions[m.mention_key]);
                      return (
                        <Pressable
                          key={m.mention_key}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked }}
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => {});
                            setCheckedMentions((prev) => ({
                              ...prev,
                              [m.mention_key]: !prev[m.mention_key],
                            }));
                          }}
                          style={[
                            styles.optionCard,
                            checked && styles.optionSelected,
                          ]}
                        >
                          <View
                            style={[
                              styles.checkbox,
                              checked && styles.checkboxChecked,
                            ]}
                          >
                            {checked ? (
                              <Check size={15} strokeWidth={2.5} color={colors.surface} />
                            ) : null}
                          </View>
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={styles.optionBrand}>{m.brand}</Text>
                            <Text style={styles.optionSalts}>
                              {m.kind === 'salt' ? 'Ingredient' : 'Medicine'}
                              {m.score != null
                                ? ` · ${Math.round(m.score <= 1 ? m.score * 100 : m.score)}% match`
                                : ''}
                            </Text>
                          </View>
                        </Pressable>
                      );
                    })}
                    {topicalMentions.map((m) => (
                      <View key={`top-${m.mention_key}`} style={styles.topicalNoteRow}>
                        <Droplets size={16} color={colors.topicalInk} />
                        <Text style={styles.topicalMetaText}>
                          {m.brand} — applied on skin
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <View style={styles.optionsList}>
                    {usableCandidates.map((cand) => {
                      const active = selectedBrand === cand.brand;
                      const saltBlocked =
                        cand.kind === 'salt' && hasSystemicBrandCandidate;
                      return (
                        <Pressable
                          key={`${cand.brand}-${cand.kind}`}
                          disabled={saltBlocked}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: active, disabled: saltBlocked }}
                          onPress={() => {
                            if (saltBlocked) return;
                            void Haptics.selectionAsync().catch(() => {});
                            setSelectedBrand(cand.brand);
                          }}
                          style={[
                            styles.optionCard,
                            active && styles.optionSelected,
                            saltBlocked && styles.optionDisabled,
                          ]}
                        >
                          <View
                            style={[
                              styles.radioOuter,
                              active && styles.radioOuterActive,
                            ]}
                          >
                            {active ? <View style={styles.radioInner} /> : null}
                          </View>
                          <View style={{ flex: 1, gap: 4 }}>
                            <Text style={styles.optionBrand}>{cand.brand}</Text>
                            {cand.salts.length === 0 ? (
                              <Text style={styles.optionSalts}>
                                Check ingredients on the back of your strip
                              </Text>
                            ) : (
                              <Text style={styles.optionSalts}>
                                {cand.salts.map((s, idx) => {
                                  const key = `${s.inn}:${s.dose_mg ?? ''}`;
                                  const differs =
                                    usableCandidates.length > 1 && !sharedSaltKeys.has(key);
                                  return (
                                    <Text
                                      key={`${key}-${idx}`}
                                      style={differs ? styles.diffSalt : undefined}
                                    >
                                      {idx > 0 ? ' + ' : ''}
                                      {saltLabel(s.inn, s.dose_mg)}
                                    </Text>
                                  );
                                })}
                              </Text>
                            )}
                            {saltBlocked ? (
                              <Text style={styles.optionHint}>
                                Please choose the brand name above instead.
                              </Text>
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}
                    {topicalMentions.map((m) => (
                      <View key={`top-s-${m.mention_key}`} style={styles.topicalNoteRow}>
                        <Droplets size={16} color={colors.topicalInk} />
                        <Text style={styles.topicalMetaText}>
                          {m.brand} — applied on skin
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </>
            )}
          </ScrollView>

          <View style={styles.footer}>
            {isHttpError ? (
              <Pressable onPress={onClose} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Close</Text>
              </Pressable>
            ) : isTopicalOnly && result?.status === 'TOPICAL_NOT_SYSTEMIC' ? (
              <Pressable onPress={onClose} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Done</Text>
              </Pressable>
            ) : isUnassessed ? (
              <Pressable onPress={onClose} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Search by name</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={handleSubmit}
                disabled={!canSubmit || confirming}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSubmit || confirming }}
                style={[
                  styles.primaryBtn,
                  (!canSubmit || confirming) && styles.disabledBtn,
                ]}
              >
                {confirming ? (
                  <ActivityIndicator color={colors.surface} />
                ) : (
                  <Text
                    style={[
                      styles.primaryBtnText,
                      !canSubmit && styles.disabledBtnText,
                    ]}
                  >
                    Confirm &amp; check
                  </Text>
                )}
              </Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: '88%',
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.borderStrong,
    alignSelf: 'center',
    marginTop: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontFamily: fonts.displaySemibold,
    fontSize: 22,
    color: colors.ink,
    flex: 1,
  },
  closeBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    padding: spacing.xl,
    gap: spacing.md,
  },
  warnBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.warningBg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
  },
  warnText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  topicalBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.pastelBlue,
    borderWidth: 1,
    borderColor: colors.pastelBlueBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
  },
  topicalTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.topicalInk,
  },
  topicalText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  topicalTextBlock: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
  },
  errorTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.dangerInk,
  },
  errorText: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
  },
  unassessedBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.pastelSand,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.unassessedBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
  },
  unassessedTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.ink,
  },
  unassessedText: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.inkSecondary,
  },
  optionsList: {
    gap: spacing.sm,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radii.panel,
    padding: spacing.lg,
    minHeight: 64,
    backgroundColor: colors.surface,
  },
  optionDisabled: {
    opacity: 0.55,
    backgroundColor: colors.surfaceSubtle,
  },
  optionSelected: {
    borderColor: colors.ink,
    backgroundColor: colors.surfaceSubtle,
  },
  diffSalt: {
    fontFamily: fonts.bold,
    color: colors.ink,
  },
  radioOuter: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  radioOuterActive: {
    borderColor: colors.ink,
  },
  radioInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.ink,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  checkboxChecked: {
    borderColor: colors.ink,
    backgroundColor: colors.ink,
  },
  optionBrand: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.ink,
  },
  optionSalts: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: colors.inkSecondary,
  },
  optionHint: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.inkMutedOnWhite,
  },
  topicalNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.pastelBlue,
    borderRadius: radii.control,
    padding: spacing.md,
  },
  topicalMetaText: {
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.topicalInk,
    flex: 1,
  },
  footer: {
    padding: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  primaryBtn: {
    minHeight: layout.primaryCtaHeight,
    backgroundColor: colors.cta,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.surface,
  },
  disabledBtn: {
    backgroundColor: colors.disabledBg,
  },
  disabledBtnText: {
    color: colors.disabledInk,
  },
});
