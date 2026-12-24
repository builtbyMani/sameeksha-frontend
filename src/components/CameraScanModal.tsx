import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertTriangle, Camera, Image as ImageIcon, X } from 'lucide-react-native';
import {
  fetchBackendHealth,
  prepareStripImage,
  scanStripApi,
  type ScanStripResult,
} from '../lib/apiClient';
import { isScannerBlocked, type ApiLabs } from '../lib/apiAdapter';
import { colors, fonts, layout, radii, spacing } from '../theme/tokens';

export interface SelectedScanAsset {
  uri: string;
  fileName: string;
  mimeType: string;
}

interface Props {
  visible: boolean;
  apiBaseUrl: string;
  baseline: string[];
  labs: ApiLabs;
  onClose: () => void;
  onScanComplete: (asset: SelectedScanAsset, result: ScanStripResult) => void;
}

function stripDebugTags(msg: string): string {
  return msg.replace(/\s*\[[a-z_]+(?:\s+[^\]]+)?\]/gi, '').trim();
}

export function CameraScanModal({
  visible,
  apiBaseUrl,
  baseline,
  labs,
  onClose,
  onScanComplete,
}: Props) {
  const insets = useSafeAreaInsets();
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const pickAndScan = async (source: 'camera' | 'library') => {
    if (busyRef.current || scanning) return;
    busyRef.current = true;
    setBusy(true);
    setStatusNote(null);

    try {
      // Recheck live scan-health before capture; advisory only (block ONLY if unavailable/ocr_available===false).
      try {
        const latestHealth = await fetchBackendHealth(apiBaseUrl);
        if (isScannerBlocked(latestHealth)) {
          console.warn('[scan_status] blocked by scan-health', latestHealth.ocrStatus, latestHealth.ocrAvailable);
          setStatusNote('Scanner is unavailable on the server right now. Please type the medicine name.');
          return;
        }
      } catch {
        // Never block capture on a failed advisory health check.
      }

      let perm;
      try {
        perm =
          source === 'camera'
            ? await ImagePicker.requestCameraPermissionsAsync()
            : await ImagePicker.requestMediaLibraryPermissionsAsync();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn('[camera_permission]', msg);
        setStatusNote('Could not check camera permission. Please try again or type the medicine name.');
        return;
      }

      if (perm.status !== 'granted') {
        console.warn('[camera_permission] denied', source, perm.status);
        setStatusNote(
          source === 'camera'
            ? 'Camera permission denied. Enable it in device Settings or pick from Photos.'
            : 'Photos permission denied. Enable it in device Settings or use Camera.'
        );
        return;
      }

      let result;
      try {
        const options: ImagePicker.ImagePickerOptions = {
          mediaTypes: ['images'],
          allowsEditing: false,
          quality: 0.7,
          exif: false,
        };
        result =
          source === 'camera'
            ? await ImagePicker.launchCameraAsync(options)
            : await ImagePicker.launchImageLibraryAsync(options);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn('[picker_result]', msg);
        setStatusNote(`Could not open ${source}. Please try again or type the medicine name.`);
        return;
      }

      if (result.canceled) return;
      const rawAsset = result.assets?.[0];
      if (!rawAsset?.uri) {
        console.warn('[picker_result] missing uri');
        setStatusNote('No image was returned. Please try again.');
        return;
      }

      setScanning(true);
      setStatusNote('Uploading and reading the medicine strip (up to 30s)…');
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        let uploadUri = rawAsset.uri;
        let fileName = rawAsset.fileName || `strip-${Date.now()}.jpg`;
        let mimeType = rawAsset.mimeType || 'image/jpeg';

        // Always convert HEIC, oversized, missing-dimension, or >4MB photos to JPEG.
        const isHeic =
          /heic|heif/i.test(mimeType) ||
          /\.heic$|\.heif$/i.test(fileName) ||
          /\.heic(?:[?#]|$)|\.heif(?:[?#]|$)/i.test(rawAsset.uri);
        const missingDims = !rawAsset.width || !rawAsset.height;
        const tooLargeDims = Math.max(rawAsset.width || 0, rawAsset.height || 0) > 1600;
        const tooLargeBytes = typeof rawAsset.fileSize === 'number' && rawAsset.fileSize > 4 * 1024 * 1024;
        if (isHeic || missingDims || tooLargeDims || tooLargeBytes || !mimeType.startsWith('image/')) {
          const prepared = await prepareStripImage(rawAsset.uri, rawAsset.width, rawAsset.height);
          uploadUri = prepared.uri;
          fileName = `strip-${Date.now()}.jpg`;
          mimeType = 'image/jpeg';
        }

        if (controller.signal.aborted) {
          setStatusNote(null);
          return;
        }

        const asset: SelectedScanAsset = { uri: uploadUri, fileName, mimeType };
        const res = await scanStripApi(apiBaseUrl, {
          imageUri: asset.uri,
          fileName: asset.fileName,
          mimeType: asset.mimeType,
          baseline,
          labs,
          signal: controller.signal,
        });

        if (res.aborted) {
          setStatusNote(null);
          return;
        }
        if (res.timedOut || res.error?.code === 'NETWORK_ERROR') {
          if (res.detail) console.warn('[scan_http]', res.detail);
          setStatusNote(stripDebugTags(res.detail || 'Could not reach the scanner. Please try again.'));
          return;
        }
        onScanComplete(asset, res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn('[scan_http]', msg);
        setStatusNote('Could not prepare or upload this photo. Please try another photo.');
      } finally {
        abortRef.current = null;
        setScanning(false);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleClose = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    setBusy(false);
    setScanning(false);
    setStatusNote(null);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, spacing.xl) },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>Scan a medicine strip</Text>
            <Pressable
              onPress={handleClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close scanner"
            >
              <X size={22} strokeWidth={1.85} color={colors.inkSecondary} />
            </Pressable>
          </View>

          <Text style={styles.subtitle}>
            Take a clear photo of the strip name in good light. Tilt slightly to reduce shiny glare.
          </Text>

          {scanning ? (
            <View style={styles.loadingCard}>
              <ActivityIndicator size="large" color={colors.ink} />
              <Text style={styles.loadingText}>{statusNote}</Text>
              <Pressable
                onPress={() => {
                  abortRef.current?.abort();
                }}
                style={styles.cancelPill}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.actions}>
              <Pressable
                onPress={() => void pickAndScan('camera')}
                disabled={busy}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                style={[styles.cameraBtn, busy && styles.btnBusy]}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={colors.surface} />
                ) : (
                  <Camera size={22} strokeWidth={1.9} color={colors.surface} />
                )}
                <Text style={styles.cameraBtnText}>
                  {busy ? 'Opening camera…' : 'Open camera'}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void pickAndScan('library')}
                disabled={busy}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                style={[styles.libraryBtn, busy && styles.btnBusy]}
              >
                <ImageIcon size={21} strokeWidth={1.85} color={colors.ink} />
                <Text style={styles.libraryBtnText}>Choose from photos</Text>
              </Pressable>
            </View>
          )}

          {!scanning && statusNote ? (
            <View style={styles.errorBox} accessibilityRole="alert">
              <AlertTriangle size={18} strokeWidth={1.9} color={colors.warningInk} />
              <Text style={styles.errorText}>{statusNote}</Text>
            </View>
          ) : null}

          <Text style={styles.caption}>
            Supports JPEG, PNG, WebP (up to 8 MB). Photos are checked once and not saved.
          </Text>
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
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    gap: spacing.lg,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.borderStrong,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: fonts.displaySemibold,
    fontSize: 22,
    color: colors.ink,
  },
  closeBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 23,
    color: colors.inkSecondary,
  },
  actions: {
    gap: spacing.md,
  },
  cameraBtn: {
    minHeight: layout.careLinkCtaHeight,
    backgroundColor: colors.cta,
    borderRadius: radii.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  cameraBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 17,
    color: colors.surface,
  },
  libraryBtn: {
    minHeight: layout.primaryCtaHeight,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  libraryBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.ink,
  },
  btnBusy: {
    opacity: 0.7,
  },
  loadingCard: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.md,
  },
  loadingText: {
    fontFamily: fonts.medium,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
    textAlign: 'center',
  },
  cancelPill: {
    minHeight: 44,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  cancelText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.warningBg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.panel,
    padding: spacing.lg,
  },
  errorText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  caption: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
    color: colors.inkMutedOnWhite,
    textAlign: 'center',
  },
});
