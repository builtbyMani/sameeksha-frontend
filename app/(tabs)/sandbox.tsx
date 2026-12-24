import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { AlertTriangle, Plus, X } from 'lucide-react-native';
import { SANDBOX_QUICK_CHIPS } from '../../src/data/ramesh';
import type { NormalizedEvaluation, ParsedApiError } from '../../src/lib/apiAdapter';
import { evaluateRegimenApi } from '../../src/lib/apiClient';
import { formatSaltsSummary, fuzzySearchSeed } from '../../src/lib/fuzzySearch';
import { detectPhi, PHI_BLOCK_MESSAGE } from '../../src/lib/phi';
import { useAppState } from '../../src/state/AppContext';
import { ActionCardList } from '../../src/components/ActionCardList';
import { colors, fonts, layout, radii, spacing } from '../../src/theme/tokens';

export default function CompareScreen() {
  const { apiBaseUrl, egfr, potassium } = useAppState();
  const [selected, setSelected] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<NormalizedEvaluation | null>(null);
  const [apiError, setApiError] = useState<ParsedApiError | null>(null);

  const phiCheck = useMemo(
    () => detectPhi([...selected, input]),
    [selected, input]
  );

  const suggestions = useMemo(
    () => (input.trim().length >= 2 && !phiCheck.hasPhi ? fuzzySearchSeed(input, 5) : []),
    [input, phiCheck.hasPhi]
  );

  const addDrug = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (selected.length >= 5) return;
    if (selected.some((d) => d.toLowerCase() === clean.toLowerCase())) {
      setInput('');
      return;
    }
    void Haptics.selectionAsync().catch(() => {});
    setSelected((prev) => [...prev, clean]);
    setInput('');
  };

  const removeDrug = (name: string) => {
    setSelected((prev) => prev.filter((d) => d !== name));
  };

  const runCheck = async (drugsToCheck: string[]) => {
    if (drugsToCheck.length < 2) return;
    if (detectPhi(drugsToCheck).hasPhi) return;
    setLoading(true);
    setApiError(null);
    try {
      const { evaluation, error } = await evaluateRegimenApi(apiBaseUrl, {
        drugs: drugsToCheck,
        labs: { egfr, potassium, age: 68 },
        baselineReviewed: false,
      });
      setResult(evaluation);
      setApiError(error);
    } finally {
      setLoading(false);
    }
  };

  const canCheck = selected.length >= 2 && !phiCheck.hasPhi && !loading;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.heroBlock}>
          <Text style={styles.heading}>Compare medicines</Text>
          <Text style={styles.subtitle}>
            Pick 2 to 5 medicines to check if they can be taken together.
          </Text>
        </View>

        <View style={styles.panel}>
          {selected.length > 0 ? (
            <View style={styles.selectedRow}>
              {selected.map((name) => (
                <Pressable
                  key={name}
                  onPress={() => removeDrug(name)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${name}`}
                  style={styles.selChip}
                >
                  <Text style={styles.selChipText}>{name}</Text>
                  <X size={15} strokeWidth={2.2} color={colors.surface} />
                </Pressable>
              ))}
            </View>
          ) : null}

          <View style={styles.inputRow}>
            <TextInput
              value={input}
              onChangeText={setInput}
              onSubmitEditing={() => addDrug(input)}
              placeholder="Type a medicine name..."
              placeholderTextColor={colors.inkMutedOnWhite}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
            <Pressable
              onPress={() => addDrug(input)}
              disabled={!input.trim() || selected.length >= 5}
              accessibilityRole="button"
              accessibilityLabel="Add medicine"
              style={[
                styles.addBtn,
                (!input.trim() || selected.length >= 5) && styles.disabledBtn,
              ]}
            >
              <Plus size={22} strokeWidth={2} color={colors.surface} />
            </Pressable>
          </View>

          {suggestions.length > 0 ? (
            <View style={styles.dropdown}>
              {suggestions.map((item, idx) => (
                <Pressable
                  key={`${item.kind}-${item.name}`}
                  onPress={() => addDrug(item.name)}
                  style={[
                    styles.dropRow,
                    idx === suggestions.length - 1 && styles.lastRow,
                  ]}
                >
                  <Text style={styles.dropName}>{item.name}</Text>
                  <Text style={styles.dropSalts}>
                    {formatSaltsSummary(item.salts)}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {phiCheck.hasPhi ? (
            <View style={styles.phiBox} accessibilityRole="alert">
              <AlertTriangle size={18} strokeWidth={1.85} color={colors.warningInk} />
              <Text style={styles.phiText}>{PHI_BLOCK_MESSAGE}</Text>
            </View>
          ) : null}

          <Pressable
            onPress={() => void runCheck(selected)}
            disabled={!canCheck}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canCheck }}
            style={[styles.checkBtn, !canCheck && styles.disabledBtn]}
          >
            {loading ? (
              <ActivityIndicator color={colors.surface} />
            ) : (
              <Text
                style={[styles.checkBtnText, !canCheck && styles.disabledBtnText]}
              >
                Check together
              </Text>
            )}
          </Pressable>
        </View>

        <View style={styles.quickSection}>
          <Text style={styles.sectionLabel}>Popular checks</Text>
          <View style={styles.chipsRow}>
            {SANDBOX_QUICK_CHIPS.map((chip) => (
              <Pressable
                key={chip.label}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  setSelected([...chip.drugs]);
                  setInput('');
                  void runCheck([...chip.drugs]);
                }}
                accessibilityRole="button"
                style={styles.quickChip}
              >
                <Text style={styles.quickChipText}>{chip.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {apiError ? (
          <View style={styles.errBox} accessibilityRole="alert">
            <Text style={styles.errText}>
              Could not finish checking right now. Please try again.
            </Text>
          </View>
        ) : null}

        {result ? (
          <View style={styles.resultsWrap}>
            <Text style={styles.sectionLabel}>Results</Text>
            <ActionCardList
              evaluation={result}
              showBaselineEmpty={false}
              egfr={egfr}
            />
          </View>
        ) : (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Nothing checked yet</Text>
            <Text style={styles.emptyBody}>
              Add two or more medicines above to check for possible conflicts.
            </Text>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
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
  panel: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  selectedRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  selChip: {
    minHeight: 42,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  selChipText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.surface,
  },
  inputRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  addBtn: {
    width: 52,
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.cta,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdown: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.panel,
    overflow: 'hidden',
  },
  dropRow: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 2,
  },
  lastRow: {
    borderBottomWidth: 0,
  },
  dropName: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.ink,
  },
  dropSalts: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.inkSecondary,
  },
  phiBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.warningBg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.control,
    padding: spacing.md,
  },
  phiText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  checkBtn: {
    minHeight: layout.primaryCtaHeight,
    borderRadius: radii.pill,
    backgroundColor: colors.cta,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 17,
    color: colors.surface,
  },
  disabledBtn: {
    backgroundColor: colors.disabledBg,
  },
  disabledBtnText: {
    color: colors.disabledInk,
  },
  quickSection: {
    gap: spacing.sm,
  },
  sectionLabel: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.inkSecondary,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  quickChip: {
    minHeight: 46,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  quickChipText: {
    fontFamily: fonts.medium,
    fontSize: 15,
    color: colors.ink,
  },
  errBox: {
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
  },
  errText: {
    fontFamily: fonts.medium,
    fontSize: 15,
    color: colors.dangerInk,
  },
  resultsWrap: {
    gap: spacing.sm,
  },
  emptyCard: {
    backgroundColor: colors.pastelSand,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.unassessedBorder,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.xs,
  },
  emptyTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 19,
    color: colors.ink,
  },
  emptyBody: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.inkSecondary,
  },
});
