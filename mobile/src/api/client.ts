import { ConnectionConfig, LogEntry, PowerTimer, RemoteApp, SystemStatus } from '../types';

export class RemoteItClient {
  private baseUrl: string;
  private pin: string;

  constructor(config: ConnectionConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.pin = config.pin.trim();
  }

  private async request<T>(path: string, options: RequestInit = {}): Promise<{ data: T; ms: number }> {
    const start = Date.now();
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'X-RemoteIt-Pin': this.pin,
        ...(options.headers || {}),
      },
    });
    const ms = Date.now() - start;
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = await res.json();
        if (body?.detail) detail = String(body.detail);
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(detail);
    }
    const data = (await res.json()) as T;
    return { data, ms };
  }

  health() {
    return this.request<{ ok: boolean; service: string; version: string }>('/api/health');
  }

  getStatus() {
    return this.request<SystemStatus>('/api/status');
  }

  getApps() {
    return this.request<{ apps: RemoteApp[] }>('/api/apps');
  }

  setVolume(action: 'up' | 'down' | 'mute' | 'set', value?: number, step = 10) {
    return this.request<{ volume: number; muted: boolean }>('/api/volume', {
      method: 'POST',
      body: JSON.stringify({ action, value, step }),
    });
  }

  media(action: 'play_pause' | 'next' | 'prev') {
    return this.request<{ action: string; executed: boolean }>('/api/media', {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  }

  openUrl(url: string) {
    return this.request<{ url: string; opened: boolean }>('/api/open-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  }

  openGoogle(query?: string) {
    const qs = query ? `?query=${encodeURIComponent(query)}` : '';
    return this.request<{ url: string; opened: boolean }>(`/api/open-google${qs}`, {
      method: 'POST',
    });
  }

  openApp(appId: string) {
    return this.request<{ app_id: string; name: string; opened: boolean }>('/api/open-app', {
      method: 'POST',
      body: JSON.stringify({ app_id: appId }),
    });
  }

  power(action: 'lock' | 'sleep' | 'restart' | 'shutdown') {
    return this.request<{ action: string; executed: boolean }>('/api/power', {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  }

  setPowerTimer(action: 'shutdown' | 'restart' | 'sleep', seconds: number) {
    return this.request<PowerTimer>('/api/power/timer', {
      method: 'POST',
      body: JSON.stringify({ action, seconds }),
    });
  }

  cancelPowerTimer() {
    return this.request<PowerTimer>('/api/power/timer', { method: 'DELETE' });
  }

  getLogs(limit = 50) {
    return this.request<{ logs: LogEntry[] }>(`/api/logs?limit=${limit}`);
  }

  clearLogs() {
    return this.request<{ cleared: boolean }>('/api/logs', { method: 'DELETE' });
  }

  getScreenUrl(nonce: number): string {
    return `${this.baseUrl}/api/screen?t=${nonce}`;
  }

  getPin(): string {
    return this.pin;
  }
}
