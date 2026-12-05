/**
 * Hold for 2 seconds to send: quick enough in an emergency, hard to trigger by accident in a pocket.
 * Screen-reader users activate it and confirm in a dialog instead of holding.
 */
import { useState } from 'react';
import { Alert, Animated, Easing, Pressable, StyleSheet, Vibration, View } from 'react-native';

import { colors, radius, space } from '@/theme';
import { AppText } from './AppText';

const HOLD_MS = 2_000;

export function SosButton({ label, onSend, disabled }: { label: string; onSend: () => void; disabled?: boolean }) {
  const [progress] = useState(() => new Animated.Value(0));
  const [holding, setHolding] = useState(false);

  const start = () => {
    if (disabled) return;
    setHolding(true);
    Vibration.vibrate(60);
    Animated.timing(progress, { toValue: 1, duration: HOLD_MS, easing: Easing.linear, useNativeDriver: false }).start(
      ({ finished }) => {
        setHolding(false);
        progress.setValue(0);
        if (finished) {
          Vibration.vibrate([0, 200, 100, 200]);
          onSend();
        }
      },
    );
  };
  const cancel = () => {
    progress.stopAnimation();
    progress.setValue(0);
    setHolding(false);
  };
  const confirm = () =>
    Alert.alert('Send SOS?', label, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Send SOS', style: 'destructive', onPress: onSend },
    ]);

  const width = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  return (
    <Pressable
      onPressIn={start}
      onPressOut={cancel}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Hold for two seconds to send. With a screen reader, activate and confirm."
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={confirm}
      style={[styles.button, disabled && styles.disabled]}
    >
      <Animated.View style={[styles.fill, { width }]} />
      <View style={styles.content}>
        <AppText variant="title" color="#FFFFFF">
          SOS
        </AppText>
        <AppText variant="bodyStrong" color="#FFFFFF">
          {holding ? 'Keep holding…' : label}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 96,
    borderRadius: radius.lg,
    backgroundColor: colors.dangerSolid,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.5 },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: '#8E1F1F' },
  content: { alignItems: 'center', gap: space.xs, padding: space.md },
});
