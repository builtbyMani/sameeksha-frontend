import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Droplets,
  HelpCircle,
  Mic,
  Square,
  Volume2,
} from 'lucide-react-native';
import { useVoiceAssistant } from '../hooks/useVoiceAssistant';
import {
  getRotatingVoiceExample,
  getVoiceGatePresentation,
  VOICE_EXAMPLE_CHIPS,
  type VoiceLabs,
  type VoiceLastScan,
} from '../lib/voiceLogic';
import { colors, fonts, layout, radii, spacing } from '../theme/tokens';

interface Props {
  apiBaseUrl: string;
  regimenBrands: string[];
  lastScan: VoiceLastScan | null;
  labs: VoiceLabs;
  onRequireConfirm?: () => void;
}

export function VoiceAssistantBar({
  apiBaseUrl,
  regimenBrands,
  lastScan,
  labs,
  onRequireConfirm,
}: Props) {
  const voice = useVoiceAssistant({
    apiBaseUrl,
    regimenBrands,
    lastScan,
    labs,
    onRequireConfirm,
  });

  const pulse = useRef(new Animated.Value(0.4)).current;
  // Rotating "ask anything" example under the chips; paused while the
  // assistant is busy so it never changes mid-question or mid-answer.
  const [exampleTick, setExampleTick] = useState(0);
  useEffect(() => {
    if (voice.phase !== 'idle') return;
    const id = setInterval(() => setExampleTick((t) => t + 1), 4000);
    return () => clearInterval(id);
  }, [voice.phase]);

  useEffect(() => {
    if (voice.phase === 'listening' || voice.phase === 'speaking') {
      const anim = Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, {
            toValue: 1,
            duration: 520,
            useNativeDriver: true,
          }),
          Animated.timing(pulse, {
            toValue: 0.4,
            duration: 520,
            useNativeDriver: true,
          }),
        ])
      );
      anim.start();
      return () => anim.stop();
    }
    pulse.setValue(0.4);
  }, [pulse, voice.phase]);

  const isTe = voice.language === 'te-IN';
  // Chips must not interrupt a recording or an in-flight STT/query check;
  // while speaking they stay tappable so a new question can cut in.
  const chipsDisabled = voice.phase === 'listening' || voice.phase === 'checking';
  const micDisabled = voice.phase === 'checking';
  const micLabel =
    voice.phase === 'listening'
      ? isTe
        ? 'వింటున్నాను… ఆపడానికి నొక్కండి'
        : 'Listening… tap to finish'
      : voice.phase === 'checking'
      ? isTe
        ? 'తనిఖీ చేస్తున్నాను…'
        : 'Checking…'
      : voice.phase === 'speaking'
      ? isTe
        ? 'చెబుతున్నాను… ఆపడానికి నొక్కండి'
        : 'Speaking… tap to stop'
      : isTe
      ? 'అడగడానికి నొక్కండి'
      : 'Tap to ask';

  const gate = voice.answer
    ? getVoiceGatePresentation(voice.answer.safetyGate, voice.answer.language, {
        evaluationSource: voice.answer.evaluationSource,
        health: voice.health,
        fromCache: voice.answer.fromCache,
        cachedAtMs: voice.answer.cachedAtMs,
      })
    : null;

  const cachedAgeSeconds =
    voice.answer?.fromCache &&
    typeof voice.answer.cachedAtMs === 'number' &&
    Number.isFinite(voice.answer.cachedAtMs)
      ? Math.max(0, Math.floor((Date.now() - voice.answer.cachedAtMs) / 1000))
      : null;
  const cachedLabel = voice.answer?.fromCache
    ? voice.answer.language === 'te-IN'
      ? cachedAgeSeconds == null
        ? 'కాష్ చేసిన సమాధానం'
        : `కాష్ చేసిన సమాధానం · ${cachedAgeSeconds} సెకన్ల క్రితం`
      : cachedAgeSeconds == null
      ? 'Cached answer'
      : `Cached answer · ${cachedAgeSeconds}s ago`
    : null;

  const gateStyle =
    gate?.tone === 'urgent' || gate?.tone === 'major'
      ? { bg: colors.dangerBg, border: colors.dangerBorder, ink: colors.dangerInk, Icon: AlertCircle }
      : gate?.tone === 'caution'
      ? { bg: colors.warningBg, border: colors.warningBorder, ink: colors.warningInk, Icon: AlertTriangle }
      : gate?.tone === 'topical'
      ? { bg: colors.pastelBlue, border: colors.pastelBlueBorder, ink: colors.topicalInk, Icon: Droplets }
      : gate?.tone === 'safe'
      ? { bg: colors.pastelMint, border: colors.pastelMintBorder, ink: colors.safeInk, Icon: CheckCircle2 }
      : { bg: colors.pastelSand, border: colors.pastelSandBorder, ink: colors.inkSecondary, Icon: HelpCircle };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.heading}>
          {isTe ? 'వాయిస్ సహాయకుడు' : 'Ask by voice'}
        </Text>

        <View style={styles.langToggle}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              voice.setLanguage('en-IN');
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: voice.language === 'en-IN' }}
            style={[
              styles.langPill,
              voice.language === 'en-IN' && styles.langPillActive,
            ]}
          >
            <Text
              style={[
                styles.langText,
                voice.language === 'en-IN' && styles.langTextActive,
              ]}
            >
              English
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              voice.setLanguage('te-IN');
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: voice.language === 'te-IN' }}
            style={[
              styles.langPill,
              voice.language === 'te-IN' && styles.langPillActive,
            ]}
          >
            <Text
              style={[
                styles.langText,
                voice.language === 'te-IN' && styles.langTextActive,
              ]}
            >
              తెలుగు
            </Text>
          </Pressable>
        </View>
      </View>

      <Pressable
        onPress={() => {
          void Haptics.selectionAsync().catch(() => {});
          void voice.toggleMic();
        }}
        disabled={micDisabled}
        accessibilityRole="button"
        accessibilityState={{ disabled: micDisabled }}
        style={[
          styles.micBtn,
          voice.phase === 'listening' && styles.micBtnListening,
          micDisabled && styles.micBtnDisabled,
        ]}
      >
        {voice.phase === 'checking' ? (
          <ActivityIndicator color={colors.surface} />
        ) : voice.phase === 'listening' ? (
          <Square size={18} strokeWidth={2.2} fill={colors.surface} color={colors.surface} />
        ) : voice.phase === 'speaking' ? (
          <Volume2 size={20} strokeWidth={2} color={colors.surface} />
        ) : (
          <Mic size={20} strokeWidth={2} color={colors.surface} />
        )}
        <Text style={styles.micBtnText}>{micLabel}</Text>
        {(voice.phase === 'listening' || voice.phase === 'speaking') ? (
          <View style={styles.waveRow}>
            {[0.6, 1, 0.7].map((h, i) => (
              <Animated.View
                key={i}
                style={[
                  styles.waveBar,
                  {
                    height: 16 * h,
                    opacity: pulse,
                  },
                ]}
              />
            ))}
          </View>
        ) : null}
      </Pressable>

      <View style={styles.chipsWrap}>
        {voice.chips.map((chip) => (
          <Pressable
            key={chip.id}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              voice.askChip(chip.transcript);
            }}
            disabled={chipsDisabled}
            accessibilityRole="button"
            accessibilityState={{ disabled: chipsDisabled }}
            style={[styles.chip, chipsDisabled && styles.chipDisabled]}
          >
            <Text style={styles.chipText}>{chip.label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.examplesLabel}>
        {isTe
          ? 'ఇంకా ఇలా కూడా అడగవచ్చు — లేదా మీ సొంత మాటల్లో అడగండి:'
          : 'You can also ask — or use your own words:'}
      </Text>
      <View style={styles.chipsWrap}>
        {VOICE_EXAMPLE_CHIPS[voice.language].map((chip) => (
          <Pressable
            key={chip.id}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              voice.askChip(chip.transcript);
            }}
            disabled={chipsDisabled}
            accessibilityRole="button"
            accessibilityState={{ disabled: chipsDisabled }}
            style={[styles.chip, chipsDisabled && styles.chipDisabled]}
          >
            <Text style={styles.chipText}>{chip.label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.askAnythingHint}>
        {isTe ? 'ఏదైనా అడగండి — ఉదాహరణకు: ' : 'Ask anything — try: “'}
        {getRotatingVoiceExample(voice.language, exampleTick)}
        {isTe ? '' : '”'}
      </Text>

      {voice.errorNote ? (
        <View style={styles.errorNote} accessibilityRole="alert">
          <AlertTriangle size={16} strokeWidth={1.9} color={colors.warningInk} />
          <Text style={styles.errorText}>{voice.errorNote}</Text>
        </View>
      ) : null}

      {voice.permissionBlocked ? (
        <Pressable
          onPress={voice.openAppSettings}
          accessibilityRole="button"
          style={styles.settingsBtn}
        >
          <Text style={styles.settingsBtnText}>
            {isTe ? 'సెట్టింగ్‌లు తెరవండి' : 'Open Settings'}
          </Text>
        </Pressable>
      ) : null}

      {voice.answer && gate ? (
        <View
          accessibilityRole={
            gate.tone === 'urgent' || gate.tone === 'major' ? 'alert' : undefined
          }
          style={[
            styles.answerCard,
            { backgroundColor: gateStyle.bg, borderColor: gateStyle.border },
          ]}
        >
          <View style={styles.answerHead}>
            <View style={styles.gateBadge}>
              <gateStyle.Icon size={16} strokeWidth={2} color={gateStyle.ink} />
              <Text style={[styles.gateLabel, { color: gateStyle.ink }]}>
                {gate.label}
              </Text>
            </View>
            {cachedLabel || voice.providerBadge ? (
              <View style={styles.answerPills}>
                {cachedLabel ? (
                  <View style={styles.providerPill}>
                    <Text style={styles.providerText}>{cachedLabel}</Text>
                  </View>
                ) : null}
                {voice.providerBadge ? (
                  <View style={styles.providerPill}>
                    <Text style={styles.providerText}>{voice.providerBadge}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          {voice.transcript ? (
            <Text style={styles.transcriptText}>“{voice.transcript}”</Text>
          ) : null}

          <Text style={styles.spokenText}>{voice.answer.spokenText}</Text>

          {voice.answer.requiresScreenConfirm && onRequireConfirm ? (
            <Pressable
              onPress={onRequireConfirm}
              accessibilityRole="button"
              style={styles.confirmBtn}
            >
              <Text style={styles.confirmBtnText}>
                {isTe ? 'తెరపై స్ట్రిప్ నిర్ధారించండి' : 'Confirm strip on screen'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  heading: {
    fontFamily: fonts.displaySemibold,
    fontSize: 20,
    color: colors.ink,
  },
  langToggle: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
    gap: 2,
  },
  langPill: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langPillActive: {
    backgroundColor: colors.ink,
  },
  langText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.inkSecondary,
  },
  langTextActive: {
    color: colors.surface,
  },
  micBtn: {
    minHeight: layout.primaryCtaHeight,
    backgroundColor: colors.cta,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  micBtnListening: {
    backgroundColor: colors.dangerInk,
  },
  micBtnDisabled: {
    opacity: 0.6,
  },
  micBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.surface,
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginLeft: spacing.xs,
  },
  waveBar: {
    width: 3,
    borderRadius: 2,
    backgroundColor: colors.surface,
  },
  chipsWrap: {
    gap: spacing.xs,
  },
  chip: {
    minHeight: 46,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  chipDisabled: {
    opacity: 0.45,
  },
  chipText: {
    fontFamily: fonts.medium,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink,
  },
  examplesLabel: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.inkSecondary,
  },
  askAnythingHint: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkSecondary,
  },
  errorNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.warningBg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.control,
    padding: spacing.md,
  },
  errorText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  settingsBtn: {
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  settingsBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  answerCard: {
    borderWidth: 1,
    borderRadius: radii.panel,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  answerHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  gateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  gateLabel: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  answerPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing.xs,
  },
  providerPill: {
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  providerText: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.inkSecondary,
  },
  transcriptText: {
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.inkSecondary,
  },
  spokenText: {
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 24,
    color: colors.ink,
  },
  confirmBtn: {
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.cta,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xs,
  },
  confirmBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.surface,
  },
});
