import { useState } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH, SecondaryButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { fractionOf, hexToHsv, hsvToHex, type Hsv } from '@/lib/color';
import { TEAM_PALETTE } from '@/lib/team';

const SQUARE_HEIGHT = 160;
const HUE_HEIGHT = 28;
const HUE_STOPS = [0, 60, 120, 180, 240, 300, 360];

/**
 * One team colour (D-138): palette swatches, a spectrum (saturation/brightness square and a hue
 * bar, behind "Custom colour"), and the hex field. All three edit the same `#RRGGBB` text; "None"
 * (or a blank hex) clears it.
 */
export function ColorField({
  label,
  value,
  error,
  onChange,
}: {
  label: string;
  value: string;
  error?: string;
  onChange: (next: string) => void;
}) {
  const theme = useTheme();
  const current = value.trim().toUpperCase();
  const chips = [{ name: 'None', hex: '' }, ...TEAM_PALETTE];
  const [spectrumOpen, setSpectrumOpen] = useState(false);
  return (
    <View style={styles.field}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <View style={styles.swatches} accessibilityRole="radiogroup">
        {chips.map((chip) => {
          const selected = chip.hex === current;
          return (
            <Pressable
              key={chip.name}
              accessibilityRole="radio"
              accessibilityLabel={`${label} ${chip.name}`}
              accessibilityState={{ selected }}
              hitSlop={4}
              onPress={() => onChange(chip.hex)}
              style={({ pressed }) => [
                styles.swatch,
                {
                  backgroundColor: chip.hex || theme.surfaceContainer,
                  borderColor: selected ? theme.onSurface : 'transparent',
                },
                pressed && styles.pressed,
              ]}>
              {chip.hex ? null : (
                <ThemedText type="small" themeColor="onSurfaceVariant">
                  None
                </ThemedText>
              )}
            </Pressable>
          );
        })}
      </View>
      <SecondaryButton
        label={spectrumOpen ? 'Hide custom colour' : 'Custom colour'}
        accessibilityLabel={`${spectrumOpen ? 'Hide' : 'Show'} custom ${label.toLowerCase()}`}
        onPress={() => setSpectrumOpen((open) => !open)}
      />
      {spectrumOpen ? <ColorSpectrum label={label} value={value} onChange={onChange} /> : null}
      <TextField
        label={`${label} hex`}
        value={value}
        onChangeText={onChange}
        placeholder="#1F6FEB"
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={7}
        error={error}
      />
    </View>
  );
}

/**
 * The spectrum: drag (or tap) in the square for saturation (left to right) and brightness (top
 * to bottom), and on the bar for hue. The hue is kept here, so dragging to grey or black and back
 * does not lose it.
 */
export function ColorSpectrum({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const theme = useTheme();
  const parsed = hexToHsv(value);
  const [hue, setHue] = useState(parsed?.h ?? 210);
  const [width, setWidth] = useState(0);
  // A grey has no hue of its own: keep the one picked on the bar.
  const hsv: Hsv = parsed ? { ...parsed, h: parsed.s === 0 || parsed.v === 0 ? hue : parsed.h } : { h: hue, s: 1, v: 1 };
  const hueHex = hsvToHex({ h: hsv.h, s: 1, v: 1 });

  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const pickSquare = (e: GestureResponderEvent) => {
    const s = fractionOf(e.nativeEvent.locationX, width);
    const v = 1 - fractionOf(e.nativeEvent.locationY, SQUARE_HEIGHT);
    onChange(hsvToHex({ h: hsv.h, s, v }));
  };
  const pickHue = (e: GestureResponderEvent) => {
    const h = fractionOf(e.nativeEvent.locationX, width) * 360;
    setHue(h);
    onChange(hsvToHex({ h, s: parsed ? hsv.s : 1, v: parsed ? hsv.v : 1 }));
  };
  const drag = (pick: (e: GestureResponderEvent) => void) => ({
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    // Keep the drag when the surrounding ScrollView would like to scroll instead.
    onResponderTerminationRequest: () => false,
    onResponderGrant: pick,
    onResponderMove: pick,
  });

  return (
    <View style={styles.spectrum} onLayout={onLayout}>
      <View
        accessibilityLabel={`${label} saturation and brightness`}
        style={[styles.square, { borderColor: theme.outline }]}
        {...drag(pickSquare)}>
        <Svg width="100%" height={SQUARE_HEIGHT} pointerEvents="none">
          <Defs>
            <LinearGradient id="sat" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity="1" />
              <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
            </LinearGradient>
            <LinearGradient id="val" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#000000" stopOpacity="0" />
              <Stop offset="1" stopColor="#000000" stopOpacity="1" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill={hueHex} />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#sat)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#val)" />
        </Svg>
        {parsed ? (
          <View
            pointerEvents="none"
            style={[
              styles.thumb,
              { left: hsv.s * width - THUMB / 2, top: (1 - hsv.v) * SQUARE_HEIGHT - THUMB / 2, backgroundColor: value },
            ]}
          />
        ) : null}
      </View>
      <View
        accessibilityLabel={`${label} hue`}
        style={[styles.hue, { borderColor: theme.outline }]}
        {...drag(pickHue)}>
        <Svg width="100%" height={HUE_HEIGHT} pointerEvents="none">
          <Defs>
            <LinearGradient id="hue" x1="0" y1="0" x2="1" y2="0">
              {HUE_STOPS.map((h) => (
                <Stop key={h} offset={String(h / 360)} stopColor={hsvToHex({ h, s: 1, v: 1 })} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#hue)" />
        </Svg>
        <View
          pointerEvents="none"
          style={[styles.hueThumb, { left: (hsv.h / 360) * width - 3, borderColor: theme.onSurface }]}
        />
      </View>
    </View>
  );
}

const THUMB = 22;

const styles = StyleSheet.create({
  field: { gap: Spacing.sm },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  swatch: {
    minWidth: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: Spacing.sm,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xs,
  },
  pressed: { opacity: 0.6 },
  spectrum: { gap: Spacing.sm },
  square: { height: SQUARE_HEIGHT, borderRadius: Radius.default, borderWidth: 1, overflow: 'hidden' },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    boxShadow: '0 0 0 1px rgba(0,0,0,0.6)',
  },
  hue: { height: HUE_HEIGHT, borderRadius: Radius.default, borderWidth: 1, overflow: 'hidden' },
  hueThumb: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 6,
    borderWidth: 2,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.4)',
  },
});
