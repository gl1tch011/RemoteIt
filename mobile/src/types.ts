export type TabKey = 'remote' | 'apps' | 'timer' | 'screen' | 'dev';

export interface PowerTimer {
  active: boolean;
  action: 'shutdown' | 'restart' | 'sleep' | null;
  total_seconds: number;
  remaining_seconds: number;
  ends_at: number | null;
}

export interface SystemStatus {
  hostname: string;
  os: string;
  os_release: string;
  ip: string;
  dry_run: boolean;
  uptime_seconds: number;
  cpu_percent: number;
  memory_percent: number;
  battery_percent: number | null;
  volume: number;
  muted: boolean;
  power_timer: PowerTimer;
}

export interface RemoteApp {
  id: string;
  name: string;
  category: string;
  icon: string;
  url?: string | null;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  status: number;
  duration_ms: number;
  client: string;
}

export interface ConnectionConfig {
  baseUrl: string;
  pin: string;
}
