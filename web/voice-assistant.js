// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
/**
 * Siri-like multilingual Voice Assistant for RemoteIt.
 * Uses Web Speech API (Auto device language + 15 selectable languages), optional SpeechSynthesis
 * voice replies, and drives the <CrystalizedBall /> WebGL2 orb reactively.
 */
(() => {
  'use strict';

  const LANG_STORAGE_KEY = 'remoteit_voice_lang';
  const TTS_STORAGE_KEY = 'remoteit_voice_tts';

  const SUPPORTED_LANGS = new Set(['en-US', 'ru-RU']);

  function detectDefaultVoiceLang() {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved && SUPPORTED_LANGS.has(saved)) return saved;
    } catch {}
    const nav = (navigator.language || '').toLowerCase();
    if (nav.startsWith('ru')) return 'ru-RU';
    return 'en-US';
  }

  const DEFAULT_LANG = detectDefaultVoiceLang();

  function resolveLangCode(sel) {
    if (SUPPORTED_LANGS.has(sel)) return sel;
    return DEFAULT_LANG;
  }

  function uiLocaleOf(sel) {
    const code = resolveLangCode(sel);
    if (code === 'ru-RU') return code;
    return 'en-US';
  }

  const UI_COPY = {
    'en-US': {
      title: 'Voice Assistant',
      idleHint: 'Tap the orb to speak',
      listening: 'Listening…',
      thinking: 'Running…',
      placeholder: 'Type a command (e.g. "volume 50")…',
      send: 'Go',
      noSpeech: 'Speech recognition unavailable — type a command below.',
      micDenied: 'Microphone permission denied.',
      noHeard: 'Didn\'t catch that — tap to try again.',
      pairFirst: 'Pair a PC first.',
      ttsOn: 'Voice reply: On',
      ttsOff: 'Voice reply: Off',
      chips: [
        'Volume 50',
        'Play lofi on YouTube',
        'Open Spotify',
        'Battery saver on',
        'Lock PC',
        'System status',
      ],
    },
    'ru-RU': {
      title: 'Голосовой ассистент',
      idleHint: 'Нажмите на сферу и говорите',
      listening: 'Слушаю…',
      thinking: 'Выполняю…',
      placeholder: 'Введите команду (напр. "громкость 50")…',
      send: 'Отправить',
      noSpeech: 'Распознавание речи недоступно — введите команду ниже.',
      micDenied: 'Доступ к микрофону запрещён.',
      noHeard: 'Не расслышал, попробуйте ещё раз.',
      pairFirst: 'Сначала подключите ПК.',
      ttsOn: 'Голосовой ответ: Вкл',
      ttsOff: 'Голосовой ответ: Выкл',
      chips: [
        'Громкость 50',
        'Сделай громче',
        'Открой Spotify',
        'Включи тёмную тему',
        'Заблокируй экран',
        'Статус системы',
      ],
    },
  };

  // Visual states for CrystalizedBall (pinned particleCount = 0ms GPU state switches, zero buffer rebuilds)
  const ORB_PARTICLES = 7000;
  const ORB_STATES = {
    idle: { preset: 'abyss', color: '#76DCB4', particleCount: ORB_PARTICLES, crackle: 0.45, flares: 0.45, glow: 0.85, sparks: 0.3, speed: 0.9, dustSpeed: 0.9, motion: 'orbit', fill: 0.55 },
    listening: { preset: 'plasma', color: '#F25BD0', particleCount: ORB_PARTICLES, crackle: 0.95, flares: 0.85, glow: 1.15, sparks: 0.75, speed: 1.5, dustSpeed: 1.4, motion: 'rise', fill: 0.62 },
    thinking: { preset: 'nebula', color: '#9478FF', particleCount: ORB_PARTICLES, crackle: 1.1, flares: 0.75, glow: 1.1, sparks: 0.8, speed: 1.9, dustSpeed: 1.6, motion: 'orbit', fill: 0.5 },
    success: { preset: 'aurora', color: '#5CFFC8', particleCount: ORB_PARTICLES, crackle: 0.7, flares: 0.7, glow: 1.05, sparks: 0.5, speed: 1.15, dustSpeed: 1.15, motion: 'rise', fill: 0.65 },
    error: { preset: 'ember', color: '#FF6B4A', particleCount: ORB_PARTICLES, crackle: 1.0, flares: 0.9, glow: 1.0, sparks: 0.85, speed: 1.3, dustSpeed: 1.4, motion: 'rise', fill: 0.4 },
  };

  // Normalize Latin diacritics while keeping Cyrillic intact
  function fold(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/ä/g, 'a')
      .replace(/ß/g, 'ss')
      .replace(/[éèêë]/g, 'e')
      .replace(/[áàâã]/g, 'a')
      .replace(/[íìîï]/g, 'i')
      .replace(/[óòôõ]/g, 'o')
      .replace(/[úùû]/g, 'u')
      .replace(/ñ/g, 'n')
      .replace(/ё/g, 'е')
      .replace(/[’'`]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  const WORD_NUMS = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30,
    forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
    hundred: 100, half: 50,
  };

  function extractNumber(folded) {
    const m = folded.match(/\b(\d{1,4})\b/);
    if (m) return Number(m[1]);
    // Compound tens + ones in EN (e.g. "twenty five")
    const tokens = folded.split(/[^a-z0-9]+/).filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
      const a = WORD_NUMS[tokens[i]];
      if (a === undefined) continue;
      if (a >= 10 && a < 100 && i + 1 < tokens.length) {
        const b = WORD_NUMS[tokens[i + 1]];
        if (b !== undefined && b > 0 && b < 10) return a + b;
      }
      return a;
    }
    return null;
  }

  function extractDurationSeconds(folded) {
    const num = extractNumber(folded);
    if (/(half an? hour|полчаса)/.test(folded)) return 1800;
    if (/(an hour|one hour|через час|один час)/.test(folded) && (num === null || num === 1)) return 3600;
    if (num === null) return null;
    if (/(hour|hr|hrs)\b|час/.test(folded)) return Math.min(86400, Math.max(5, num * 3600));
    if (/(sec|second|seconds)\b|секунд/.test(folded)) return Math.min(86400, Math.max(5, num));
    if (/(min|minute|minutes)\b|минут/.test(folded)) return Math.min(86400, Math.max(5, num * 60));
    return Math.min(86400, Math.max(5, num * 60));
  }

  const POPULAR_SITES = [
    [/\b(youtube)\b/, 'YouTube', 'https://www.youtube.com'],
    [/\b(google)\b/, 'Google', 'https://www.google.com'],
    [/\b(github)\b/, 'GitHub', 'https://github.com'],
    [/\b(gmail|mail)\b/, 'Gmail', 'https://mail.google.com'],
    [/\b(whatsapp)\b/, 'WhatsApp', 'https://web.whatsapp.com'],
    [/\b(instagram|insta)\b/, 'Instagram', 'https://www.instagram.com'],
    [/\b(netflix)\b/, 'Netflix', 'https://www.netflix.com'],
    [/\b(twitch)\b/, 'Twitch', 'https://www.twitch.tv'],
    [/\b(chatgpt|chat gpt)\b/, 'ChatGPT', 'https://chatgpt.com'],
    [/\b(twitter|x\.com)\b/, 'X', 'https://x.com'],
    [/\b(reddit)\b/, 'Reddit', 'https://www.reddit.com'],
    [/\b(wikipedia)\b/, 'Wikipedia', 'https://www.wikipedia.org'],
    [/\b(linkedin)\b/, 'LinkedIn', 'https://www.linkedin.com'],
  ];

  const BUILTIN_APP_ALIASES = [
    [/\b(chrome|browser)\b/, 'chrome', 'Chrome'],
    [/\b(vs ?code|visual studio code)\b/, 'vscode', 'VS Code'],
    [/\b(terminal|cmd|powershell)\b/, 'terminal', 'Terminal'],
    [/\b(spotify)\b/, 'spotify', 'Spotify'],
    [/\b(discord)\b/, 'discord', 'Discord'],
    [/\b(calculator)\b/, 'calculator', 'Calculator'],
    [/\b(notepad|notes)\b/, 'notes', 'Notes'],
    [/\b(files|explorer)\b/, 'files', 'Files'],
  ];

  const KEY_SHORTCUTS = [
    [/\b(screenshot)\b/, 'win+shift+s', 'Taking screenshot'],
    [/\b(task manager)\b/, 'ctrl+shift+esc', 'Opened Task Manager'],
    [/\b(show desktop|minimize all)\b/, 'win+d', 'Showing desktop'],
    [/\b(quick settings|action center)\b/, 'win+a', 'Opened Quick Settings'],
    [/\b(notifications|open notifications)\b/, 'win+n', 'Opened Notifications'],
    [/\b(clipboard history)\b/, 'win+v', 'Opened Clipboard History'],
    [/\b(maximize|maximize window)\b/, 'win+up', 'Maximized window'],
    [/\b(minimize|minimize window)\b/, 'win+down', 'Minimized window'],
    [/\b(snap left)\b/, 'win+left', 'Snapped window left'],
    [/\b(snap right)\b/, 'win+right', 'Snapped window right'],
    [/\b(new desktop|new virtual desktop)\b/, 'ctrl+win+d', 'Created new desktop'],
    [/\b(next desktop)\b/, 'ctrl+win+right', 'Switched to next desktop'],
    [/\b(previous desktop|prev desktop)\b/, 'ctrl+win+left', 'Switched to previous desktop'],
    [/\b(alt tab|switch window)\b/, 'alt+tab', 'Switched window'],
    [/\b(close tab)\b/, 'ctrl+w', 'Closed tab'],
    [/\b(new tab)\b/, 'ctrl+t', 'Opened new tab'],
    [/\b(close window|alt f4)\b/, 'alt+f4', 'Closed window'],
    [/\b(fullscreen|full screen)\b/, 'f11', 'Toggled fullscreen'],
    [/\b(refresh|reload)\b/, 'f5', 'Refreshed'],
    [/\b(copy)\b/, 'ctrl+c', 'Copied'],
    [/\b(paste)\b/, 'ctrl+v', 'Pasted'],
    [/\b(undo)\b/, 'ctrl+z', 'Undone'],
    [/\b(redo)\b/, 'ctrl+y', 'Redone'],
    [/\b(save)\b/, 'ctrl+s', 'Saved'],
    [/\b(select all)\b/, 'ctrl+a', 'Selected all'],
    [/\b(press enter|enter)\b/, 'enter', 'Pressed Enter'],
    [/\b(escape)\b/, 'esc', 'Pressed Escape'],
    [/\b(backspace)\b/, 'backspace', 'Pressed Backspace'],
  ];

  function normApp(s) {
    return fold(s).replace(/[^a-z0-9]+/g, '');
  }

  function stripSuffixes(s) {
    return s
      .replace(/\b(open|launch|start|run|the|app)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  window.createVoiceAssistant = function createVoiceAssistant(ctx) {
    const $ = (id) => document.getElementById(id);
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

    let lang = DEFAULT_LANG;
    let ttsEnabled = true;
    try {
      const savedTts = localStorage.getItem(TTS_STORAGE_KEY);
      if (savedTts !== null) ttsEnabled = savedTts === '1';
    } catch {}

    let isOpen = false;
    let state = 'idle'; // idle | listening | thinking | success | error
    let rec = null;
    let ball = null;
    let resetTimer = null;
    let pulseInterval = null;
    let lastTranscript = '';

    const getCopy = () => UI_COPY[uiLocaleOf(lang)] || UI_COPY['en-US'];

    function speak(text) {
      if (!ttsEnabled || !text || !window.speechSynthesis) return;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = resolveLangCode(lang);
        u.rate = 1.05;
        u.pitch = 1.0;
        window.speechSynthesis.speak(u);
      } catch {}
    }

    function setOrbState(next) {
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
        if (next === 'listening') micLbl.textContent = copy.listening;
        else if (next === 'thinking') micLbl.textContent = copy.thinking;
        else if (next === 'idle') micLbl.textContent = copy.idleHint;
      }
    }

    function showReply(transcript, replyText, ok = true) {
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
      setOrbState(ok ? 'success' : 'error');
      if (ok && replyText) speak(replyText);
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        if (isOpen && state !== 'listening') setOrbState('idle');
      }, 1500);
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
      if (sel) {
        const autoOpt = sel.querySelector && sel.querySelector('option[value="auto"]');
        if (autoOpt) {
          const shortCode = resolveLangCode('auto').split('-')[0].toUpperCase();
          autoOpt.textContent = `🌐 Auto (${shortCode})`;
        }
        if (sel.value !== lang) sel.value = lang;
      }
      const ttsBtn = $('mVoiceTtsBtn');
      if (ttsBtn) {
        ttsBtn.classList.toggle('is-on', ttsEnabled);
        ttsBtn.title = ttsEnabled ? copy.ttsOn : copy.ttsOff;
        ttsBtn.setAttribute('aria-pressed', ttsEnabled ? 'true' : 'false');
      }
      const chipsEl = $('mVoiceChips');
      if (chipsEl) {
        chipsEl.innerHTML = copy.chips
          .map((c) => `<button type="button" class="v-chip" data-vchip="${c.replace(/"/g, '&quot;')}">${c}</button>`)
          .join('');
      }
    }

    async function runSystemAction(action, stateVal, okMsg, raw) {
      const st = ctx.getState();
      if (st.mode === 'simulated') {
        return showReply(raw, okMsg, true);
      }
      try {
        const res = await ctx.sendCmd('POST', '/api/system', { action, state: stateVal || 'toggle' });
        if (res && res.ok === false) {
          return showReply(raw, res.detail || 'Action not available on this PC.', false);
        }
        if (res && res.device_name) {
          return showReply(raw, `Audio output: ${res.device_name}`, true);
        }
        return showReply(raw, okMsg, true);
      } catch (err) {
        const errMsg = String(err?.message || '');
        if (/404|Unknown endpoint/i.test(errMsg)) {
          // Graceful fallback if PC is still running an older RemoteIt.exe
          if (action === 'battery_saver' && stateVal !== 'off') {
            await ctx.setBrightness(30).catch(() => {});
            return showReply(raw, 'Dimmed to 30% (update RemoteIt.exe for full Windows Battery Saver).', true);
          }
          return showReply(raw, 'Update RemoteIt.exe on your PC to use this Windows control.', false);
        }
        return showReply(raw, errMsg || 'Command failed.', false);
      }
    }

    async function matchAndExecute(rawInput, opts = {}) {
      const raw = String(rawInput || '').trim();
      if (!raw) return;
      const f = fold(raw)
        .replace(/^(?:hey siri|ok google|hey remote|please|can you|could you|would you)\s+/i, '')
        .replace(/\s+please$/i, '')
        .trim();
      const st = ctx.getState();
      if (!st.paired) {
        showReply(raw, getCopy().pairFirst, false);
        return;
      }

      setOrbState('thinking');
      ctx.vibe(10);

      const wantsOff = /\b(off|disable|deactivate|turn off|switch off)\b|(выключ|отключ|убрать)/.test(f);
      const wantsOn = /\b(on|enable|activate|turn on|switch on)\b|(включ|активир)/.test(f);
      const toggleState = wantsOff ? 'off' : wantsOn ? 'on' : 'toggle';

      try {
        // 1. Greeting / Help
        if (/^(hey siri|hey remote|hello|hi|hey|привет|здравствуй)\b/.test(f) && f.split(' ').length <= 3) {
          return showReply(raw, 'I\'m listening! What would you like me to do?', true);
        }
        if (/(what can you do|help me|что ты умеешь|помощь)/.test(f)) {
          return showReply(
            raw,
            'I can control volume, media, apps, battery saver, dark mode, Wi-Fi, Bluetooth, brightness, windows, and power.',
            true
          );
        }

        // 2. Windows System Controls (Battery Saver, Power Plans, Dark Mode, Wi-Fi, Bluetooth, Settings, Folders, Recycle Bin, Audio Switch, Hibernate)
        if (/(low battery|battery saver|power saver|energy saver|low power|экономия заряда|энергосбережен)/.test(f)) {
          const target = wantsOff ? 'off' : 'on';
          return await runSystemAction(
            'battery_saver',
            target,
            target === 'on' ? 'Battery saver mode turned on.' : 'Battery saver mode turned off.',
            raw
          );
        }
        if (/(high performance|высок(?:ая|ую)\s+производительност)/.test(f)) {
          return await runSystemAction('high_performance', 'on', 'Switched to High Performance power plan.', raw);
        }
        if (/(balanced mode|balanced power|сбалансирован)/.test(f)) {
          return await runSystemAction('balanced', 'on', 'Switched to Balanced power plan.', raw);
        }
        if (/(dark mode|dark theme|темн(?:ая|ую|ый)\s+тем|темн(?:ый|ую)\s+режим)/.test(f)) {
          const target = wantsOff ? 'off' : 'on';
          return await runSystemAction(
            'dark_mode',
            target,
            target === 'on' ? 'Windows Dark Mode enabled.' : 'Windows Light Mode enabled.',
            raw
          );
        }
        if (/(light mode|light theme|светл(?:ая|ую|ый)\s+тем|светл(?:ый|ую)\s+режим)/.test(f)) {
          return await runSystemAction('dark_mode', 'off', 'Windows Light Mode enabled.', raw);
        }
        if (/(night light|ночной свет)/.test(f)) {
          return await runSystemAction('night_light', 'open', 'Opened Night Light settings.', raw);
        }
        if (/(do not disturb|focus assist|не беспокоить)/.test(f)) {
          return await runSystemAction('do_not_disturb', 'open', 'Opened Do Not Disturb settings.', raw);
        }
        if (/(airplane mode|режим полета|авиарежим)/.test(f)) {
          return await runSystemAction('airplane_mode', 'open', 'Opened Airplane Mode settings.', raw);
        }
        if (/(wi-?fi|вайфай)/.test(f)) {
          if (/(settings|настройк)/.test(f)) {
            return await runSystemAction('settings_wifi', 'open', 'Opened Wi-Fi settings.', raw);
          }
          return await runSystemAction(
            'wifi',
            toggleState,
            toggleState === 'off' ? 'Wi-Fi turned off.' : toggleState === 'on' ? 'Wi-Fi turned on.' : 'Opened Wi-Fi settings.',
            raw
          );
        }
        if (/(bluetooth|блютуз)/.test(f)) {
          if (/(settings|настройк)/.test(f)) {
            return await runSystemAction('settings_bluetooth', 'open', 'Opened Bluetooth settings.', raw);
          }
          return await runSystemAction(
            'bluetooth',
            toggleState,
            toggleState === 'off' ? 'Bluetooth turned off.' : toggleState === 'on' ? 'Bluetooth turned on.' : 'Opened Bluetooth settings.',
            raw
          );
        }
        if (/(empty recycle bin|empty trash|clear recycle bin|очистить корзину)/.test(f)) {
          return await runSystemAction('empty_recycle_bin', 'open', 'Recycle Bin emptied.', raw);
        }
        if (/(open recycle bin|recycle bin|trash|корзин)/.test(f)) {
          return await runSystemAction('open_recycle_bin', 'open', 'Opened Recycle Bin.', raw);
        }
        if (/(downloads folder|open downloads|загрузки)/.test(f)) {
          return await runSystemAction('open_downloads', 'open', 'Opened Downloads folder.', raw);
        }
        if (/(documents folder|open documents|документы)/.test(f)) {
          return await runSystemAction('open_documents', 'open', 'Opened Documents folder.', raw);
        }
        if (/(control panel|панель управления)/.test(f)) {
          return await runSystemAction('open_control_panel', 'open', 'Opened Control Panel.', raw);
        }
        if (/(windows update|обновление windows)/.test(f)) {
          return await runSystemAction('settings_update', 'open', 'Opened Windows Update.', raw);
        }
        if (/(switch audio|switch output|switch to headphones|switch to speakers|change audio|переключи звук|наушники|колонки)/.test(f)) {
          return await runSystemAction('switch_audio_next', 'toggle', 'Switched audio output.', raw);
        }
        if (/(hibernate|гибернация)/.test(f)) {
          return await runSystemAction('hibernate', 'on', 'Hibernating PC.', raw);
        }
        if (/(battery settings|power settings|настройки питания)/.test(f)) {
          return await runSystemAction('settings_battery', 'open', 'Opened Battery & Power settings.', raw);
        }
        if (/(display settings|настройки экрана)/.test(f)) {
          return await runSystemAction('settings_display', 'open', 'Opened Display settings.', raw);
        }
        if (/(sound settings|audio settings|настройки звука)/.test(f)) {
          return await runSystemAction('settings_sound', 'open', 'Opened Sound settings.', raw);
        }
        if (/(open settings|windows settings|\bsettings\b|настройки)/.test(f) && !/(quick)/.test(f)) {
          return await runSystemAction('settings', 'open', 'Opened Windows Settings.', raw);
        }

        // 3. System status / Now playing
        if (/(what'?s playing|now playing|current song|что играет)/.test(f)) {
          const np = st.nowPlaying;
          if (np && np.playing && np.title) {
            const info = np.artist ? `${np.title} — ${np.artist}` : np.title;
            return showReply(raw, `Now playing: ${info}`, true);
          }
          return showReply(raw, 'Nothing appears to be playing right now.', true);
        }
        if (/(system status|battery level|pc status|\bstatus\b|статус|заряд|батарея)/.test(f)) {
          const parts = [
            `CPU ${st.cpu}%`,
            `RAM ${st.ram}%`,
            `Volume ${st.muted ? 'muted' : st.volume + '%'}`,
          ];
          if (st.battery !== null && st.battery !== undefined) {
            parts.push(`Battery ${st.battery}%`);
          }
          return showReply(raw, parts.join(' · '), true);
        }

        // 4. Cancel Power Timer
        if (/(cancel timer|stop timer|abort shutdown|отмени таймер)/.test(f)) {
          await ctx.cancelTimer();
          return showReply(raw, 'Power timer cancelled.', true);
        }

        // 5. Scheduled Power Timer
        const hasDelay = /(in \d|in one|in half|in an hour|minute|min|hour|second|через|минут|час|секунд)/.test(f);
        if (hasDelay && /(shutdown|turn off|power off|restart|reboot|sleep|выключ|перезагруз|сон)/.test(f)) {
          const secs = extractDurationSeconds(f);
          if (secs && secs >= 5) {
            let act = 'shutdown';
            let enAct = 'Shutting down';
            if (/(restart|reboot|перезагруз)/.test(f)) { act = 'restart'; enAct = 'Restarting'; }
            else if (/(sleep|сон)/.test(f)) { act = 'sleep'; enAct = 'Sleeping'; }
            await ctx.startTimer(secs, act);
            const mins = Math.round(secs / 60);
            const durEn = secs < 60 ? `${secs}s` : mins >= 60 && mins % 60 === 0 ? `${mins / 60}h` : `${mins}m`;
            return showReply(raw, `${enAct} in ${durEn}.`, true);
          }
        }

        // 6. Pomodoro / Focus timer
        if (/(pomodoro|focus timer|deep work|\bbreak\b|помодоро|фокус)/.test(f)) {
          if (/(stop|cancel|стоп|отмен)/.test(f)) {
            await ctx.run('Focus timer stopped', 'POST', '/api/pomodoro', { action: 'stop' });
            return showReply(raw, 'Focus timer stopped.', true);
          }
          const mins = extractNumber(f) || (/(break|перерыв)/.test(f) ? 5 : 25);
          const label = /(break|перерыв)/.test(f) ? 'BREAK' : 'FOCUS';
          await ctx.run(`${mins}m ${label}`, 'POST', '/api/pomodoro', { action: 'start', minutes: Math.max(1, Math.min(180, mins)), label });
          return showReply(raw, `Started ${mins}m ${label.toLowerCase()} timer.`, true);
        }

        // 7. Quick Scenes (Cinema, Sleep 30m, Boss Key)
        if (/(cinema mode|movie mode|режим кино|кино)/.test(f)) {
          await ctx.runScene('cinema');
          return showReply(raw, 'Cinema mode activated.', true);
        }
        if (/(sleep scene|good ?night|спокойной ночи)/.test(f)) {
          await ctx.runScene('sleep');
          return showReply(raw, 'Good night! Sleep mode (30m) started.', true);
        }
        if (/(boss key|panic mode|hide everything|скрыть все|паника)/.test(f)) {
          await ctx.runScene('panic');
          return showReply(raw, 'Boss key! Muted and hidden.', true);
        }

        // 8. Screen Curtain / Blackout
        if (/(blackout|black out|screen curtain|turn off screen|выключи экран|погаси экран)/.test(f)) {
          await ctx.setBlackout(true);
          return showReply(raw, 'Screen curtain enabled.', true);
        }
        if (/(wake screen|turn on screen|unblackout|включи экран)/.test(f)) {
          await ctx.setBlackout(false);
          return showReply(raw, 'Screen awake.', true);
        }

        // 9. Brightness
        if (/(brightness|яркост)/.test(f)) {
          let level = extractNumber(f);
          if (/(max|full|максимум)/.test(f)) level = 100;
          else if (/(min|minimum|минимум)/.test(f)) level = 10;
          else if (/(up|higher|brighter|increase|больше|выше|ярче)/.test(f) && level === null) level = Math.min(100, (st.brightness || 70) + 15);
          else if (/(down|lower|dim|decrease|меньше|ниже|темнее)/.test(f) && level === null) level = Math.max(10, (st.brightness || 70) - 15);
          if (level !== null) {
            level = Math.max(5, Math.min(100, level));
            await ctx.setBrightness(level);
            return showReply(raw, `Brightness set to ${level}%.`, true);
          }
        }

        // 10. Immediate Power (Lock / Sleep / Restart / Shutdown)
        if (/(\block\b|lock pc|lock screen|lock computer|заблокир|блокировка)/.test(f)) {
          await ctx.run('Locked PC', 'POST', '/api/power', { action: 'lock' });
          return showReply(raw, 'Computer locked.', true);
        }
        if (/(put pc to sleep|sleep pc|sleep computer|\bsleep\b|спящий режим|усыпи)/.test(f)) {
          await ctx.run('PC Sleep', 'POST', '/api/power', { action: 'sleep' });
          return showReply(raw, 'Putting PC to sleep.', true);
        }
        if (/(restart|reboot|перезагруз)/.test(f)) {
          await ctx.run('Restarting PC', 'POST', '/api/power', { action: 'restart' });
          return showReply(raw, 'Restarting computer.', true);
        }
        if (/(shutdown|shut down|turn off pc|turn off computer|power off|выключи компьютер|выключи пк)/.test(f)) {
          await ctx.run('Shutting down PC', 'POST', '/api/power', { action: 'shutdown' });
          return showReply(raw, 'Shutting down computer.', true);
        }

        // 11. Volume
        if (/(\bmute\b|без звука|выключи звук)/.test(f) && !/(unmute|включи звук)/.test(f)) {
          if (!st.muted) await ctx.vol('mute');
          return showReply(raw, 'Muted.', true);
        }
        if (/(unmute|включи звук)/.test(f)) {
          if (st.muted) await ctx.vol('mute');
          return showReply(raw, 'Unmuted.', true);
        }
        if (/(volume|vol|sound|громкост|звук|громче|тише)/.test(f) || /(louder|quieter|turn up|turn down)/.test(f)) {
          const num = extractNumber(f);
          if (/(max|full|максимум)/.test(f)) {
            await ctx.vol('set', 100);
            return showReply(raw, 'Volume set to 100%.', true);
          }
          if (/(half|половина)/.test(f)) {
            await ctx.vol('set', 50);
            return showReply(raw, 'Volume set to 50%.', true);
          }
          if (num !== null) {
            const clamped = Math.max(0, Math.min(100, num));
            await ctx.vol('set', clamped);
            return showReply(raw, `Volume set to ${clamped}%.`, true);
          }
          if (/(up|louder|increase|turn up|higher|громче|прибавь|больше)/.test(f)) {
            await ctx.vol('up');
            return showReply(raw, `Volume up (${ctx.getState().volume}%).`, true);
          }
          if (/(down|quieter|lower|decrease|turn down|тише|убавь|меньше)/.test(f)) {
            await ctx.vol('down');
            return showReply(raw, `Volume down (${ctx.getState().volume}%).`, true);
          }
        }

        // 12. Presentation / Slides
        if (/(next slide|следующий слайд)/.test(f)) {
          await ctx.run('Next slide', 'POST', '/api/present', { action: 'next' });
          return showReply(raw, 'Next slide.', true);
        }
        if (/(previous slide|prev slide|предыдущий слайд)/.test(f)) {
          await ctx.run('Prev slide', 'POST', '/api/present', { action: 'prev' });
          return showReply(raw, 'Previous slide.', true);
        }
        if (/(start presentation|start slideshow|начать презентацию)/.test(f)) {
          await ctx.run('Start presentation', 'POST', '/api/present', { action: 'start' });
          return showReply(raw, 'Presentation started.', true);
        }
        if (/(exit presentation|stop presentation|закрыть презентацию)/.test(f)) {
          await ctx.run('Exit presentation', 'POST', '/api/present', { action: 'exit' });
          return showReply(raw, 'Exited presentation.', true);
        }

        // 13. Media Playback
        if (/^(play|pause|resume|play pause|stop music|pause music|play music|pause video|play video|resume music|пауза|стоп|воспроизвести|продолжить|поставь на паузу|останови музыку|включи музыку)$/.test(f)) {
          await ctx.run('Play / Pause', 'POST', '/api/media', { action: 'play_pause' });
          return showReply(raw, 'Toggled play / pause.', true);
        }
        if (/(next track|next song|skip song|skip track|\bskip\b|\bnext\b|следующий|дальше)/.test(f) && !/(slide|слайд)/.test(f)) {
          await ctx.run('Next track', 'POST', '/api/media', { action: 'next' });
          return showReply(raw, 'Skipped to next track.', true);
        }
        if (/(previous track|previous song|prev track|go back|\bprevious\b|\bprev\b|предыдущий|назад)/.test(f) && !/(slide|слайд)/.test(f)) {
          await ctx.run('Previous track', 'POST', '/api/media', { action: 'prev' });
          return showReply(raw, 'Went to previous track.', true);
        }

        // 13. Beam Message to PC Screen
        const beamMatch = raw.match(/^(?:beam(?:\s+message)?|send\s+message)\s+(.+)$/i);
        if (beamMatch && beamMatch[1].trim()) {
          const text = beamMatch[1].trim();
          await ctx.run(`Beamed "${text}"`, 'POST', '/api/toast', { message: text, duration: 5 });
          return showReply(raw, `Beamed: "${text}"`, true);
        }

        // 14. Type / Dictate text onto PC
        const typeMatch = raw.match(/^(?:type|write)\s+(.+)$/i);
        if (typeMatch && typeMatch[1].trim()) {
          let text = typeMatch[1].trim();
          let pressEnter = false;
          if (/\s+and\s+(?:press\s+)?enter$/i.test(text)) {
            pressEnter = true;
            text = text.replace(/\s+and\s+(?:press\s+)?enter$/i, '').trim();
          }
          await ctx.run('Typed text', 'POST', '/api/keyboard', { text, press_enter: pressEnter });
          return showReply(raw, `Typed: "${text}"`, true);
        }

        // 15. Keyboard Shortcuts
        for (const [re, key, enLabel] of KEY_SHORTCUTS) {
          if (re.test(f)) {
            await ctx.run(enLabel, 'POST', '/api/keyboard', { key });
            return showReply(raw, enLabel, true);
          }
        }

        // 16. Mouse & Scroll
        if (/(scroll down)/.test(f)) {
          await ctx.run('Scroll down', 'POST', '/api/mouse', { action: 'scroll', delta: -5 });
          return showReply(raw, 'Scrolled down.', true);
        }
        if (/(scroll up)/.test(f)) {
          await ctx.run('Scroll up', 'POST', '/api/mouse', { action: 'scroll', delta: 5 });
          return showReply(raw, 'Scrolled up.', true);
        }
        if (/(double click)/.test(f)) {
          await ctx.run('Double click', 'POST', '/api/mouse', { action: 'double_click', button: 'left' });
          return showReply(raw, 'Double clicked.', true);
        }
        if (/(right click)/.test(f)) {
          await ctx.run('Right click', 'POST', '/api/mouse', { action: 'click', button: 'right' });
          return showReply(raw, 'Right clicked.', true);
        }
        if (/^(click|left click)$/.test(f)) {
          await ctx.run('Click', 'POST', '/api/mouse', { action: 'click', button: 'left' });
          return showReply(raw, 'Clicked.', true);
        }

        // 17. Close or Focus specific open window (e.g. "close Discord", "switch to VS Code")
        const closeWinMatch = f.match(/^close\s+(.+)$/) || f.match(/^(.+?)\s+close$/);
        if (closeWinMatch && !/(pc|tab|window)/.test(f)) {
          const target = stripSuffixes(closeWinMatch[1]);
          if (target.length >= 2) {
            const wins = st.mode === 'simulated'
              ? [{ hwnd: 1, title: 'Google Chrome' }, { hwnd: 2, title: 'VS Code' }, { hwnd: 3, title: 'Spotify' }]
              : ((await ctx.sendCmd('GET', '/api/windows').catch(() => ({ windows: [] }))).windows || []);
            const hit = wins.find((w) => fold(w.title).includes(target));
            if (hit) {
              await ctx.run(`Closed ${hit.title}`, 'POST', '/api/windows/action', { hwnd: hit.hwnd, action: 'close' });
              return showReply(raw, `Closed ${hit.title}.`, true);
            }
          }
        }
        const focusWinMatch = f.match(/^(?:switch to|focus)\s+(.+)$/);
        if (focusWinMatch) {
          const target = stripSuffixes(focusWinMatch[1]);
          if (target.length >= 2) {
            const wins = st.mode === 'simulated'
              ? [{ hwnd: 1, title: 'Google Chrome' }, { hwnd: 2, title: 'VS Code' }, { hwnd: 3, title: 'Spotify' }]
              : ((await ctx.sendCmd('GET', '/api/windows').catch(() => ({ windows: [] }))).windows || []);
            const hit = wins.find((w) => fold(w.title).includes(target));
            if (hit) {
              await ctx.run(`Focused ${hit.title}`, 'POST', '/api/windows/action', { hwnd: hit.hwnd, action: 'focus' });
              return showReply(raw, `Switched to ${hit.title}.`, true);
            }
          }
        }

        // 18. YouTube search / open
        if (/(youtube)/.test(f)) {
          const q = raw
            .replace(/youtube/gi, ' ')
            .replace(/(?:^|\s)(?:open|play|search|for|on|in|watch|открой|запусти|найди)(?=\s|$)/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const url = q ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` : 'https://www.youtube.com';
          await ctx.run(q ? `YouTube: ${q}` : 'Opened YouTube', 'POST', '/api/open-url', { url });
          return showReply(raw, q ? `Searching YouTube for "${q}".` : 'Opened YouTube.', true);
        }

        // 19. Spotify search / open
        if (/(spotify)/.test(f)) {
          const q = raw
            .replace(/spotify/gi, ' ')
            .replace(/(?:^|\s)(?:open|play|search|for|on|in|открой|запусти|найди)(?=\s|$)/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (q) {
            await ctx.run(`Spotify: ${q}`, 'POST', '/api/open-url', { url: `https://open.spotify.com/search/${encodeURIComponent(q)}` });
            return showReply(raw, `Searching Spotify for "${q}".`, true);
          }
          await ctx.run('Opened Spotify', 'POST', '/api/open-app', { app_id: 'spotify' });
          return showReply(raw, 'Opened Spotify.', true);
        }

        // 20. Explicit Google Search
        const googleMatch =
          raw.match(/^(?:search(?:\s+google)?(?:\s+for)?|google|найди|поищи|гугл)\s+(.+)$/i);
        if (googleMatch && googleMatch[1].trim() && !/^open$/i.test(googleMatch[1].trim())) {
          const q = googleMatch[1].trim();
          await ctx.run(`Search: ${q}`, 'POST', '/api/open-url', { url: `https://www.google.com/search?q=${encodeURIComponent(q)}` });
          return showReply(raw, `Searching Google for "${q}".`, true);
        }

        // 21. Direct URL
        const urlMatch = raw.match(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|org|net|io|app|dev|tv|ai|az|edu|gov)(?:\/\S*)?)\b/i);
        if (urlMatch) {
          const targetUrl = urlMatch[1];
          await ctx.run(`Opened ${targetUrl}`, 'POST', '/api/open-url', { url: targetUrl });
          return showReply(raw, `Opening ${targetUrl}.`, true);
        }

        // 22. Open Built-in App, Installed PC App, or Popular Site
        const wantsOpen =
          /\b(open|launch|start|run)\b/.test(f) ||
          /(открой|запусти)/.test(f) ||
          f.split(' ').length <= 3;
        if (wantsOpen) {
          // Built-in apps
          for (const [re, id, name] of BUILTIN_APP_ALIASES) {
            if (re.test(f)) {
              await ctx.run(`Opened ${name}`, 'POST', '/api/open-app', { app_id: id });
              return showReply(raw, `Opening ${name}.`, true);
            }
          }
          // Popular websites
          for (const [re, name, url] of POPULAR_SITES) {
            if (re.test(f)) {
              await ctx.run(`Opened ${name}`, 'POST', '/api/open-url', { url });
              return showReply(raw, `Opening ${name}.`, true);
            }
          }
          // Dynamic installed PC apps
          const candidate = normApp(stripSuffixes(f));
          if (candidate.length >= 2) {
            const apps = await ctx.ensureInstalledApps();
            const exact = apps.find((a) => normApp(a.name) === candidate);
            const partial = exact || apps.find((a) => {
              const nk = normApp(a.name);
              return nk.includes(candidate) || (candidate.length >= 4 && candidate.includes(nk) && nk.length >= 3);
            });
            if (partial) {
              await ctx.run(`Opened ${partial.name}`, 'POST', '/api/open-app', { app_id: partial.id });
              return showReply(raw, `Opening ${partial.name}.`, true);
            }
          }
        }

        // 23. Unrecognized speech: NEVER hijack PC with random Google searches!
        if (opts && opts.silentMiss) return false;
        showReply(
          raw,
          `Didn't catch a command: “${raw}”. Pick your spoken language above, or say “Google ${raw}” to search.`,
          false
        );
        return false;
      } catch (err) {
        showReply(raw, err?.message || 'Command failed.', false);
        return true;
      }
    }

    let commitTimer = null;

    function stopListening() {
      clearTimeout(commitTimer);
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
      commitTimer = null;
      lastTranscript = '';
      if ($('mVoiceTranscript')) { $('mVoiceTranscript').textContent = ''; $('mVoiceTranscript').hidden = true; }
      if ($('mVoiceReply')) { $('mVoiceReply').textContent = ''; $('mVoiceReply').hidden = true; }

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
        for (let i = 0; i < unique.length; i++) {
          const isLast = i === unique.length - 1;
          const matched = await matchAndExecute(unique[i], { silentMiss: !isLast });
          if (matched !== false) return;
        }
      };

      // Optimistic instant listening state right on tap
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
          // Let native isFinal handle normal speech; only auto-commit after 1150ms of silence if browser stalls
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

      // Start listening synchronously inside the user tap gesture (0ms delay + iOS Safari friendly!)
      if (autoListen && SR) {
        startListening();
      } else {
        setOrbState('idle');
      }

      // Mount CrystalizedBall immediately with pinned 7000 particles and fast intro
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

      // Preload installed PC apps in background
      ctx.ensureInstalledApps().catch(() => {});
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      stopListening();
      clearTimeout(resetTimer);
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
    $('mVoiceLangSel')?.addEventListener('change', (e) => {
      const next = e.target.value || 'auto';
      const wasListening = state === 'listening';
      if (wasListening) stopListening();
      lang = next;
      try { localStorage.setItem(LANG_STORAGE_KEY, lang); } catch {}
      ctx.vibe(6);
      syncUiLanguage();
      if (wasListening) setTimeout(startListening, 120);
    });
    $('mVoiceChips')?.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-vchip]');
      if (!chip) return;
      if (state === 'listening') stopListening();
      matchAndExecute(chip.dataset.vchip);
    });
    $('mVoiceForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('mVoiceInput');
      const val = (inp?.value || '').trim();
      if (!val) return;
      inp.value = '';
      if (state === 'listening') stopListening();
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
