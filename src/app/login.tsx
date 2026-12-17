import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TurboModuleRegistry,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { router } from 'expo-router';
import type { AppSettings } from '../lib/storage';
import { defaultSettings, loadSettings, saveSettings } from '../lib/storage';
import { getExpoPushTokenSafe, trackOnServer } from '../lib/backend';
import { ensureNotificationPermission } from '../lib/notifications';

// The cookie-manager native module does not exist in Expo Go, and the lib
// calls TurboModuleRegistry.getEnforcing('CookieManager') at module scope —
// importing it there throws an invariant that escapes try/catch (redbox).
// So probe with the non-throwing get() first; only import when the native
// module is actually registered (development/EAS builds).
async function loadCookieManager(): Promise<any | null> {
  if (!TurboModuleRegistry.get('CookieManager')) return null;
  try {
    return (await import('@preeternal/react-native-cookie-manager')).default;
  } catch {
    return null;
  }
}

const ACCENT = '#E1306C';
const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;

/**
 * Friend-proof login: opens the REAL instagram.com login page inside the app.
 * The user types their password only on Instagram's own page — this app never
 * shows a password field and never sends a password anywhere. After login,
 * the session cookie is read from the WebView cookie store and sent (once,
 * over HTTPS) to the user's own tracking server.
 *
 * Requires a development/EAS build (the cookies native module is not in Expo Go).
 */
export default function LoginScreen() {
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [username, setUsername] = useState('');
  const [session, setSession] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('Log in to Instagram below. When you reach your feed, tap "I finished logging in".');
  const [busy, setBusy] = useState<string | null>(null);
  const capturing = useRef(false);

  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      setSettings(s);
      setUsername(s.trackedUsername ?? '');
    })();
  }, []);

  const captureSession = useCallback(async () => {
    if (capturing.current || session) return;
    capturing.current = true;
    try {
      const CookieManager = await loadCookieManager();
      if (!CookieManager) {
        setStatus(
          'This build cannot read Instagram cookies (Expo Go limitation). The one-tap login needs a development/EAS build. ' +
            'For now: use the manual sessionid paste in the main Setup screen — paste a sessionid copied from your browser login on instagram.com.',
        );
        return;
      }
      // Android: make sure WebView cookies are flushed to the store first.
      try { await CookieManager.flush(); } catch {}
      // iOS: WebView uses the WebKit cookie store; Android ignores the ios option.
      const cookies = await CookieManager.get('https://www.instagram.com', { iosCookieStore: 'webKit' });
      const sid = cookies?.sessionid?.value;
      if (sid) {
        const ds = cookies?.ds_user_id?.value;
        setSession(ds ? `sessionid=${sid}; ds_user_id=${ds}` : sid);
        setStatus('Login captured ✓ Now enter your @username (if empty) and tap "Start tracking on server".');
      } else {
        setStatus('No login session found yet. Finish logging in on the Instagram page below, then tap the button again.');
      }
    } catch {
      setStatus(
        'Could not read cookies on this build. This screen needs a development/EAS build (not Expo Go). ' +
          'Fallback: use the manual sessionid paste in the main Setup screen.',
      );
    } finally {
      capturing.current = false;
    }
  }, [session]);

  async function startTracking() {
    const clean = username.trim().replace(/^@/, '');
    if (!USERNAME_RE.test(clean)) {
      setStatus('Type your Instagram @username first (just the name, no password needed here).');
      return;
    }
    if (!session) {
      setStatus('Login not captured yet. Log in below and tap "I finished logging in".');
      return;
    }
    if (!settings.backendUrl) {
      setStatus('Server URL is not set yet. Go back, open the main Setup tab, enter your Render server URL there first, then come back to this login screen.');
      return;
    }
    setBusy('Sending session to your server and running the first check…');
    try {
      await ensureNotificationPermission();
      const pushToken = await getExpoPushTokenSafe();
      await trackOnServer(settings, clean, session, pushToken);
      const next = { ...settings, trackedUsername: clean };
      await saveSettings(next);
      setSession(null);
      router.replace('/');
    } catch (e: any) {
      setStatus(e?.message ?? 'Could not start tracking. Check the server URL in Setup.');
    } finally {
      setBusy(null);
    }
  }

  async function clearInstagramCookies() {
    const CookieManager = await loadCookieManager();
    try {
      await CookieManager?.clearAll({ iosCookieStore: 'webKit' });
    } catch {}
    setSession(null);
    setStatus('Instagram cookies cleared in this app. You can log in with a different account now.');
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.back}>‹ Back</Text>
        </Pressable>
        <Text style={styles.title}>Login with Instagram</Text>
        {!!busy && <ActivityIndicator color={ACCENT} />}
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.body}>
          1. Log in below on the real Instagram page. Your password goes only to Instagram — this app never sees it.
          {'\n'}2. Tap the capture button below the page.
          {'\n'}3. Type your @username and tap Start tracking on server.
        </Text>

        <Text style={styles.label}>Your Instagram @username</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g. johndoe"
          placeholderTextColor="#999"
          value={username}
          onChangeText={setUsername}
          autoCapitalize="none"
          autoCorrect={false}
        />

        <View style={styles.webWrap}>
          <WebView
            source={{ uri: 'https://www.instagram.com/accounts/login/' }}
            javaScriptEnabled
            domStorageEnabled
            thirdPartyCookiesEnabled
            sharedCookiesEnabled
            cacheEnabled={false}
            onNavigationStateChange={(nav) => {
              const url = nav.url ?? '';
              if (
                !nav.loading &&
                url.includes('instagram.com') &&
                !url.includes('/accounts/login') &&
                !url.includes('/challenge')
              ) {
                void captureSession();
              }
            }}
            style={styles.web}
          />
        </View>

        <Text style={session ? styles.okBox : styles.statusBox}>{status}</Text>
        {!!busy && <Text style={styles.busyText}>{busy}</Text>}

        <Pressable style={styles.secondaryBtn} onPress={captureSession}>
          <Text style={styles.secondaryBtnText}>I finished logging in — capture my session</Text>
        </Pressable>

        <Pressable style={[styles.primaryBtn, !session && styles.disabledBtn]} disabled={!!busy} onPress={startTracking}>
          <Text style={styles.primaryBtnText}>Start tracking on server</Text>
        </Pressable>

        <Pressable style={styles.secondaryBtn} onPress={clearInstagramCookies}>
          <Text style={styles.secondaryBtnText}>Clear Instagram cookies (use a different account)</Text>
        </Pressable>

        <Text style={styles.hint}>
          The captured session is sent once over HTTPS to your own server, stored encrypted there, and is not
          shown or saved on this phone. Stop tracking on the main screen deletes it from the server.
          Note: this login screen needs a development/EAS build of the app — it cannot read cookies inside Expo Go.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fafafa' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#eee' },
  back: { fontSize: 17, fontWeight: '800', color: ACCENT },
  title: { fontSize: 18, fontWeight: '800', flex: 1 },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  body: { fontSize: 14, color: '#444', lineHeight: 20 },
  hint: { fontSize: 12, color: '#888', lineHeight: 17 },
  label: { fontSize: 13, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 10, padding: 12, fontSize: 14, backgroundColor: '#fff' },
  webWrap: { height: 420, borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: '#ddd', backgroundColor: '#fff' },
  web: { flex: 1 },
  statusBox: { backgroundColor: '#fff4e0', color: '#6d4c00', padding: 12, borderRadius: 10, fontSize: 13, lineHeight: 18 },
  okBox: { backgroundColor: '#e8f5e9', color: '#1b5e20', padding: 12, borderRadius: 10, fontSize: 13, lineHeight: 18 },
  busyText: { textAlign: 'center', color: ACCENT, fontWeight: '700' },
  primaryBtn: { backgroundColor: ACCENT, paddingVertical: 13, borderRadius: 12, alignItems: 'center' },
  disabledBtn: { opacity: 0.45 },
  primaryBtnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  secondaryBtn: { borderWidth: 1, borderColor: '#ddd', paddingVertical: 12, borderRadius: 12, alignItems: 'center', backgroundColor: '#fff' },
  secondaryBtnText: { fontWeight: '700', color: '#333' },
});
