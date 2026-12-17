import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { IGUser, Report } from '../lib/types';
import type { AppSettings } from '../lib/storage';
import { ENV_API_KEY, ENV_API_URL, defaultSettings, loadSettings, saveSettings } from '../lib/storage';
import {
  checkNowOnServer,
  fetchReport,
  getExpoPushTokenSafe,
  normalizeBaseUrl,
  stopTrackingOnServer,
  trackOnServer,
} from '../lib/backend';
import { ensureNotificationPermission, notifyTest } from '../lib/notifications';
import { router } from 'expo-router';

type Tab = 'home' | 'unfollowers' | 'notback' | 'setup';
const ACCENT = '#E1306C';
const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;

function Avatar({ user }: { user: IGUser }) {
  const initials =
    (user.fullName || user.username || '?')
      .split(/[\s._]+/).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('') || '?';
  return (
    <View style={styles.avatar}>
      <Text style={styles.avatarText}>{initials}</Text>
    </View>
  );
}

function UserRow({ user, subtitle }: { user: IGUser; subtitle?: string }) {
  return (
    <Pressable
      style={styles.row}
      onPress={() => Linking.openURL(`https://www.instagram.com/${user.username}/`).catch(() => {})}
    >
      <Avatar user={user} />
      <View style={{ flex: 1 }}>
        <Text style={styles.rowName}>@{user.username}</Text>
        {!!(subtitle ?? user.fullName) && <Text style={styles.rowSub}>{subtitle ?? user.fullName}</Text>}
      </View>
      <Text style={styles.viewBtn}>View ↗</Text>
    </Pressable>
  );
}

function StatCard({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <View style={[styles.statCard, accent && styles.statCardAccent]}>
      <Text style={[styles.statValue, accent && { color: '#fff' }]}>{value}</Text>
      <Text style={[styles.statLabel, accent && { color: '#fff' }]}>{label}</Text>
    </View>
  );
}

export default function HomeScreen() {
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [report, setReport] = useState<Report | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [backendUrlInput, setBackendUrlInput] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [sessionInput, setSessionInput] = useState('');

  const refreshReport = useCallback(async (s?: AppSettings) => {
    const cur = s ?? (await loadSettings());
    if (!cur.backendUrl || !cur.trackedUsername) return null;
    const r = await fetchReport(cur);
    setReport(r);
    return r;
  }, []);

  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      setSettings(s);
      setBackendUrlInput(s.backendUrl);
      setApiKeyInput(s.apiKey);
      setUsernameInput(s.trackedUsername ?? '');
      if (s.backendUrl && s.trackedUsername) {
        try {
          await refreshReport(s);
        } catch {
          // Server may be asleep (Render free tier) or unreachable — Setup shows the fix.
        }
      }
    })();
  }, [refreshReport]);

  async function connect() {
    setError(null);
    setInfo(null);
    const username = usernameInput.trim().replace(/^@/, '');
    if (!USERNAME_RE.test(username)) {
      setError('Enter a valid Instagram username (no spaces).');
      return;
    }
    if (!sessionInput.trim()) {
      setError('Paste your sessionid. NEVER enter your Instagram password here or in any third-party app.');
      return;
    }
    let backendUrl: string;
    try {
      backendUrl = normalizeBaseUrl(ENV_API_URL || backendUrlInput);
    } catch (e: any) {
      setError(e.message);
      return;
    }

    const next: AppSettings = {
      ...settings,
      backendUrl,
      apiKey: ENV_API_KEY || apiKeyInput.trim(),
      trackedUsername: username,
    };
    await saveSettings(next);
    setSettings(next);

    setBusy('Server is doing the first check on Instagram… (can take a minute for large accounts)');
    try {
      await ensureNotificationPermission();
      const pushToken = await getExpoPushTokenSafe();
      const r = await trackOnServer(next, username, sessionInput.trim(), pushToken);
      setReport(r);
      setSessionInput(''); // session now lives (encrypted) on the server; do not keep it on the phone
      setInfo(
        pushToken
          ? 'Connected. The server will keep checking in the background and push-notify you about unfollowers.'
          : 'Connected. Push token unavailable (needs an EAS dev build with projectId) — pull to refresh here to see results instantly from the server.',
      );
      setTab('home');
    } catch (e: any) {
      setError(e?.message ?? 'Connect failed.');
    } finally {
      setBusy(null);
    }
  }

  async function checkNow() {
    setError(null);
    setBusy('Server is checking Instagram now…');
    try {
      const r = await checkNowOnServer(settings);
      setReport(r);
      setInfo(
        r.unfollowers.length > 0
          ? `${r.unfollowers.length} unfollower(s) found — see the Unfollowers tab.`
          : 'Check complete. No new unfollowers since the last server check.',
      );
    } catch (e: any) {
      setError(e?.message ?? 'Check failed.');
    } finally {
      setBusy(null);
    }
  }

  async function onRefresh() {
    setRefreshing(true);
    try {
      await refreshReport();
    } catch (e: any) {
      setError(e?.message ?? 'Could not load the latest report from the server.');
    }
    setRefreshing(false);
  }

  async function stopTracking() {
    Alert.alert('Stop tracking?', 'This deletes your session and snapshots from the server.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Stop & delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await stopTrackingOnServer(settings);
          } catch {}
          const next = { ...settings, trackedUsername: null };
          await saveSettings(next);
          setSettings(next);
          setReport(null);
          setInfo('Tracking stopped and server data deleted for this device.');
        },
      },
    ]);
  }

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'home', label: 'Home' },
    { id: 'unfollowers', label: 'Unfollowers', badge: report?.unfollowers.length ?? 0 },
    { id: 'notback', label: 'Not following back', badge: report?.notFollowingBack.length ?? 0 },
    { id: 'setup', label: 'Setup' },
  ];

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.logo}>◉</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Who Unfollowed Me</Text>
          <Text style={styles.subtitle}>
            {report ? `@${report.username}` : 'Instagram follower tracker'}
            {report?.lastCheckedAt ? ` · server checked ${new Date(report.lastCheckedAt).toLocaleString()}` : ''}
          </Text>
        </View>
        {!!busy && <ActivityIndicator color={ACCENT} />}
      </View>

      {!!error && (
        <Pressable onPress={() => setError(null)}>
          <Text style={styles.errorBox}>{error} ✕</Text>
        </Pressable>
      )}
      {!!info && (
        <Pressable onPress={() => setInfo(null)}>
          <Text style={styles.infoBox}>{info} ✕</Text>
        </Pressable>
      )}

      <View style={styles.tabRow}>
        {tabs.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} style={[styles.tab, tab === t.id && styles.tabActive]}>
            <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>
              {t.label}
              {t.badge ? ` (${t.badge})` : ''}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === 'home' && (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[ACCENT]} />}
        >
          {!!busy && <Text style={styles.busyText}>{busy}</Text>}

          {!report ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Server-powered tracking</Text>
              <Text style={styles.body}>
                Your server (Render) continuously checks Instagram in the cloud and detected unfollowers
                appear here instantly. The phone app itself does no scraping.
              </Text>
              <Text style={styles.body}>1. Deploy the backend/ folder to Render (see README).</Text>
              <Text style={styles.body}>2. In Setup, enter the server URL, then tap Login with Instagram and log in inside the app.</Text>
              <Text style={styles.body}>3. The server takes a baseline, then keeps checking every ~30 minutes and push-notifies you.</Text>
              <Pressable style={styles.primaryBtn} onPress={() => setTab('setup')}>
                <Text style={styles.primaryBtnText}>Open Setup →</Text>
              </Pressable>
            </View>
          ) : (
            <>
              {report.status === 'session_expired' && (
                <Text style={styles.warn}>
                  ⚠ Instagram session expired on the server. Open Setup and paste a fresh sessionid to resume.
                  {report.lastError ? `\n${report.lastError}` : ''}
                </Text>
              )}
              <View style={styles.statsRow}>
                <StatCard label="Followers" value={report.followersCount} />
                <StatCard label="Following" value={report.followingCount} />
                <StatCard label="Unfollowers" value={report.unfollowers.length} accent />
              </View>
              <View style={styles.statsRow}>
                <StatCard label="New followers" value={report.newFollowers.length} />
                <StatCard label="Not following back" value={report.notFollowingBack.length} />
                <StatCard label="Mutuals" value={report.mutualsCount} />
              </View>

              <Pressable style={styles.primaryBtn} disabled={!!busy} onPress={checkNow}>
                <Text style={styles.primaryBtnText}>{busy ? 'Checking…' : '⟳  Check now on server'}</Text>
              </Pressable>
              <Text style={styles.hint}>Pull down to instantly load the latest report from the server. The server also checks automatically in the cloud.</Text>

              {report.unfollowers.length > 0 && (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>⚠ {report.unfollowers.length} unfollower(s) since last check</Text>
                  {report.unfollowers.slice(0, 5).map((u) => (
                    <UserRow key={u.username} user={u} />
                  ))}
                  <Pressable onPress={() => setTab('unfollowers')}>
                    <Text style={styles.link}>See all →</Text>
                  </Pressable>
                </View>
              )}

              {(report.renamedFollowers?.length ?? 0) > 0 && (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Changed username</Text>
                  {report.renamedFollowers.slice(0, 10).map((r) => (
                    <Pressable
                      key={r.id}
                      style={styles.row}
                      onPress={() => Linking.openURL(`https://www.instagram.com/${r.newUsername}/`).catch(() => {})}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowName}>
                          @{r.oldUsername} → @{r.newUsername}
                        </Text>
                        {!!r.fullName && <Text style={styles.rowSub}>{r.fullName}</Text>}
                      </View>
                      <Text style={styles.viewBtn}>View ↗</Text>
                    </Pressable>
                  ))}
                </View>
              )}

              {report.events.length > 0 && (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Unfollow history</Text>
                  {report.events.slice(0, 10).map((e, i) => (
                    <Text key={`${e.username}-${e.detectedAt}-${i}`} style={styles.body}>
                      @{e.username} · {new Date(e.detectedAt).toLocaleString()}
                    </Text>
                  ))}
                </View>
              )}
            </>
          )}
        </ScrollView>
      )}

      {tab === 'unfollowers' && (
        <FlatList
          contentContainerStyle={styles.content}
          data={report?.unfollowers ?? []}
          keyExtractor={(u) => u.username}
          ListHeaderComponent={<Text style={styles.sectionTitle}>People the server detected unfollowing you since its previous check</Text>}
          ListEmptyComponent={
            <Text style={styles.empty}>
              No unfollowers detected.{'\n'}The server needs a baseline first (Connect in Setup), then changes show at the next check.
            </Text>
          }
          renderItem={({ item }) => <UserRow user={item} subtitle="Unfollowed you" />}
        />
      )}

      {tab === 'notback' && (
        <FlatList
          contentContainerStyle={styles.content}
          data={report?.notFollowingBack ?? []}
          keyExtractor={(u) => u.username}
          ListHeaderComponent={<Text style={styles.sectionTitle}>You follow these accounts, they do not follow you back</Text>}
          ListEmptyComponent={<Text style={styles.empty}>Everyone you follow follows you back (latest server snapshot).</Text>}
          renderItem={({ item }) => <UserRow user={item} subtitle="Not following back" />}
        />
      )}

      {tab === 'setup' && (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Easy login (recommended)</Text>
            <Text style={styles.body}>
              Tap below, log in on the real Instagram page inside the app, and the app captures your session
              automatically — no DevTools, no copying codes. Your password is typed only on instagram.com;
              this app never asks for or sees your password.
            </Text>
            <Pressable style={styles.primaryBtn} onPress={() => router.push('/login')}>
              <Text style={styles.primaryBtnText}>Login with Instagram →</Text>
            </Pressable>
            <Text style={styles.hint}>Needs a development/EAS build of the app (not Expo Go).</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Connect to your server (manual sessionid)</Text>
            <Text style={styles.body}>
              The server does all Instagram fetching continuously in the cloud; this app only displays results.
              Normally the developer sets the server URL once in the app .env (EXPO_PUBLIC_API_URL) before
              building — then nobody types it here.
            </Text>

            {ENV_API_URL ? (
              <>
                <Text style={styles.label}>Server</Text>
                <Text style={styles.lockedBox}>{ENV_API_URL} ✓ set by developer</Text>
              </>
            ) : (
              <>
                <Text style={styles.label}>Server URL (developer: set EXPO_PUBLIC_API_URL in .env instead)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="https://your-app.onrender.com"
                  placeholderTextColor="#999"
                  value={backendUrlInput}
                  onChangeText={setBackendUrlInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </>
            )}

            {ENV_API_KEY ? (
              <Text style={styles.lockedBox}>API key ✓ set by developer</Text>
            ) : (
              <>
                <Text style={styles.label}>Server API key (only if you set TRACKER_API_KEY on Render)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Optional"
                  placeholderTextColor="#999"
                  value={apiKeyInput}
                  onChangeText={setApiKeyInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                />
              </>
            )}

            <Text style={styles.label}>Your Instagram username</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. johndoe"
              placeholderTextColor="#999"
              value={usernameInput}
              onChangeText={setUsernameInput}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <Text style={styles.label}>sessionid from your own browser login</Text>
            <Text style={styles.body}>
              Log in ONLY on instagram.com in your browser → DevTools → Application → Cookies → instagram.com →
              copy <Text style={styles.bold}>sessionid</Text>. Paste it here once: it goes over HTTPS to YOUR server,
              is stored encrypted there, and is not kept on this phone.
            </Text>
            <Text style={styles.warn}>
              ⚠ NEVER type your Instagram password into this (or any third-party) app, and never share your
              sessionid in chat. A sessionid is effectively a login key — anyone with it can access your account.
              Automated use can also trigger an Instagram checkpoint/ban; datacenter server IPs get challenged more
              often than a phone. Use at your own risk, and stop tracking (below) to delete it from the server.
            </Text>
            <TextInput
              style={[styles.input, styles.multiline]}
              placeholder="Paste sessionid value (or full cookie string)"
              placeholderTextColor="#999"
              value={sessionInput}
              onChangeText={setSessionInput}
              autoCapitalize="none"
              autoCorrect={false}
              multiline
            />

            <Pressable style={styles.primaryBtn} disabled={!!busy} onPress={connect}>
              <Text style={styles.primaryBtnText}>{busy ? 'Working…' : 'Connect & start server tracking'}</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Alerts & control</Text>
            <Pressable
              style={styles.secondaryBtn}
              onPress={async () => {
                await ensureNotificationPermission();
                await notifyTest();
              }}
            >
              <Text style={styles.secondaryBtnText}>Send test notification</Text>
            </Pressable>
            {!!report && (
              <Pressable style={[styles.secondaryBtn, styles.dangerBtn]} onPress={stopTracking}>
                <Text style={[styles.secondaryBtnText, { color: '#c62828' }]}>Stop tracking & delete server data</Text>
              </Pressable>
            )}
            <Text style={styles.hint}>
              Real unfollow alerts are sent by the server as Expo pushes the moment a cloud check finds a change.
              If pushes do not arrive, this app still shows results instantly on pull-to-refresh.
            </Text>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fafafa' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#eee' },
  logo: { fontSize: 28, color: ACCENT },
  title: { fontSize: 18, fontWeight: '800' },
  subtitle: { fontSize: 12, color: '#777' },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 16, borderWidth: 1, borderColor: '#eee', gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '800', marginBottom: 4 },
  body: { fontSize: 14, color: '#444', lineHeight: 20 },
  bold: { fontWeight: '800', color: '#111' },
  warn: { fontSize: 13, color: '#8d5a00', backgroundColor: '#fff4e0', padding: 10, borderRadius: 8, lineHeight: 18 },
  hint: { fontSize: 12, color: '#888', lineHeight: 17 },
  label: { fontSize: 13, fontWeight: '700', marginTop: 8 },
  lockedBox: { backgroundColor: '#e8f5e9', color: '#1b5e20', padding: 12, borderRadius: 10, fontSize: 13, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 10, padding: 12, fontSize: 14, backgroundColor: '#fff' },
  multiline: { minHeight: 64, textAlignVertical: 'top' },
  primaryBtn: { backgroundColor: ACCENT, paddingVertical: 13, borderRadius: 12, alignItems: 'center', marginTop: 6 },
  primaryBtnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  secondaryBtn: { borderWidth: 1, borderColor: '#ddd', paddingVertical: 12, borderRadius: 12, alignItems: 'center', backgroundColor: '#fff' },
  secondaryBtnText: { fontWeight: '700', color: '#333' },
  dangerBtn: { borderColor: '#ffcdd2' },
  statsRow: { flexDirection: 'row', gap: 10 },
  statCard: { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: '#eee', borderRadius: 14, padding: 14, alignItems: 'center' },
  statCardAccent: { backgroundColor: ACCENT, borderColor: ACCENT },
  statValue: { fontSize: 22, fontWeight: '800' },
  statLabel: { fontSize: 11, color: '#777', textAlign: 'center', marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f0f0f0' },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#ffe3ee', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '800', color: ACCENT, fontSize: 14 },
  rowName: { fontWeight: '700', fontSize: 15 },
  rowSub: { fontSize: 12, color: '#888' },
  viewBtn: { color: ACCENT, fontWeight: '700', fontSize: 13 },
  tabRow: { flexDirection: 'row', backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#eee', paddingHorizontal: 8 },
  tab: { flex: 1, paddingVertical: 11, alignItems: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: ACCENT },
  tabText: { fontSize: 13, fontWeight: '700', color: '#888' },
  tabTextActive: { color: '#111' },
  sectionTitle: { fontSize: 15, fontWeight: '800', marginBottom: 10 },
  empty: { fontSize: 14, color: '#888', lineHeight: 21, padding: 16, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#eee' },
  errorBox: { backgroundColor: '#fdecea', color: '#8a1c1c', margin: 12, marginBottom: 0, padding: 12, borderRadius: 10, fontSize: 13 },
  infoBox: { backgroundColor: '#e8f5e9', color: '#1b5e20', margin: 12, marginBottom: 0, padding: 12, borderRadius: 10, fontSize: 13 },
  busyText: { textAlign: 'center', color: ACCENT, fontWeight: '700' },
  link: { color: ACCENT, fontWeight: '800', marginTop: 8 },
});
