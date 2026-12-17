import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Report } from './types';
import type { AppSettings } from './storage';

/**
 * Thin client for the tracking server (backend/). All Instagram fetching,
 * diffing, polling and push sending happens on the server. This module only
 * talks to our own backend API — the app never talks to Instagram directly
 * and there is intentionally NO password field anywhere.
 */

export function normalizeBaseUrl(url: string): string {
  let clean = url.trim().replace(/\/+$/, '');
  if (!clean) throw new Error('Enter your server URL (e.g. https://your-app.onrender.com).');
  if (!/^https?:\/\//i.test(clean)) clean = `https://${clean}`;
  return clean;
}

function headers(settings: AppSettings): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.apiKey) h['x-api-key'] = settings.apiKey;
  return h;
}

async function request<T>(settings: AppSettings, path: string, init?: RequestInit, timeoutMs = 180000): Promise<T> {
  const base = normalizeBaseUrl(settings.backendUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, headers: { ...headers(settings), ...(init?.headers as any) }, signal: controller.signal });
  } catch (e: any) {
    clearTimeout(timer);
    if (e?.name === 'AbortError') {
      throw new Error('Server took too long to respond. For large accounts the first check can take a minute — try "Check now" again, or check the server is awake (Render free tier sleeps).');
    }
    throw new Error(`Cannot reach server at ${base}. Is the backend deployed and running? (${e?.message ?? 'network error'})`);
  }
  clearTimeout(timer);
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error ?? `Server error (${res.status}).`);
  }
  return data as T;
}

/**
 * Registers this device on the server and runs the first (baseline) check there.
 * The sessionid is sent once over HTTPS and stored encrypted on the server;
 * it is never saved on this phone by this app.
 */
export async function trackOnServer(
  settings: AppSettings,
  username: string,
  sessionId: string,
  pushToken: string | null,
): Promise<Report> {
  const data = await request<{ report: Report }>(settings, '/api/track', {
    method: 'POST',
    body: JSON.stringify({ deviceId: settings.deviceId, username, sessionId, pushToken }),
  });
  return data.report;
}

export async function fetchReport(settings: AppSettings): Promise<Report> {
  const data = await request<{ report: Report }>(settings, `/api/report/${settings.deviceId}`);
  return data.report;
}

export async function checkNowOnServer(settings: AppSettings): Promise<Report> {
  const data = await request<{ report: Report }>(settings, `/api/check/${settings.deviceId}`, { method: 'POST', body: '{}' });
  return data.report;
}

export async function stopTrackingOnServer(settings: AppSettings): Promise<void> {
  await request(settings, `/api/track/${settings.deviceId}`, { method: 'DELETE' }, 30000);
}

/**
 * Expo push token for server-sent unfollow alerts.
 * Returns null when the EAS projectId isn't configured yet (run `eas init`)
 * or permission is denied — tracking still works, alerts then only appear
 * in-app / as local notifications while the app can run checks.
 */
export async function getExpoPushTokenSafe(): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('unfollowers', {
        name: 'Unfollow alerts',
        // eslint-disable-next-line import/namespace -- SDK 58 documents Notifications.AndroidImportance; the resolver plugin cannot see through expo-notifications' re-exports.
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#E1306C',
      });
    }
    const proj = await Notifications.getPermissionsAsync();
    let granted = proj.granted;
    if (!granted) {
      const req = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
      granted = req.granted;
    }
    if (!granted) return null;
    const projectId =
      (Constants.expoConfig?.extra as any)?.eas?.projectId ?? (Constants as any)?.easConfig?.projectId;
    if (!projectId) return null;
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return token.data;
  } catch {
    return null;
  }
}
