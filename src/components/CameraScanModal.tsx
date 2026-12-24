import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Camera, Image as ImageIcon, X } from 'lucide-react-native';
import {
  prepareStripImage,
  scanStripApi,
  type ScanStripResult,
} from '../lib/apiClient';
import type { ApiLabs } from '../lib/apiAdapter';
import { colors, fonts, layout, radii, spacing } from '../theme/tokens';

interface Props {
  visible: boolean;
  apiBaseUrl: string;
  baseline: string[];
  labs: ApiLabs;
  onClose: () => void;
  onScanComplete: (imageUri: string, result: ScanStripResult) => void;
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
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [scanning, setScanning] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const runUpload = async (rawUri: string, width?: number, height?: number) => {
    setScanning(true);
    setStatusNote('Reading the medicine strip…');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const prepared = await prepareStripImage(rawUri, width, height);
      if (controller.signal.aborted) {
        setStatusNote(null);
        return;
      }
      const res = await scanStripApi(apiBaseUrl, {
        imageUri: prepared.uri,
        baseline,
        labs,
        signal: controller.signal,
      });
      if (res.aborted) {
        setStatusNote(null);
        return;
      }
      if (res.timedOut || res.error?.code === 'NETWORK_ERROR') {
        setStatusNote(
          res.timedOut
            ? 'This photo took too long to read. Please try again in good light, or type the medicine name.'
            : 'Could not reach the scanner right now. Please type the medicine name on the Home screen.'
        );
        return;
      }
      onScanComplete(prepared.uri, res);
    } catch {
      setStatusNote('Could not read that photo. Please try again or pick from your photos.');
    } finally {
      abortRef.current = null;
      setScanning(false);
    }
  };

  const handleCapture = async () => {
    if (!cameraRef.current || scanning) return;
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.85 });
      if (photo?.uri) {
        await runUpload(photo.uri, photo.width, photo.height);
      }
    } catch {
      setStatusNote('Could not take photo. Try choosing from your photos below.');
    }
  };

  const handlePickLibrary = async () => {
    if (scanning) return;
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
      });
      const asset = picked.canceled ? null : picked.assets[0];
      if (asset?.uri) {
        await runUpload(asset.uri, asset.width, asset.height);
      }
    } catch {
      setStatusNote('Could not open photos. Please try again.');
    }
  };

  const handleCancelScan = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setScanning(false);
    setStatusNote(null);
  };

  const hasPermission = Boolean(permission?.granted);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, spacing.md) }]}>
          <Text style={styles.topTitle}>Scan medicine strip</Text>
          <Pressable
            onPress={() => {
              abortRef.current?.abort();
              onClose();
            }}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close scanner"
          >
            <X size={24} strokeWidth={1.75} color={colors.surface} />
          </Pressable>
        </View>

        <View style={styles.previewWrap}>
          {hasPermission ? (
            <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" />
          ) : (
            <View style={styles.permissionCard}>
              <Camera size={32} strokeWidth={1.75} color={colors.surface} />
              <Text style={styles.permissionTitle}>Camera permission needed</Text>
              <Text style={styles.permissionBody}>
                Allow camera access to scan a medicine strip, or pick a photo from your phone.
              </Text>
              <Pressable
                onPress={() => {
                  void requestPermission();
                }}
                style={styles.grantBtn}
              >
                <Text style={styles.grantBtnText}>Allow camera</Text>
              </Pressable>
            </View>
          )}

          {hasPermission ? (
            <View style={styles.overlay} pointerEvents="none">
              <View style={styles.frame} />
              <View style={styles.tipChip}>
                <Text style={styles.tipText}>Tilt slightly to avoid shiny glare</Text>
              </View>
            </View>
          ) : null}

          {scanning ? (
            <View style={styles.scanningOverlay}>
              <ActivityIndicator size="large" color={colors.surface} />
              <Text style={styles.scanningText}>Reading the medicine strip…</Text>
              <Pressable onPress={handleCancelScan} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View style={[styles.bottomControls, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
          <Text style={styles.caption}>
            Photos are checked once and never saved.
          </Text>
          {statusNote ? <Text style={styles.statusNote}>{statusNote}</Text> : null}

          <View style={styles.btnRow}>
            <Pressable
              onPress={handlePickLibrary}
              disabled={scanning}
              style={styles.libBtn}
              accessibilityRole="button"
            >
              <ImageIcon size={20} strokeWidth={1.75} color={colors.ink} />
              <Text style={styles.libBtnText}>Photos</Text>
            </Pressable>

            <Pressable
              onPress={handleCapture}
              disabled={!hasPermission || scanning}
              style={[
                styles.captureBtn,
                (!hasPermission || scanning) && styles.disabledBtn,
              ]}
              accessibilityRole="button"
            >
              <Camera size={20} strokeWidth={1.75} color={colors.surface} />
              <Text style={styles.captureBtnText}>Take photo</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.ink,
  },
  topBar: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.ink,
  },
  topTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 20,
    color: colors.surface,
  },
  closeBtn: {
    minWidth: layout.minTouch,
    minHeight: layout.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewWrap: {
    flex: 1,
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
  },
  frame: {
    width: '86%',
    height: 190,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.88)',
    borderRadius: 20,
  },
  tipChip: {
    backgroundColor: 'rgba(17, 24, 39, 0.8)',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
  },
  tipText: {
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.surface,
  },
  permissionCard: {
    margin: spacing.xl,
    padding: spacing.xl,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    gap: spacing.md,
  },
  permissionTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 20,
    color: colors.surface,
  },
  permissionBody: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: '#CBD5E1',
    textAlign: 'center',
  },
  grantBtn: {
    minHeight: layout.minTouch,
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grantBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  scanningOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.cameraScrim,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
  },
  scanningText: {
    fontFamily: fonts.medium,
    fontSize: 16,
    color: colors.surface,
    textAlign: 'center',
  },
  cancelBtn: {
    minHeight: layout.minTouch,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.surface,
  },
  bottomControls: {
    backgroundColor: colors.surface,
    padding: spacing.lg,
    gap: spacing.sm,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  caption: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.inkSecondary,
    textAlign: 'center',
  },
  statusNote: {
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 20,
    color: colors.warningInk,
    textAlign: 'center',
  },
  btnRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  libBtn: {
    flex: 1,
    minHeight: layout.primaryCtaHeight,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
  },
  libBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.ink,
  },
  captureBtn: {
    flex: 1.35,
    minHeight: layout.primaryCtaHeight,
    borderRadius: radii.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.cta,
  },
  captureBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.surface,
  },
  disabledBtn: {
    backgroundColor: colors.disabledBg,
  },
});
