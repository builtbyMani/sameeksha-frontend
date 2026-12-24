import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  Pill,
  ScanLine,
  Settings,
  WifiOff,
  X,
} from 'lucide-react-native';
import type { NormalizedHealth } from '../../src/lib/apiAdapter';
import { fetchBackendHealth } from '../../src/lib/apiClient';
import { useAppState } from '../../src/state/AppContext';
import { colors, fonts, layout, radii, spacing } from '../../src/theme/tokens';

function BrandHeader() {
  const insets = useSafeAreaInsets();
  const { health, apiBaseUrl, setApiBaseUrl } = useAppState();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(apiBaseUrl);
  const [checking, setChecking] = useState(false);
  const [draftHealth, setDraftHealth] = useState<NormalizedHealth | null>(null);

  const displayedHealth = draftHealth || health;
  const isOnline = displayedHealth.reachable && displayedHealth.status === 'ready';
  const isDegraded = displayedHealth.reachable && displayedHealth.status !== 'ready';
  const dotColor =
    health.reachable && health.status === 'ready'
      ? colors.safeInk
      : colors.warningAccent;

  const openSettings = () => {
    setDraftUrl(apiBaseUrl);
    setDraftHealth(null);
    setChecking(false);
    setSettingsOpen(true);
  };

  const handleCheckDraft = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const checked = await fetchBackendHealth(draftUrl);
      setDraftHealth(checked);
    } finally {
      setChecking(false);
    }
  };

  const saveSettings = () => {
    setApiBaseUrl(draftUrl);
    setDraftHealth(null);
    setSettingsOpen(false);
  };

  return (
    <>
      <View
        style={[
          styles.header,
          { paddingTop: Math.max(insets.top, spacing.sm) },
        ]}
      >
        <View style={styles.brandRow}>
          <View style={styles.pillMark}>
            <Text style={styles.pillMarkText}>S</Text>
          </View>
          <Text maxFontSizeMultiplier={1.25} style={styles.wordmark}>
            SANJEEVANI
          </Text>
          <View style={styles.brandDot} />
        </View>

        <Pressable
          onPress={openSettings}
          accessibilityRole="button"
          accessibilityLabel={
            isOnline ? 'Connection settings (online)' : 'Connection settings (offline)'
          }
          style={styles.settingsBtn}
          hitSlop={6}
        >
          <Settings size={20} strokeWidth={1.75} color={colors.ink} />
          <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
        </Pressable>
      </View>

      <Modal
        visible={settingsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSettingsOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Settings</Text>
              <Pressable
                onPress={() => setSettingsOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Close settings"
                style={styles.closeBtn}
              >
                <X size={22} strokeWidth={1.75} color={colors.inkSecondary} />
              </Pressable>
            </View>

            <View
              style={[
                styles.statusCard,
                {
                  backgroundColor: isOnline
                    ? colors.pastelMint
                    : isDegraded
                    ? colors.warningBg
                    : colors.pastelSand,
                  borderColor: isOnline
                    ? colors.pastelMintBorder
                    : isDegraded
                    ? colors.warningBorder
                    : colors.pastelSandBorder,
                },
              ]}
            >
              {isOnline ? (
                <CheckCircle2 size={18} strokeWidth={1.85} color={colors.safeInk} />
              ) : isDegraded ? (
                <AlertTriangle size={18} strokeWidth={1.85} color={colors.warningInk} />
              ) : (
                <WifiOff size={18} strokeWidth={1.85} color={colors.inkSecondary} />
              )}
              <Text style={styles.statusCopy}>
                {isOnline
                  ? 'Connected for full medicine checks and strip scanning.'
                  : isDegraded
                  ? 'Connected, but full medicine database or scanner is limited.'
                  : 'Working offline with basic built-in checks.'}
              </Text>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.inputLabel}>Server address</Text>
              <TextInput
                value={draftUrl}
                onChangeText={(val) => {
                  setDraftUrl(val);
                  if (draftHealth) setDraftHealth(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="http://192.168.1.10:8000"
                placeholderTextColor={colors.inkMutedOnWhite}
                style={styles.input}
              />
              <Text style={styles.helperText}>
                Leave as default unless connecting to another computer on your Wi-Fi.
              </Text>
            </View>

            <View style={styles.actions}>
              <Pressable
                onPress={() => {
                  void handleCheckDraft();
                }}
                disabled={checking}
                accessibilityRole="button"
                accessibilityState={{ busy: checking }}
                style={styles.secondaryBtn}
              >
                {checking ? (
                  <ActivityIndicator size="small" color={colors.ink} />
                ) : (
                  <Text style={styles.secondaryBtnText}>Check again</Text>
                )}
              </Pressable>
              <Pressable
                onPress={saveSettings}
                accessibilityRole="button"
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>Save</Text>
              </Pressable>
            </View>

            <Text style={styles.disclaimer}>
              For guidance only. Always confirm medicine changes with your doctor or pharmacist.
            </Text>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, spacing.sm);

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <BrandHeader />
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.ink,
          tabBarInactiveTintColor: colors.inkMutedOnWhite,
          tabBarStyle: {
            backgroundColor: colors.surface,
            borderTopColor: colors.border,
            borderTopWidth: 1,
            height: layout.tabBarHeight + bottomPad,
            paddingTop: spacing.sm,
            paddingBottom: bottomPad,
          },
          tabBarLabelStyle: {
            fontFamily: fonts.semibold,
            fontSize: 13,
            marginTop: 2,
          },
          tabBarAllowFontScaling: true,
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Home',
            tabBarIcon: ({ color, focused }) => (
              <ScanLine size={23} strokeWidth={focused ? 2.2 : 1.75} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="sandbox"
          options={{
            title: 'Compare',
            tabBarIcon: ({ color, focused }) => (
              <GitCompareArrows size={23} strokeWidth={focused ? 2.2 : 1.75} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="care-link"
          options={{
            title: 'Medicines',
            tabBarIcon: ({ color, focused }) => (
              <Pill size={23} strokeWidth={focused ? 2.2 : 1.75} color={color} />
            ),
          }}
        />
      </Tabs>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    minHeight: layout.headerMinHeight,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  pillMark: {
    width: 34,
    height: 24,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillMarkText: {
    fontFamily: fonts.displayBold,
    fontSize: 13,
    color: colors.surface,
    letterSpacing: 0.4,
  },
  wordmark: {
    fontFamily: fonts.displayBold,
    fontSize: 16,
    color: colors.ink,
    letterSpacing: 2.6,
  },
  brandDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.brandBlue,
    opacity: 0.85,
  },
  settingsBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  statusDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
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
  statusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.control,
    borderWidth: 1,
  },
  statusCopy: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  fieldGroup: {
    gap: spacing.xs,
  },
  inputLabel: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.ink,
  },
  input: {
    minHeight: layout.minTouch,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.control,
    paddingHorizontal: spacing.md,
    fontFamily: fonts.regular,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.surfaceSubtle,
  },
  helperText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
    color: colors.inkMutedOnWhite,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: layout.minTouch,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  secondaryBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  primaryBtn: {
    flex: 1,
    minHeight: layout.minTouch,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cta,
  },
  primaryBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.surface,
  },
  disclaimer: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
    color: colors.inkMutedOnWhite,
    textAlign: 'center',
  },
});
