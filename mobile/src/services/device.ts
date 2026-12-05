import * as Application from 'expo-application';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

export const appVersion = Application.nativeApplicationVersion ?? 'unknown';
export const buildNumber = Application.nativeBuildVersion ?? 'unknown';

/** Sent at sign-in so the worker and their administrator can recognise each signed-in device. */
export function deviceInfo() {
  return {
    device_name: Device.modelName ?? null,
    platform: Platform.OS === 'android' ? 'android' : Platform.OS === 'ios' ? 'ios' : 'other',
    app_version: Application.nativeApplicationVersion ?? null,
  } as const;
}

export function deviceDescription(): string {
  const model = [Device.manufacturer, Device.modelName].filter(Boolean).join(' ');
  const os = [Device.osName, Device.osVersion].filter(Boolean).join(' ');
  return [model, os].filter(Boolean).join(' · ') || 'Unknown device';
}
