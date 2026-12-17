import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';

const SETTINGS_KEY = 'ig-tracker:settings:v2';

/**
 * Developer-configured server URL baked in at build time from .env
 * (EXPO_PUBLIC_API_URL). When set, friends never type a server URL —
 * the app uses this value and the Setup field is locked.
 * Must be static dot-notation references so Metro inlines them (Expo docs).
 */
export const ENV_API_URL = process.env.EXPO_PUBLIC_API_URL ?? '';
export const ENV_API_KEY = process.env.EXPO_PUBLIC_API_KEY ?? '';

export type AppSettings = {
  backendUrl: string;
  /** Optional shared secret if TRACKER_API_KEY is set on the server. */
  apiKey: string;
  /** Random per-install id the server uses to find this user's tracking record. Not a secret to share. */
  deviceId: string;
  trackedUsername: string | null;
};

export const defaultSettings: AppSettings = {
  backendUrl: ENV_API_URL,
  apiKey: ENV_API_KEY,
  deviceId: '',
  trackedUsername: null,
};

export function newDeviceId(): string {
  try {
    return Crypto.randomUUID();
  } catch {
    return `device-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export async function loadSettings(): Promise<AppSettings> {
  const raw = await AsyncStorage.getItem(SETTINGS_KEY);
  let parsed: Partial<AppSettings> = {};
  if (raw) {
    try { parsed = JSON.parse(raw) as Partial<AppSettings>; } catch { parsed = {}; }
  }
  const settings: AppSettings = { ...defaultSettings, ...parsed };
  // A build configured with .env always wins over anything saved on the phone.
  if (ENV_API_URL) settings.backendUrl = ENV_API_URL;
  if (ENV_API_KEY) settings.apiKey = ENV_API_KEY;
  if (!settings.deviceId || settings.deviceId.length < 8) {
    settings.deviceId = newDeviceId();
    await saveSettings(settings);
  }
  return settings;
}

export async function saveSettings(s: AppSettings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export async function clearSettings(): Promise<void> {
  await AsyncStorage.removeItem(SETTINGS_KEY);
}
