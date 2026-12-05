/**
 * Fallbacks when the server cannot be reached: call or text the site's emergency line (as entered by the
 * administrator). Both open the phone's own dialler / messages app; the worker presses call or send.
 * They need a mobile signal too, but a call or SMS sometimes gets through where data does not.
 */
import * as SMS from 'expo-sms';
import { Alert, Linking } from 'react-native';

import type { EmergencyKind } from '@/api/types';
import { KIND_LABEL } from '@/domain/safety';
import type { Fix } from '@/domain/geo';

export function dialable(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

export async function callSite(phone: string): Promise<void> {
  try {
    await Linking.openURL(`tel:${dialable(phone)}`);
  } catch {
    Alert.alert('Could not open the dialler', `Call ${phone} from another phone or by radio.`);
  }
}

export function sosMessage(o: {
  kind: EmergencyKind;
  peopleCount: number;
  name: string;
  employeeId: string;
  siteName: string | null;
  fix: Fix | null;
  note?: string | null;
}): string {
  const where = o.fix
    ? `Last position: ${o.fix.label ?? `${o.fix.latitude.toFixed(6)}, ${o.fix.longitude.toFixed(6)}`} (${o.fix.source.toLowerCase()}, ${new Date(o.fix.recordedAt).toLocaleTimeString()}).`
    : 'No position known.';
  const people = o.peopleCount > 1 ? ` ${o.peopleCount} people.` : '';
  return `SOS ${KIND_LABEL[o.kind].toUpperCase()}: ${o.name} (${o.employeeId})${o.siteName ? ` at ${o.siteName}` : ''}.${people} ${where}${o.note ? ` ${o.note}` : ''} Sent from NAVI-SYNC ${new Date().toLocaleTimeString()}.`;
}

export async function textSite(phone: string, body: string): Promise<void> {
  try {
    if (!(await SMS.isAvailableAsync())) {
      Alert.alert('This phone cannot send text messages', `Call ${phone} instead.`);
      return;
    }
    await SMS.sendSMSAsync([dialable(phone)], body);
  } catch {
    Alert.alert('Could not open messages', `Call ${phone} instead.`);
  }
}
