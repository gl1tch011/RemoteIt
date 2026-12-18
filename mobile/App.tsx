import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Feather } from '@expo/vector-icons';
import { RemoteItClient } from './src/api/client';
import { colors } from './src/theme';
import { LogEntry, RemoteApp, SystemStatus, TabKey } from './src/types';
import { formatDuration } from './src/utils/format';

const TIMER_PRESETS = [
  { label: '5m', seconds: 300 },
  { label: '15m', seconds: 900 },
  { label: '30m', seconds: 1800 },
  { label: '1h', seconds: 3600 },
  { label: '2h', seconds: 7200 },
];

const VOLUME_STEPS = [0, 20, 40, 60, 80, 100];

const DEFAULT_URL = Platform.OS === 'android' ? 'http://10.0.2.2:8765' : 'http://192.168.1.10:8765';

export default function App() {
  const [tab, setTab] = useState<TabKey>('remote');
  const [serverUrl, setServerUrl] = useState(DEFAULT_URL);
  const [pin, setPin] = useState('123456');
  const [connected, setConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [apps, setApps] = useState<RemoteApp[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [query, setQuery] = useState('');
  const [appFilter, setAppFilter] = useState('');
  const [timerAction, setTimerAction] = useState<'shutdown' | 'restart' | 'sleep'>('shutdown');
  const [customMinutes, setCustomMinutes] = useState('15');
  const [screenNonce, setScreenNonce] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const client = useMemo(() => new RemoteItClient({ baseUrl: serverUrl, pin }), [serverUrl, pin]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const { data, ms } = await client.getStatus();
      setStatus(data);
      setLatencyMs(ms);
      setConnected(true);
    } catch {
      setConnected(false);
    }
  }, [client]);

  const refreshApps = useCallback(async () => {
    try {
      const { data } = await client.getApps();
      setApps(data.apps);
    } catch {
      // handled by connection status
    }
  }, [client]);

  const refreshLogs = useCallback(async () => {
    try {
      const { data } = await client.getLogs(40);
      setLogs(data.logs);
    } catch {
      // ignore when disconnected
    }
  }, [client]);

  const connectNow = useCallback(async () => {
    setBusy(true);
    try {
      const { data, ms } = await client.getStatus();
      setStatus(data);
      setLatencyMs(ms);
      setConnected(true);
      await Promise.all([refreshApps(), refreshLogs()]);
      showToast(`Connected to ${data.hostname}`);
    } catch (err) {
      setConnected(false);
      showToast(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setBusy(false);
    }
  }, [client, refreshApps, refreshLogs, showToast]);

  // Poll status every 2s when connected (keeps shutdown countdown & telemetry fresh)
  useEffect(() => {
    if (!connected) return;
    const id = setInterval(() => {
      void refreshStatus();
      if (tab === 'dev') void refreshLogs();
      if (tab === 'screen') setScreenNonce(Date.now());
    }, 2000);
    return () => clearInterval(id);
  }, [connected, tab, refreshStatus, refreshLogs]);

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      showToast(label);
      await refreshStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const confirmPower = (action: 'lock' | 'sleep' | 'restart' | 'shutdown') => {
    if (action === 'lock' || action === 'sleep') {
      void runAction(`${action.toUpperCase()} sent`, () => client.power(action));
      return;
    }
    Alert.alert(
      `Confirm ${action}`,
      `Are you sure you want to ${action} your computer right now?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: action.toUpperCase(),
          style: 'destructive',
          onPress: () => void runAction(`${action.toUpperCase()} sent`, () => client.power(action)),
        },
      ],
    );
  };

  const filteredApps = apps.filter((a) =>
    a.name.toLowerCase().includes(appFilter.trim().toLowerCase()),
  );

  const volume = status?.volume ?? 60;
  const muted = status?.muted ?? false;
  const timer = status?.power_timer;

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />

      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>RemoteIt</Text>
          <Text style={styles.sub}>
            {connected && status
              ? `${status.hostname} • ${status.os}${latencyMs !== null ? ` • ${latencyMs}ms` : ''}`
              : 'Not connected — open Dev tab to pair'}
          </Text>
        </View>
        <View style={[styles.badge, connected ? styles.badgeOn : styles.badgeOff]}>
          <View style={[styles.dot, { backgroundColor: connected ? colors.success : colors.danger }]} />
          <Text style={[styles.badgeText, { color: connected ? colors.success : colors.danger }]}>
            {connected ? 'LIVE' : 'OFFLINE'}
          </Text>
        </View>
      </View>

      {toast && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
        {/* REMOTE TAB */}
        {tab === 'remote' && (
          <View style={styles.stack}>
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Volume</Text>
                <Text style={styles.monoValue}>{muted ? 'MUTED' : `${volume}%`}</Text>
              </View>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: `${muted ? 0 : volume}%` }]} />
              </View>
              <View style={styles.rowGap}>
                <TouchableOpacity
                  style={styles.btn}
                  onPress={() => runAction('Volume -10%', () => client.setVolume('down', undefined, 10))}
                >
                  <Feather name="volume-1" size={18} color={colors.text} />
                  <Text style={styles.btnText}>Down</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btn, muted && styles.btnDanger]}
                  onPress={() => runAction(muted ? 'Unmuted' : 'Muted', () => client.setVolume('mute'))}
                >
                  <Feather name={muted ? 'volume-x' : 'volume-2'} size={18} color={colors.text} />
                  <Text style={styles.btnText}>{muted ? 'Unmute' : 'Mute'}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btn, styles.btnPrimary]}
                  onPress={() => runAction('Volume +10%', () => client.setVolume('up', undefined, 10))}
                >
                  <Feather name="volume-2" size={18} color={colors.text} />
                  <Text style={styles.btnText}>Up</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.chipsRow}>
                {VOLUME_STEPS.map((v) => (
                  <TouchableOpacity
                    key={v}
                    style={styles.chip}
                    onPress={() => runAction(`Volume ${v}%`, () => client.setVolume('set', v))}
                  >
                    <Text style={styles.chipText}>{v}%</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Open Google & Web</Text>
              <TouchableOpacity
                style={[styles.btn, styles.btnPrimary, { marginTop: 10 }]}
                onPress={() => runAction('Opened Google', () => client.openGoogle())}
              >
                <Feather name="globe" size={18} color={colors.text} />
                <Text style={styles.btnText}>Open Google</Text>
              </TouchableOpacity>
              <View style={[styles.rowGap, { marginTop: 10 }]}>
                <TextInput
                  style={styles.input}
                  placeholder="Search Google or enter URL..."
                  placeholderTextColor={colors.muted}
                  value={query}
                  onChangeText={setQuery}
                  onSubmitEditing={() => {
                    if (!query.trim()) return;
                    void runAction(`Opened ${query}`, () => client.openUrl(query));
                    setQuery('');
                  }}
                />
                <TouchableOpacity
                  style={styles.btnSmall}
                  onPress={() => {
                    if (!query.trim()) return;
                    void runAction(`Opened ${query}`, () => client.openUrl(query));
                    setQuery('');
                  }}
                >
                  <Feather name="arrow-right" size={18} color={colors.text} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Media Playback</Text>
              <View style={[styles.rowGap, { marginTop: 10 }]}>
                <TouchableOpacity
                  style={styles.btn}
                  onPress={() => runAction('Previous track', () => client.media('prev'))}
                >
                  <Feather name="skip-back" size={18} color={colors.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btn, styles.btnPrimary]}
                  onPress={() => runAction('Play / Pause', () => client.media('play_pause'))}
                >
                  <Feather name="play" size={18} color={colors.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.btn}
                  onPress={() => runAction('Next track', () => client.media('next'))}
                >
                  <Feather name="skip-forward" size={18} color={colors.text} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Power Controls</Text>
              <View style={[styles.rowGap, { marginTop: 10 }]}>
                <TouchableOpacity style={styles.btn} onPress={() => confirmPower('lock')}>
                  <Feather name="lock" size={16} color={colors.text} />
                  <Text style={styles.btnText}>Lock</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.btn} onPress={() => confirmPower('sleep')}>
                  <Feather name="moon" size={16} color={colors.text} />
                  <Text style={styles.btnText}>Sleep</Text>
                </TouchableOpacity>
              </View>
              <View style={[styles.rowGap, { marginTop: 8 }]}>
                <TouchableOpacity style={styles.btn} onPress={() => confirmPower('restart')}>
                  <Feather name="rotate-cw" size={16} color={colors.warning} />
                  <Text style={styles.btnText}>Restart</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btn, styles.btnDanger]}
                  onPress={() => confirmPower('shutdown')}
                >
                  <Feather name="power" size={16} color={colors.text} />
                  <Text style={styles.btnText}>Shutdown</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}

        {/* APPS TAB */}
        {tab === 'apps' && (
          <View style={styles.stack}>
            <TextInput
              style={styles.inputFull}
              placeholder="Filter apps..."
              placeholderTextColor={colors.muted}
              value={appFilter}
              onChangeText={setAppFilter}
            />
            {filteredApps.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.mutedText}>
                  {connected ? 'No matching apps.' : 'Connect to your computer in the Dev tab to load apps.'}
                </Text>
              </View>
            ) : (
              <View style={styles.appGrid}>
                {filteredApps.map((app) => (
                  <TouchableOpacity
                    key={app.id}
                    style={styles.appCard}
                    onPress={() => runAction(`Launched ${app.name}`, () => client.openApp(app.id))}
                  >
                    <Feather name="grid" size={22} color={colors.primary} />
                    <Text style={styles.appName}>{app.name}</Text>
                    <Text style={styles.appCat}>{app.category}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}

        {/* TIMER TAB */}
        {tab === 'timer' && (
          <View style={styles.stack}>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Shutdown Timer</Text>
              {timer?.active ? (
                <View style={styles.timerBox}>
                  <Text style={styles.timerLabel}>
                    {timer.action?.toUpperCase()} IN
                  </Text>
                  <Text style={styles.timerClock}>{formatDuration(timer.remaining_seconds)}</Text>
                  <TouchableOpacity
                    style={[styles.btn, styles.btnDanger, { marginTop: 14, width: '100%' }]}
                    onPress={() => runAction('Timer cancelled', () => client.cancelPowerTimer())}
                  >
                    <Feather name="x-circle" size={18} color={colors.text} />
                    <Text style={styles.btnText}>Cancel Timer</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <View style={[styles.rowGap, { marginTop: 12 }]}>
                    {(['shutdown', 'restart', 'sleep'] as const).map((act) => (
                      <TouchableOpacity
                        key={act}
                        style={[styles.btn, timerAction === act && styles.btnPrimary]}
                        onPress={() => setTimerAction(act)}
                      >
                        <Text style={styles.btnText}>{act}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <View style={[styles.chipsRow, { marginTop: 12 }]}>
                    {TIMER_PRESETS.map((p) => (
                      <TouchableOpacity
                        key={p.label}
                        style={styles.chip}
                        onPress={() =>
                          runAction(`${timerAction} in ${p.label}`, () =>
                            client.setPowerTimer(timerAction, p.seconds),
                          )
                        }
                      >
                        <Text style={styles.chipText}>{p.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <View style={[styles.rowGap, { marginTop: 12 }]}>
                    <TextInput
                      style={styles.input}
                      keyboardType="numeric"
                      value={customMinutes}
                      onChangeText={setCustomMinutes}
                      placeholder="Minutes"
                      placeholderTextColor={colors.muted}
                    />
                    <TouchableOpacity
                      style={[styles.btn, styles.btnPrimary, { flex: 0.7 }]}
                      onPress={() => {
                        const mins = Math.max(1, parseInt(customMinutes || '0', 10));
                        void runAction(`${timerAction} in ${mins}m`, () =>
                          client.setPowerTimer(timerAction, mins * 60),
                        );
                      }}
                    >
                      <Text style={styles.btnText}>Start</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          </View>
        )}

        {/* LIVE SCREEN TAB */}
        {tab === 'screen' && (
          <View style={styles.stack}>
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Live PC Screen</Text>
                <TouchableOpacity onPress={() => setScreenNonce(Date.now())}>
                  <Feather name="refresh-cw" size={18} color={colors.primary} />
                </TouchableOpacity>
              </View>
              {connected ? (
                <Image
                  style={styles.screenImg}
                  resizeMode="contain"
                  source={{
                    uri: client.getScreenUrl(screenNonce),
                    headers: { 'X-RemoteIt-Pin': client.getPin() },
                  }}
                />
              ) : (
                <Text style={[styles.mutedText, { marginTop: 12 }]}>
                  Connect to your computer in the Dev tab to view the live desktop screen.
                </Text>
              )}
            </View>
          </View>
        )}

        {/* DEV / CONNECT TAB */}
        {tab === 'dev' && (
          <View style={styles.stack}>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Development & Connection</Text>
              <Text style={styles.fieldLabel}>Desktop Agent URL</Text>
              <TextInput
                style={styles.inputFull}
                autoCapitalize="none"
                autoCorrect={false}
                value={serverUrl}
                onChangeText={setServerUrl}
                placeholder="http://192.168.1.10:8765"
                placeholderTextColor={colors.muted}
              />
              <Text style={styles.fieldLabel}>6-Digit Pairing PIN</Text>
              <TextInput
                style={styles.inputFull}
                keyboardType="numeric"
                value={pin}
                onChangeText={setPin}
                placeholder="123456"
                placeholderTextColor={colors.muted}
              />
              <TouchableOpacity
                style={[styles.btn, styles.btnPrimary, { marginTop: 12 }]}
                onPress={connectNow}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color={colors.text} />
                ) : (
                  <Text style={styles.btnText}>Connect & Test</Text>
                )}
              </TouchableOpacity>
            </View>

            {status && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>System Telemetry</Text>
                <Text style={styles.monoLine}>Host: {status.hostname} ({status.os})</Text>
                <Text style={styles.monoLine}>IP: {status.ip}</Text>
                <Text style={styles.monoLine}>
                  CPU: {status.cpu_percent}% • RAM: {status.memory_percent}%
                </Text>
                <Text style={styles.monoLine}>
                  Uptime: {formatDuration(status.uptime_seconds)} • Dry-run: {String(status.dry_run)}
                </Text>
              </View>
            )}

            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Live Request Log</Text>
                <TouchableOpacity onPress={refreshLogs}>
                  <Feather name="refresh-cw" size={16} color={colors.primary} />
                </TouchableOpacity>
              </View>
              {logs.length === 0 ? (
                <Text style={[styles.mutedText, { marginTop: 8 }]}>No requests recorded yet.</Text>
              ) : (
                logs.slice(0, 15).map((entry) => (
                  <Text key={entry.id} style={styles.logLine}>
                    {entry.timestamp} {entry.method} {entry.path} → {entry.status} ({entry.duration_ms}ms)
                  </Text>
                ))
              )}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Bottom Tab Bar */}
      <View style={styles.tabBar}>
        {(
          [
            { key: 'remote', label: 'Remote', icon: 'sliders' },
            { key: 'apps', label: 'Apps', icon: 'grid' },
            { key: 'timer', label: 'Timer', icon: 'clock' },
            { key: 'screen', label: 'Screen', icon: 'monitor' },
            { key: 'dev', label: 'Dev', icon: 'terminal' },
          ] as const
        ).map((item) => {
          const active = tab === item.key;
          return (
            <TouchableOpacity key={item.key} style={styles.tabItem} onPress={() => setTab(item.key)}>
              <Feather name={item.icon} size={20} color={active ? colors.primary : colors.muted} />
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  brand: { color: colors.text, fontSize: 20, fontWeight: '700' },
  sub: { color: colors.muted, fontSize: 12, marginTop: 2 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  badgeOn: { backgroundColor: colors.successSoft },
  badgeOff: { backgroundColor: colors.dangerSoft },
  dot: { width: 7, height: 7, borderRadius: 4 },
  badgeText: { fontSize: 11, fontWeight: '700' },
  toast: {
    marginHorizontal: 16,
    marginTop: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  toastText: { color: colors.text, fontSize: 13, textAlign: 'center' },
  body: { flex: 1 },
  bodyContent: { padding: 16, paddingBottom: 28 },
  stack: { gap: 14 },
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  monoValue: { color: colors.primary, fontSize: 15, fontWeight: '700' },
  barTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.cardAlt,
    marginVertical: 12,
    overflow: 'hidden',
  },
  barFill: { height: '100%', backgroundColor: colors.primary, borderRadius: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowGap: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  btn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.cardAlt,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  btnSmall: {
    backgroundColor: colors.primary,
    padding: 12,
    borderRadius: 10,
  },
  btnPrimary: { backgroundColor: colors.primary, borderColor: colors.primary },
  btnDanger: { backgroundColor: colors.danger, borderColor: colors.danger },
  btnText: { color: colors.text, fontSize: 14, fontWeight: '600', textTransform: 'capitalize' },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: colors.cardAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  input: {
    flex: 1,
    backgroundColor: colors.cardAlt,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  inputFull: {
    backgroundColor: colors.cardAlt,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: 6,
  },
  fieldLabel: { color: colors.muted, fontSize: 12, marginTop: 10 },
  appGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  appCard: {
    width: '48%',
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  appName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  appCat: { color: colors.muted, fontSize: 12 },
  timerBox: { alignItems: 'center', paddingVertical: 18 },
  timerLabel: { color: colors.warning, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  timerClock: { color: colors.text, fontSize: 42, fontWeight: '800', marginTop: 6 },
  screenImg: {
    width: '100%',
    height: 220,
    backgroundColor: colors.cardAlt,
    borderRadius: 10,
    marginTop: 12,
  },
  mutedText: { color: colors.muted, fontSize: 13 },
  monoLine: { color: colors.muted, fontSize: 12, marginTop: 4, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  logLine: { color: colors.text, fontSize: 11, marginTop: 4, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
    paddingVertical: 8,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 3 },
  tabLabel: { color: colors.muted, fontSize: 11 },
  tabLabelActive: { color: colors.primary, fontWeight: '600' },
});
