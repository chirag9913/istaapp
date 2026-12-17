import './src/lib/background'; // registers the background task at startup
import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { readAsStringAsync } from 'expo-file-system/legacy';
import type { AppSettings, DiffResult, IGUser, Snapshot } from './src/lib/types';
import { diffSnapshots } from './src/lib/diff';
import {
  clearAll,
  defaultSettings,
  loadSeenUnfollowers,
  loadSettings,
  loadSnapshots,
  saveSeenUnfollowers,
  saveSettings,
  saveSnapshot,
} from './src/lib/storage';
import { fetchFollowersAndFollowing, parseSessionInput } from './src/lib/instagram';
import {
  parseFollowersHtml,
  parseFollowersJson,
  parseFollowingJson,
  parsePastedUsernames,
} from './src/lib/parseImport';
import { ensureNotificationPermission, notifyTest, notifyUnfollowers } from './src/lib/notifications';
import { registerBackgroundCheck, unregisterBackgroundCheck } from './src/lib/background';

type Tab = 'home' | 'unfollowers' | 'notback' | 'setup';

const ACCENT = '#E1306C';

function Avatar({ user }: { user: IGUser }) {
  const initials = (user.fullName || user.username || '?')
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

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [tab, setTab] = useState<Tab>('home');
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [usernameInput, setUsernameInput] = useState('');
  const [sessionInput, setSessionInput] = useState('');
  const [pasteFollowers, setPasteFollowers] = useState('');
  const [pasteFollowing, setPasteFollowing] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const current = snapshots.length ? snapshots[snapshots.length - 1] : null;
  const previous = snapshots.length > 1 ? snapshots[snapshots.length - 2] : null;

  const diff: DiffResult | null = useMemo(
    () => (current ? diffSnapshots(previous, current) : null),
    [current, previous],
  );

  const reload = useCallback(async () => {
    setSnapshots(await loadSnapshots());
    const s = await loadSettings();
    setSettings(s);
    if (s.trackedUsername) setUsernameInput(s.trackedUsername);
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const runCheck = useCallback(async () => {
    const s = await loadSettings();
    if (!s.trackedUsername || !s.sessionId) {
      setTab('setup');
      setError('Add your username + sessionid in Setup first, or import your official Instagram export there.');
      return null;
    }
    setBusy('Checking Instagram for changes…');
    setError(null);
    try {
      const before = await loadSnapshots();
      const prev = before.length ? before[before.length - 1] : null;
      const { followers, following } = await fetchFollowersAndFollowing(
        s.trackedUsername,
        s.sessionId,
        s.dsUserId,
        (msg, n) => setBusy(`${msg} ${n}`),
      );
      const snap: Snapshot = {
        id: `${Date.now()}`, username: s.trackedUsername, takenAt: Date.now(),
        source: 'session', followers, following,
      };
      const all = await saveSnapshot(snap);
      await saveSettings({ ...s, lastCheckAt: Date.now() });
      setSnapshots(all);

      const d = diffSnapshots(prev, snap);
      if (d.unfollowers.length > 0) {
        const seen = new Set(await loadSeenUnfollowers());
        const fresh = d.unfollowers.filter((u) => !seen.has(u.username.toLowerCase()));
        if (fresh.length > 0 && s.notificationsEnabled) {
          await notifyUnfollowers(fresh);
          await saveSeenUnfollowers([...seen, ...fresh.map((u) => u.username.toLowerCase())]);
        }
        setInfo(`${fresh.length || d.unfollowers.length} unfollower(s) found — see the Unfollowers tab.`);
      } else {
        setInfo('Check complete. No new unfollowers since the last check.');
      }
      return snap;
    } catch (e: any) {
      setError(e?.message ?? 'Check failed.');
      return null;
    } finally {
      setBusy(null);
    }
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await reload();
    if (settings.sessionId) await runCheck();
    setRefreshing(false);
  };

  async function connectAndFetch() {
    setError(null); setInfo(null);
    const username = usernameInput.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) {
      setError('Enter a valid Instagram username (no spaces).');
      return;
    }
    let parsed: { sessionId: string; dsUserId: string | null };
    try { parsed = parseSessionInput(sessionInput); }
    catch (e: any) { setError(e.message); return; }

    const next: AppSettings = {
      ...settings, trackedUsername: username, sessionId: parsed.sessionId, dsUserId: parsed.dsUserId,
      notificationsEnabled: true,
    };
    await saveSettings(next);
    setSettings(next);

    const granted = await ensureNotificationPermission();
    if (!granted) setInfo('Notifications permission not granted — unfollow alerts may not show. Enable them in system Settings.');
    const bg = await registerBackgroundCheck();
    if (!bg) setInfo((p) => `${p ?? ''} Background check could not be registered on this device/OS version.`);

    await runCheck();
    setTab('home');
  }

  async function importPasted() {
    setError(null);
    const followers = parsePastedUsernames(pasteFollowers);
    const following = parsePastedUsernames(pasteFollowing);
    if (followers.length === 0) { setError('Paste at least your followers list (one username per line).'); return; }
    const username = usernameInput.trim().replace(/^@/, '') || settings.trackedUsername || 'imported';
    const snap: Snapshot = {
      id: `${Date.now()}`, username, takenAt: Date.now(), source: 'paste', followers, following,
    };
    setSnapshots(await saveSnapshot(snap));
    const next = { ...settings, trackedUsername: username, lastCheckAt: Date.now() };
    await saveSettings(next); setSettings(next);
    setInfo(`Imported snapshot: ${followers.length} followers, ${following.length} following. Import again later to see who unfollowed.`);
    setTab('home');
  }

  async function importFiles() {
    try {
      const handled = async (kind: 'followers' | 'following') => {
        const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/html', '*/*'], copyToCacheDirectory: true });
        if (res.canceled || !res.assets?.[0]) return [] as IGUser[];
        const text = await readAsStringAsync(res.assets[0].uri);
        try {
          return kind === 'followers'
            ? (text.trimStart().startsWith('<') ? parseFollowersHtml(text) : parseFollowersJson(text))
            : parseFollowingJson(text);
        } catch { return parseFollowersHtml(text); }
      };
      setBusy('Reading files…');
      const followers = await handled('followers');
      const following = await handled('following');
      if (followers.length === 0) { setError('No followers found in that file. Choose the followers_1.json from your Instagram download.'); return; }
      const username = usernameInput.trim().replace(/^@/, '') || settings.trackedUsername || 'imported';
      const snap: Snapshot = { id: `${Date.now()}`, username, takenAt: Date.now(), source: 'import', followers, following };
      setSnapshots(await saveSnapshot(snap));
      setInfo(`Imported ${followers.length} followers and ${following.length} following.`);
      setTab('home');
    } catch (e: any) {
      setError(e?.message ?? 'Import failed.');
    } finally { setBusy(null); }
  }

  async function toggleNotifications(v: boolean) {
    const next = { ...settings, notificationsEnabled: v };
    await saveSettings(next); setSettings(next);
    if (v) {
      await ensureNotificationPermission();
      await registerBackgroundCheck();
    } else {
      await unregisterBackgroundCheck();
    }
  }

  async function wipe() {
    Alert.alert('Clear all data?', 'All snapshots and your saved session will be deleted from this device.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: async () => {
        await clearAll(); setSnapshots([]); setSettings(defaultSettings); setInfo('All local data cleared.');
      } },
    ]);
  }

  // ---------- screens ----------
  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'home', label: 'Home' },
    { id: 'unfollowers', label: 'Unfollowers', badge: diff?.unfollowers.length ?? 0 },
    { id: 'notback', label: 'Not following back', badge: diff?.notFollowingBack.length ?? 0 },
    { id: 'setup', label: 'Setup' },
  ];

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.logo}>◉</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Who Unfollowed Me</Text>
          <Text style={styles.subtitle}>
            {settings.trackedUsername ? `@${settings.trackedUsername}` : 'Instagram follower tracker'}
            {settings.lastCheckAt ? ` · last checked ${new Date(settings.lastCheckAt).toLocaleString()}` : ''}
          </Text>
        </View>
        {!!busy && <ActivityIndicator color={ACCENT} />}
      </View>

      {!!error && <Pressable onPress={() => setError(null)}><Text style={styles.errorBox}>{error} ✕</Text></Pressable>}
      {!!info && <Pressable onPress={() => setInfo(null)}><Text style={styles.infoBox}>{info} ✕</Text></Pressable>}

      <View style={styles.tabRow}>
        {tabs.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} style={[styles.tab, tab === t.id && styles.tabActive]}>
            <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>
              {t.label}{t.badge ? ` (${t.badge})` : ''}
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

          {!current ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Track your followers</Text>
              <Text style={styles.body}>
                No snapshot yet. Pick a way to get your follower list — just a username alone is NOT
                enough, Instagram only shows it to a logged-in session:
              </Text>
              <Pressable style={styles.primaryBtn} onPress={() => setTab('setup')}>
                <Text style={styles.primaryBtnText}>Set up tracking →</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.statsRow}>
                <StatCard label="Followers" value={current.followers.length} />
                <StatCard label="Following" value={current.following.length} />
                <StatCard label="Unfollowers" value={diff?.unfollowers.length ?? 0} accent />
              </View>
              <View style={styles.statsRow}>
                <StatCard label="New followers" value={diff?.newFollowers.length ?? 0} />
                <StatCard label="Not following back" value={diff?.notFollowingBack.length ?? 0} />
                <StatCard label="Mutuals" value={diff?.mutuals.length ?? 0} />
              </View>

              <Pressable style={styles.primaryBtn} disabled={!!busy} onPress={runCheck}>
                <Text style={styles.primaryBtnText}>{busy ? 'Checking…' : '⟳  Check now'}</Text>
              </Pressable>
              <Text style={styles.hint}>Pull down to refresh. Background checks run periodically (the OS controls timing) and notify you about new unfollowers.</Text>

              {(diff?.unfollowers.length ?? 0) > 0 && (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>⚠ {(diff?.unfollowers.length)} unfollower(s) since last check</Text>
                  {diff!.unfollowers.slice(0, 5).map((u) => <UserRow key={u.username} user={u} />)}
                  <Pressable onPress={() => setTab('unfollowers')}><Text style={styles.link}>See all →</Text></Pressable>
                </View>
              )}

              {!!previous && (
                <Text style={styles.hint}>
                  Comparing with snapshot from {new Date(previous.takenAt).toLocaleString()} ({previous.source}).
                </Text>
              )}
            </>
          )}

          <View style={styles.card}>
            <Text style={styles.cardTitle}>How detection works</Text>
            <Text style={styles.body}>1. The app saves a snapshot of your followers.</Text>
            <Text style={styles.body}>2. On the next check it fetches the list again and compares.</Text>
            <Text style={styles.body}>3. Anyone who was a follower before and is gone now = unfollower. You get a notification.</Text>
            <Text style={styles.body}>No snapshot yet = nothing to compare against, so take a first check after connecting.</Text>
          </View>
        </ScrollView>
      )}

      {tab === 'unfollowers' && (
        <FlatList
          contentContainerStyle={styles.content}
          data={diff?.unfollowers ?? []}
          keyExtractor={(u) => u.username}
          ListHeaderComponent={<Text style={styles.sectionTitle}>People who unfollowed you since the previous snapshot</Text>}
          ListEmptyComponent={<Text style={styles.empty}>No unfollowers detected.{'\n'}Connect in Setup, take a first snapshot, then check again later — Instagram changes only show on the *next* check.</Text>}
          renderItem={({ item }) => <UserRow user={item} subtitle="Unfollowed you" />}
        />
      )}

      {tab === 'notback' && (
        <FlatList
          contentContainerStyle={styles.content}
          data={diff?.notFollowingBack ?? []}
          keyExtractor={(u) => u.username}
          ListHeaderComponent={<Text style={styles.sectionTitle}>You follow these accounts, they don't follow you back</Text>}
          ListEmptyComponent={<Text style={styles.empty}>Everyone you follow follows you back (in the current snapshot).</Text>}
          renderItem={({ item }) => <UserRow user={item} subtitle="Not following back" />}
        />
      )}

      {tab === 'setup' && (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Option A — Connect with your session (live check)</Text>
            <Text style={styles.body}>
              Instagram has no public "give me followers for any username" API. Live fetch needs YOUR
              logged-in session, like the existing unfollower apps do.
            </Text>
            <Text style={styles.body}>Steps: 1) Log in at instagram.com in your phone browser. 2) Open DevTools → Application → Cookies → instagram.com → copy the <Text style={styles.bold}>sessionid</Text> value. 3) Paste it below. It is stored only on this device.</Text>
            <Text style={styles.warn}>⚠ Warning: automated use of a session can violate Instagram's Terms and may trigger a checkpoint/ban. Check manually, don't spam. The import option below is 100% safe.</Text>

            <Text style={styles.label}>Your Instagram username</Text>
            <TextInput style={styles.input} placeholder="e.g. johndoe" placeholderTextColor="#999"
              value={usernameInput} onChangeText={setUsernameInput} autoCapitalize="none" autoCorrect={false} />

            <Text style={styles.label}>sessionid (or full cookie string)</Text>
            <TextInput style={[styles.input, styles.multiline]} placeholder="Paste sessionid here" placeholderTextColor="#999"
              value={sessionInput} onChangeText={setSessionInput} autoCapitalize="none" autoCorrect={false} multiline />

            <Pressable style={styles.primaryBtn} disabled={!!busy} onPress={connectAndFetch}>
              <Text style={styles.primaryBtnText}>{busy ? 'Working…' : 'Connect & fetch now'}</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Option B — Import Instagram's official export (safe)</Text>
            <Text style={styles.body}>Instagram → Settings → Accounts Centre → Your information and permissions → Download your information → Followers and following → JSON. Then import followers_1.json + following.json here. Repeat in a few days and compare — zero ban risk.</Text>
            <Pressable style={styles.secondaryBtn} onPress={importFiles}>
              <Text style={styles.secondaryBtnText}>Import files (followers, then following)</Text>
            </Pressable>

            <Text style={styles.label}>Or paste followers (one per line)</Text>
            <TextInput style={[styles.input, styles.multiline]} placeholder={"@username1\n@username2"} placeholderTextColor="#999"
              value={pasteFollowers} onChangeText={setPasteFollowers} autoCapitalize="none" autoCorrect={false} multiline />
            <Text style={styles.label}>And paste who you follow (one per line)</Text>
            <TextInput style={[styles.input, styles.multiline]} placeholder={"@account1\n@account2"} placeholderTextColor="#999"
              value={pasteFollowing} onChangeText={setPasteFollowing} autoCapitalize="none" autoCorrect={false} multiline />
            <Pressable style={styles.secondaryBtn} onPress={importPasted}>
              <Text style={styles.secondaryBtnText}>Save pasted snapshot</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Notifications & background check</Text>
            <View style={styles.switchRow}>
              <Text style={{ flex: 1 }}><Text style={styles.bold}>Unfollow alerts</Text>{'\n'}<Text style={styles.hint}>Periodic background check + local notification when someone unfollows. iOS/Android schedule the exact time — it is not continuous/real-time.</Text></Text>
              <Switch value={settings.notificationsEnabled} onValueChange={toggleNotifications} trackColor={{ true: ACCENT }} />
            </View>
            <Pressable style={styles.secondaryBtn} onPress={async () => { await ensureNotificationPermission(); await notifyTest(); }}>
              <Text style={styles.secondaryBtnText}>Send test notification</Text>
            </Pressable>
            <Pressable style={[styles.secondaryBtn, styles.dangerBtn]} onPress={wipe}>
              <Text style={[styles.secondaryBtnText, { color: '#c62828' }]}>Clear all local data</Text>
            </Pressable>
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
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 10, padding: 12, fontSize: 14, backgroundColor: '#fff' },
  multiline: { minHeight: 70, textAlignVertical: 'top' },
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
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
});
