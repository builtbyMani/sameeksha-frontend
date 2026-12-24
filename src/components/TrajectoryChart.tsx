import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline, Text as SvgText } from 'react-native-svg';
import { colors, fonts, radii, spacing } from '../theme/tokens';

interface Props {
  egfr: number;
  activeEscalations: number;
}

const WIDTH = 320;
const HEIGHT = 180;
const PAD_L = 34;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 28;
const PLOT_W = WIDTH - PAD_L - PAD_R;
const PLOT_H = HEIGHT - PAD_T - PAD_B;

function xPos(idx: number): number {
  return PAD_L + (PLOT_W / 3) * idx;
}

function yEgfr(val: number): number {
  const clamped = Math.max(10, Math.min(95, val));
  return PAD_T + PLOT_H * (1 - (clamped - 10) / 85);
}

function yEsc(count: number): number {
  const clamped = Math.max(0, Math.min(5, count));
  return PAD_T + PLOT_H * (1 - clamped / 5);
}

export function TrajectoryChart({ egfr, activeEscalations }: Props) {
  const labels = ['6 mo ago', '3 mo ago', '1 mo ago', 'Today'];
  const egfrSeries = [62, 62, 62, egfr];
  const escSeries = [0, 0, 0, activeEscalations];

  const egfrPoints = egfrSeries.map((v, i) => `${xPos(i)},${yEgfr(v)}`).join(' ');
  const escPoints = escSeries.map((v, i) => `${xPos(i)},${yEsc(v)}`).join(' ');
  const escStroke = activeEscalations > 0 ? colors.dangerAccent : colors.ink;

  const summary = `Kidney test steady at 62 for the past 6 months, now ${egfr} today with ${activeEscalations} warning${activeEscalations === 1 ? '' : 's'}.`;

  return (
    <View style={styles.card} accessible accessibilityLabel={summary}>
      <Text style={styles.heading}>Kidney trend</Text>

      <View style={styles.legend}>
        <View style={styles.legendItem}>
          <View style={[styles.swatchDash, { borderColor: colors.brandBlue }]} />
          <Text style={styles.legendText}>Kidney score</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.swatchSolid, { backgroundColor: escStroke }]} />
          <Text style={styles.legendText}>Warnings</Text>
        </View>
      </View>

      <Svg width="100%" height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        {[30, 60, 90].map((v) => (
          <React.Fragment key={v}>
            <Line
              x1={PAD_L}
              y1={yEgfr(v)}
              x2={WIDTH - PAD_R}
              y2={yEgfr(v)}
              stroke={v === 30 ? colors.dangerAccent : colors.border}
              strokeWidth={v === 30 ? 1.25 : 1}
              strokeDasharray={v === 30 ? '4,4' : undefined}
            />
            <SvgText
              x={PAD_L - 8}
              y={yEgfr(v) + 4}
              fontSize={11}
              fontFamily={fonts.medium}
              fill={v === 30 ? colors.dangerInk : colors.inkMutedOnWhite}
              textAnchor="end"
            >
              {v}
            </SvgText>
          </React.Fragment>
        ))}

        <Polyline
          points={egfrPoints}
          fill="none"
          stroke={colors.brandBlue}
          strokeWidth={2.5}
          strokeDasharray="6,4"
        />
        <Polyline
          points={escPoints}
          fill="none"
          stroke={escStroke}
          strokeWidth={2.2}
        />

        {egfrSeries.map((v, i) => (
          <Circle
            key={`e-${i}`}
            cx={xPos(i)}
            cy={yEgfr(v)}
            r={4}
            fill={i === 3 && v < 30 ? colors.dangerAccent : colors.brandBlue}
          />
        ))}
        {escSeries.map((v, i) => (
          <Circle
            key={`r-${i}`}
            cx={xPos(i)}
            cy={yEsc(v)}
            r={4}
            fill={v > 0 ? colors.dangerAccent : colors.ink}
          />
        ))}

        {labels.map((label, i) => (
          <SvgText
            key={label}
            x={xPos(i)}
            y={HEIGHT - 8}
            fontSize={11}
            fontFamily={fonts.medium}
            fill={colors.inkMutedOnWhite}
            textAnchor="middle"
          >
            {label}
          </SvgText>
        ))}
      </Svg>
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
    gap: spacing.sm,
  },
  heading: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
    color: colors.ink,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.lg,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  swatchDash: {
    width: 16,
    height: 0,
    borderTopWidth: 2,
    borderStyle: 'dashed',
  },
  swatchSolid: {
    width: 16,
    height: 2,
  },
  legendText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.inkSecondary,
  },
});
