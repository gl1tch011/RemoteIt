// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
/**
 * RemoteIt Advanced Hybrid AI Voice Assistant (v2.0)
 *
 * - 4 full languages + mixed phrasing: Azerbaijani (az-AZ), Turkish (tr-TR), English (en-US), Russian (ru-RU)
 * - 3-tier free & fast intelligence via RemoteItVoiceEngine:
 *     1) Instant Local Semantic NLU + Compound Multi-Step Planner + Fuzzy Matching (~1-3ms, offline)
 *     2) On-Device Browser AI (Chrome Gemini Nano when available)
 *     3) 100% Free Cloud AI Fallback (Zero-key Relay AI or optional user free Groq/Gemini key)
 * - Full PC control: master & per-app audio mixer, audio device switching, multi-monitor,
 *   live screen & webcam, clipboard, air laser, drawing, Stream Deck & custom macros,
 *   window manager, 26+ OS controls, scenes, timers, Pomodoro, media, keyboard/mouse, WoL.
 * - Safety confirmation guard for destructive actions, hands-free continuous mode, and command history.
 */
(() => {
  'use strict';

  const LANG_STORAGE_KEY = 'remoteit_voice_lang';
  const TTS_STORAGE_KEY = 'remoteit_voice_tts';
  const AUTO_STORAGE_KEY = 'remoteit_voice_auto';
  const AI_MODE_STORAGE_KEY = 'remoteit_voice_ai_mode';
  const AI_PROV_STORAGE_KEY = 'remoteit_voice_ai_provider';
  const AI_KEY_STORAGE_KEY = 'remoteit_voice_ai_key';
  const HIST_STORAGE_KEY = 'remoteit_voice_history';

  const E = window.RemoteItVoiceEngine;
  const SUPPORTED_LANGS = new Set(['az-AZ', 'tr-TR', 'en-US', 'ru-RU']);

  function detectDefaultVoiceLang() {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved && SUPPORTED_LANGS.has(saved)) return saved;
    } catch {}
    const nav = (navigator.language || '').toLowerCase();
    if (nav.startsWith('az')) return 'az-AZ';
    if (nav.startsWith('tr')) return 'tr-TR';
    if (nav.startsWith('ru')) return 'ru-RU';
    return 'en-US';
  }

  const DEFAULT_LANG = detectDefaultVoiceLang();

  function resolveLangCode(sel) {
    if (SUPPORTED_LANGS.has(sel)) return sel;
    return DEFAULT_LANG;
  }

  const UI_COPY = {
    'az-AZ': {
      title: 'Səsli AI',
      idleHint: 'Danışmaq üçün kürəyə toxun',
      listening: 'Dinləyirəm…',
      thinking: 'Anlayıram…',
      aiThinking: 'AI düşünür…',
      done: 'Hazırdır',
      err: 'Yenidən yoxla',
      placeholder: 'Əmr yaz (məs. "səsi 40 elə")…',
      send: 'Et',
      noSpeech: 'Mikrofon tanıma mövcud deyil — aşağıda əmr yaz.',
      micDenied: 'Mikrofon icazəsi verilmədi.',
      noHeard: 'Eşidə bilmədim — yenidən toxun.',
      pairFirst: 'Əvvəlcə PC-ni qoş.',
      ttsOn: 'Səsli cavab: Açıq',
      ttsOff: 'Səsli cavab: Bağlı',
      autoOn: 'Hands-Free: Açıq',
      autoOff: 'Hands-Free: Bağlı',
      confirmBtn: 'Təsdiqlə',
      cancelBtn: 'Ləğv et',
      confirmAsk: (label) => `${label} — təsdiqləyirsən? ("Bəli" de və ya bas)`,
      cancelled: 'Ləğv edildi.',
      greeting: 'Dinləyirəm! Kompüterdə nə edim?',
      help: 'Səs, proqram səsi, parlaqlıq, proqramlar, pəncərələr, YouTube/Spotify, monitor, ekran şəkli, clipboard, makro, taymer və bütün sistem ayarlarını idarə edə bilərəm.',
      nothingPlaying: 'Hazırda heç nə oxumur.',
      unknown: (raw) => `Anlamadım: “${raw}”. Başqa cür de və ya “Google ${raw}” ilə axtar.`,
      chips: [
        'Səsi 50 elə',
        'Parlaqlığı 40 elə və Spotify aç',
        'YouTube-da lofi qoş',
        'Qulaqlığa keç',
        'Qaranlıq rejimi aç',
        'Statusu de',
      ],
    },
    'tr-TR': {
      title: 'Sesli AI',
      idleHint: 'Konuşmak için küreye dokun',
      listening: 'Dinliyorum…',
      thinking: 'Çalıştırılıyor…',
      aiThinking: 'AI anlıyor…',
      done: 'Tamam',
      err: 'Tekrar dene',
      placeholder: 'Komut yaz (örn. "sesi 40 yap")…',
      send: 'Git',
      noSpeech: 'Ses tanıma kullanılamıyor — aşağıya komut yazın.',
      micDenied: 'Mikrofon izni reddedildi.',
      noHeard: 'Duyamadım — tekrar dokun.',
      pairFirst: 'Önce bilgisayarı bağlayın.',
      ttsOn: 'Sesli yanıt: Açık',
      ttsOff: 'Sesli yanıt: Kapalı',
      autoOn: 'Eller Serbest: Açık',
      autoOff: 'Eller Serbest: Kapalı',
      confirmBtn: 'Onayla',
      cancelBtn: 'İptal',
      confirmAsk: (label) => `${label} — onaylıyor musun? ("Evet" de veya dokun)`,
      cancelled: 'İptal edildi.',
      greeting: 'Dinliyorum! Bilgisayarda ne yapayım?',
      help: 'Ses, uygulama mikseri, parlaklık, uygulamalar, pencereler, YouTube/Spotify, monitör, ekran görüntüsü, pano, makro, zamanlayıcı ve tüm sistem ayarlarını yönetebilirim.',
      nothingPlaying: 'Şu anda bir şey çalmıyor.',
      unknown: (raw) => `Anlayamadım: “${raw}”. Farklı söyle veya “Google ${raw}” de.`,
      chips: [
        'Sesi 50 yap',
        'Parlaklığı 40 yap ve Spotify aç',
        'YouTube lofi aç',
        'Kulaklığa geç',
        'Karanlık modu aç',
        'Sistem durumu',
      ],
    },
    'en-US': {
      title: 'Voice AI',
      idleHint: 'Tap the orb to speak',
      listening: 'Listening…',
      thinking: 'Running…',
      aiThinking: 'AI thinking…',
      done: 'Done',
      err: 'Try again',
      placeholder: 'Command (e.g. "volume 50 & Spotify")…',
      send: 'Go',
      noSpeech: 'Speech recognition unavailable — type a command below.',
      micDenied: 'Microphone permission denied.',
      noHeard: 'Didn\'t catch that — tap to try again.',
      pairFirst: 'Pair a PC first.',
      ttsOn: 'Voice reply: On',
      ttsOff: 'Voice reply: Off',
      autoOn: 'Hands-Free: On',
      autoOff: 'Hands-Free: Off',
      confirmBtn: 'Confirm',
      cancelBtn: 'Cancel',
      confirmAsk: (label) => `${label} — confirm? (Say "Yes" or tap)`,
      cancelled: 'Cancelled.',
      greeting: 'I\'m listening! What should I do on your PC?',
      help: 'I control master & per-app volume, audio output, brightness, monitors, apps, windows, macros, clipboard, screen/webcam, air laser, timers, and all system settings — even chained in one sentence.',
      nothingPlaying: 'Nothing appears to be playing right now.',
      unknown: (raw) => `Didn't catch a command: “${raw}”. Try rephrasing or say “Google ${raw}”.`,
      chips: [
        'Brightness 40 and open Spotify',
        'Mute Discord',
        'Play lofi on YouTube',
        'Switch to headphones',
        'Dark mode on',
        'System status',
      ],
    },
    'ru-RU': {
      title: 'Голосовой ИИ',
      idleHint: 'Нажмите на сферу и говорите',
      listening: 'Слушаю…',
      thinking: 'Выполняю…',
      aiThinking: 'ИИ думает…',
      done: 'Готово',
      err: 'Попробуйте ещё',
      placeholder: 'Команда (напр. "громкость 50")…',
      send: 'Пуск',
      noSpeech: 'Распознавание речи недоступно — введите команду ниже.',
      micDenied: 'Доступ к микрофону запрещён.',
      noHeard: 'Не расслышал, попробуйте ещё раз.',
      pairFirst: 'Сначала подключите ПК.',
      ttsOn: 'Голосовой ответ: Вкл',
      ttsOff: 'Голосовой ответ: Выкл',
      autoOn: 'Без рук: Вкл',
      autoOff: 'Без рук: Выкл',
      confirmBtn: 'Подтвердить',
      cancelBtn: 'Отмена',
      confirmAsk: (label) => `${label} — подтвердить? (Скажите "Да" или нажмите)`,
      cancelled: 'Отменено.',
      greeting: 'Слушаю! Что сделать на компьютере?',
      help: 'Управляю громкостью, микшером приложений, аудиовыходом, яркостью, мониторами, окнами, макросами, буфером обмена, экраном, таймерами и всеми настройками ПК.',
      nothingPlaying: 'Сейчас ничего не воспроизводится.',
      unknown: (raw) => `Не понял команду: «${raw}». Попробуйте иначе или скажите «Гугл ${raw}».`,
      chips: [
        'Громкость 50',
        'Яркость 40 и открой Spotify',
        'Заглуши Discord',
        'Переключи звук на наушники',
        'Включи тёмную тему',
        'Статус системы',
      ],
    },
  };

  // Visual states for CrystalizedBall (pinned particleCount = 0ms GPU state switches)
  const ORB_PARTICLES = 7000;
  const ORB_STATES = {
    idle: { preset: 'abyss', color: '#76DCB4', particleCount: ORB_PARTICLES, crackle: 0.45, flares: 0.45, glow: 0.85, sparks: 0.3, speed: 0.9, dustSpeed: 0.9, motion: 'orbit', fill: 0.55 },
    listening: { preset: 'plasma', color: '#F25BD0', particleCount: ORB_PARTICLES, crackle: 0.95, flares: 0.85, glow: 1.15, sparks: 0.75, speed: 1.5, dustSpeed: 1.4, motion: 'rise', fill: 0.62 },
    thinking: { preset: 'nebula', color: '#9478FF', particleCount: ORB_PARTICLES, crackle: 1.1, flares: 0.75, glow: 1.1, sparks: 0.8, speed: 1.9, dustSpeed: 1.6, motion: 'orbit', fill: 0.5 },
    success: { preset: 'aurora', color: '#5CFFC8', particleCount: ORB_PARTICLES, crackle: 0.7, flares: 0.7, glow: 1.05, sparks: 0.5, speed: 1.15, dustSpeed: 1.15, motion: 'rise', fill: 0.65 },
    error: { preset: 'ember', color: '#FF6B4A', particleCount: ORB_PARTICLES, crackle: 1.0, flares: 0.9, glow: 1.0, sparks: 0.85, speed: 1.3, dustSpeed: 1.4, motion: 'rise', fill: 0.4 },
  };

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDuration(secs) {
    const mins = Math.round(secs / 60);
    if (secs < 60) return `${secs}s`;
    if (mins >= 60 && mins % 60 === 0) return `${mins / 60}h`;
    return `${mins}m`;
  }

  function engineBadgeText(engine) {
    if (engine === 'nano') return '✦ On-Device AI';
    if (engine === 'groq') return '✦ Groq AI';
    if (engine === 'gemini') return '✦ Gemini AI';
    if (engine === 'free-ai' || engine === 'ai') return '✦ Free AI';
    return '⚡ Instant';
  }

  window.createVoiceAssistant = function createVoiceAssistant(ctx) {
    const $ = (id) => document.getElementById(id);
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

    let lang = DEFAULT_LANG;
    let ttsEnabled = true;
    let handsFree = false;
    let aiEnabled = true;
    let aiProvider = 'auto'; // auto | groq | gemini
    let aiApiKey = '';
    let history = [];

    try {
      const savedTts = localStorage.getItem(TTS_STORAGE_KEY);
      if (savedTts !== null) ttsEnabled = savedTts === '1';
      handsFree = localStorage.getItem(AUTO_STORAGE_KEY) === '1';
      const savedAi = localStorage.getItem(AI_MODE_STORAGE_KEY);
      if (savedAi !== null) aiEnabled = savedAi !== '0';
      aiProvider = localStorage.getItem(AI_PROV_STORAGE_KEY) || 'auto';
      aiApiKey = localStorage.getItem(AI_KEY_STORAGE_KEY) || '';
      const rawHist = localStorage.getItem(HIST_STORAGE_KEY);
      if (rawHist) {
        const parsed = JSON.parse(rawHist);
        if (Array.isArray(parsed)) history = parsed.slice(0, 8);
      }
    } catch {}

    let isOpen = false;
    let state = 'idle';
    let rec = null;
    let ball = null;
    let resetTimer = null;
    let autoListenTimer = null;
    let pulseInterval = null;
    let commitTimer = null;
    let lastTranscript = '';

    // Conversational memory & safety confirmation state
    let lastAction = null;
    let lastPlan = null;
    let lastTargetApp = '';
    let pendingConfirm = null; // { actions, raw, engine, replyHint, label }

    const getCopy = () => UI_COPY[resolveLangCode(lang)] || UI_COPY['en-US'];

    function pushHistory(cmd) {
      const c = String(cmd || '').trim();
      if (!c || c.length > 100) return;
      history = [c, ...history.filter((x) => x.toLowerCase() !== c.toLowerCase())].slice(0, 8);
      try { localStorage.setItem(HIST_STORAGE_KEY, JSON.stringify(history)); } catch {}
      renderHistory();
    }

    function renderHistory() {
      const wrap = $('mVoiceHistory');
      if (!wrap) return;
      if (!history.length) {
        wrap.innerHTML = '<span class="muted" style="font-size:11.5px">No recent commands yet.</span>';
        return;
      }
      wrap.innerHTML = history
        .map((h) => `<button type="button" class="v-hist-pill" data-vchip="${escHtml(h)}">${escHtml(h)}</button>`)
        .join('');
    }

    function clearPendingConfirm() {
      pendingConfirm = null;
      const box = $('mVoiceConfirm');
      if (box) box.hidden = true;
    }

    function showPendingConfirm(label) {
      const box = $('mVoiceConfirm');
      const txt = $('mVoiceConfirmText');
      const okBtn = $('mVoiceConfirmYes');
      const noBtn = $('mVoiceConfirmNo');
      const copy = getCopy();
      if (txt) txt.textContent = label;
      if (okBtn) okBtn.textContent = copy.confirmBtn;
      if (noBtn) noBtn.textContent = copy.cancelBtn;
      if (box) box.hidden = false;
    }

    function renderStepPills(steps, engine) {
      const meta = $('mVoiceMeta');
      const box = $('mVoiceSteps');
      if (meta) {
        if (steps && steps.length) {
          meta.textContent = `${engineBadgeText(engine)} · ${steps.length} ${steps.length === 1 ? 'action' : 'actions'}`;
          meta.hidden = false;
        } else {
          meta.hidden = true;
        }
      }
      if (!box) return;
      if (!steps || !steps.length) {
        box.innerHTML = '';
        box.hidden = true;
        return;
      }
      box.innerHTML = steps
        .map((s) => `<span class="v-step ${s.ok ? 'is-ok' : 'is-err'}">${s.ok ? '✓' : '✕'} ${escHtml(s.text)}</span>`)
        .join('');
      box.hidden = false;
    }

    function scheduleAutoListen(delayMs = 650) {
      clearTimeout(autoListenTimer);
      if (!handsFree || !isOpen || !SR) return;
      autoListenTimer = setTimeout(() => {
        if (isOpen && handsFree && state !== 'listening' && state !== 'thinking') {
          startListening();
        }
      }, delayMs);
    }

    function speak(text, onDone) {
      if (!ttsEnabled || !text || !window.speechSynthesis) {
        if (onDone) onDone();
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = resolveLangCode(lang);
        u.rate = 1.06;
        u.pitch = 1.0;
        let finished = false;
        const done = () => {
          if (finished) return;
          finished = true;
          if (onDone) onDone();
        };
        u.onend = done;
        u.onerror = done;
        window.speechSynthesis.speak(u);
        setTimeout(done, Math.min(9000, Math.max(2000, text.length * 85)));
      } catch {
        if (onDone) onDone();
      }
    }

    function setOrbState(next, customLabel) {
      state = next;
      const stage = $('mVoiceStage');
      if (stage) stage.dataset.vstate = next;
      if (ball) {
        ball.update(ORB_STATES[next] || ORB_STATES.idle);
        if (next === 'listening' || next === 'thinking' || next === 'success' || next === 'error') {
          ball.pulse(next === 'thinking' ? 1.1 : 0.8);
        }
      }
      clearInterval(pulseInterval);
      pulseInterval = null;
      if (next === 'listening') {
        pulseInterval = setInterval(() => {
          if (state === 'listening' && ball) ball.pulse(0.32 + Math.random() * 0.25);
        }, 900);
      }
      const micLbl = $('mVoiceStatus');
      if (micLbl) {
        const copy = getCopy();
        if (customLabel) micLbl.textContent = customLabel;
        else if (next === 'listening') micLbl.textContent = copy.listening;
        else if (next === 'thinking') micLbl.textContent = copy.thinking;
        else if (next === 'success') micLbl.textContent = copy.done || 'Done';
        else if (next === 'error') micLbl.textContent = copy.err || 'Try again';
        else if (next === 'idle') micLbl.textContent = SR ? copy.idleHint : copy.noSpeech;
      }
    }

    function showReply(transcript, replyText, ok = true, opts = {}) {
      const trEl = $('mVoiceTranscript');
      const rpEl = $('mVoiceReply');
      if (trEl && transcript) {
        trEl.textContent = `“${transcript}”`;
        trEl.hidden = false;
      }
      if (rpEl) {
        rpEl.textContent = replyText;
        rpEl.classList.toggle('is-err', !ok);
        rpEl.hidden = !replyText;
      }
      if (!opts.keepSteps) renderStepPills(opts.steps || [], opts.engine || 'local');
      setOrbState(ok ? 'success' : 'error');
      clearTimeout(resetTimer);

      const afterSpeak = () => {
        if (opts.listenAfter) {
          if (isOpen && SR && state !== 'listening') startListening();
          return;
        }
        if (handsFree && isOpen) {
          scheduleAutoListen(520);
        } else {
          resetTimer = setTimeout(() => {
            if (isOpen && state !== 'listening') setOrbState('idle');
          }, 1700);
        }
      };

      if (ok && replyText) speak(replyText, afterSpeak);
      else afterSpeak();
    }

    function syncUiLanguage() {
      const copy = getCopy();
      if ($('mVoiceTitle')) $('mVoiceTitle').textContent = copy.title;
      if ($('mVoiceInput')) $('mVoiceInput').placeholder = copy.placeholder;
      if ($('mVoiceSend')) $('mVoiceSend').textContent = copy.send;
      if (state === 'idle' && $('mVoiceStatus')) {
        $('mVoiceStatus').textContent = SR ? copy.idleHint : copy.noSpeech;
      }
      const sel = $('mVoiceLangSel');
      if (sel && sel.value !== resolveLangCode(lang)) sel.value = resolveLangCode(lang);

      const ttsBtn = $('mVoiceTtsBtn');
      if (ttsBtn) {
        ttsBtn.classList.toggle('is-on', ttsEnabled);
        ttsBtn.title = ttsEnabled ? copy.ttsOn : copy.ttsOff;
        ttsBtn.setAttribute('aria-pressed', ttsEnabled ? 'true' : 'false');
      }
      const autoBtn = $('mVoiceAutoBtn');
      if (autoBtn) {
        autoBtn.classList.toggle('is-on', handsFree);
        autoBtn.title = handsFree ? copy.autoOn : copy.autoOff;
        autoBtn.setAttribute('aria-pressed', handsFree ? 'true' : 'false');
      }
      const aiBtn = $('mVoiceAiBtn');
      if (aiBtn) {
        aiBtn.classList.toggle('is-on', aiEnabled);
      }
      const aiToggle = $('mVoiceAiToggle');
      if (aiToggle) aiToggle.checked = aiEnabled;
      const aiProv = $('mVoiceAiProvider');
      if (aiProv) aiProv.value = aiProvider;
      const aiKeyInp = $('mVoiceAiKey');
      if (aiKeyInp && aiKeyInp.value !== aiApiKey) aiKeyInp.value = aiApiKey;
      const aiKeyRow = $('mVoiceAiKeyRow');
      if (aiKeyRow) aiKeyRow.hidden = aiProvider === 'auto';

      const chipsEl = $('mVoiceChips');
      if (chipsEl) {
        chipsEl.innerHTML = copy.chips
          .map((c) => `<button type="button" class="v-chip" data-vchip="${escHtml(c)}">${escHtml(c)}</button>`)
          .join('');
      }
      renderHistory();
    }

    // Build compact PC context summary for AI planner
    function buildPcContextSummary(installedApps, openWindows) {
      const st = ctx.getState();
      const parts = [
        `vol=${st.muted ? 'muted' : st.volume + '%'}`,
        `bri=${st.brightness || 70}%`,
        `cpu=${st.cpu || 0}%`,
        `ram=${st.ram || 0}%`,
      ];
      if (st.nowPlaying && st.nowPlaying.title) {
        parts.push(`playing=${st.nowPlaying.title.slice(0, 32)}`);
      }
      if (openWindows && openWindows.length) {
        parts.push(`windows=${openWindows.slice(0, 6).map((w) => w.title.slice(0, 20)).join(',')}`);
      }
      if (installedApps && installedApps.length) {
        parts.push(`apps=${installedApps.slice(0, 10).map((a) => a.name.slice(0, 16)).join(',')}`);
      }
      return parts.join('; ');
    }

    async function fetchOpenWindowsSafe() {
      const st = ctx.getState();
      if (st.mode === 'simulated') {
        return [
          { hwnd: 1, title: 'Google Chrome' },
          { hwnd: 2, title: 'Visual Studio Code' },
          { hwnd: 3, title: 'Spotify' },
          { hwnd: 4, title: 'Discord' },
        ];
      }
      try {
        const res = await ctx.sendCmd('GET', '/api/windows');
        return Array.isArray(res?.windows) ? res.windows : [];
      } catch {
        return [];
      }
    }

    async function executeSingleAction(act, installedApps, openWindows) {
      const st = ctx.getState();
      const copy = getCopy();

      switch (act.type) {
        case 'local_answer': {
          if (act.kind === 'greeting') return { ok: true, text: copy.greeting };
          if (act.kind === 'help') return { ok: true, text: copy.help };
          if (act.kind === 'time') {
            const t = new Date().toLocaleTimeString(resolveLangCode(lang), { hour: '2-digit', minute: '2-digit' });
            return { ok: true, text: t };
          }
          if (act.kind === 'date') {
            const d = new Date().toLocaleDateString(resolveLangCode(lang), { weekday: 'long', month: 'long', day: 'numeric' });
            return { ok: true, text: d };
          }
          return { ok: true, text: act.text || 'Done.' };
        }

        case 'volume_set': {
          const val = Math.max(0, Math.min(100, Number(act.value)));
          await ctx.vol('set', val);
          return { ok: true, text: `Volume ${val}%` };
        }
        case 'volume_step': {
          const delta = Number(act.delta) || 10;
          if (Math.abs(delta) === 10) {
            await ctx.vol(delta > 0 ? 'up' : 'down');
            return { ok: true, text: `Volume ${ctx.getState().volume}%` };
          }
          const next = Math.max(0, Math.min(100, (st.volume || 50) + delta));
          await ctx.vol('set', next);
          return { ok: true, text: `Volume ${next}%` };
        }
        case 'volume_mute': {
          if (!st.muted) await ctx.vol('mute');
          return { ok: true, text: 'Muted' };
        }
        case 'volume_unmute': {
          if (st.muted) await ctx.vol('mute');
          return { ok: true, text: `Unmuted (${ctx.getState().volume}%)` };
        }

        case 'mixer_set':
        case 'mixer_mute':
        case 'mixer_unmute': {
          if (st.mode === 'simulated') {
            const lbl = act.type === 'mixer_set'
              ? `${act.app} → ${act.volume}%`
              : act.type === 'mixer_mute' ? `Muted ${act.app}` : `Unmuted ${act.app}`;
            return { ok: true, text: lbl };
          }
          const mixRes = await ctx.sendCmd('GET', '/api/mixer').catch(() => ({ apps: [] }));
          const mixApps = Array.isArray(mixRes?.apps) ? mixRes.apps : [];
          const hit = E.bestFuzzyMatch(act.app, mixApps, (a) => a.name || a.process || '', 0.52);
          if (!hit) return { ok: false, text: `No active audio for "${act.app}"` };
          const body = { pid: hit.item.pid };
          if (act.type === 'mixer_set') { body.volume = act.volume; body.muted = false; }
          else if (act.type === 'mixer_mute') body.muted = true;
          else body.muted = false;
          await ctx.sendCmd('POST', '/api/mixer', body);
          const appName = hit.item.name || act.app;
          const lbl = act.type === 'mixer_set'
            ? `${appName} → ${act.volume}%`
            : act.type === 'mixer_mute' ? `Muted ${appName}` : `Unmuted ${appName}`;
          return { ok: true, text: lbl };
        }

        case 'audio_list': {
          if (st.mode === 'simulated') return { ok: true, text: 'Audio: Speakers, Headphones' };
          const res = await ctx.sendCmd('GET', '/api/audio-devices').catch(() => ({ devices: [] }));
          const devs = Array.isArray(res?.devices) ? res.devices : [];
          if (!devs.length) return { ok: false, text: 'No audio devices found' };
          return { ok: true, text: `Audio: ${devs.map((d) => d.name).slice(0, 4).join(', ')}` };
        }
        case 'audio_switch_next': {
          if (st.mode === 'simulated') return { ok: true, text: 'Switched audio output' };
          const res = await ctx.sendCmd('POST', '/api/system', { action: 'switch_audio_next', state: 'toggle' });
          if (res && res.ok === false) return { ok: false, text: res.detail || 'Only one audio device' };
          return { ok: true, text: res?.device_name ? `Audio → ${res.device_name}` : 'Switched audio output' };
        }
        case 'audio_switch_device': {
          if (st.mode === 'simulated') return { ok: true, text: `Audio → ${act.query}` };
          const res = await ctx.sendCmd('GET', '/api/audio-devices').catch(() => ({ devices: [] }));
          const devs = Array.isArray(res?.devices) ? res.devices : [];
          const hit = E.bestFuzzyMatch(act.query, devs, (d) => d.name || '', 0.48);
          if (hit) {
            await ctx.sendCmd('POST', '/api/audio-devices', { id: hit.item.id });
            return { ok: true, text: `Audio → ${hit.item.name}` };
          }
          const nxt = await ctx.sendCmd('POST', '/api/system', { action: 'switch_audio_next', state: 'toggle' }).catch(() => null);
          if (nxt && nxt.device_name) return { ok: true, text: `Audio → ${nxt.device_name}` };
          return { ok: false, text: `Audio device "${act.query}" not found` };
        }

        case 'brightness_set': {
          const lvl = Math.max(5, Math.min(100, Number(act.level)));
          await ctx.setBrightness(lvl);
          return { ok: true, text: `Brightness ${lvl}%` };
        }
        case 'brightness_step': {
          const cur = Number(ctx.getState().brightness) || 70;
          const lvl = Math.max(5, Math.min(100, cur + (Number(act.delta) || 15)));
          await ctx.setBrightness(lvl);
          return { ok: true, text: `Brightness ${lvl}%` };
        }

        case 'media': {
          const labels = { play_pause: 'Play / Pause', next: 'Next track', prev: 'Previous track' };
          await ctx.run(labels[act.action] || 'Media', 'POST', '/api/media', { action: act.action });
          return { ok: true, text: labels[act.action] || 'Media updated' };
        }
        case 'now_playing': {
          const np = st.nowPlaying;
          if (np && np.playing && np.title) {
            const info = np.artist ? `${np.title} — ${np.artist}` : np.title;
            return { ok: true, text: `Now playing: ${info}` };
          }
          return { ok: true, text: copy.nothingPlaying };
        }

        case 'open_app': {
          let appId = act.app_id;
          let appName = act.name || act.app_id;
          const builtinIds = new Set(['chrome', 'vscode', 'terminal', 'spotify', 'discord', 'calculator', 'notes', 'files']);
          if (!builtinIds.has(String(appId || '').toLowerCase())) {
            const apps = installedApps.length ? installedApps : await ctx.ensureInstalledApps().catch(() => []);
            const hit = E.bestFuzzyMatch(appName || appId, apps, (a) => a.name, 0.56);
            if (hit) {
              appId = hit.item.id;
              appName = hit.item.name;
            }
          }
          await ctx.run(`Opened ${appName}`, 'POST', '/api/open-app', { app_id: appId });
          lastTargetApp = appName;
          return { ok: true, text: `Opened ${appName}` };
        }
        case 'open_url': {
          await ctx.run(`Opened ${act.name || act.url}`, 'POST', '/api/open-url', { url: act.url });
          return { ok: true, text: `Opened ${act.name || act.url}` };
        }
        case 'search_youtube': {
          const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(act.query)}`;
          await ctx.run(`YouTube: ${act.query}`, 'POST', '/api/open-url', { url });
          return { ok: true, text: `YouTube: ${act.query}` };
        }
        case 'search_spotify': {
          const url = `https://open.spotify.com/search/${encodeURIComponent(act.query)}`;
          await ctx.run(`Spotify: ${act.query}`, 'POST', '/api/open-url', { url });
          return { ok: true, text: `Spotify: ${act.query}` };
        }
        case 'search_google': {
          const url = `https://www.google.com/search?q=${encodeURIComponent(act.query)}`;
          await ctx.run(`Google: ${act.query}`, 'POST', '/api/open-url', { url });
          return { ok: true, text: `Google: ${act.query}` };
        }
        case 'search_wiki': {
          const url = `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(act.query)}`;
          await ctx.run(`Wiki: ${act.query}`, 'POST', '/api/open-url', { url });
          return { ok: true, text: `Wikipedia: ${act.query}` };
        }

        case 'window_list': {
          const wins = openWindows.length ? openWindows : await fetchOpenWindowsSafe();
          if (!wins.length) return { ok: true, text: 'No open windows' };
          return { ok: true, text: `Windows: ${wins.slice(0, 5).map((w) => w.title.slice(0, 24)).join(', ')}` };
        }
        case 'window_focus':
        case 'window_close': {
          const wins = openWindows.length ? openWindows : await fetchOpenWindowsSafe();
          const hit = act.hwnd
            ? { item: wins.find((w) => w.hwnd === act.hwnd) || { hwnd: act.hwnd, title: act.query } }
            : E.bestFuzzyMatch(act.query, wins, (w) => w.title, 0.52);
          if (!hit) return { ok: false, text: `Window "${act.query}" not found` };
          const verb = act.type === 'window_close' ? 'close' : 'focus';
          await ctx.run(`${verb === 'close' ? 'Closed' : 'Focused'} ${hit.item.title}`, 'POST', '/api/windows/action', {
            hwnd: hit.item.hwnd,
            action: verb,
          });
          lastTargetApp = hit.item.title;
          return { ok: true, text: `${verb === 'close' ? 'Closed' : 'Focused'} ${hit.item.title}` };
        }

        case 'system_action': {
          const pretty = String(act.action || '').replace(/_/g, ' ');
          if (st.mode === 'simulated') {
            return { ok: true, text: `${pretty} (${act.state || 'done'})` };
          }
          try {
            const res = await ctx.sendCmd('POST', '/api/system', { action: act.action, state: act.state || 'toggle' });
            if (res && res.ok === false) return { ok: false, text: res.detail || `${pretty} unavailable` };
            if (res && res.device_name) return { ok: true, text: `Audio → ${res.device_name}` };
            return { ok: true, text: `${pretty}${act.state && act.state !== 'open' ? ` → ${act.state}` : ''}` };
          } catch (err) {
            if (/404|Unknown endpoint/i.test(String(err?.message || '')) && act.action === 'battery_saver' && act.state !== 'off') {
              await ctx.setBrightness(30).catch(() => {});
              return { ok: true, text: 'Dimmed to 30% (update RemoteIt.exe)' };
            }
            return { ok: false, text: err?.message || `${pretty} failed` };
          }
        }

        case 'power': {
          const names = { lock: 'Locked PC', sleep: 'Sleeping PC', restart: 'Restarting PC', shutdown: 'Shutting down PC' };
          await ctx.run(names[act.action] || 'Power', 'POST', '/api/power', { action: act.action });
          return { ok: true, text: names[act.action] || act.action };
        }
        case 'power_timer': {
          await ctx.startTimer(act.seconds, act.action);
          return { ok: true, text: `${act.action} in ${formatDuration(act.seconds)}` };
        }
        case 'cancel_timer': {
          await ctx.cancelTimer();
          return { ok: true, text: 'Power timer cancelled' };
        }

        case 'pomodoro_start': {
          await ctx.run(`${act.minutes}m ${act.label}`, 'POST', '/api/pomodoro', {
            action: 'start',
            minutes: act.minutes,
            label: act.label,
          });
          return { ok: true, text: `${act.minutes}m ${act.label.toLowerCase()} timer` };
        }
        case 'pomodoro_stop': {
          await ctx.run('Focus timer stopped', 'POST', '/api/pomodoro', { action: 'stop' });
          return { ok: true, text: 'Focus timer stopped' };
        }

        case 'scene': {
          await ctx.runScene(act.scene);
          const names = { cinema: 'Cinema mode', sleep: 'Sleep scene (30m)', panic: 'Boss Key' };
          return { ok: true, text: names[act.scene] || act.scene };
        }
        case 'blackout': {
          await ctx.setBlackout(Boolean(act.active));
          return { ok: true, text: act.active ? 'Screen curtain on' : 'Screen awake' };
        }

        case 'monitor_set': {
          await ctx.run(`Monitor ${act.index}`, 'POST', '/api/monitors', { index: act.index });
          return { ok: true, text: `Monitor ${act.index}` };
        }
        case 'monitor_next': {
          if (st.mode === 'simulated') return { ok: true, text: 'Switched monitor' };
          const res = await ctx.sendCmd('GET', '/api/monitors').catch(() => ({ monitors: [], active: 1 }));
          const count = Array.isArray(res?.monitors) ? res.monitors.length : 1;
          const nextIdx = count > 1 ? ((Number(res.active) || 1) % count) + 1 : 1;
          await ctx.sendCmd('POST', '/api/monitors', { index: nextIdx });
          return { ok: true, text: `Monitor ${nextIdx}` };
        }

        case 'screen_capture': {
          if (ctx.switchTab) ctx.switchTab('screen');
          if (ctx.captureScreen) await ctx.captureScreen();
          return { ok: true, text: 'Captured PC screen' };
        }
        case 'webcam_capture': {
          if (ctx.switchTab) ctx.switchTab('screen');
          if (ctx.snapWebcam) await ctx.snapWebcam();
          return { ok: true, text: 'Captured webcam photo' };
        }

        case 'laser_toggle': {
          await ctx.run(act.active ? 'Air Laser on' : 'Air Laser off', 'POST', '/api/laser', {
            active: Boolean(act.active),
            x: 0.5,
            y: 0.5,
            color: '#FF3B5C',
          });
          return { ok: true, text: act.active ? 'Air Laser on' : 'Air Laser off' };
        }
        case 'draw_clear': {
          await ctx.run('Cleared drawing', 'POST', '/api/draw', { action: 'clear' });
          return { ok: true, text: 'Cleared screen drawing' };
        }

        case 'present': {
          await ctx.run(`Slide: ${act.action}`, 'POST', '/api/present', { action: act.action });
          return { ok: true, text: `Presentation: ${act.action}` };
        }
        case 'keyboard_type': {
          await ctx.run('Typed text', 'POST', '/api/keyboard', { text: act.text, press_enter: Boolean(act.press_enter) });
          return { ok: true, text: `Typed "${act.text.slice(0, 32)}"` };
        }
        case 'keyboard_key': {
          await ctx.run(act.label || act.key, 'POST', '/api/keyboard', { key: act.key });
          return { ok: true, text: act.label || `Pressed ${act.key}` };
        }
        case 'mouse': {
          await ctx.run(`Mouse: ${act.action}`, 'POST', '/api/mouse', {
            action: act.action,
            button: act.button || 'left',
            delta: act.delta || 0,
          });
          return { ok: true, text: act.action === 'scroll' ? (act.delta < 0 ? 'Scrolled down' : 'Scrolled up') : `Mouse ${act.action}` };
        }

        case 'clipboard_read': {
          if (st.mode === 'simulated') return { ok: true, text: 'Clipboard: https://remoteit.app' };
          const res = await ctx.sendCmd('GET', '/api/clipboard').catch(() => null);
          const txt = String(res?.text || '').trim();
          return { ok: true, text: txt ? `Clipboard: ${txt.slice(0, 110)}` : 'PC clipboard is empty' };
        }
        case 'clipboard_write': {
          await ctx.run('Sent to PC clipboard', 'POST', '/api/clipboard', { text: act.text });
          return { ok: true, text: `Copied to PC clipboard` };
        }
        case 'toast_beam': {
          await ctx.run(`Beamed "${act.message}"`, 'POST', '/api/toast', { message: act.message, duration: 5 });
          return { ok: true, text: `Beamed "${act.message}"` };
        }

        case 'macro_run': {
          if (/^https?:\/\//i.test(act.value)) {
            await ctx.run(`Macro: ${act.label}`, 'POST', '/api/open-url', { url: act.value });
          } else {
            await ctx.run(`Macro: ${act.label}`, 'POST', '/api/keyboard', { key: act.value });
          }
          return { ok: true, text: `Macro: ${act.label}` };
        }
        case 'open_deck': {
          close();
          if (ctx.openDeck) ctx.openDeck(false);
          return { ok: true, text: 'Opened Stream Deck' };
        }
        case 'switch_tab': {
          if (ctx.switchTab) ctx.switchTab(act.tab);
          return { ok: true, text: `Switched to ${act.tab}` };
        }
        case 'wol_wake': {
          const mac = ctx.getWolMac ? ctx.getWolMac() : '';
          if (!mac) return { ok: false, text: 'Save a MAC address in More → Wake-on-LAN first' };
          await ctx.run(`Waking ${mac}`, 'POST', '/api/wol', { mac });
          return { ok: true, text: `Sent Wake-on-LAN to ${mac}` };
        }
        case 'system_status': {
          const parts = [
            `CPU ${st.cpu}%${st.cpuTemp ? ` (${st.cpuTemp}°C)` : ''}`,
            `RAM ${st.ram}%`,
          ];
          if (st.gpu !== null && st.gpu !== undefined) {
            parts.push(`GPU ${st.gpu}%${st.gpuTemp ? ` (${st.gpuTemp}°C)` : ''}`);
          }
          parts.push(`Vol ${st.muted ? 'muted' : st.volume + '%'}`);
          if (st.battery !== null && st.battery !== undefined) {
            parts.push(`Batt ${st.battery}%`);
          }
          return { ok: true, text: parts.join(' · ') };
        }

        default:
          return { ok: false, text: `Unsupported action: ${act.type}` };
      }
    }

    async function executePlan(plan, raw, engine, replyHint, skipConfirm = false) {
      if (!skipConfirm) {
        const risky = plan.find((a) => E.isDestructiveAction(a));
        if (risky) {
          const lbl = risky.type === 'power'
            ? (risky.action === 'shutdown' ? 'Shut down PC' : 'Restart PC')
            : (risky.action === 'hibernate' ? 'Hibernate PC' : 'Empty Recycle Bin');
          pendingConfirm = { actions: plan, raw, engine, replyHint, label: lbl };
          showPendingConfirm(lbl);
          showReply(raw, getCopy().confirmAsk(lbl), true, { keepSteps: false, listenAfter: true });
          return true;
        }
      }

      clearPendingConfirm();
      const installedApps = await ctx.ensureInstalledApps().catch(() => []);
      const needsWindows = plan.some((a) => a.type === 'window_focus' || a.type === 'window_close' || a.type === 'window_list');
      const openWindows = needsWindows ? await fetchOpenWindowsSafe() : [];

      const results = [];
      for (const act of plan) {
        try {
          const r = await executeSingleAction(act, installedApps, openWindows);
          results.push(r);
          lastAction = act;
        } catch (err) {
          results.push({ ok: false, text: err?.message || 'Action failed' });
        }
      }

      const anyOk = results.some((r) => r.ok);
      const allOk = results.every((r) => r.ok);
      if (anyOk && !plan.some((a) => E.isDestructiveAction(a))) {
        lastPlan = plan;
      }

      const finalReply = replyHint && allOk
        ? replyHint
        : results.map((r) => r.text).join(' · ');

      if (anyOk) pushHistory(raw);
      showReply(raw, finalReply || 'Done.', anyOk, { steps: results, engine });
      return anyOk;
    }

    async function matchAndExecute(rawInput, opts = {}) {
      const raw = String(rawInput || '').trim();
      if (!raw) return false;

      const st = ctx.getState();
      if (!st.paired) {
        showReply(raw, getCopy().pairFirst, false);
        return false;
      }

      // Check voice confirmation for pending destructive action
      if (pendingConfirm) {
        const decision = E.detectConfirmation(raw);
        if (decision === 'confirm') {
          const p = pendingConfirm;
          clearPendingConfirm();
          setOrbState('thinking');
          return await executePlan(p.actions, p.raw, p.engine, p.replyHint, true);
        }
        if (decision === 'cancel') {
          clearPendingConfirm();
          showReply(raw, getCopy().cancelled, true);
          return true;
        }
        // Unrelated new command cancels the pending confirmation
        clearPendingConfirm();
      }

      setOrbState('thinking');
      ctx.vibe(10);

      const installedApps = await ctx.ensureInstalledApps().catch(() => []);
      const macros = ctx.getMacros ? ctx.getMacros() : [];
      const localCtx = {
        lastAction,
        lastPlan,
        lastTargetApp,
        installedApps,
        macros,
      };

      // Fast Tier 1 check first (0-3ms!)
      const localQuick = E.parseLocal(raw, localCtx);
      if (localQuick.actions.length > 0 && localQuick.unresolved.length === 0) {
        return await executePlan(localQuick.actions, raw, 'local', '');
      }

      // If silentMiss is set (trying non-final speech alternatives), wait for the best alternative before calling AI
      if (opts && opts.silentMiss) return false;

      // Escalate to Tier 2 (On-device Gemini Nano) -> Tier 3 (Free Cloud AI) when enabled
      if (aiEnabled) {
        setOrbState('thinking', getCopy().aiThinking);
        const openWindows = await fetchOpenWindowsSafe();
        const relayBase = ctx.getRelayBase ? ctx.getRelayBase() : 'https://remoteit-relay.cloud.run';
        const aiPlan = await E.planVoiceCommand(raw, {
          context: { ...localCtx, openWindows },
          aiEnabled: true,
          lang: resolveLangCode(lang),
          ctxSummary: buildPcContextSummary(installedApps, openWindows),
          provider: aiProvider !== 'auto' ? aiProvider : '',
          apiKey: aiProvider !== 'auto' ? aiApiKey : '',
          relayBase,
        });

        if (aiPlan && (aiPlan.actions.length > 0 || aiPlan.reply)) {
          if (aiPlan.actions.length > 0) {
            return await executePlan(aiPlan.actions, raw, aiPlan.engine, aiPlan.reply);
          }
          pushHistory(raw);
          showReply(raw, aiPlan.reply, true, { steps: [{ ok: true, text: 'AI reply' }], engine: aiPlan.engine });
          return true;
        }
      }

      // Partial local fallback if AI was disabled/offline
      if (localQuick.actions.length > 0) {
        return await executePlan(localQuick.actions, raw, 'local', '');
      }

      showReply(raw, getCopy().unknown(raw), false);
      return false;
    }

    function stopListening() {
      clearTimeout(commitTimer);
      clearTimeout(autoListenTimer);
      commitTimer = null;
      if (rec) {
        const oldRec = rec;
        rec = null;
        try { oldRec.abort(); } catch {}
      }
      if (state === 'listening') setOrbState('idle');
    }

    function startListening() {
      if (!ctx.getState().paired) {
        ctx.toast(getCopy().pairFirst);
        return;
      }
      if (!SR) {
        setOrbState('idle');
        if ($('mVoiceStatus')) $('mVoiceStatus').textContent = getCopy().noSpeech;
        $('mVoiceInput')?.focus();
        return;
      }
      if (state === 'listening') {
        stopListening();
        return;
      }
      try { window.speechSynthesis?.cancel(); } catch {}
      clearTimeout(resetTimer);
      clearTimeout(commitTimer);
      clearTimeout(autoListenTimer);
      commitTimer = null;
      lastTranscript = '';
      if ($('mVoiceTranscript')) { $('mVoiceTranscript').textContent = ''; $('mVoiceTranscript').hidden = true; }
      if ($('mVoiceReply') && !pendingConfirm) { $('mVoiceReply').textContent = ''; $('mVoiceReply').hidden = true; }
      if (!pendingConfirm) renderStepPills([], 'local');

      const currentRec = new SR();
      rec = currentRec;
      currentRec.lang = resolveLangCode(lang);
      currentRec.interimResults = true;
      currentRec.continuous = false;
      currentRec.maxAlternatives = 5;

      let committed = false;
      let lastAlts = [];
      const commitNow = async (altsOrText) => {
        const list = Array.isArray(altsOrText) ? altsOrText : [altsOrText];
        const unique = [...new Set(list.map((t) => String(t || '').trim()).filter(Boolean))];
        if (committed || !unique.length) return;
        committed = true;
        clearTimeout(commitTimer);
        commitTimer = null;
        if (rec === currentRec) rec = null;
        try { currentRec.abort(); } catch {}

        // Try fast local match across all alternatives first
        for (let i = 0; i < unique.length; i++) {
          const isLast = i === unique.length - 1;
          const matched = await matchAndExecute(unique[i], { silentMiss: !isLast });
          if (matched !== false) return;
        }
      };

      ctx.vibe(10);
      setOrbState('listening');

      currentRec.onstart = () => {
        if (rec !== currentRec) return;
        if (state !== 'listening' && !committed) setOrbState('listening');
      };
      currentRec.onspeechstart = () => {
        if (rec !== currentRec) return;
        if (ball) ball.pulse(0.75);
      };
      currentRec.onresult = (ev) => {
        if (rec !== currentRec || committed) return;
        let interim = '';
        let finalAlts = [];
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          if (res.isFinal) {
            for (let a = 0; a < res.length; a++) {
              const t = (res[a]?.transcript || '').trim();
              if (t) finalAlts.push(t);
            }
          } else {
            interim += res[0]?.transcript || '';
          }
        }
        const live = (finalAlts[0] || interim).trim();
        if (live) {
          lastTranscript = live;
          lastAlts = finalAlts.length ? finalAlts : [live];
          const trEl = $('mVoiceTranscript');
          if (trEl) {
            trEl.textContent = `“${live}”`;
            trEl.hidden = false;
          }
          if (ball) ball.pulse(0.5);
        }
        if (finalAlts.length) {
          commitNow(finalAlts);
          return;
        }
        if (live) {
          clearTimeout(commitTimer);
          commitTimer = setTimeout(() => commitNow(lastAlts.length ? lastAlts : [lastTranscript]), 1150);
        }
      };
      currentRec.onerror = (ev) => {
        if (rec !== currentRec) return;
        const code = ev?.error || '';
        clearTimeout(commitTimer);
        commitTimer = null;
        rec = null;
        if (committed) return;
        if (code === 'aborted') {
          if (state === 'listening') setOrbState('idle');
          return;
        }
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          showReply('', getCopy().micDenied, false);
        } else if (code === 'no-speech') {
          showReply('', getCopy().noHeard, false);
        } else {
          showReply('', 'Voice recognition error, try again.', false);
        }
      };
      currentRec.onend = () => {
        if (rec !== currentRec) return;
        clearTimeout(commitTimer);
        commitTimer = null;
        rec = null;
        if (!committed && lastTranscript) {
          commitNow(lastTranscript);
        } else if (!committed && state === 'listening') {
          setOrbState('idle');
        }
      };

      try {
        currentRec.start();
      } catch {
        if (rec === currentRec) rec = null;
        setOrbState('idle');
      }
    }

    function open(autoListen = true) {
      if (!ctx.getState().paired) {
        ctx.toast(getCopy().pairFirst);
        return;
      }
      const overlay = $('mVoiceOverlay');
      if (!overlay) return;
      isOpen = true;
      overlay.hidden = false;
      document.body.classList.add('voice-open');
      if (ctx.onOpenChange) ctx.onOpenChange(true);

      syncUiLanguage();
      clearPendingConfirm();
      if ($('mVoiceAiPanel')) $('mVoiceAiPanel').hidden = true;

      if (autoListen && SR) {
        startListening();
      } else {
        setOrbState('idle');
      }

      if (!ball && window.mountCrystalizedBall && $('mVoiceBallMount')) {
        ball = window.mountCrystalizedBall($('mVoiceBallMount'), {
          ...(ORB_STATES[state] || ORB_STATES.idle),
          size: 0.78,
          interactive: true,
          hoverStrength: 0.85,
          intro: true,
        });
      } else if (ball) {
        ball.update({ ...(ORB_STATES[state] || ORB_STATES.idle), paused: false });
      }

      ctx.ensureInstalledApps().catch(() => {});
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      stopListening();
      clearPendingConfirm();
      clearTimeout(resetTimer);
      clearTimeout(autoListenTimer);
      clearInterval(pulseInterval);
      try { window.speechSynthesis?.cancel(); } catch {}
      const overlay = $('mVoiceOverlay');
      if (overlay) overlay.hidden = true;
      document.body.classList.remove('voice-open');
      if (ball) ball.update({ paused: true });
      if (ctx.onOpenChange) ctx.onOpenChange(false);
    }

    // Wire overlay DOM events
    $('mVoiceClose')?.addEventListener('click', close);
    $('mVoiceBackdrop')?.addEventListener('click', close);
    $('mVoiceOrbBtn')?.addEventListener('click', () => {
      if (state === 'listening') stopListening();
      else startListening();
    });
    $('mVoiceTtsBtn')?.addEventListener('click', () => {
      ttsEnabled = !ttsEnabled;
      try { localStorage.setItem(TTS_STORAGE_KEY, ttsEnabled ? '1' : '0'); } catch {}
      ctx.vibe(6);
      syncUiLanguage();
      ctx.toast(ttsEnabled ? getCopy().ttsOn : getCopy().ttsOff);
    });
    $('mVoiceAutoBtn')?.addEventListener('click', () => {
      handsFree = !handsFree;
      try { localStorage.setItem(AUTO_STORAGE_KEY, handsFree ? '1' : '0'); } catch {}
      ctx.vibe(6);
      syncUiLanguage();
      ctx.toast(handsFree ? getCopy().autoOn : getCopy().autoOff);
    });
    $('mVoiceAiBtn')?.addEventListener('click', () => {
      const panel = $('mVoiceAiPanel');
      if (!panel) return;
      panel.hidden = !panel.hidden;
      ctx.vibe(6);
    });
    $('mVoiceAiToggle')?.addEventListener('change', (e) => {
      aiEnabled = Boolean(e.target.checked);
      try { localStorage.setItem(AI_MODE_STORAGE_KEY, aiEnabled ? '1' : '0'); } catch {}
      syncUiLanguage();
    });
    $('mVoiceAiProvider')?.addEventListener('change', (e) => {
      aiProvider = e.target.value || 'auto';
      try { localStorage.setItem(AI_PROV_STORAGE_KEY, aiProvider); } catch {}
      syncUiLanguage();
    });
    $('mVoiceAiKey')?.addEventListener('input', (e) => {
      aiApiKey = String(e.target.value || '').trim();
      try { localStorage.setItem(AI_KEY_STORAGE_KEY, aiApiKey); } catch {}
    });
    $('mVoiceConfirmYes')?.addEventListener('click', () => {
      if (!pendingConfirm) return;
      const p = pendingConfirm;
      clearPendingConfirm();
      stopListening();
      setOrbState('thinking');
      executePlan(p.actions, p.raw, p.engine, p.replyHint, true);
    });
    $('mVoiceConfirmNo')?.addEventListener('click', () => {
      clearPendingConfirm();
      stopListening();
      showReply('', getCopy().cancelled, true);
    });
    $('mVoiceLangSel')?.addEventListener('change', (e) => {
      const next = e.target.value || DEFAULT_LANG;
      const wasListening = state === 'listening';
      if (wasListening) stopListening();
      lang = next;
      try { localStorage.setItem(LANG_STORAGE_KEY, lang); } catch {}
      ctx.vibe(6);
      syncUiLanguage();
      if (wasListening) setTimeout(startListening, 120);
    });
    const onChipClick = (e) => {
      const chip = e.target.closest('[data-vchip]');
      if (!chip) return;
      if (state === 'listening') stopListening();
      if ($('mVoiceAiPanel')) $('mVoiceAiPanel').hidden = true;
      matchAndExecute(chip.dataset.vchip);
    };
    $('mVoiceChips')?.addEventListener('click', onChipClick);
    $('mVoiceHistory')?.addEventListener('click', onChipClick);
    $('mVoiceForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('mVoiceInput');
      const val = (inp?.value || '').trim();
      if (!val) return;
      inp.value = '';
      if (state === 'listening') stopListening();
      if ($('mVoiceAiPanel')) $('mVoiceAiPanel').hidden = true;
      matchAndExecute(val);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen) close();
    });

    syncUiLanguage();

    return {
      open,
      close,
      isOpen: () => isOpen,
      execute: matchAndExecute,
      setLang(next) {
        if (next) {
          lang = next;
          syncUiLanguage();
        }
      },
    };
  };
})();
