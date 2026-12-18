/**
 * WAN WebSocket relay client for RemoteIt Android & iOS.
 * Connects outbound to the hosted Cloud Run relay so the phone can
 * control the computer from anywhere using its 6-digit pairing code.
 */

export const DEFAULT_WAN_RELAY_URL = 'https://remoteit-732466503105.us-east1.run.app';

export function toClientWsUrl(url: string): string {
  let u = (url || DEFAULT_WAN_RELAY_URL).trim().replace(/\/+$/, '');
  if (u.startsWith('https://')) u = 'wss://' + u.slice(8);
  else if (u.startsWith('http://')) u = 'ws://' + u.slice(7);
  if (!u.endsWith('/ws/client')) u += '/ws/client';
  return u;
}

export class WanRelayClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private pairWaiter: { resolve: (v: { hostname: string; os: string }) => void; reject: (e: Error) => void } | null = null;

  constructor(
    private relayUrl: string = DEFAULT_WAN_RELAY_URL,
    private onOffline?: () => void,
  ) {}

  close() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.pending.forEach((p) => p.reject(new Error('Disconnected')));
    this.pending.clear();
  }

  private ensureSocket(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve(this.ws);
    }
    this.close();
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(toClientWsUrl(this.relayUrl));
      this.ws = ws;
      ws.onopen = () => resolve(ws);
      ws.onerror = () => reject(new Error('Unable to reach WAN relay'));
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        this.onOffline?.();
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'paired' && this.pairWaiter) {
            const w = this.pairWaiter; this.pairWaiter = null; w.resolve(msg);
          } else if (msg.type === 'pair_error' && this.pairWaiter) {
            const w = this.pairWaiter; this.pairWaiter = null; w.reject(new Error(msg.detail || 'Pairing failed'));
          } else if (msg.type === 'res' && msg.reqId && this.pending.has(msg.reqId)) {
            const p = this.pending.get(msg.reqId)!;
            this.pending.delete(msg.reqId);
            if (msg.status >= 400) p.reject(new Error(msg.data?.detail || `HTTP ${msg.status}`));
            else p.resolve(msg.data);
          } else if (msg.type === 'agent_offline') {
            this.onOffline?.();
          }
        } catch {
          // ignore malformed frame
        }
      };
    });
  }

  async pair(code: string): Promise<{ hostname: string; os: string }> {
    const ws = await this.ensureSocket();
    const cleaned = code.replace(/\D/g, '').slice(0, 6);
    return new Promise((resolve, reject) => {
      this.pairWaiter = { resolve, reject };
      ws.send(JSON.stringify({ type: 'pair', code: cleaned }));
    });
  }

  async send<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Not connected to WAN relay');
    }
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(reqId, {
        resolve: (v) => resolve(v as T),
        reject,
      });
      this.ws!.send(JSON.stringify({ type: 'cmd', reqId, method, path, body }));
    });
  }
}
