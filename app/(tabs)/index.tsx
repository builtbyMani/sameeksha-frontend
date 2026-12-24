import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Camera, RotateCcw, Search, X } from 'lucide-react-native';
import {
  QUICK_STRIP_CHIPS,
  RAMESH_BASELINE_BRANDS,
  RAMESH_PATIENT,
} from '../../src/data/ramesh';
import { formatSaltsSummary, fuzzySearchSeed } from '../../src/lib/fuzzySearch';
import { scanStripApi, type ScanStripResult } from '../../src/lib/apiClient';
import { useAppState } from '../../src/state/AppContext';
import { ActionCardList } from '../../src/components/ActionCardList';
import { CameraScanModal, type SelectedScanAsset } from '../../src/components/CameraScanModal';
import { ConfirmStripSheet } from '../../src/components/ConfirmStripSheet';
import { VoiceAssistantBar } from '../../src/components/VoiceAssistantBar';
import { colors, fonts, layout, radii, spacing } from '../../src/theme/tokens';

export default function HomeScreen() {
  const {
    apiBaseUrl,
    refreshHealth,
    addedStrips,
    topicalNotices,
    egfr,
    potassium,
    toggleStrip,
    addStrip,
    resetBaseline,
    evaluation,
    evalError,
    lastScan,
    setLastScan,
    addTopicalNoticeFromItem,
    clearTopicalNotice,
  } = useAppState();

  const [query, setQuery] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingAsset, setPendingAsset] = useState<SelectedScanAsset | null>(null);
  const [scanResult, setScanResult] = useState<ScanStripResult | null>(null);
  const [confirming, setConfirming] = useState(false);

  // Recheck live health on every screen focus (never cache stale false values).
  useFocusEffect(
    useCallback(() => {
      void refreshHealth();
    }, [refreshHealth])
  );

  const searchResults = useMemo(
    () => (query.trim().length >= 2 ? fuzzySearchSeed(query, 6) : []),
    [query]
  );

  const hasAdditions = addedStrips.length > 0 || topicalNotices.length > 0;
  const voiceRegimenBrands = useMemo(
    () => [...RAMESH_BASELINE_BRANDS, ...addedStrips],
    [addedStrips]
  );

  const isChipSelected = (chip: string) =>
    addedStrips.some((s) => s.toLowerCase() === chip.toLowerCase()) ||
    topicalNotices.some((n) => n.brand.toLowerCase() === chip.toLowerCase());

  const handleClearConfirm = () => {
    const count = addedStrips.length + topicalNotices.length;
    Alert.alert(
      'Clear checked medicines?',
      `Remove ${count} added medicine${count === 1 ? '' : 's'}, clear scan state, reset the kidney test reading to ${RAMESH_PATIENT.defaultLabs.egfr}, and return to ${RAMESH_PATIENT.displayName}'s regular list.`,
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: () => {
            void Haptics.selectionAsync().catch(() => {});
            setScanResult(null);
            setPendingAsset(null);
            setConfirmOpen(false);
            resetBaseline();
          },
        },
      ]
    );
  };

  const recordTopicalItems = (res: ScanStripResult, fallbackBrand?: string) => {
    const items =
      res.topicalNotAssessed.length > 0
        ? res.topicalNotAssessed
        : fallbackBrand
        ? [{ brand: fallbackBrand, salts: [], reason: 'Applied on skin' }]
        : [];
    items.forEach((t) =>
      addTopicalNoticeFromItem({
        name: t.brand,
        kind: 'overlay',
        salts: t.salts,
        systemic: false,
        verifyAlways: true,
        sourceLabel: 'Applied on skin',
        note: t.reason,
        searchKeys: [],
      })
    );
  };

  const handleScanComplete = (asset: SelectedScanAsset, res: ScanStripResult) => {
    setCameraOpen(false);
    setPendingAsset(asset);
    setScanResult(res);
    if (res.status === 'EVALUATED' && res.matchedAll.length > 0) {
      res.matchedAll.forEach((m) => addStrip(m.brand));
      recordTopicalItems(res);
      setLastScan({
        brand: res.matchedAll[0].brand,
        status: 'CONFIRMED',
        confirmed: true,
        tier: 'auto_accept',
      });
      return;
    }
    if (res.status === 'TOPICAL_NOT_SYSTEMIC') {
      recordTopicalItems(res);
      const topBrand = res.topicalNotAssessed[0]?.brand || res.candidates[0]?.brand;
      if (topBrand) {
        setLastScan({
          brand: topBrand,
          status: 'TOPICAL_NOT_SYSTEMIC',
          confirmed: true,
        });
      }
    } else if (res.requiresConfirmation || res.status === 'REQUIRES_CONFIRMATION') {
      const candidateBrand =
        res.mentions.find((m) => m.systemic)?.brand ||
        res.candidates[0]?.brand;
      if (candidateBrand) {
        setLastScan({
          brand: candidateBrand,
          status: 'REQUIRES_CONFIRMATION',
          confirmed: false,
          tier: 'verify',
        });
      }
    }
    setConfirmOpen(true);
  };

  // Strict confirm: re-POST when all detected systemic brands are confirmed; if the user
  // filtered out noisy back-of-strip OCR words (e.g. "Daily", "Colors"), evaluate only their
  // explicitly selected brand(s) directly so they aren't blocked by garbage text.
  const handleConfirmBrands = async (brands: string[]) => {
    if (!pendingAsset || brands.length === 0) return;
    const allSystemicBrands = (scanResult?.mentions || []).filter(
      (m) => m.systemic && m.kind === 'brand'
    );
    const userFilteredNoise =
      allSystemicBrands.length > 1 && brands.length < allSystemicBrands.length;

    if (userFilteredNoise) {
      brands.forEach((b) => addStrip(b));
      setConfirmOpen(false);
      return;
    }

    setConfirming(true);
    try {
      const res = await scanStripApi(apiBaseUrl, {
        imageUri: pendingAsset.uri,
        fileName: pendingAsset.fileName,
        mimeType: pendingAsset.mimeType,
        baseline: RAMESH_BASELINE_BRANDS,
        labs: { egfr, potassium, age: RAMESH_PATIENT.defaultLabs.age },
        confirmBrands: brands,
      });
      setScanResult(res);
      if (res.status === 'EVALUATED') {
        if (res.matchedAll.length > 0) {
          res.matchedAll.forEach((m) => addStrip(m.brand));
        } else if (res.topicalNotAssessed.length === 0) {
          brands.forEach((b) => addStrip(b));
        }
        recordTopicalItems(res);
        setLastScan({
          brand: res.matchedAll[0]?.brand || brands[0],
          status: 'CONFIRMED',
          confirmed: true,
        });
        setConfirmOpen(false);
      } else if (res.status === 'TOPICAL_NOT_SYSTEMIC') {
        recordTopicalItems(res, brands[0]);
        setLastScan({
          brand: res.topicalNotAssessed[0]?.brand || brands[0],
          status: 'TOPICAL_NOT_SYSTEMIC',
          confirmed: true,
        });
      }
    } finally {
      setConfirming(false);
    }
  };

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
          <Text style={styles.heading}>Check a medicine</Text>
          <Text style={styles.subtitle}>
            See if a new tablet fits safely with {RAMESH_PATIENT.displayName}&apos;s regular medicines.
          </Text>
        </View>

        <Pressable
          onPress={() => setCameraOpen(true)}
          accessibilityRole="button"
          style={styles.scanCta}
        >
          <Camera size={21} strokeWidth={1.9} color={colors.surface} />
          <Text style={styles.scanCtaText}>Scan a medicine strip</Text>
        </Pressable>

        <View style={styles.searchWrap}>
          <Search size={19} strokeWidth={1.85} color={colors.inkMutedOnWhite} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Or type medicine name..."
            placeholderTextColor={colors.inkMutedOnWhite}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.searchInput}
          />
          {query.length > 0 ? (
            <Pressable
              onPress={() => setQuery('')}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
            >
              <X size={18} strokeWidth={1.85} color={colors.inkMutedOnWhite} />
            </Pressable>
          ) : null}
        </View>

        {searchResults.length > 0 ? (
          <View style={styles.dropdown}>
            {searchResults.map((item, idx) => (
              <Pressable
                key={`${item.kind}-${item.name}`}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  if (!item.systemic) addTopicalNoticeFromItem(item);
                  else addStrip(item.name);
                  setQuery('');
                }}
                style={[
                  styles.dropRow,
                  idx === searchResults.length - 1 && styles.lastRow,
                ]}
              >
                <View style={styles.dropTop}>
                  <Text style={styles.dropName}>{item.name}</Text>
                  {!item.systemic ? (
                    <Text style={styles.dropTopical}>Skin cream/gel</Text>
                  ) : null}
                </View>
                <Text style={styles.dropSalts}>
                  {formatSaltsSummary(item.salts)}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <View style={styles.chipsSection}>
          <View style={styles.chipsHeader}>
            <Text style={styles.chipsLabel}>Common medicines</Text>
            {hasAdditions ? (
              <Pressable
                onPress={handleClearConfirm}
                hitSlop={10}
                style={styles.clearBtn}
                accessibilityRole="button"
              >
                <RotateCcw size={14} strokeWidth={2} color={colors.ink} />
                <Text style={styles.clearText}>Clear</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.chipsRow}>
            {QUICK_STRIP_CHIPS.map((chip) => {
              const selected = isChipSelected(chip);
              return (
                <Pressable
                  key={chip}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => {});
                    toggleStrip(chip);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[styles.chip, selected && styles.chipActive]}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                    {chip}
                  </Text>
                  {selected ? (
                    <X size={15} strokeWidth={2.2} color={colors.surface} />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>

        {evalError ? (
          <View style={styles.errBox} accessibilityRole="alert">
            <Text style={styles.errText}>
              Could not complete this check right now. Please try again.
            </Text>
          </View>
        ) : null}

        <View style={styles.resultsSection}>
          <Text style={styles.sectionTitle}>Result</Text>
          <ActionCardList
            evaluation={evaluation}
            topicalNotices={topicalNotices}
            onDismissTopical={clearTopicalNotice}
            showBaselineEmpty
            egfr={egfr}
          />
        </View>

        <VoiceAssistantBar
          apiBaseUrl={apiBaseUrl}
          regimenBrands={voiceRegimenBrands}
          lastScan={lastScan}
          labs={{ egfr, potassium }}
          onRequireConfirm={scanResult ? () => setConfirmOpen(true) : undefined}
        />

        <Text style={styles.footerNote}>
          For guidance only. Always follow your doctor&apos;s or pharmacist&apos;s advice.
        </Text>
      </ScrollView>

      <CameraScanModal
        visible={cameraOpen}
        apiBaseUrl={apiBaseUrl}
        baseline={RAMESH_BASELINE_BRANDS}
        labs={{ egfr, potassium, age: RAMESH_PATIENT.defaultLabs.age }}
        onClose={() => setCameraOpen(false)}
        onScanComplete={handleScanComplete}
      />

      <ConfirmStripSheet
        visible={confirmOpen}
        result={scanResult}
        confirming={confirming}
        onClose={() => setConfirmOpen(false)}
        onConfirmBrands={handleConfirmBrands}
      />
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
  scanCta: {
    minHeight: layout.careLinkCtaHeight,
    backgroundColor: colors.cta,
    borderRadius: radii.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  scanCtaText: {
    fontFamily: fonts.semibold,
    fontSize: 17,
    color: colors.surface,
  },
  searchWrap: {
    minHeight: 54,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.ink,
    paddingVertical: spacing.sm,
  },
  dropdown: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.panel,
    backgroundColor: colors.surface,
    overflow: 'hidden',
    marginTop: -spacing.sm,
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
  dropTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  dropName: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.ink,
  },
  dropTopical: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.brandBlueInk,
  },
  dropSalts: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.inkSecondary,
  },
  chipsSection: {
    gap: spacing.sm,
  },
  chipsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chipsLabel: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.inkSecondary,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: spacing.sm,
  },
  clearText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.ink,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    minHeight: 46,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  chipActive: {
    borderColor: colors.ink,
    backgroundColor: colors.ink,
  },
  chipText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  chipTextActive: {
    color: colors.surface,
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
  resultsSection: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  sectionTitle: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.inkSecondary,
  },
  footerNote: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: colors.inkMutedOnWhite,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
});
