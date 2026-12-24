import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import * as Haptics from 'expo-haptics';
import { colors, fonts, layout, radii, spacing } from '../theme/tokens';

interface Props {
  egfr: number;
  onChangeEgfr: (value: number) => void;
}

export function LabDriftCard({ egfr, onChangeEgfr }: Props) {
  const prevRef = useRef(egfr);

  useEffect(() => {
    prevRef.current = egfr;
  }, [egfr]);
  const isLow = egfr < 30;
  const isCaution = egfr >= 30 && egfr < 45;

  const statusText = isLow
    ? 'Low — ask doctor'
    : isCaution
    ? 'Needs extra care'
    : 'Normal range';

  const statusColor = isLow
    ? colors.dangerInk
    : isCaution
    ? colors.warningInk
    : colors.safeInk;

  const trackColor = isLow
    ? colors.dangerAccent
    : isCaution
    ? colors.warningAccent
    : colors.brandBlue;

  const cardBg = isLow
    ? colors.dangerBg
    : isCaution
    ? colors.warningBg
    : colors.pastelBlue;

  const cardBorder = isLow
    ? colors.dangerBorder
    : isCaution
    ? colors.warningBorder
    : colors.pastelBlueBorder;

  const handleSlide = (raw: number) => {
    const val = Math.round(raw);
    const prev = prevRef.current;
    if ((prev >= 30 && val < 30) || (prev < 30 && val >= 30)) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    } else if ((prev >= 45 && val < 45) || (prev < 45 && val >= 45)) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }
    prevRef.current = val;
    onChangeEgfr(val);
  };

  const handleReset = () => {
    void Haptics.selectionAsync().catch(() => {});
    prevRef.current = 62;
    onChangeEgfr(62);
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: cardBg, borderColor: cardBorder },
      ]}
    >
      <View style={styles.topRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.eyebrow}>KIDNEY TEST (eGFR)</Text>
          <View style={styles.valueRow}>
            <Text style={styles.number}>{egfr}</Text>
            <Text style={styles.unit}>mL/min</Text>
          </View>
        </View>

        <View style={[styles.statusPill, { backgroundColor: colors.surface }]}>
          <Text style={[styles.statusText, { color: statusColor }]}>{statusText}</Text>
        </View>
      </View>

      <Text style={styles.helper}>
        Adjust to match your latest kidney blood test report.
      </Text>

      <Slider
        style={styles.slider}
        minimumValue={15}
        maximumValue={90}
        step={1}
        value={egfr}
        onValueChange={handleSlide}
        minimumTrackTintColor={trackColor}
        maximumTrackTintColor="#CBD5E1"
        thumbTintColor={colors.ink}
        accessibilityLabel="Kidney test reading"
        accessibilityValue={{ min: 15, max: 90, now: egfr, text: `${egfr} milliliters per minute` }}
      />

      <View style={styles.ticksRow}>
        <Text style={styles.tick}>15 Low</Text>
        <Text style={[styles.tick, { color: colors.dangerInk }]}>30</Text>
        <Text style={[styles.tick, { color: colors.warningInk }]}>45</Text>
        <Text style={styles.tick}>90 Healthy</Text>
      </View>

      {egfr !== 62 ? (
        <Pressable
          onPress={handleReset}
          accessibilityRole="button"
          style={styles.resetPill}
        >
          <Text style={styles.resetText}>Reset to 62</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  eyebrow: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    letterSpacing: 1,
    color: colors.inkSecondary,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.xs,
  },
  number: {
    fontFamily: fonts.displaySemibold,
    fontSize: 40,
    lineHeight: 46,
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  unit: {
    fontFamily: fonts.medium,
    fontSize: 15,
    color: colors.inkSecondary,
  },
  statusPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: 'rgba(17,24,39,0.06)',
  },
  statusText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
  },
  helper: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: colors.inkSecondary,
  },
  slider: {
    width: '100%',
    height: layout.minTouch,
    marginTop: spacing.xs,
  },
  ticksRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  tick: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  resetPill: {
    alignSelf: 'flex-start',
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    justifyContent: 'center',
    marginTop: spacing.xs,
  },
  resetText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.ink,
  },
});
