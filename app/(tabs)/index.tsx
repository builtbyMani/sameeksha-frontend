import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import {
  formatSaltsSummary,
  fuzzySearchSeed,
  getDidYouMean,
  lookupOverlayEntry,
  type SearchItem,
} from '../../src/lib/fuzzySearch';
import { scanStripApi, type ScanStripResult } from '../../src/lib/apiClient';
import { useAppState } from '../../src/state/AppContext';
import { ActionCardList } from '../../src/components/ActionCardList';
import { CameraScanModal, type SelectedScanAsset } from '../../src/components/CameraScanModal';
import { ConfirmStripSheet } from '../../src/components/ConfirmStripSheet';
import { VoiceAssistantBar } from '../../src/components/VoiceAssistantBar';
import { colors, fonts, layout, radii, spacing } from '../../src/theme/tokens';

/** Strip debug tags like [scan_http timeout] from anything user-facing. */
function cleanDetail(text: string | null | undefined): string | null {
  if (!text) return null;
  const cleaned = text.replace(/\s*\[[a-z_]+[^\]]*\]\s*/gi, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : null;
}

/** Normalized brand key for exact-set comparisons (case/punctuation-insensitive). */
function normBrand(brand: string): string {
  return brand.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * A matched brand counts as systemic only when no source says otherwise:
 * a topical overlay entry, or a matching candidate/mention flagged
 * non-systemic, vetoes systemic treatment.
 */
function isSystemicMatchedBrand(res: ScanStripResult, brand: string): boolean {
  const key = normBrand(brand);
  if (lookupOverlayEntry(brand)?.systemic === false) return false;
  if (res.candidates.some((c) => normBrand(c.brand) === key && !c.systemic)) return false;
  if (res.mentions.some((m) => normBrand(m.brand) === key && !m.systemic)) return false;
  return true;
}

/** Dedupe brands by normalized key, keeping first-seen casing. */
function dedupeBrands(brands: string[]): string[] {
  const seen = new Set<string>();
  return brands.filter((b) => {
    const k = normBrand(b);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Voice tier comes from the matching candidate/mention, never a literal. */
function tierForBrand(res: ScanStripResult, brand: string): string | undefined {
  const key = normBrand(brand);
  return (
    res.candidates.find((c) => normBrand(c.brand) === key)?.tier ||
    res.mentions.find((m) => normBrand(m.brand) === key)?.tier ||
    undefined
  );
}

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
    removeStrip,
    resetBaseline,
    evaluation,
    evalLoading,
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
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [addedNotice, setAddedNotice] = useState<string | null>(null);
  const [pendingVerify, setPendingVerify] = useState<SearchItem | null>(null);
  const confirmingRef = useRef(false);
  const confirmAbortRef = useRef<AbortController | null>(null);
  const confirmSeqRef = useRef(0);
  const confirmOpenRef = useRef(false);

  const voiceLabs = useMemo(() => ({ egfr, potassium }), [egfr, potassium]);
  const scanLabs = useMemo(
    () => ({ egfr, potassium, age: RAMESH_PATIENT.defaultLabs.age }),
    [egfr, potassium]
  );
  const regimenBrands = useMemo(() => {
    const seen = new Set<string>();
    return [...RAMESH_BASELINE_BRANDS, ...addedStrips].filter((b) => {
      const k = normBrand(b);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [addedStrips]);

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
  // "citrizen" -> "Did you mean Cetirizine?" Confirm-required: a fuzzy
  // suggestion is never auto-added, and unmapped typed text is never
  // silently added either.
  const didYouMean = useMemo(
    () => getDidYouMean(query, searchResults),
    [query, searchResults]
  );
  const [pendingDidYouMean, setPendingDidYouMean] = useState<SearchItem | null>(null);

  const hasAdditions = addedStrips.length > 0 || topicalNotices.length > 0;

  const isChipSelected = (chip: string) =>
    addedStrips.some((s) => s.toLowerCase() === chip.toLowerCase()) ||
    topicalNotices.some((n) => n.brand.toLowerCase() === chip.toLowerCase());

  const handleClearConfirm = () => {
    const count = addedStrips.length + topicalNotices.length;
    Alert.alert(
      'Clear checked medicines?',
      `Remove ${count} added medicine${count === 1 ? '' : 's'} and return to ${RAMESH_PATIENT.displayName}'s regular list. ` +
        `This also resets eGFR to ${RAMESH_PATIENT.defaultLabs.egfr} mL/min.`,
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: () => {
            void Haptics.selectionAsync().catch(() => {});
            resetBaseline();
            setAddedNotice(null);
            setPendingVerify(null);
            setScanResult(null);
            setPendingAsset(null);
            setConfirmError(null);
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

  const openConfirmSheet = () => {
    confirmOpenRef.current = true;
    setConfirmOpen(true);
  };

  const closeConfirmSheet = () => {
    // Abort any in-flight confirm; its late response must do nothing.
    confirmSeqRef.current += 1;
    confirmAbortRef.current?.abort();
    confirmAbortRef.current = null;
    confirmingRef.current = false;
    setConfirming(false);
    confirmOpenRef.current = false;
    setConfirmOpen(false);
    // Dismissed/finished sheet: no stale scan may be reopened or reused.
    setScanResult(null);
    setPendingAsset(null);
    setConfirmError(null);
  };

  /** Removing a medicine invalidates notices/verify/scan state that named it. */
  const clearStaleForRemoved = (brand: string) => {
    setAddedNotice(null);
    setPendingVerify((prev) =>
      prev && normBrand(prev.name) === normBrand(brand) ? null : prev
    );
    setScanResult((prev) => {
      if (!prev) return prev;
      const key = normBrand(brand);
      const referenced =
        prev.matchedAll.some((m) => normBrand(m.brand) === key) ||
        prev.candidates.some((c) => normBrand(c.brand) === key) ||
        prev.mentions.some((m) => normBrand(m.brand) === key);
      return referenced ? null : prev;
    });
  };

  const handleScanComplete = (asset: SelectedScanAsset, res: ScanStripResult) => {
    setCameraOpen(false);
    setConfirmError(null);
    setPendingVerify(null);
    setAddedNotice(null);
    // Voice must never reuse a previous strip: clear first, then set only
    // from THIS result (evaluated / topical / requires-confirmation).
    setLastScan(null);

    const matchedBrands = dedupeBrands(res.matchedAll.map((m) => m.brand));
    // Auto-add gate: a clean, non-degraded EVALUATED result whose every
    // matched brand is systemic and not a verify-always overlay variant.
    // Anything else goes to the confirm sheet; nothing is added yet.
    const canAutoAdd =
      res.status === 'EVALUATED' &&
      matchedBrands.length > 0 &&
      !res.error &&
      !res.degraded &&
      !res.evaluation?.degraded &&
      !res.requiresConfirmation &&
      matchedBrands.every(
        (b) =>
          isSystemicMatchedBrand(res, b) &&
          lookupOverlayEntry(b)?.verifyAlways !== true
      );
    if (canAutoAdd) {
      matchedBrands.forEach((b) => addStrip(b));
      recordTopicalItems(res);
      const tier = tierForBrand(res, matchedBrands[0]);
      setLastScan({
        brand: matchedBrands[0],
        status: 'CONFIRMED',
        confirmed: true,
        ...(tier ? { tier } : {}),
      });
      const topicalNames = dedupeBrands(res.topicalNotAssessed.map((t) => t.brand));
      setAddedNotice(
        `Added ${matchedBrands.join(', ')} — matched automatically from the photo. ` +
          'Please check the name below is exactly what is printed on your strip; remove it if not.' +
          (topicalNames.length > 0
            ? ` ${topicalNames.join(', ')} is applied on skin — it could not be checked like a tablet, and was not added as a tablet.`
            : '')
      );
      // No stale scan result/asset survives an auto-add.
      setScanResult(null);
      setPendingAsset(null);
      return;
    }

    setPendingAsset(asset);
    setScanResult(res);
    if (res.status === 'TOPICAL_NOT_SYSTEMIC') {
      recordTopicalItems(res);
      const topBrand = res.topicalNotAssessed[0]?.brand || res.candidates[0]?.brand;
      if (topBrand) {
        const tier = tierForBrand(res, topBrand);
        // Topical is never a systemic CONFIRMED scan.
        setLastScan({
          brand: topBrand,
          status: 'TOPICAL_NOT_SYSTEMIC',
          confirmed: true,
          ...(tier ? { tier } : {}),
        });
      }
    } else if (
      res.requiresConfirmation ||
      res.status === 'REQUIRES_CONFIRMATION' ||
      (res.status === 'EVALUATED' && matchedBrands.length > 0)
    ) {
      // Includes EVALUATED results held back by the auto-add gate.
      const candidateBrand =
        matchedBrands.find((b) => isSystemicMatchedBrand(res, b)) ||
        res.mentions.find((m) => m.systemic)?.brand ||
        res.candidates.find((c) => c.systemic)?.brand ||
        matchedBrands[0] ||
        res.candidates[0]?.brand;
      if (candidateBrand && isSystemicMatchedBrand(res, candidateBrand)) {
        const tier = tierForBrand(res, candidateBrand);
        setLastScan({
          brand: candidateBrand,
          status: 'REQUIRES_CONFIRMATION',
          confirmed: false,
          ...(tier ? { tier } : {}),
        });
      }
    }
    // UNASSESSED / error / empty EVALUATED: lastScan stays cleared, nothing
    // is added, and the sheet explains honestly.
    openConfirmSheet();
  };

  // Strict confirm re-POST: backend is stateless with no scan ID.
  const handleConfirmBrands = async (brands: string[]) => {
    if (!pendingAsset || brands.length === 0 || confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirming(true);
    setConfirmError(null);
    const seq = ++confirmSeqRef.current;
    const controller = new AbortController();
    confirmAbortRef.current = controller;
    const isLive = () =>
      seq === confirmSeqRef.current &&
      confirmOpenRef.current &&
      !controller.signal.aborted;
    try {
      const res = await scanStripApi(apiBaseUrl, {
        imageUri: pendingAsset.uri,
        fileName: pendingAsset.fileName,
        mimeType: pendingAsset.mimeType,
        baseline: regimenBrands,
        labs: scanLabs,
        confirmBrands: brands,
        signal: controller.signal,
      });
      if (!isLive() || res.aborted) return; // closed/cancelled: do nothing

      const failed =
        res.timedOut ||
        Boolean(res.error) ||
        (res.status === 'EVALUATED' && res.matchedAll.length === 0);
      if (failed) {
        // Preserve the prior candidate result + the user's selection in the
        // sheet; show the failure inline instead of overwriting with an
        // empty error result. lastScan still points at this pending strip.
        setConfirmError(
          cleanDetail(res.detail) ||
            (res.timedOut
              ? 'The confirmation timed out. Your selection is kept — please try again.'
              : 'The confirmation did not go through. Your selection is kept — please try again.')
        );
        return;
      }

      if (res.status === 'EVALUATED') {
        // matchedAll must account for exactly the brands the user confirmed
        // (normalized set compare). Missing/extra: add nothing, keep the
        // prior result + selection in the sheet, error inline, stay open.
        const matched = dedupeBrands(res.matchedAll.map((m) => m.brand));
        const confirmedKeys = new Set(brands.map(normBrand));
        const matchedKeys = new Set(matched.map(normBrand));
        const missing = dedupeBrands(brands).filter(
          (b) => !matchedKeys.has(normBrand(b))
        );
        const extra = matched.filter((b) => !confirmedKeys.has(normBrand(b)));
        if (missing.length > 0 || extra.length > 0) {
          const parts: string[] = [];
          if (missing.length > 0) parts.push(`not matched: ${missing.join(', ')}`);
          if (extra.length > 0) parts.push(`unexpected: ${extra.join(', ')}`);
          setConfirmError(
            `The check came back for a different set of medicines (${parts.join('; ')}). ` +
              'Nothing was added and your selection is kept — please confirm again, or close and rescan.'
          );
          return;
        }
        // Exact match. Topical brands are never added/confirmed as systemic.
        const systemic = matched.filter((b) => isSystemicMatchedBrand(res, b));
        const topical = matched.filter((b) => !isSystemicMatchedBrand(res, b));
        systemic.forEach((b) => addStrip(b));
        recordTopicalItems(res);
        topical.forEach((b) => {
          if (
            !res.topicalNotAssessed.some((t) => normBrand(t.brand) === normBrand(b))
          ) {
            recordTopicalItems(
              { ...res, topicalNotAssessed: [] },
              b
            );
          }
        });
        if (systemic.length > 0) {
          const tier = tierForBrand(res, systemic[0]);
          setLastScan({
            brand: systemic[0],
            status: 'CONFIRMED',
            confirmed: true,
            ...(tier ? { tier } : {}),
          });
          setAddedNotice(
            `Added ${systemic.join(', ')} after your confirmation. ` +
              'It is listed below — remove it if the name does not match your strip.' +
              (topical.length > 0
                ? ` ${topical.join(', ')} is applied on skin — it could not be checked like a tablet, and was not added as a tablet.`
                : '')
          );
        } else {
          const tier = tierForBrand(res, topical[0]);
          setLastScan({
            brand: topical[0],
            status: 'TOPICAL_NOT_SYSTEMIC',
            confirmed: true,
            ...(tier ? { tier } : {}),
          });
          setAddedNotice(
            `${topical.join(', ')} is applied on skin — it could not be checked like a tablet ` +
              'and was not added as a tablet.'
          );
        }
        closeConfirmSheet();
      } else if (res.status === 'TOPICAL_NOT_SYSTEMIC') {
        setScanResult(res);
        recordTopicalItems(res, brands[0]);
        const topBrand = res.topicalNotAssessed[0]?.brand || brands[0];
        const tier = tierForBrand(res, topBrand);
        setLastScan({
          brand: topBrand,
          status: 'TOPICAL_NOT_SYSTEMIC',
          confirmed: true,
          ...(tier ? { tier } : {}),
        });
      } else if (res.requiresConfirmation || res.status === 'REQUIRES_CONFIRMATION') {
        // Confirm-again: do NOT replace the result object, so the sheet
        // keeps the user's selection for the next attempt.
        const candidateBrand =
          res.mentions.find((m) => m.systemic)?.brand ||
          res.candidates.find((c) => c.systemic)?.brand ||
          brands[0];
        const tier = tierForBrand(res, candidateBrand);
        setLastScan({
          brand: candidateBrand,
          status: 'REQUIRES_CONFIRMATION',
          confirmed: false,
          ...(tier ? { tier } : {}),
        });
        setConfirmError(
          cleanDetail(res.detail) ||
            'This still needs confirmation. Please check the exact name on the strip and confirm again.'
        );
      } else {
        // UNASSESSED or any other non-evaluated status: nothing added,
        // voice must not treat this strip as checked.
        setScanResult(res);
        setLastScan(null);
      }
    } catch (err) {
      if (!isLive()) return;
      setConfirmError(
        'The confirmation did not go through. Your selection is kept — please try again.'
      );
    } finally {
      if (seq === confirmSeqRef.current) {
        confirmAbortRef.current = null;
        confirmingRef.current = false;
        setConfirming(false);
      }
    }
  };

  const addSearchItem = (item: SearchItem) => {
    if (!item.systemic) addTopicalNoticeFromItem(item);
    else addStrip(item.name);
    setAddedNotice(
      item.systemic
        ? `Added ${item.name}. It is listed below — remove it if this is not the exact strip.`
        : `${item.name} noted as applied on skin — not checked for tablet interactions.`
    );
    setQuery('');
    setPendingVerify(null);
    setPendingDidYouMean(null);
  };

  const handleChipPress = (chip: string) => {
    void Haptics.selectionAsync().catch(() => {});
    if (isChipSelected(chip)) {
      // Toggling off is a removal: clear state that named this medicine.
      clearStaleForRemoved(chip);
      toggleStrip(chip);
      return;
    }
    // Verify-always overlay chips (e.g. Volini Gel) are never added
    // directly: route through the exact-composition confirmation first.
    const overlay = lookupOverlayEntry(chip);
    if (overlay?.verifyAlways) {
      setAddedNotice(null);
      setPendingVerify(overlay);
      return;
    }
    setAddedNotice(null);
    setPendingVerify(null);
    toggleStrip(chip);
  };

  const handleSearchPress = (item: SearchItem) => {
    void Haptics.selectionAsync().catch(() => {});
    // A did-you-mean (fuzzy, non-exact) suggestion needs an explicit
    // confirm tap before anything is added.
    if (didYouMean && item.name === didYouMean.name && !pendingDidYouMean) {
      setPendingDidYouMean(item);
      return;
    }
    // Ambiguous overlay brands (verifyAlways) are never added directly:
    // the user must confirm the exact variant/composition first.
    if (item.verifyAlways) {
      setPendingVerify(item);
      return;
    }
    addSearchItem(item);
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
          <Text style={styles.demoLabel}>
            Demo patient (synthetic) — {RAMESH_PATIENT.displayName}
          </Text>
          <Text style={styles.subtitle}>
            Check a new tablet against {RAMESH_PATIENT.displayName}&apos;s regular medicines
            before taking it. If we cannot check a medicine, we will say so clearly — please ask your pharmacist then.
          </Text>
        </View>

        <Pressable
          onPress={() => {
            // New scan attempt: voice must not keep using the previous strip.
            setLastScan(null);
            setAddedNotice(null);
            setPendingVerify(null);
            setScanResult(null);
            setPendingAsset(null);
            setConfirmError(null);
            setCameraOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Scan a medicine strip"
          style={styles.scanCta}
        >
          <Camera size={21} strokeWidth={1.9} color={colors.surface} />
          <Text style={styles.scanCtaText}>Scan a medicine strip</Text>
        </Pressable>

        <View style={styles.searchWrap}>
          <Search size={19} strokeWidth={1.85} color={colors.inkMutedOnWhite} />
          <TextInput
            value={query}
            onChangeText={(text) => {
              // A new query supersedes any pending exact-strip confirmation
              // and any earlier added-medicine notice.
              setPendingVerify(null);
              setPendingDidYouMean(null);
              setAddedNotice(null);
              setQuery(text);
            }}
            accessibilityLabel="Search medicine name"
            accessibilityHint="Type at least two letters, then choose the exact medicine from the list"
            returnKeyType="search"
            placeholder="Or type medicine name..."
            placeholderTextColor={colors.inkMutedOnWhite}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.searchInput}
          />
          {query.length > 0 ? (
            <Pressable
              onPress={() => {
                setPendingVerify(null);
                setAddedNotice(null);
                setQuery('');
              }}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
            >
              <X size={18} strokeWidth={1.85} color={colors.inkMutedOnWhite} />
            </Pressable>
          ) : null}
        </View>

        {didYouMean && !pendingDidYouMean ? (
          <Pressable
            onPress={() => handleSearchPress(didYouMean)}
            accessibilityRole="button"
            accessibilityLabel={`Did you mean ${didYouMean.name}? Tap to confirm before adding`}
            style={styles.didYouMeanBox}
          >
            <Text style={styles.didYouMeanText}>
              Did you mean{' '}
              <Text style={styles.didYouMeanName}>{didYouMean.name}</Text>?
            </Text>
            <Text style={styles.didYouMeanHint}>
              Tap to confirm — nothing is added until you say yes.
            </Text>
          </Pressable>
        ) : null}

        {pendingDidYouMean ? (
          <View style={styles.verifyBox} accessibilityRole="alert">
            <Text style={styles.verifyTitle}>
              Did you mean {pendingDidYouMean.name}?
            </Text>
            <Text style={styles.verifyText}>
              You typed “{query.trim()}”. Please check this is the medicine on
              your strip before adding it:
            </Text>
            <Text style={styles.verifySalts}>
              {pendingDidYouMean.name} — {formatSaltsSummary(pendingDidYouMean.salts)}
            </Text>
            <View style={styles.verifyActions}>
              <Pressable
                onPress={() => {
                  const item = pendingDidYouMean;
                  setPendingDidYouMean(null);
                  if (item.verifyAlways) setPendingVerify(item);
                  else addSearchItem(item);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Yes, add ${pendingDidYouMean.name}`}
                style={styles.verifyConfirmBtn}
              >
                <Text style={styles.verifyConfirmText}>
                  Yes, add {pendingDidYouMean.name}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setPendingDidYouMean(null)}
                accessibilityRole="button"
                accessibilityLabel="No, do not add"
                style={styles.verifyCancelBtn}
              >
                <Text style={styles.verifyCancelText}>No, not this one</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {query.trim().length >= 2 && searchResults.length === 0 ? (
          <View style={styles.notFoundBox} accessibilityRole="alert">
            <Text style={styles.notFoundText}>
              We could not find “{query.trim()}”. Please check the spelling on
              the strip, or ask your pharmacist. It has not been added.
            </Text>
          </View>
        ) : null}

        {searchResults.length > 0 ? (
          <View style={styles.dropdown}>
            {searchResults.map((item, idx) => (
              <Pressable
                key={`${item.kind}-${item.name}`}
                onPress={() => handleSearchPress(item)}
                accessibilityRole="button"
                accessibilityLabel={`${item.name}. ${formatSaltsSummary(item.salts)}${
                  !item.systemic
                    ? '. Skin cream or gel, could not be checked like a tablet'
                    : item.verifyAlways
                    ? '. Exact strip must be verified before adding'
                    : ''
                }`}
                accessibilityHint={
                  item.verifyAlways
                    ? 'Opens exact strip confirmation. Nothing is added until you confirm'
                    : item.systemic
                    ? 'Adds it to the interaction check'
                    : 'Notes it as applied on skin, not added as a tablet'
                }
                style={[
                  styles.dropRow,
                  idx === searchResults.length - 1 && styles.lastRow,
                ]}
              >
                <View style={styles.dropTop}>
                  <Text style={styles.dropName}>{item.name}</Text>
                  {!item.systemic ? (
                    <Text style={styles.dropTopical}>Skin cream/gel</Text>
                  ) : item.verifyAlways ? (
                    <Text style={styles.dropVerify}>Verify exact strip</Text>
                  ) : null}
                </View>
                <Text style={styles.dropSalts}>
                  {formatSaltsSummary(item.salts)}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {pendingVerify ? (
          <View style={styles.verifyBox} accessibilityRole="alert">
            <Text style={styles.verifyTitle}>
              Confirm the exact strip: {pendingVerify.name}
            </Text>
            <Text style={styles.verifyText}>
              This name has variants with different ingredients, so it is not added
              automatically. Check the strip in your hand matches this composition
              {pendingVerify.systemic ? '' : ' and that it is applied on skin, not swallowed'}:
            </Text>
            <Text style={styles.verifySalts}>
              {pendingVerify.salts.length > 0
                ? formatSaltsSummary(pendingVerify.salts)
                : 'Ingredients not listed for this variant — we may not be able to check it.'}
            </Text>
            {pendingVerify.note ? (
              <Text style={styles.verifyText}>{pendingVerify.note}</Text>
            ) : null}
            <View style={styles.verifyActions}>
              <Pressable
                onPress={() => addSearchItem(pendingVerify)}
                accessibilityRole="button"
                accessibilityLabel={`Confirm ${pendingVerify.name} matches my strip and add it`}
                style={styles.verifyConfirmBtn}
              >
                <Text style={styles.verifyConfirmText}>Yes, this exact strip — add</Text>
              </Pressable>
              <Pressable
                onPress={() => setPendingVerify(null)}
                accessibilityRole="button"
                accessibilityLabel="Cancel, do not add"
                style={styles.verifyCancelBtn}
              >
                <Text style={styles.verifyCancelText}>Not this one</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {addedNotice ? (
          <View style={styles.noticeBox} accessibilityRole="alert">
            <Text style={styles.noticeText}>{addedNotice}</Text>
            <Pressable
              onPress={() => setAddedNotice(null)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Dismiss added medicine notice"
            >
              <X size={18} strokeWidth={1.85} color={colors.inkSecondary} />
            </Pressable>
          </View>
        ) : null}

        {addedStrips.length > 0 || topicalNotices.length > 0 ? (
          <View style={styles.addedSection}>
            <Text style={styles.chipsLabel}>Added medicines being checked</Text>
            {addedStrips.map((brand) => (
              <View key={`added-${brand}`} style={styles.addedRow}>
                <Text style={styles.addedName}>{brand}</Text>
                <Pressable
                  onPress={() => {
                    clearStaleForRemoved(brand);
                    removeStrip(brand);
                  }}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${brand}`}
                  style={styles.addedRemove}
                >
                  <X size={16} strokeWidth={2} color={colors.inkSecondary} />
                  <Text style={styles.addedRemoveText}>Remove</Text>
                </Pressable>
              </View>
            ))}
            {topicalNotices.map((n) => (
              <View key={`added-top-${n.brand}`} style={styles.addedRow}>
                <Text style={styles.addedName}>{n.brand} — applied on skin</Text>
                <Pressable
                  onPress={() => {
                    clearStaleForRemoved(n.brand);
                    clearTopicalNotice(n.brand);
                  }}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${n.brand}`}
                  style={styles.addedRemove}
                >
                  <X size={16} strokeWidth={2} color={colors.inkSecondary} />
                  <Text style={styles.addedRemoveText}>Remove</Text>
                </Pressable>
              </View>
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
                accessibilityLabel={`Clear checked medicines and reset eGFR to ${RAMESH_PATIENT.defaultLabs.egfr}`}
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
                  onPress={() => handleChipPress(chip)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    selected
                      ? `Remove ${chip} from the check`
                      : lookupOverlayEntry(chip)?.verifyAlways
                      ? `Verify the exact ${chip} strip before adding`
                      : `Add ${chip} to the check`
                  }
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
          {evalLoading ? (
            <View style={styles.updatingRow} accessibilityRole="alert">
              <ActivityIndicator size="small" color={colors.inkSecondary} />
              <Text style={styles.updatingText}>
                Updating the check — the result below may still be from the previous list.
              </Text>
            </View>
          ) : null}
          <ActionCardList
            evaluation={evaluation}
            topicalNotices={topicalNotices}
            onDismissTopical={(brand) => {
              clearStaleForRemoved(brand);
              clearTopicalNotice(brand);
            }}
            showBaselineEmpty
            egfr={egfr}
            presentation="summary"
          />
        </View>

        <VoiceAssistantBar
          apiBaseUrl={apiBaseUrl}
          regimenBrands={regimenBrands}
          lastScan={lastScan}
          labs={voiceLabs}
          onRequireConfirm={
            scanResult?.requiresConfirmation || scanResult?.status === 'REQUIRES_CONFIRMATION'
              ? openConfirmSheet
              : undefined
          }
        />

        <Text style={styles.footerNote}>
          For guidance only. Always follow your doctor&apos;s or pharmacist&apos;s advice.
        </Text>
      </ScrollView>

      <CameraScanModal
        visible={cameraOpen}
        apiBaseUrl={apiBaseUrl}
        baseline={regimenBrands}
        labs={scanLabs}
        onClose={() => setCameraOpen(false)}
        onScanComplete={handleScanComplete}
      />

      <ConfirmStripSheet
        visible={confirmOpen}
        result={scanResult}
        confirming={confirming}
        confirmError={confirmError}
        onClose={closeConfirmSheet}
        onCancelConfirm={closeConfirmSheet}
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
  didYouMeanBox: {
    backgroundColor: colors.pastelBlue,
    borderWidth: 1,
    borderColor: colors.pastelBlueBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
    gap: 2,
    marginTop: -spacing.sm,
  },
  didYouMeanText: {
    fontFamily: fonts.medium,
    fontSize: 17,
    lineHeight: 24,
    color: colors.ink,
  },
  didYouMeanName: {
    fontFamily: fonts.bold,
    color: colors.brandBlueInk,
  },
  didYouMeanHint: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: colors.inkSecondary,
  },
  notFoundBox: {
    backgroundColor: colors.pastelSand,
    borderWidth: 1,
    borderColor: colors.pastelSandBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
    marginTop: -spacing.sm,
  },
  notFoundText: {
    fontFamily: fonts.medium,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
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
  demoLabel: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: colors.inkMutedOnWhite,
  },
  dropVerify: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.warningInk,
  },
  verifyBox: {
    backgroundColor: colors.warningBg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  verifyTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 17,
    color: colors.ink,
  },
  verifyText: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: colors.inkSecondary,
  },
  verifySalts: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink,
  },
  verifyActions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  verifyConfirmBtn: {
    minHeight: layout.primaryCtaHeight,
    backgroundColor: colors.cta,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  verifyConfirmText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.surface,
    textAlign: 'center',
  },
  verifyCancelBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifyCancelText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.inkSecondary,
    textDecorationLine: 'underline',
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.pastelMint,
    borderWidth: 1,
    borderColor: colors.pastelMintBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
  },
  noticeText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  addedSection: {
    gap: spacing.sm,
  },
  addedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.control,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 48,
  },
  addedName: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  addedRemove: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
  },
  addedRemoveText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.inkSecondary,
  },
  updatingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  updatingText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13,
    lineHeight: 18,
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
