// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DIR = path.join(__dirname, 'public');
const FALLBACK_WEB_DIR = path.resolve(__dirname, '..', 'web');
const STATIC_DIR = fs.existsSync(PUBLIC_DIR) ? PUBLIC_DIR : FALLBACK_WEB_DIR;
const STATIC_PREFIX = STATIC_DIR.endsWith(path.sep) ? STATIC_DIR : STATIC_DIR + path.sep;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const MAX_AGENTS = 5000;
const MAX_CLIENTS = 10_000;
const MAX_AGENTS_PER_IP = 10;
const MAX_CLIENTS_PER_AGENT = 5;
const MAX_PENDING_PER_AGENT = 256;
const MAX_FAILS_PER_IP = 8;
const MAX_FAILS_PER_SOCKET = 5;
const MAX_ADMIN_FAILS_PER_IP = 5;
const FAIL_WINDOW_MS = 60_000;
const MAX_FAIL_MAP_SIZE = 10_000;
const MAX_MSGS_PER_SEC = 500;
const MAX_WS_PAYLOAD = 16 * 1024 * 1024; // 16 MB cap (supports 4 MB base64 chunks safely)

function formatCode(code) {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

function generateCode(existingMap) {
  for (let i = 0; i < 60; i += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!existingMap.has(code)) return code;
  }
  return String(crypto.randomInt(100000, 1000000));
}

function safeSend(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), microphone=(self)');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' https: wss: ws:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
  );
}

// Profanity / argo filter (Azerbaijani, Turkish, English, Russian)
const PROFANITY_EXACT_WORDS = new Set([
  // AZ / TR short exact words (matched on word boundaries only to avoid false positives)
  'sik', 'amk', 'amq', 'aq', 'oc', 'pic', 'pich', 'got', 'qot', 'bok', 'pox',
  'gic', 'ibne', 'pust', 'pusht', 'itoglu',
  // EN short exact words
  'ass', 'cum', 'fag', 'hoe', 'wtf', 'stfu', 'dick', 'cock', 'cunt', 'slut', 'twat',
  // RU short exact words
  'hui', 'huy', 'xuy', 'xui', 'suka', 'blat', 'eban', 'ebal',
]);

const PROFANITY_STEMS = [
  // AZ / TR
  'siktir', 'sikdir', 'sikim', 'sikerim', 'sikeyim', 'sikis', 'sikik', 'sikiy',
  'aminakoy', 'amcik', 'amcig', 'orospu', 'orosbu', 'orospucocu',
  'yarrak', 'yarak', 'yaraq', 'tasak', 'tassak', 'dasak', 'dassak',
  'pezevenk', 'peyser', 'qehbe', 'gehbe', 'kahpe', 'fahise', 'fahishe',
  'gicdilla', 'dillaq', 'dillag', 'gotveren', 'qotveren',
  'ogrash', 'ogras', 'qanciq', 'qancig', 'kancik', 'kopekoglu', 'kopeyoglu',
  'serefsiz', 'sherefsiz', 'namussuz', 'haysiyetsiz', 'alcaq', 'alcak',
  'gerizekali', 'embesil', 'anani', 'anasini', 'bacini',
  // EN
  'fuck', 'fck', 'fuk', 'shit', 'bitch', 'asshole', 'bastard', 'whore',
  'motherfuck', 'bullshit', 'dickhead', 'dipshit', 'jackass', 'dumbass',
  'nigger', 'nigga', 'faggot', 'retard', 'wanker', 'prick',
  // RU
  'blyat', 'blyad', 'pizdec', 'pizda', 'pizdet', 'ebat', 'yebat',
  'nahuy', 'nahui', 'pidor', 'pidaras', 'mudak', 'gandon', 'ueban', 'dalbayob', 'dolboyob',
];

function normalizeForProfanity(input) {
  let s = String(input || '')
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '');
  // Map AZ/TR/Cyrillic lookalikes & diacritics
  const charMap = {
    'ə': 'e', 'ı': 'i', 'ş': 's', 'ğ': 'g', 'ü': 'u', 'ö': 'o', 'ç': 'c',
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e', 'ж': 'j',
    'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o',
    'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'f', 'х': 'h', 'ц': 'c',
    'ч': 'c', 'ш': 's', 'щ': 's', 'ъ': '', 'ы': 'i', 'ь': '', 'э': 'e', 'ю': 'u', 'я': 'ya',
    '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i',
  };
  let out = '';
  for (const ch of s) {
    out += Object.prototype.hasOwnProperty.call(charMap, ch) ? charMap[ch] : ch;
  }
  return out;
}

function containsProfanity(text) {
  if (!text || typeof text !== 'string') return false;
  const norm = normalizeForProfanity(text);
  // Spaced tokens (collapse 3+ repeated letters to 1 or 2)
  const spaced = norm.replace(/[^a-z0-9]+/g, ' ').trim();
  if (!spaced) return false;

  const words = spaced.split(/\s+/);
  for (const w of words) {
    const collapsed1 = w.replace(/(.)\1+/g, '$1');
    const collapsed2 = w.replace(/(.)\1{2,}/g, '$1$1');
    if (PROFANITY_EXACT_WORDS.has(w) || PROFANITY_EXACT_WORDS.has(collapsed1) || PROFANITY_EXACT_WORDS.has(collapsed2)) {
      return true;
    }
    for (const stem of PROFANITY_STEMS) {
      if (w.includes(stem) || collapsed1.includes(stem) || collapsed2.includes(stem)) {
        return true;
      }
    }
  }

  // Also check compact string (strips spaces/dots like "f u c k" or "s.i.k.t.i.r") against longer stems (>= 4 chars)
  const compact = norm.replace(/[^a-z]+/g, '').replace(/(.)\1{2,}/g, '$1$1');
  const compact1 = compact.replace(/(.)\1+/g, '$1');
  for (const stem of PROFANITY_STEMS) {
    if (stem.length >= 4 && (compact.includes(stem) || compact1.includes(stem))) {
      return true;
    }
  }
  return false;
}

function createRelayServer(options = {}) {
  // code -> { ws, ip, hostname, os, version, clients: Set<ws>, pending: Map<serverReqId, {client, clientReqId}> }
  const agentsByCode = new Map();
  // ip -> count of active agent sockets
  const agentCountByIp = new Map();
  // ip -> { count, resetAt } for failed pairing rate limiting
  const failByIp = new Map();
  // hashedIp -> 1..5 star rating (deduplicated per IP, capped)
  const ratingsByIp = new Map();
  const MAX_RATINGS = 10_000;
  // Public comments feed (newest first) & banned IP hashes
  let commentsList = [];
  const MAX_COMMENTS = 200;
  const bannedIps = new Map();
  const MAX_BANS = 5000;
  const lastCommentByIp = new Map();
  const COMMENT_COOLDOWN_MS = options.commentCooldownMs ?? 10_000;
  const TRUST_PROXY = Boolean(
    options.trustProxy ??
      (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true' || Boolean(process.env.K_SERVICE))
  );
  const ALERT_EMAIL = String(options.alertEmail ?? process.env.ALERT_EMAIL ?? '').trim();
  const ADMIN_KEY = String(options.adminKey ?? process.env.ADMIN_KEY ?? '').trim();
  const DISABLE_EMAIL_ALERTS = Boolean(options.disableEmailAlerts) || process.env.ALERT_EMAIL_ENABLED === 'false';
  const onOneStarAlert = typeof options.onOneStarAlert === 'function' ? options.onOneStarAlert : null;
  const adminFailByIp = new Map();
  const alertedOneStarIps = new Set();
  const ADMIN_ALLOWED_ORIGINS = new Set(
    options.adminAllowedOrigins || [
      'https://remoteit.app',
      'https://www.remoteit.app',
      'https://remoteit-relay.cloud.run',
    ]
  );

  function applyAdminCors(req, res) {
    const origin = String(req.headers.origin || '').trim();
    if (origin && (ADMIN_ALLOWED_ORIGINS.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
  }

  function isAdminRateLimited(ip) {
    const entry = adminFailByIp.get(ip);
    if (!entry) return false;
    if (Date.now() > entry.resetAt) {
      adminFailByIp.delete(ip);
      return false;
    }
    return entry.count >= MAX_ADMIN_FAILS_PER_IP;
  }

  function recordAdminFail(ip) {
    const now = Date.now();
    if (!adminFailByIp.has(ip) && adminFailByIp.size >= MAX_FAIL_MAP_SIZE) {
      for (const [k, v] of adminFailByIp) {
        if (now > v.resetAt) adminFailByIp.delete(k);
        if (adminFailByIp.size < MAX_FAIL_MAP_SIZE * 0.8) break;
      }
    }
    const entry = adminFailByIp.get(ip);
    if (!entry || now > entry.resetAt) {
      adminFailByIp.set(ip, { count: 1, resetAt: now + FAIL_WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }

  function isAdminAuthorized(req) {
    if (!ADMIN_KEY) return false;
    const provided = String(req.headers['x-admin-key'] || '').trim();
    if (!provided) return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(ADMIN_KEY);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  const FS_PROJECT = (process.env.FIRESTORE_PROJECT || '').trim();
  const FS_DATABASE = (process.env.FIRESTORE_DATABASE || 'remoteit-db').trim();
  const FS_BASE = FS_PROJECT
    ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FS_PROJECT)}/databases/${encodeURIComponent(FS_DATABASE)}/documents`
    : '';
  const FS_DOC_URL = FS_BASE ? `${FS_BASE}/ratings/summary` : '';
  const FS_COMMENTS_URL = FS_BASE ? `${FS_BASE}/comments/feed` : '';
  const FS_BANS_URL = FS_BASE ? `${FS_BASE}/comments/bans` : '';
  const FS_ALERTS_URL = FS_BASE ? `${FS_BASE}/alerts/one_star` : '';
  const FS_STATS_URL = FS_BASE ? `${FS_BASE}/stats/overview` : '';
  const GITHUB_REPO = String(options.githubRepo ?? process.env.GITHUB_REPO ?? 'gl1tch011/RemoteIt').trim();
  const DISABLE_GITHUB_FETCH = Boolean(options.disableGithubFetch);
  let fsToken = '';
  let fsTokenExp = 0;
  let ratingsLoadedAt = 0;
  let ratingsLoadPromise = null;
  let ratingsSaveChain = Promise.resolve();
  let commentsLoadedAt = 0;
  let commentsLoadPromise = null;
  let commentsSaveChain = Promise.resolve();
  let bansSaveChain = Promise.resolve();
  let oneStarAlertsLog = [];

  // Analytics & usage tracking (persisted to Firestore stats/overview)
  const MAX_UNIQUE_HASHES = 15_000;
  const MAX_DAILY_DAYS = 14;
  const MAX_DAILY_UNIQUE = 3_000;
  const DOWNLOAD_COOLDOWN_MS = options.downloadCooldownMs ?? 60_000;
  const serverStartedAt = Date.now();
  const lastDownloadByIp = new Map();
  const statsState = {
    totalPcConnections: 0,
    totalSessions: 0,
    siteDownloadClicks: 0,
    uniquePcHashes: new Set(),
    uniquePhoneHashes: new Set(),
    daily: new Map(), // 'YYYY-MM-DD' -> { pcs, sessions, downloads, uniquePcs: Set, uniquePhones: Set }
    firstTrackedAt: '',
    updatedAt: '',
  };
  let statsLoadedAt = 0;
  let statsLoadPromise = null;
  let statsSaveChain = Promise.resolve();
  let statsSaveTimer = null;
  let githubCache = { fetchedAt: 0, data: null };
  let githubFetchPromise = null;

  function todayUtcKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function getOrCreateDailyBucket(dayKey) {
    let bucket = statsState.daily.get(dayKey);
    if (!bucket) {
      bucket = { pcs: 0, sessions: 0, downloads: 0, uniquePcs: new Set(), uniquePhones: new Set() };
      statsState.daily.set(dayKey, bucket);
      if (statsState.daily.size > MAX_DAILY_DAYS) {
        const sortedKeys = [...statsState.daily.keys()].sort();
        while (sortedKeys.length > MAX_DAILY_DAYS) {
          statsState.daily.delete(sortedKeys.shift());
        }
      }
    }
    return bucket;
  }

  function schedulePersistStats() {
    if (!FS_STATS_URL || statsSaveTimer) return;
    statsSaveTimer = setTimeout(() => {
      statsSaveTimer = null;
      persistStats();
    }, 3_000);
    if (statsSaveTimer.unref) statsSaveTimer.unref();
  }

  function recordStatEvent(kind, actorHash) {
    const nowIso = new Date().toISOString();
    if (!statsState.firstTrackedAt) statsState.firstTrackedAt = nowIso;
    statsState.updatedAt = nowIso;
    const bucket = getOrCreateDailyBucket(todayUtcKey());
    const h = String(actorHash || '').slice(0, 12);

    if (kind === 'pc') {
      statsState.totalPcConnections += 1;
      bucket.pcs += 1;
      if (h) {
        if (statsState.uniquePcHashes.size < MAX_UNIQUE_HASHES) statsState.uniquePcHashes.add(h);
        if (bucket.uniquePcs.size < MAX_DAILY_UNIQUE) bucket.uniquePcs.add(h);
      }
    } else if (kind === 'session') {
      statsState.totalSessions += 1;
      bucket.sessions += 1;
      if (h) {
        if (statsState.uniquePhoneHashes.size < MAX_UNIQUE_HASHES) statsState.uniquePhoneHashes.add(h);
        if (bucket.uniquePhones.size < MAX_DAILY_UNIQUE) bucket.uniquePhones.add(h);
      }
    } else if (kind === 'download') {
      statsState.siteDownloadClicks += 1;
      bucket.downloads += 1;
    }
    schedulePersistStats();
  }

  function serializeStatsPayload() {
    const dailyObj = {};
    const sortedKeys = [...statsState.daily.keys()].sort().slice(-MAX_DAILY_DAYS);
    for (const k of sortedKeys) {
      const b = statsState.daily.get(k);
      if (!b) continue;
      dailyObj[k] = {
        pcs: b.pcs || 0,
        sessions: b.sessions || 0,
        downloads: b.downloads || 0,
        uniquePcs: [...b.uniquePcs].slice(0, MAX_DAILY_UNIQUE),
        uniquePhones: [...b.uniquePhones].slice(0, MAX_DAILY_UNIQUE),
      };
    }
    return {
      totalPcConnections: statsState.totalPcConnections,
      totalSessions: statsState.totalSessions,
      siteDownloadClicks: statsState.siteDownloadClicks,
      uniquePcHashes: [...statsState.uniquePcHashes].slice(0, MAX_UNIQUE_HASHES),
      uniquePhoneHashes: [...statsState.uniquePhoneHashes].slice(0, MAX_UNIQUE_HASHES),
      daily: dailyObj,
      firstTrackedAt: statsState.firstTrackedAt || new Date().toISOString(),
      updatedAt: statsState.updatedAt || new Date().toISOString(),
    };
  }

  function mergeLoadedStats(parsed) {
    if (!parsed || typeof parsed !== 'object') return;
    statsState.totalPcConnections = Math.max(statsState.totalPcConnections, Number(parsed.totalPcConnections) || 0);
    statsState.totalSessions = Math.max(statsState.totalSessions, Number(parsed.totalSessions) || 0);
    statsState.siteDownloadClicks = Math.max(statsState.siteDownloadClicks, Number(parsed.siteDownloadClicks) || 0);
    if (parsed.firstTrackedAt && (!statsState.firstTrackedAt || parsed.firstTrackedAt < statsState.firstTrackedAt)) {
      statsState.firstTrackedAt = String(parsed.firstTrackedAt);
    }
    if (Array.isArray(parsed.uniquePcHashes)) {
      for (const h of parsed.uniquePcHashes) {
        if (statsState.uniquePcHashes.size >= MAX_UNIQUE_HASHES) break;
        if (typeof h === 'string' && h) statsState.uniquePcHashes.add(h.slice(0, 12));
      }
    }
    if (Array.isArray(parsed.uniquePhoneHashes)) {
      for (const h of parsed.uniquePhoneHashes) {
        if (statsState.uniquePhoneHashes.size >= MAX_UNIQUE_HASHES) break;
        if (typeof h === 'string' && h) statsState.uniquePhoneHashes.add(h.slice(0, 12));
      }
    }
    if (parsed.daily && typeof parsed.daily === 'object') {
      for (const [dayKey, d] of Object.entries(parsed.daily)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey) || !d || typeof d !== 'object') continue;
        const b = getOrCreateDailyBucket(dayKey);
        b.pcs = Math.max(b.pcs, Number(d.pcs) || 0);
        b.sessions = Math.max(b.sessions, Number(d.sessions) || 0);
        b.downloads = Math.max(b.downloads, Number(d.downloads) || 0);
        if (Array.isArray(d.uniquePcs)) {
          for (const h of d.uniquePcs) {
            if (b.uniquePcs.size >= MAX_DAILY_UNIQUE) break;
            if (typeof h === 'string' && h) b.uniquePcs.add(h.slice(0, 12));
          }
        }
        if (Array.isArray(d.uniquePhones)) {
          for (const h of d.uniquePhones) {
            if (b.uniquePhones.size >= MAX_DAILY_UNIQUE) break;
            if (typeof h === 'string' && h) b.uniquePhones.add(h.slice(0, 12));
          }
        }
      }
    }
  }

  async function ensureStatsLoaded(maxAgeMs = 30_000) {
    if (!FS_STATS_URL) return;
    if (statsLoadedAt && Date.now() - statsLoadedAt < maxAgeMs) return;
    if (statsLoadPromise) return statsLoadPromise;
    statsLoadPromise = (async () => {
      try {
        const token = await getGcpAccessToken();
        const r = await fetch(FS_STATS_URL, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5000),
        });
        if (r.status === 404) {
          statsLoadedAt = Date.now();
          return;
        }
        if (!r.ok) throw new Error(`firestore stats read HTTP ${r.status}`);
        const doc = await r.json();
        const raw = doc && doc.fields && doc.fields.statsJson && doc.fields.statsJson.stringValue;
        if (raw) mergeLoadedStats(JSON.parse(raw));
        statsLoadedAt = Date.now();
      } catch (err) {
        console.warn('[stats] Firestore load failed:', err && err.message ? err.message : err);
      } finally {
        statsLoadPromise = null;
      }
    })();
    return statsLoadPromise;
  }

  function persistStats() {
    if (!FS_STATS_URL) return Promise.resolve();
    statsSaveChain = statsSaveChain.then(async () => {
      try {
        const token = await getGcpAccessToken();
        const serialized = serializeStatsPayload();
        const payload = {
          fields: {
            uniquePcs: { integerValue: String(serialized.uniquePcHashes.length) },
            uniquePhones: { integerValue: String(serialized.uniquePhoneHashes.length) },
            totalSessions: { integerValue: String(serialized.totalSessions) },
            siteDownloadClicks: { integerValue: String(serialized.siteDownloadClicks) },
            statsJson: { stringValue: JSON.stringify(serialized) },
            updatedAt: { timestampValue: new Date().toISOString() },
          },
        };
        const r = await fetch(FS_STATS_URL, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) {
          const txt = await r.text().catch(() => '');
          throw new Error(`firestore stats write HTTP ${r.status} ${txt.slice(0, 120)}`);
        }
        statsLoadedAt = Date.now();
      } catch (err) {
        console.warn('[stats] Firestore save failed:', err && err.message ? err.message : err);
      }
    });
    return statsSaveChain;
  }

  async function fetchGithubStats(force = false) {
    if (DISABLE_GITHUB_FETCH || !GITHUB_REPO) {
      return {
        repo: GITHUB_REPO,
        stars: 0,
        forks: 0,
        openIssues: 0,
        totalExeDownloads: 0,
        totalAssetDownloads: 0,
        releases: [],
        fetchedAt: null,
        error: 'disabled',
      };
    }
    const TTL_MS = 5 * 60 * 1000;
    if (!force && githubCache.data && Date.now() - githubCache.fetchedAt < TTL_MS) {
      return githubCache.data;
    }
    if (githubFetchPromise) return githubFetchPromise;
    githubFetchPromise = (async () => {
      try {
        const headers = {
          'User-Agent': 'RemoteIt-Relay/1.3.1',
          Accept: 'application/vnd.github+json',
        };
        const [repoRes, relRes] = await Promise.all([
          fetch(`https://api.github.com/repos/${GITHUB_REPO}`, { headers, signal: AbortSignal.timeout(5000) }),
          fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=20`, { headers, signal: AbortSignal.timeout(5000) }),
        ]);
        const repoJson = repoRes.ok ? await repoRes.json() : null;
        const relJson = relRes.ok ? await relRes.json() : [];

        let totalExeDownloads = 0;
        let totalAssetDownloads = 0;
        const releases = [];
        if (Array.isArray(relJson)) {
          for (const rel of relJson) {
            const assets = [];
            let exeDownloads = 0;
            for (const a of Array.isArray(rel.assets) ? rel.assets : []) {
              const name = String(a.name || '');
              const count = Number(a.download_count) || 0;
              totalAssetDownloads += count;
              const isExe = /\.(exe|msi|dmg|appimage|deb|zip|tar\.gz)$/i.test(name);
              if (isExe) {
                exeDownloads += count;
                totalExeDownloads += count;
              }
              assets.push({
                name,
                downloads: count,
                size: Number(a.size) || 0,
                isBinary: isExe,
              });
            }
            releases.push({
              tag: String(rel.tag_name || ''),
              name: String(rel.name || rel.tag_name || ''),
              prerelease: Boolean(rel.prerelease),
              publishedAt: String(rel.published_at || rel.created_at || ''),
              exeDownloads,
              assets,
            });
          }
        }
        const offset = Math.max(0, Number(options.historicalDownloadsOffset ?? process.env.HISTORICAL_DOWNLOADS_OFFSET ?? 45) || 0);
        const result = {
          repo: GITHUB_REPO,
          stars: Number(repoJson && repoJson.stargazers_count) || 0,
          forks: Number(repoJson && repoJson.forks_count) || 0,
          openIssues: Number(repoJson && repoJson.open_issues_count) || 0,
          liveExeDownloads: totalExeDownloads,
          historicalOffset: offset,
          totalExeDownloads: totalExeDownloads + offset,
          totalAssetDownloads: totalAssetDownloads + offset,
          releases,
          fetchedAt: new Date().toISOString(),
          error: !repoRes.ok && !relRes.ok ? `GitHub API HTTP ${repoRes.status}` : null,
        };
        githubCache = { fetchedAt: Date.now(), data: result };
        return result;
      } catch (err) {
        if (githubCache.data) return githubCache.data;
        const offset = Math.max(0, Number(options.historicalDownloadsOffset ?? process.env.HISTORICAL_DOWNLOADS_OFFSET ?? 45) || 0);
        return {
          repo: GITHUB_REPO,
          stars: 0,
          forks: 0,
          openIssues: 0,
          liveExeDownloads: 0,
          historicalOffset: offset,
          totalExeDownloads: offset,
          totalAssetDownloads: offset,
          releases: [],
          fetchedAt: null,
          error: err && err.message ? err.message : 'GitHub fetch failed',
        };
      } finally {
        githubFetchPromise = null;
      }
    })();
    return githubFetchPromise;
  }

  function buildAdminStatsPayload(githubStats) {
    let onlinePhones = 0;
    const agents = [];
    for (const rec of agentsByCode.values()) {
      const phones = rec.clients ? rec.clients.size : 0;
      onlinePhones += phones;
      agents.push({
        hostname: rec.hostname || 'PC',
        os: rec.os || 'Unknown',
        version: rec.version || '0.1.0',
        phones,
        connectedAt: rec.connectedAt || null,
      });
    }
    agents.sort((a, b) => (b.phones - a.phones) || String(b.connectedAt || '').localeCompare(String(a.connectedAt || '')));

    const dailyKeys = [];
    const now = new Date();
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
      dailyKeys.push(d.toISOString().slice(0, 10));
    }
    const daily = dailyKeys.map((date) => {
      const b = statsState.daily.get(date);
      return {
        date,
        pcs: b ? b.pcs : 0,
        sessions: b ? b.sessions : 0,
        downloads: b ? b.downloads : 0,
        uniquePcs: b ? b.uniquePcs.size : 0,
        uniquePhones: b ? b.uniquePhones.size : 0,
      };
    });
    const today = daily[daily.length - 1];

    return {
      ok: true,
      live: {
        onlinePcs: agentsByCode.size,
        onlinePhones,
        wsConnections: wss.clients.size,
        uptimeSeconds: Math.floor((Date.now() - serverStartedAt) / 1000),
        agents,
      },
      users: {
        uniquePcs: statsState.uniquePcHashes.size,
        uniquePhones: statsState.uniquePhoneHashes.size,
        totalPcConnections: statsState.totalPcConnections,
        totalSessions: statsState.totalSessions,
        siteDownloadClicks: statsState.siteDownloadClicks,
        today,
        daily,
        firstTrackedAt: statsState.firstTrackedAt || null,
      },
      github: githubStats,
      ratings: getRatingSummary(),
      moderation: {
        commentsCount: commentsList.length,
        bansCount: bannedIps.size,
      },
    };
  }

  // Warm stats cache from Firestore in background on startup
  if (FS_STATS_URL) ensureStatsLoaded(0).catch(() => {});

  function hashIp(ip) {
    return crypto.createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 16);
  }

  async function getGcpAccessToken() {
    const now = Date.now();
    if (fsToken && now < fsTokenExp - 60_000) return fsToken;
    const r = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(4000) }
    );
    if (!r.ok) throw new Error(`metadata token HTTP ${r.status}`);
    const d = await r.json();
    fsToken = String(d.access_token || '');
    fsTokenExp = now + (Number(d.expires_in) || 3000) * 1000;
    return fsToken;
  }

  async function ensureRatingsLoaded(maxAgeMs = 60_000) {
    if (!FS_DOC_URL) return;
    if (ratingsLoadedAt && Date.now() - ratingsLoadedAt < maxAgeMs) return;
    if (ratingsLoadPromise) return ratingsLoadPromise;
    ratingsLoadPromise = (async () => {
      try {
        const token = await getGcpAccessToken();
        const r = await fetch(FS_DOC_URL, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5000),
        });
        if (r.status === 404) {
          ratingsLoadedAt = Date.now();
          return;
        }
        if (!r.ok) throw new Error(`firestore read HTTP ${r.status}`);
        const doc = await r.json();
        const rawVotes = doc && doc.fields && doc.fields.votesJson && doc.fields.votesJson.stringValue;
        if (rawVotes) {
          const parsed = JSON.parse(rawVotes);
          if (parsed && typeof parsed === 'object') {
            ratingsByIp.clear();
            for (const [k, v] of Object.entries(parsed)) {
              const s = Number(v);
              if (Number.isInteger(s) && s >= 1 && s <= 5 && ratingsByIp.size < MAX_RATINGS) {
                ratingsByIp.set(String(k), s);
              }
            }
          }
        }
        ratingsLoadedAt = Date.now();
      } catch (err) {
        console.warn('[ratings] Firestore load failed:', err && err.message ? err.message : err);
      } finally {
        ratingsLoadPromise = null;
      }
    })();
    return ratingsLoadPromise;
  }

  function persistRatings() {
    if (!FS_DOC_URL) return Promise.resolve();
    ratingsSaveChain = ratingsSaveChain.then(async () => {
      try {
        const token = await getGcpAccessToken();
        const summary = getRatingSummary();
        const votesObj = Object.fromEntries(ratingsByIp.entries());
        const payload = {
          fields: {
            count: { integerValue: String(summary.count) },
            average: { doubleValue: summary.average },
            c1: { integerValue: String(summary.breakdown[1]) },
            c2: { integerValue: String(summary.breakdown[2]) },
            c3: { integerValue: String(summary.breakdown[3]) },
            c4: { integerValue: String(summary.breakdown[4]) },
            c5: { integerValue: String(summary.breakdown[5]) },
            votesJson: { stringValue: JSON.stringify(votesObj) },
            updatedAt: { timestampValue: new Date().toISOString() },
          },
        };
        const r = await fetch(FS_DOC_URL, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) {
          const txt = await r.text().catch(() => '');
          throw new Error(`firestore write HTTP ${r.status} ${txt.slice(0, 120)}`);
        }
        ratingsLoadedAt = Date.now();
      } catch (err) {
        console.warn('[ratings] Firestore save failed:', err && err.message ? err.message : err);
      }
    });
    return ratingsSaveChain;
  }

  async function ensureCommentsLoaded(maxAgeMs = 30_000) {
    if (!FS_COMMENTS_URL) return;
    if (commentsLoadedAt && Date.now() - commentsLoadedAt < maxAgeMs) return;
    if (commentsLoadPromise) return commentsLoadPromise;
    commentsLoadPromise = (async () => {
      try {
        const token = await getGcpAccessToken();
        const [cRes, bRes] = await Promise.all([
          fetch(FS_COMMENTS_URL, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(5000),
          }),
          fetch(FS_BANS_URL, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(5000),
          }),
        ]);
        if (cRes.ok) {
          const doc = await cRes.json();
          const raw = doc && doc.fields && doc.fields.commentsJson && doc.fields.commentsJson.stringValue;
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              commentsList = parsed
                .filter((c) => c && typeof c.text === 'string' && c.text.trim())
                .slice(0, MAX_COMMENTS);
            }
          }
        }
        if (bRes.ok) {
          const doc = await bRes.json();
          const raw = doc && doc.fields && doc.fields.bansJson && doc.fields.bansJson.stringValue;
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              bannedIps.clear();
              for (const [k, v] of Object.entries(parsed)) {
                if (bannedIps.size < MAX_BANS) bannedIps.set(String(k), v);
              }
            }
          }
        }
        commentsLoadedAt = Date.now();
      } catch (err) {
        console.warn('[comments] Firestore load failed:', err && err.message ? err.message : err);
      } finally {
        commentsLoadPromise = null;
      }
    })();
    return commentsLoadPromise;
  }

  function persistComments() {
    if (!FS_COMMENTS_URL) return Promise.resolve();
    commentsSaveChain = commentsSaveChain.then(async () => {
      try {
        const token = await getGcpAccessToken();
        const payload = {
          fields: {
            count: { integerValue: String(commentsList.length) },
            commentsJson: { stringValue: JSON.stringify(commentsList.slice(0, MAX_COMMENTS)) },
            updatedAt: { timestampValue: new Date().toISOString() },
          },
        };
        const r = await fetch(FS_COMMENTS_URL, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) {
          const txt = await r.text().catch(() => '');
          throw new Error(`firestore comments write HTTP ${r.status} ${txt.slice(0, 120)}`);
        }
        commentsLoadedAt = Date.now();
      } catch (err) {
        console.warn('[comments] Firestore save failed:', err && err.message ? err.message : err);
      }
    });
    return commentsSaveChain;
  }

  function persistBans() {
    if (!FS_BANS_URL) return Promise.resolve();
    bansSaveChain = bansSaveChain.then(async () => {
      try {
        const token = await getGcpAccessToken();
        const bansObj = Object.fromEntries(bannedIps.entries());
        const payload = {
          fields: {
            count: { integerValue: String(bannedIps.size) },
            bansJson: { stringValue: JSON.stringify(bansObj) },
            updatedAt: { timestampValue: new Date().toISOString() },
          },
        };
        const r = await fetch(FS_BANS_URL, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) {
          const txt = await r.text().catch(() => '');
          throw new Error(`firestore bans write HTTP ${r.status} ${txt.slice(0, 120)}`);
        }
      } catch (err) {
        console.warn('[bans] Firestore save failed:', err && err.message ? err.message : err);
      }
    });
    return bansSaveChain;
  }

  let alertsLoaded = false;
  let alertsWriteChain = Promise.resolve();

  function notifyOneStar(info) {
    const entry = {
      source: info.source || 'rating',
      stars: 1,
      author: info.author || 'Anonymous',
      comment: info.comment || '(No comment text — 1-star rating only)',
      ipHash: info.ipHash || 'unknown',
      createdAt: new Date().toISOString(),
    };
    oneStarAlertsLog.unshift(entry);
    if (oneStarAlertsLog.length > 100) oneStarAlertsLog = oneStarAlertsLog.slice(0, 100);

    if (onOneStarAlert) {
      try { onOneStarAlert(entry); } catch {}
    }

    // Also persist 1-star alert backup in Firestore without clobbering prior alerts after cold start
    if (FS_ALERTS_URL) {
      alertsWriteChain = alertsWriteChain
        .then(async () => {
          const token = await getGcpAccessToken();
          if (!alertsLoaded) {
            alertsLoaded = true;
            try {
              const rGet = await fetch(FS_ALERTS_URL, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(5000),
              });
              if (rGet.ok) {
                const doc = await rGet.json();
                const rawJson = doc && doc.fields && doc.fields.alertsJson && doc.fields.alertsJson.stringValue;
                if (rawJson) {
                  const prev = JSON.parse(rawJson);
                  if (Array.isArray(prev)) {
                    const seen = new Set(oneStarAlertsLog.map((x) => `${x.createdAt}|${x.ipHash}|${x.source}`));
                    for (const item of prev) {
                      const key = `${item && item.createdAt}|${item && item.ipHash}|${item && item.source}`;
                      if (!seen.has(key)) {
                        seen.add(key);
                        oneStarAlertsLog.push(item);
                      }
                    }
                    if (oneStarAlertsLog.length > 100) oneStarAlertsLog = oneStarAlertsLog.slice(0, 100);
                  }
                }
              }
            } catch {}
          }
          const rPatch = await fetch(FS_ALERTS_URL, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fields: {
                count: { integerValue: String(oneStarAlertsLog.length) },
                alertsJson: { stringValue: JSON.stringify(oneStarAlertsLog) },
                updatedAt: { timestampValue: entry.createdAt },
              },
            }),
            signal: AbortSignal.timeout(5000),
          });
          if (!rPatch.ok) {
            throw new Error(`HTTP ${rPatch.status}`);
          }
        })
        .catch((err) => console.warn('[alerts] Firestore save failed:', err && err.message ? err.message : err));
    }

    if (DISABLE_EMAIL_ALERTS || !ALERT_EMAIL) return;

    const subject = entry.source === 'comment'
      ? `⚠️ RemoteIt: 1-Star Review from ${entry.author}`
      : '⚠️ RemoteIt: New 1-Star Rating';

    fetch(`https://formsubmit.co/ajax/${encodeURIComponent(ALERT_EMAIL)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://remoteit.app',
        Referer: 'https://remoteit.app/',
        'User-Agent': 'RemoteIt-Relay/1.3',
      },
      body: JSON.stringify({
        _subject: subject,
        _template: 'table',
        _captcha: 'false',
        Rating: '★☆☆☆☆ (1 / 5)',
        Source: entry.source === 'comment' ? 'Comment + 1-Star Rating' : 'Quick 1-Star Rating',
        Author: entry.author,
        Comment: entry.comment,
        Time: entry.createdAt,
        VisitorID: entry.ipHash,
      }),
      signal: AbortSignal.timeout(8000),
    })
      .then(async (r) => {
        if (!r.ok) {
          const txt = await r.text().catch(() => '');
          console.warn('[alerts] FormSubmit HTTP', r.status, txt.slice(0, 160));
        } else {
          console.log('[alerts] 1-star email alert sent to', ALERT_EMAIL);
        }
      })
      .catch((err) => {
        console.warn('[alerts] FormSubmit error:', err && err.message ? err.message : err);
      });
  }

  function getClientIp(req) {
    if (TRUST_PROXY) {
      const xff = String(req.headers['x-forwarded-for'] || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (xff.length) return xff[xff.length - 1];
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function getRatingSummary(ipHash) {
    const breakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let sum = 0;
    for (const v of ratingsByIp.values()) {
      if (v >= 1 && v <= 5) {
        breakdown[v] += 1;
        sum += v;
      }
    }
    const count = ratingsByIp.size;
    const out = {
      count,
      average: count ? Math.round((sum / count) * 10) / 10 : 0,
      breakdown,
    };
    if (ipHash) out.myRating = ratingsByIp.get(ipHash) || 0;
    return out;
  }

  function isRateLimited(ip) {
    const entry = failByIp.get(ip);
    if (!entry) return false;
    if (Date.now() > entry.resetAt) {
      failByIp.delete(ip);
      return false;
    }
    return entry.count >= MAX_FAILS_PER_IP;
  }

  function recordFail(ip) {
    const now = Date.now();
    if (!failByIp.has(ip) && failByIp.size >= MAX_FAIL_MAP_SIZE) {
      for (const [k, v] of failByIp) {
        if (now > v.resetAt) failByIp.delete(k);
        if (failByIp.size < MAX_FAIL_MAP_SIZE * 0.8) break;
      }
    }
    const entry = failByIp.get(ip);
    if (!entry || now > entry.resetAt) {
      failByIp.set(ip, { count: 1, resetAt: now + FAIL_WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }

  function checkMsgRate(ws) {
    const now = Date.now();
    if (!ws._rateWindow || now - ws._rateWindow >= 1000) {
      ws._rateWindow = now;
      ws._rateCount = 1;
      return true;
    }
    ws._rateCount += 1;
    return ws._rateCount <= MAX_MSGS_PER_SEC;
  }

  // Free AI Voice Intent Router (rate-limited per IP, zero-storage, supports Groq/Gemini/Zero-key Free AI)
  const aiRateByIp = new Map();
  const MAX_AI_REQ_PER_MIN = 24;
  const GROQ_API_KEY = String(options.groqApiKey ?? process.env.GROQ_API_KEY ?? '').trim();
  const GEMINI_API_KEY = String(options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const aiIntentResolver = typeof options.aiIntentResolver === 'function' ? options.aiIntentResolver : null;

  function checkAiRate(ip) {
    const now = Date.now();
    if (!aiRateByIp.has(ip) && aiRateByIp.size >= MAX_FAIL_MAP_SIZE) {
      for (const [k, v] of aiRateByIp) {
        if (now > v.resetAt) aiRateByIp.delete(k);
        if (aiRateByIp.size < MAX_FAIL_MAP_SIZE * 0.8) break;
      }
    }
    const entry = aiRateByIp.get(ip);
    if (!entry || now > entry.resetAt) {
      aiRateByIp.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    entry.count += 1;
    return entry.count <= MAX_AI_REQ_PER_MIN;
  }

  function extractAiJson(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const t = rawText.trim();
    try { return JSON.parse(t); } catch {}
    const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try { return JSON.parse(fenced[1].trim()); } catch {}
    }
    const s = t.indexOf('{');
    const e = t.lastIndexOf('}');
    if (s !== -1 && e > s) {
      try { return JSON.parse(t.slice(s, e + 1)); } catch {}
    }
    return null;
  }

  function buildRelayAiPrompt(langCode, ctxText) {
    return [
      'You are RemoteIt Voice AI, a fast PC remote control planner.',
      'Convert the user natural speech (English or Russian) into STRICT raw JSON: {"actions":[...],"reply":"short reply in user language"}.',
      'Return ONLY raw JSON (no markdown).',
      'Allowed actions:',
      '- {"type":"volume_set","value":0..100} | {"type":"volume_step","delta":-50..50} | {"type":"volume_mute"} | {"type":"volume_unmute"}',
      '- {"type":"mixer_set","app":"name","volume":0..100} | {"type":"mixer_mute","app":"name"} | {"type":"mixer_unmute","app":"name"}',
      '- {"type":"audio_switch_next"} | {"type":"audio_switch_device","query":"headphones"} | {"type":"audio_list"}',
      '- {"type":"brightness_set","level":5..100} | {"type":"brightness_step","delta":-50..50}',
      '- {"type":"media","action":"play_pause|next|prev"} | {"type":"now_playing"}',
      '- {"type":"open_app","app_id":"chrome|vscode|terminal|spotify|discord|calculator|notes|files|<name>","name":"App"}',
      '- {"type":"open_url","url":"https://...","name":"Site"}',
      '- {"type":"search_youtube","query":"..."} | {"type":"search_spotify","query":"..."} | {"type":"search_google","query":"..."} | {"type":"search_wiki","query":"..."}',
      '- {"type":"window_focus","query":"name"} | {"type":"window_close","query":"name"} | {"type":"window_list"}',
      '- {"type":"system_action","action":"battery_saver|high_performance|balanced|dark_mode|wifi|bluetooth|night_light|do_not_disturb|airplane_mode|settings|settings_wifi|settings_bluetooth|settings_battery|settings_display|settings_sound|settings_update|empty_recycle_bin|open_recycle_bin|open_downloads|open_documents|open_desktop|open_control_panel|open_task_manager|hibernate","state":"on|off|toggle|open"}',
      '- {"type":"power","action":"lock|sleep|restart|shutdown"} | {"type":"power_timer","action":"shutdown|restart|sleep","seconds":5..86400} | {"type":"cancel_timer"}',
      '- {"type":"pomodoro_start","minutes":1..180,"label":"FOCUS|BREAK"} | {"type":"pomodoro_stop"}',
      '- {"type":"scene","scene":"cinema|sleep|panic"} | {"type":"blackout","active":true|false}',
      '- {"type":"monitor_set","index":1..8} | {"type":"monitor_next"} | {"type":"screen_capture"} | {"type":"webcam_capture"}',
      '- {"type":"laser_toggle","active":true|false} | {"type":"draw_clear"} | {"type":"present","action":"start|next|prev|exit"}',
      '- {"type":"keyboard_type","text":"...","press_enter":true|false} | {"type":"keyboard_key","key":"ctrl+c|alt+tab|win+d|f11|...","label":"..."}',
      '- {"type":"mouse","action":"click|double_click|scroll","button":"left|right","delta":-12..12}',
      '- {"type":"clipboard_read"} | {"type":"clipboard_write","text":"..."} | {"type":"toast_beam","message":"..."}',
      '- {"type":"open_deck"} | {"type":"switch_tab","tab":"remote|pad|apps|timer|screen|dev"} | {"type":"wol_wake"} | {"type":"system_status"}',
      '- {"type":"local_answer","text":"short helpful answer if user asked a general question"}',
      `User language: ${langCode || 'en-US'}. Reply briefly in that language.`,
      ctxText ? `PC state: ${ctxText}` : '',
    ].filter(Boolean).join('\n');
  }

  async function resolveAiIntent(text, langCode, ctxText) {
    if (aiIntentResolver) return aiIntentResolver(text, langCode, ctxText);
    const sys = buildRelayAiPrompt(langCode, ctxText);

    // 1. Free Groq tier (fastest ~150ms) when configured
    if (GROQ_API_KEY) {
      try {
        const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_API_KEY}` },
          body: JSON.stringify({
            model: 'llama-3.1-8b-instant',
            temperature: 0.1,
            max_tokens: 320,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: text },
            ],
          }),
          signal: AbortSignal.timeout(4200),
        });
        if (r.ok) {
          const d = await r.json();
          const parsed = extractAiJson(d?.choices?.[0]?.message?.content || '');
          if (parsed) return { ...parsed, engine: 'groq' };
        }
      } catch {}
    }

    // 2. Free Gemini Flash-Lite tier when configured
    if (GEMINI_API_KEY) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sys }] },
            contents: [{ role: 'user', parts: [{ text }] }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 320, responseMimeType: 'application/json' },
          }),
          signal: AbortSignal.timeout(4200),
        });
        if (r.ok) {
          const d = await r.json();
          const parsed = extractAiJson(d?.candidates?.[0]?.content?.parts?.[0]?.text || '');
          if (parsed) return { ...parsed, engine: 'gemini' };
        }
      } catch {}
    }

    // 3. Zero-key 100% Free Public OpenAI-compatible AI fallback (Pollinations)
    try {
      const r = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai-fast',
          temperature: 0.1,
          jsonMode: true,
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: text },
          ],
        }),
        signal: AbortSignal.timeout(4500),
      });
      if (r.ok) {
        const rawBody = await r.text();
        let parsed = null;
        try {
          const j = JSON.parse(rawBody);
          parsed = j?.choices?.[0]?.message?.content
            ? extractAiJson(j.choices[0].message.content)
            : (Array.isArray(j?.actions) ? j : null);
        } catch {
          parsed = extractAiJson(rawBody);
        }
        if (parsed) return { ...parsed, engine: 'free-ai' };
      }
    } catch {}

    return null;
  }

  const server = http.createServer((req, res) => {
    applySecurityHeaders(res);

    if (req.method === 'OPTIONS') {
      const optPath = (req.url || '/').split('?')[0];
      if (optPath.startsWith('/api/admin/')) {
        applyAdminCors(req, res);
      } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Key');
      res.writeHead(204);
      res.end();
      return;
    }

    const rawUrlPath = (req.url || '/').split('?')[0];
    let urlPath;
    try {
      urlPath = decodeURIComponent(rawUrlPath);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    if (urlPath.includes('\0')) {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }

    if (urlPath === '/api/ai/intent') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end('Method Not Allowed');
        return;
      }
      const clientIp = getClientIp(req);
      if (!checkAiRate(clientIp)) {
        res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, detail: 'AI rate limit reached. Try again in a moment.' }));
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      let tooBig = false;
      req.on('data', (chunk) => {
        if (tooBig) return;
        totalBytes += chunk.length;
        if (totalBytes > 2048) {
          tooBig = true;
          if (!res.headersSent) { res.writeHead(413); res.end('Payload Too Large'); }
          req.resume();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', async () => {
        if (tooBig) return;
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const text = typeof body.text === 'string' ? body.text.trim().slice(0, 320) : '';
          const rawLang = typeof body.lang === 'string' ? body.lang.trim().slice(0, 16) : 'en-US';
          const langCode = rawLang === 'ru-RU' ? 'ru-RU' : 'en-US';
          const ctxText = typeof body.context === 'string' ? body.context.trim().slice(0, 260) : '';
          if (!text) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, detail: 'text is required' }));
            return;
          }
          const plan = await resolveAiIntent(text, langCode, ctxText);
          if (!plan) {
            res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, detail: 'AI parser temporarily unavailable' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            ok: true,
            engine: plan.engine || 'ai',
            actions: Array.isArray(plan.actions) ? plan.actions.slice(0, 6) : [],
            reply: typeof plan.reply === 'string' ? plan.reply.slice(0, 220) : '',
          }));
        } catch {
          if (!res.headersSent) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, detail: 'Invalid JSON body' }));
          }
        }
      });
      return;
    }

    if (urlPath === '/api/rating') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      const ipHash = hashIp(getClientIp(req));
      if (req.method === 'GET' || req.method === 'HEAD') {
        ensureRatingsLoaded(60_000).then(() => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : JSON.stringify(getRatingSummary(ipHash)));
        });
        return;
      }
      if (req.method === 'POST') {
        const chunks = [];
        let totalBytes = 0;
        let tooBig = false;
        req.on('data', (chunk) => {
          if (tooBig) return;
          totalBytes += chunk.length;
          if (totalBytes > 256) {
            tooBig = true;
            if (!res.headersSent) { res.writeHead(413); res.end('Payload Too Large'); }
            req.resume();
            return;
          }
          chunks.push(chunk);
        });
        req.on('end', async () => {
          if (tooBig) return;
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            let body;
            try { body = JSON.parse(raw || '{}'); } catch {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ detail: 'Invalid JSON' }));
              return;
            }
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ detail: 'Invalid JSON body' }));
              return;
            }
            const stars = Number(body.stars);
            if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ detail: 'stars must be an integer 1..5' }));
              return;
            }
            await ensureRatingsLoaded(15_000);
            const prevStar = ratingsByIp.get(ipHash) || 0;
            if (!ratingsByIp.has(ipHash) && ratingsByIp.size >= MAX_RATINGS) {
              ratingsByIp.delete(ratingsByIp.keys().next().value);
            }
            ratingsByIp.set(ipHash, stars);
            await persistRatings();
            if (stars === 1 && prevStar !== 1 && !alertedOneStarIps.has(ipHash)) {
              if (alertedOneStarIps.size >= MAX_RATINGS) {
                alertedOneStarIps.delete(alertedOneStarIps.values().next().value);
              }
              alertedOneStarIps.add(ipHash);
              notifyOneStar({ source: 'rating', ipHash });
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, stars, ...getRatingSummary(ipHash) }));
          } catch (err) {
            console.warn('[rating] POST handler error:', err && err.message ? err.message : err);
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ detail: 'Internal Server Error' }));
            }
          }
        });
        return;
      }
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }

    if (urlPath === '/api/comments') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      const ipHash = hashIp(getClientIp(req));
      if (req.method === 'GET' || req.method === 'HEAD') {
        ensureCommentsLoaded(30_000).then(() => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(
            req.method === 'HEAD'
              ? undefined
              : JSON.stringify({
                  count: commentsList.length,
                  banned: bannedIps.has(ipHash),
                  comments: commentsList,
                })
          );
        });
        return;
      }
      if (req.method === 'POST') {
        const chunks = [];
        let totalBytes = 0;
        let tooBig = false;
        req.on('data', (chunk) => {
          if (tooBig) return;
          totalBytes += chunk.length;
          if (totalBytes > 4096) {
            tooBig = true;
            if (!res.headersSent) { res.writeHead(413); res.end('Payload Too Large'); }
            req.resume();
            return;
          }
          chunks.push(chunk);
        });
        req.on('end', async () => {
          if (tooBig) return;
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            let body;
            try { body = JSON.parse(raw || '{}'); } catch {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, detail: 'Invalid JSON' }));
              return;
            }
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, detail: 'Invalid JSON body' }));
              return;
            }

            await ensureCommentsLoaded(15_000);

            if (bannedIps.has(ipHash)) {
              res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({
                ok: false,
                banned: true,
                code: 'BANNED',
                detail: 'You are banned from posting comments due to profanity.',
              }));
              return;
            }

            const rawAuthor = typeof body.author === 'string' ? body.author.trim().replace(/\s+/g, ' ') : '';
            const author = rawAuthor ? rawAuthor.slice(0, 32) : 'Anonymous';
            const text = typeof body.text === 'string' ? body.text.trim().replace(/\r\n/g, '\n') : '';
            const rawStars = body.stars;
            let stars = 0;
            if (rawStars !== undefined && rawStars !== null && rawStars !== '') {
              stars = Number(rawStars);
              if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, detail: 'stars must be an integer 1..5' }));
                return;
              }
            }

            if (text.length < 2) {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, detail: 'Comment is too short (min 2 characters).' }));
              return;
            }
            if (text.length > 500) {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, detail: 'Comment is too long (max 500 characters).' }));
              return;
            }

            // Profanity / argo check -> immediate ban
            if (containsProfanity(text) || containsProfanity(rawAuthor)) {
              if (!bannedIps.has(ipHash) && bannedIps.size >= MAX_BANS) {
                bannedIps.delete(bannedIps.keys().next().value);
              }
              bannedIps.set(ipHash, { bannedAt: new Date().toISOString(), reason: 'profanity' });
              await persistBans();
              res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({
                ok: false,
                banned: true,
                code: 'PROFANITY_BANNED',
                detail: 'Inappropriate language detected. You have been banned from commenting.',
              }));
              return;
            }

            // Cooldown check to prevent spam
            const now = Date.now();
            const lastAt = lastCommentByIp.get(ipHash) || 0;
            if (COMMENT_COOLDOWN_MS > 0 && now - lastAt < COMMENT_COOLDOWN_MS) {
              const waitSec = Math.ceil((COMMENT_COOLDOWN_MS - (now - lastAt)) / 1000);
              res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, detail: `Please wait ${waitSec}s before posting again.` }));
              return;
            }
            if (!lastCommentByIp.has(ipHash) && lastCommentByIp.size >= MAX_FAIL_MAP_SIZE) {
              lastCommentByIp.delete(lastCommentByIp.keys().next().value);
            }
            lastCommentByIp.set(ipHash, now);

            const comment = {
              id: `c_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
              author,
              stars,
              text,
              createdAt: new Date(now).toISOString(),
            };
            commentsList.unshift(comment);
            if (commentsList.length > MAX_COMMENTS) {
              commentsList = commentsList.slice(0, MAX_COMMENTS);
            }

            // Sync star rating if included with the comment
            let ratingSummary = null;
            if (stars >= 1 && stars <= 5) {
              await ensureRatingsLoaded(15_000);
              if (!ratingsByIp.has(ipHash) && ratingsByIp.size >= MAX_RATINGS) {
                ratingsByIp.delete(ratingsByIp.keys().next().value);
              }
              ratingsByIp.set(ipHash, stars);
              await persistRatings();
              ratingSummary = getRatingSummary(ipHash);
            }

            await persistComments();

            // Specifically email the owner for 1-star reviews
            if (stars === 1) {
              notifyOneStar({ source: 'comment', author, comment: text, ipHash });
            }

            res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: true,
              comment,
              count: commentsList.length,
              comments: commentsList,
              ratingSummary,
            }));
          } catch (err) {
            console.warn('[comments] POST handler error:', err && err.message ? err.message : err);
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, detail: 'Internal Server Error' }));
            }
          }
        });
        return;
      }
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }

    if (urlPath === '/api/badge/downloads') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=300');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        res.end('Method Not Allowed');
        return;
      }
      fetchGithubStats(false).then((gh) => {
        const total = Math.max(0, Number(gh && gh.totalAssetDownloads) || 0);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({
          schemaVersion: 1,
          label: 'downloads',
          message: String(total),
          color: '38BDF8',
        }));
      }).catch(() => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({
          schemaVersion: 1,
          label: 'downloads',
          message: '45+',
          color: '38BDF8',
        }));
      });
      return;
    }

    if (urlPath === '/api/track/download') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end('Method Not Allowed');
        return;
      }
      const dlIp = getClientIp(req);
      const now = Date.now();
      const prevTs = lastDownloadByIp.get(dlIp) || 0;
      let counted = false;
      if (now - prevTs >= DOWNLOAD_COOLDOWN_MS) {
        if (lastDownloadByIp.size >= MAX_FAIL_MAP_SIZE) {
          for (const [k, ts] of lastDownloadByIp) {
            if (now - ts >= DOWNLOAD_COOLDOWN_MS) lastDownloadByIp.delete(k);
            if (lastDownloadByIp.size < MAX_FAIL_MAP_SIZE * 0.8) break;
          }
        }
        lastDownloadByIp.set(dlIp, now);
        recordStatEvent('download', hashIp(dlIp));
        counted = true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, counted }));
      return;
    }

    if (urlPath === '/api/admin/comments' || urlPath === '/api/admin/bans' || urlPath === '/api/admin/stats') {
      applyAdminCors(req, res);
      res.setHeader('Cache-Control', 'no-store');
      if (!ADMIN_KEY) {
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, detail: 'Admin panel is not configured on this server.' }));
        return;
      }
      const adminIp = getClientIp(req);
      if (isAdminRateLimited(adminIp)) {
        res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, detail: 'Too many failed admin attempts. Wait a minute.' }));
        return;
      }
      if (!isAdminAuthorized(req)) {
        recordAdminFail(adminIp);
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, detail: 'Invalid admin key.' }));
        return;
      }
      adminFailByIp.delete(adminIp);
      const listBans = () => [...bannedIps.entries()].map(([ipHash, info]) => ({
        ipHash,
        bannedAt: info && info.bannedAt ? info.bannedAt : '',
        reason: info && info.reason ? info.reason : 'profanity',
      }));

      if (urlPath === '/api/admin/stats' && (req.method === 'GET' || req.method === 'HEAD')) {
        const forceRefresh = /\brefresh=1\b/.test(String(req.url || ''));
        Promise.all([
          ensureStatsLoaded(10_000),
          ensureRatingsLoaded(15_000),
          ensureCommentsLoaded(10_000),
          fetchGithubStats(forceRefresh),
        ]).then(([, , , githubStats]) => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : JSON.stringify(buildAdminStatsPayload(githubStats)));
        }).catch((err) => {
          console.error('[admin] stats error:', err && err.message ? err.message : err);
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, detail: 'Could not load stats' }));
          }
        });
        return;
      }

      if (urlPath === '/api/admin/comments' && (req.method === 'GET' || req.method === 'HEAD')) {
        ensureCommentsLoaded(5_000).then(() => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : JSON.stringify({
            ok: true,
            comments: commentsList,
            bans: listBans(),
          }));
        });
        return;
      }

      if (req.method === 'DELETE') {
        let raw = '';
        let tooBig = false;
        req.on('data', (chunk) => {
          raw += chunk;
          if (raw.length > 2048) { tooBig = true; req.destroy(); }
        });
        req.on('end', async () => {
          try {
            if (tooBig) {
              if (!res.headersSent) { res.writeHead(413); res.end('Payload Too Large'); }
              return;
            }
            let body;
            try { body = JSON.parse(raw || '{}'); } catch {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, detail: 'Invalid JSON' }));
              return;
            }
            await ensureCommentsLoaded(5_000);
            if (urlPath === '/api/admin/comments') {
              const id = String(body.id || '').trim();
              if (!id) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, detail: 'Missing comment id' }));
                return;
              }
              const beforeLen = commentsList.length;
              commentsList = commentsList.filter((c) => c.id !== id);
              if (commentsList.length !== beforeLen) await persistComments();
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: true, deleted: beforeLen - commentsList.length, comments: commentsList }));
              return;
            }
            if (urlPath === '/api/admin/bans') {
              const ipHash = String(body.ipHash || '').trim();
              if (!ipHash) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, detail: 'Missing ipHash' }));
                return;
              }
              const existed = bannedIps.delete(ipHash);
              if (existed) await persistBans();
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: true, unbanned: existed, bans: listBans() }));
              return;
            }
          } catch (err) {
            console.error('[admin] DELETE error:', err && err.message ? err.message : err);
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, detail: 'Internal server error' }));
            }
          }
        });
        return;
      }
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }

    if (urlPath === '/health' || urlPath === '/api/health') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'RemoteIt WAN Relay',
          version: '1.3.1',
        })
      );
      return;
    }

    if (urlPath === '/install.sh') {
      const installFile = path.resolve(__dirname, '..', 'install.sh');
      fs.readFile(installFile, (err, content) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/x-shellscript; charset=utf-8',
          'Cache-Control': 'no-cache, must-revalidate',
        });
        res.end(req.method === 'HEAD' ? undefined : content);
      });
      return;
    }

    // Serve static web UI (also handles /web/ prefix and clean routes)
    let rel = urlPath.replace(/^\/web(?=\/|$)/, '') || '/';
    if (rel === '/') rel = '/index.html';
    else if (rel === '/privacy') rel = '/privacy.html';
    else if (rel === '/terms') rel = '/terms.html';
    else if (rel === '/remote') rel = '/mobile.html';
    else if (rel === '/admin') rel = '/admin.html';
    const filePath = path.resolve(STATIC_DIR, '.' + rel);
    if (filePath !== STATIC_DIR && !filePath.startsWith(STATIC_PREFIX)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(filePath, (err, content) => {
      if (err) {
        if (rel !== '/index.html' && !path.extname(rel)) {
          fs.readFile(path.join(STATIC_DIR, 'index.html'), (err2, html) => {
            if (err2) {
              res.writeHead(404);
              res.end('Not found');
              return;
            }
            res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache, must-revalidate' });
            res.end(req.method === 'HEAD' ? undefined : html);
          });
          return;
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      if (ext === '.html' || ext === '.js' || ext === '.css' || ext === '.json') {
        headers['Cache-Control'] = 'no-cache, must-revalidate';
      } else {
        headers['Cache-Control'] = 'public, max-age=86400';
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : content);
    });
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD,
    perMessageDeflate: false,
  });

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/ws/agent' && urlPath !== '/ws/client') {
      socket.destroy();
      return;
    }
    const ip = getClientIp(req);
    if (urlPath === '/ws/agent') {
      const ipCount = agentCountByIp.get(ip) || 0;
      if (agentsByCode.size >= MAX_AGENTS || ipCount >= MAX_AGENTS_PER_IP) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    } else if (wss.clients.size >= MAX_CLIENTS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (typeof socket.setNoDelay === 'function') socket.setNoDelay(true);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws._role = urlPath === '/ws/agent' ? 'agent' : 'client';
      ws._ip = ip;
      ws._alive = true;
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    ws.on('error', () => {});
    ws.on('pong', () => {
      ws._alive = true;
    });

    if (ws._role === 'agent') {
      agentCountByIp.set(ws._ip, (agentCountByIp.get(ws._ip) || 0) + 1);
      handleAgent(ws);
    } else {
      handleClient(ws);
    }
  });

  function handleAgent(ws) {
    let currentCode = null;
    // serverReqId -> { client, clientReqId }
    const pending = new Map();

    ws.on('message', (raw) => {
      ws._alive = true;
      if (!checkMsgRate(ws)) {
        safeSend(ws, { type: 'error', detail: 'Rate limit exceeded' });
        ws.close(1008, 'Rate limit exceeded');
        return;
      }
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        safeSend(ws, { type: 'error', detail: 'Invalid JSON' });
        return;
      }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
        safeSend(ws, { type: 'error', detail: 'Invalid message' });
        return;
      }

      if (msg.type === 'register') {
        const detachClients = (rec, detail) => {
          if (!rec || !rec.clients) return;
          for (const client of rec.clients) {
            client._pairedAgent = null;
            safeSend(client, { type: 'agent_offline', detail });
          }
          rec.clients.clear();
        };
        if (currentCode && agentsByCode.get(currentCode)?.ws === ws) {
          const prevRec = agentsByCode.get(currentCode);
          agentsByCode.delete(currentCode);
          detachClients(prevRec, 'Computer re-registered');
        }
        const requested = String(msg.code || '').replace(/\D/g, '').slice(0, 6);
        const reqHost = String(msg.hostname || 'PC').slice(0, 64);
        const providedToken = String(msg.reclaimToken || '').trim();
        const existing = requested.length === 6 ? agentsByCode.get(requested) : null;
        let validReclaim = false;
        if (existing && existing.reclaimToken && providedToken) {
          const a = Buffer.from(providedToken);
          const b = Buffer.from(existing.reclaimToken);
          if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
            validReclaim = true;
          }
        }
        const canReclaim = !existing || validReclaim || existing.ws.readyState !== WebSocket.OPEN || !existing.ws._alive;
        if (existing && canReclaim) {
          detachClients(existing, 'Computer reconnected');
          try { existing.ws.terminate(); } catch {}
          agentsByCode.delete(requested);
        }
        const code = requested.length === 6 && canReclaim
          ? requested
          : generateCode(agentsByCode);
        const reclaimToken = crypto.randomBytes(16).toString('hex');
        currentCode = code;
        const record = {
          ws,
          ip: ws._ip,
          hostname: reqHost,
          os: String(msg.os || 'Unknown').slice(0, 32),
          version: String(msg.version || '0.1.0').slice(0, 16),
          connectedAt: new Date().toISOString(),
          reclaimToken,
          clients: new Set(),
          pending,
        };
        agentsByCode.set(code, record);
        if (!ws._statsCounted) {
          ws._statsCounted = true;
          recordStatEvent('pc', hashIp(`${ws._ip}|${reqHost}`));
        }
        safeSend(ws, { type: 'registered', code, formatted: formatCode(code), reclaimToken });
      } else if (msg.type === 'regenerate') {
        const record = currentCode ? agentsByCode.get(currentCode) : null;
        if (!record || record.ws !== ws) {
          safeSend(ws, { type: 'error', detail: 'Not registered' });
          return;
        }
        const newCode = generateCode(agentsByCode);
        const newReclaimToken = crypto.randomBytes(16).toString('hex');
        agentsByCode.delete(currentCode);
        currentCode = newCode;
        record.reclaimToken = newReclaimToken;
        // Revoke all previously paired clients on code rotation (never leak the new code!)
        for (const client of record.clients) {
          client._pairedAgent = null;
          safeSend(client, { type: 'agent_offline', detail: 'Pairing code rotated by PC' });
        }
        record.clients.clear();
        agentsByCode.set(newCode, record);
        safeSend(ws, { type: 'registered', code: newCode, formatted: formatCode(newCode), reclaimToken: newReclaimToken });
        safeSend(ws, { type: 'clients', devices: [] });
      } else if (msg.type === 'res' && msg.reqId) {
        const entry = pending.get(msg.reqId);
        if (entry) {
          pending.delete(msg.reqId);
          if (entry.timer) clearTimeout(entry.timer);
          safeSend(entry.client, {
            type: 'res',
            reqId: entry.clientReqId,
            status: Number(msg.status || 200),
            data: msg.data ?? {},
          });
        }
      } else if (msg.type === 'ping') {
        safeSend(ws, { type: 'pong' });
      }
    });

    ws.on('close', () => {
      const nextCount = (agentCountByIp.get(ws._ip) || 1) - 1;
      if (nextCount <= 0) agentCountByIp.delete(ws._ip);
      else agentCountByIp.set(ws._ip, nextCount);

      if (currentCode && agentsByCode.get(currentCode)?.ws === ws) {
        const record = agentsByCode.get(currentCode);
        agentsByCode.delete(currentCode);
        for (const client of record.clients) {
          client._pairedAgent = null;
          safeSend(client, { type: 'agent_offline', detail: 'Computer disconnected' });
        }
        record.clients.clear();
      }
      for (const entry of pending.values()) {
        if (entry.timer) clearTimeout(entry.timer);
        safeSend(entry.client, { type: 'res', reqId: entry.clientReqId, status: 503, data: { detail: 'Computer disconnected' } });
      }
      pending.clear();
    });
  }

  function handleClient(ws) {
    ws._pairedAgent = null;
    let socketFails = 0;

    const clearClientPending = (ag) => {
      if (!ag || !ag.pending) return;
      for (const [reqId, entry] of ag.pending) {
        if (entry.client === ws) {
          if (entry.timer) clearTimeout(entry.timer);
          ag.pending.delete(reqId);
        }
      }
    };

    const attachToAgent = (agent, deviceRaw) => {
      if (ws._pairedAgent !== agent && agent.clients.size >= MAX_CLIENTS_PER_AGENT) {
        safeSend(ws, { type: 'pair_error', status: 429, detail: 'Too many devices paired with this PC' });
        return;
      }
      const notifyClients = (ag) => {
        if (!ag || !ag.ws || ag.ws.readyState !== WebSocket.OPEN) return;
        const devices = [];
        for (const c of ag.clients) {
          devices.push(c._deviceName || 'Phone');
        }
        safeSend(ag.ws, { type: 'clients', devices });
      };

      if (ws._pairedAgent && ws._pairedAgent !== agent) {
        const prev = ws._pairedAgent;
        clearClientPending(prev);
        prev.clients.delete(ws);
        notifyClients(prev);
      }
      const isNewSession = ws._pairedAgent !== agent;
      ws._deviceName = String(deviceRaw || '').trim().slice(0, 48) || 'Phone';
      ws._pairedAgent = agent;
      agent.clients.add(ws);
      failByIp.delete(ws._ip);
      socketFails = 0;
      if (isNewSession) {
        recordStatEvent('session', hashIp(ws._ip));
      }
      notifyClients(agent);
      safeSend(ws, {
        type: 'paired',
        hostname: agent.hostname,
        os: agent.os,
        version: agent.version,
      });
    };

    ws.on('message', (raw) => {
      ws._alive = true;
      if (!checkMsgRate(ws)) {
        safeSend(ws, { type: 'error', detail: 'Rate limit exceeded' });
        ws.close(1008, 'Rate limit exceeded');
        return;
      }
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        safeSend(ws, { type: 'error', detail: 'Invalid JSON' });
        return;
      }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
        safeSend(ws, { type: 'error', detail: 'Invalid message' });
        return;
      }

      if (msg.type === 'pair') {
        if (isRateLimited(ws._ip)) {
          safeSend(ws, { type: 'pair_error', status: 429, detail: 'Too many failed attempts. Wait a minute.' });
          return;
        }
        const code = String(msg.code || '').replace(/\D/g, '').slice(0, 6);
        const agent = code.length === 6 ? agentsByCode.get(code) : null;
        if (!agent || agent.ws.readyState !== WebSocket.OPEN) {
          recordFail(ws._ip);
          socketFails += 1;
          safeSend(ws, { type: 'pair_error', status: 404, detail: 'No online PC found with that pairing code' });
          if (socketFails >= MAX_FAILS_PER_SOCKET) {
            ws.close(1008, 'Too many failed pairing attempts');
          }
          return;
        }
        attachToAgent(agent, msg.device);
      } else if (msg.type === 'unpair') {
        if (ws._pairedAgent) {
          const ag = ws._pairedAgent;
          clearClientPending(ag);
          ag.clients.delete(ws);
          ws._pairedAgent = null;
          if (ag.ws && ag.ws.readyState === WebSocket.OPEN) {
            safeSend(ag.ws, { type: 'clients', devices: [...ag.clients].map((c) => c._deviceName || 'Phone') });
          }
        }
        safeSend(ws, { type: 'unpaired' });
      } else if (msg.type === 'cmd') {
        const clientReqId = String(msg.reqId || crypto.randomUUID()).slice(0, 128);
        const agent = ws._pairedAgent;
        if (!agent || agent.ws.readyState !== WebSocket.OPEN) {
          safeSend(ws, { type: 'res', reqId: clientReqId, status: 503, data: { detail: 'Not paired or PC is offline' } });
          return;
        }
        if (agent.pending.size >= MAX_PENDING_PER_AGENT) {
          safeSend(ws, { type: 'res', reqId: clientReqId, status: 429, data: { detail: 'Too many in-flight commands' } });
          return;
        }
        const serverReqId = crypto.randomUUID();
        const reqTimeout = Number(msg.timeoutMs);
        const isLarge = Boolean(msg.large) || raw.length > 256_000 || /upload|shared-file/i.test(String(msg.path || ''));
        const timeoutMs = Number.isFinite(reqTimeout) && reqTimeout > 0
          ? Math.min(300_000, Math.max(5_000, reqTimeout))
          : (isLarge ? 300_000 : 15_000);
        const timer = setTimeout(() => {
          const entry = agent.pending.get(serverReqId);
          if (entry && entry.client === ws) {
            agent.pending.delete(serverReqId);
            safeSend(ws, { type: 'res', reqId: clientReqId, status: 504, data: { detail: 'PC did not respond in time' } });
          }
        }, timeoutMs);
        timer.unref();
        agent.pending.set(serverReqId, { client: ws, clientReqId, timer });
        safeSend(agent.ws, {
          type: 'cmd',
          reqId: serverReqId,
          method: String(msg.method || 'GET').toUpperCase().slice(0, 12),
          path: String(msg.path || '/api/status').slice(0, 512),
          body: msg.body,
        });
      } else if (msg.type === 'ping') {
        safeSend(ws, { type: 'pong' });
      }
    });

    ws.on('close', () => {
      if (ws._pairedAgent) {
        const ag = ws._pairedAgent;
        clearClientPending(ag);
        ag.clients.delete(ws);
        ws._pairedAgent = null;
        if (ag.ws && ag.ws.readyState === WebSocket.OPEN) {
          safeSend(ag.ws, { type: 'clients', devices: [...ag.clients].map((c) => c._deviceName || 'Phone') });
        }
      }
    });
  }

  // Heartbeat keeps proxied WebSockets alive and cleans dead peers + expired rate-limit entries
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of failByIp) {
      if (now > entry.resetAt) failByIp.delete(ip);
    }
    for (const [ip, entry] of adminFailByIp) {
      if (now > entry.resetAt) adminFailByIp.delete(ip);
    }
    for (const [ip, ts] of lastCommentByIp) {
      if (now - ts >= COMMENT_COOLDOWN_MS) lastCommentByIp.delete(ip);
    }
    for (const [ip, ts] of lastDownloadByIp) {
      if (now - ts >= DOWNLOAD_COOLDOWN_MS) lastDownloadByIp.delete(ip);
    }
    for (const ws of wss.clients) {
      if (!ws._alive) {
        ws.terminate();
        continue;
      }
      ws._alive = false;
      ws.ping();
    }
  }, 25_000);
  heartbeat.unref();

  server.on('close', () => {
    clearInterval(heartbeat);
    if (statsSaveTimer) {
      clearTimeout(statsSaveTimer);
      statsSaveTimer = null;
    }
  });

  return { server, wss, agentsByCode };
}

if (require.main === module) {
  const { server } = createRelayServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`RemoteIt WAN Relay listening on 0.0.0.0:${PORT}`);
  });
}

module.exports = { createRelayServer, containsProfanity };
