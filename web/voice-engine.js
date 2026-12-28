// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
/**
 * RemoteIt Hybrid Voice AI & Semantic NLU Engine (v2.0)
 *
 * Tier 1 (~1-3ms, 100% free, offline):
 *   Multilingual Semantic NLU + Compound Multi-Step Planner + Fuzzy Matcher + Context Memory
 *   Supports English (en-US), Russian (ru-RU), and mixed phrasing.
 * Tier 2 (0ms network, 100% free, private):
 *   On-Device Browser AI (Chrome Built-in Gemini Nano LanguageModel API when available).
 * Tier 3 (~250ms, 100% free fallback):
 *   Free Cloud AI via Relay /api/ai/intent (zero-key free AI default) or optional user free Groq/Gemini key.
 *
 * Works in both Browser (window.RemoteItVoiceEngine) and Node.js (module.exports) for unit tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.RemoteItVoiceEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const SUPPORTED_LANGS = new Set(['en-US', 'ru-RU']);

  // Actions that require user tap or voice confirmation before executing
  const DESTRUCTIVE_ACTIONS = new Set([
    'power:shutdown',
    'power:restart',
    'system:hibernate',
    'system:empty_recycle_bin',
  ]);

  // Allowed structured action types (strict security whitelist for AI output)
  const ALLOWED_ACTION_TYPES = new Set([
    'volume_set',
    'volume_step',
    'volume_mute',
    'volume_unmute',
    'mixer_set',
    'mixer_mute',
    'mixer_unmute',
    'audio_switch_next',
    'audio_switch_device',
    'audio_list',
    'brightness_set',
    'brightness_step',
    'media',
    'now_playing',
    'open_app',
    'open_url',
    'search_youtube',
    'search_spotify',
    'search_google',
    'search_wiki',
    'window_focus',
    'window_close',
    'window_list',
    'system_action',
    'power',
    'power_timer',
    'cancel_timer',
    'pomodoro_start',
    'pomodoro_stop',
    'scene',
    'blackout',
    'monitor_set',
    'monitor_next',
    'screen_capture',
    'webcam_capture',
    'laser_toggle',
    'draw_clear',
    'present',
    'keyboard_type',
    'keyboard_key',
    'mouse',
    'clipboard_read',
    'clipboard_write',
    'toast_beam',
    'macro_run',
    'open_deck',
    'switch_tab',
    'wol_wake',
    'system_status',
    'local_answer',
  ]);

  const VALID_SYSTEM_ACTIONS = new Set([
    'battery_saver',
    'power_saver',
    'balanced',
    'high_performance',
    'dark_mode',
    'wifi',
    'bluetooth',
    'night_light',
    'do_not_disturb',
    'airplane_mode',
    'settings',
    'settings_wifi',
    'settings_bluetooth',
    'settings_battery',
    'settings_display',
    'settings_sound',
    'settings_apps',
    'settings_update',
    'empty_recycle_bin',
    'open_recycle_bin',
    'open_downloads',
    'open_documents',
    'open_desktop',
    'open_control_panel',
    'open_task_manager',
    'hibernate',
    'switch_audio_next',
  ]);

  // Fold Latin diacritics while preserving Cyrillic cleanly
  function fold(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/ä/g, 'e')
      .replace(/[öóòôõ]/g, 'o')
      .replace(/[üúùû]/g, 'u')
      .replace(/ç/g, 'c')
      .replace(/[éèêë]/g, 'e')
      .replace(/[áàâã]/g, 'a')
      .replace(/[íìîï]/g, 'i')
      .replace(/ñ/g, 'n')
      .replace(/ß/g, 'ss')
      .replace(/ё/g, 'е')
      .replace(/[’'`]/g, "'")
      .replace(/[—–]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normKey(str) {
    return fold(str).replace(/[^a-z0-9а-я]+/g, '');
  }

  // Fast Damerau-Levenshtein distance for speech-to-text typo tolerance
  function editDistance(a, b) {
    if (a === b) return 0;
    const al = a.length;
    const bl = b.length;
    if (!al) return bl;
    if (!bl) return al;
    if (Math.abs(al - bl) > 4) return Math.abs(al - bl);
    const prev = new Int16Array(bl + 1);
    const curr = new Int16Array(bl + 1);
    for (let j = 0; j <= bl; j++) prev[j] = j;
    for (let i = 1; i <= al; i++) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= bl; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        let v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        curr[j] = v;
      }
      prev.set(curr);
    }
    return prev[bl];
  }

  function fuzzyScore(query, candidate) {
    const q = normKey(query);
    const c = normKey(candidate);
    if (!q || !c) return 0;
    if (q === c) return 1.0;
    if (c.startsWith(q) && q.length >= 2) return 0.92;
    if (c.includes(q) && q.length >= 3) return 0.86;
    if (q.includes(c) && c.length >= 3) return 0.82;
    const maxLen = Math.max(q.length, c.length);
    let best = 0;
    if (maxLen >= 3) {
      const ratio = 1 - editDistance(q, c) / maxLen;
      if (ratio >= 0.65) best = ratio * 0.85;
    }
    // Also score query against individual words in multi-word titles (e.g. "telegran" -> "Telegram Desktop")
    const words = fold(candidate).split(/[^a-z0-9а-я]+/).filter((w) => w.length >= 3);
    for (const w of words) {
      const m = Math.max(q.length, w.length);
      const r = 1 - editDistance(q, w) / m;
      if (r >= 0.72) best = Math.max(best, r * 0.88);
    }
    return best;
  }

  function bestFuzzyMatch(query, list, getName, threshold = 0.62) {
    let best = null;
    let bestScore = threshold;
    for (const item of list || []) {
      const name = typeof getName === 'function' ? getName(item) : String(item || '');
      const s = fuzzyScore(query, name);
      if (s > bestScore) {
        bestScore = s;
        best = item;
      }
    }
    return best ? { item: best, score: bestScore } : null;
  }

  // Multilingual spoken number dictionary (EN, RU)
  const WORD_NUMS = {
    // EN
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15,
    twenty: 20, twentyfive: 25, thirty: 30, forty: 40, fifty: 50,
    sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, half: 50,
    // RU (folded)
    'ноль': 0, 'один': 1, 'первый': 1, 'два': 2, 'второй': 2, 'три': 3, 'третий': 3,
    'четыре': 4, 'пять': 5, 'шесть': 6, 'семь': 7, 'восемь': 8, 'девять': 9,
    'десять': 10, 'пятнадцать': 15, 'двадцать': 20, 'тридцать': 30,
    'сорок': 40, 'пятьдесят': 50, 'шестьдесят': 60, 'семьдесят': 70,
    'восемьдесят': 80, 'девяносто': 90, 'сто': 100, 'половина': 50, 'половину': 50,
  };

  function extractNumber(folded) {
    const m = folded.match(/(?:^|\s|[^\d])(\d{1,4})(?:\s*%|\b)/);
    if (m) return Number(m[1]);
    const tokens = folded.split(/[^a-z0-9а-я]+/).filter(Boolean);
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
    if (/(half an? hour|полчаса)/.test(folded)) return 1800;
    if (/(quarter of an hour|четверть часа)/.test(folded)) return 900;
    const num = extractNumber(folded);
    if (/(an hour|one hour|через час|один час)/.test(folded) && (num === null || num === 1)) {
      return 3600;
    }
    if (num === null) return null;
    if (/(hour|hr|hrs|час)/.test(folded)) return Math.min(86400, Math.max(5, num * 3600));
    if (/(sec|second|seconds|секунд)/.test(folded)) return Math.min(86400, Math.max(5, num));
    if (/(min|minute|minutes|минут)/.test(folded)) return Math.min(86400, Math.max(5, num * 60));
    return Math.min(86400, Math.max(5, num * 60));
  }

  const wb = (pat) => new RegExp(`(?:^|[\\s,.;:!?])(${pat})(?=$|[\\s,.;:!?])`, 'i');

  const POPULAR_SITES = [
    [wb('youtube|ютуб'), 'YouTube', 'https://www.youtube.com'],
    [wb('google|гугл'), 'Google', 'https://www.google.com'],
    [wb('github|гитхаб'), 'GitHub', 'https://github.com'],
    [wb('gmail|mail|почта'), 'Gmail', 'https://mail.google.com'],
    [wb('whatsapp|ватсап'), 'WhatsApp', 'https://web.whatsapp.com'],
    [wb('instagram|insta|инстаграм|инста'), 'Instagram', 'https://www.instagram.com'],
    [wb('netflix|нетфликс'), 'Netflix', 'https://www.netflix.com'],
    [wb('twitch|твич'), 'Twitch', 'https://www.twitch.tv'],
    [wb('chatgpt|chat gpt|чат гпт|чатгпт'), 'ChatGPT', 'https://chatgpt.com'],
    [wb('twitter|x\\.com|твиттер'), 'X', 'https://x.com'],
    [wb('reddit|реддит'), 'Reddit', 'https://www.reddit.com'],
    [wb('wikipedia|wiki|википеди[яию]?|вики'), 'Wikipedia', 'https://www.wikipedia.org'],
    [wb('linkedin|линкедин'), 'LinkedIn', 'https://www.linkedin.com'],
    [wb('telegram web'), 'Telegram Web', 'https://web.telegram.org'],
    [wb('tiktok|тикток'), 'TikTok', 'https://www.tiktok.com'],
  ];

  const BUILTIN_APP_ALIASES = [
    [wb('chrome|browser|хром|браузер'), 'chrome', 'Chrome'],
    [wb('vs ?code|visual studio code|визуал студио|вс код'), 'vscode', 'VS Code'],
    [wb('terminal|cmd|powershell|терминал|консоль'), 'terminal', 'Terminal'],
    [wb('spotify|спотифай|споти'), 'spotify', 'Spotify'],
    [wb('discord|дискорд'), 'discord', 'Discord'],
    [wb('calculator|калькулятор'), 'calculator', 'Calculator'],
    [wb('notepad|notes|блокнот|заметки'), 'notes', 'Notes'],
    [wb('files|explorer|проводник|файлы'), 'files', 'Files'],
  ];

  const KEY_SHORTCUTS = [
    [/(screenshot|screen shot|скриншот|снимок экрана)/, 'win+shift+s', 'Taking screenshot'],
    [/(task manager|диспетчер задач)/, 'ctrl+shift+esc', 'Opened Task Manager'],
    [/(show desktop|minimize all|рабочий стол|сверни все)/, 'win+d', 'Showing desktop'],
    [/(quick settings|action center|быстрые настройки)/, 'win+a', 'Opened Quick Settings'],
    [/(notifications|уведомления)/, 'win+n', 'Opened Notifications'],
    [/(clipboard history|история буфера)/, 'win+v', 'Opened Clipboard History'],
    [/(emoji|эмодзи)/, 'win+.', 'Opened Emoji Picker'],
    [/(maximize|разверни окно|максимизир)/, 'win+up', 'Maximized window'],
    [/(minimize|сверни окно|минимизир)/, 'win+down', 'Minimized window'],
    [/(snap left|влево окно|прикрепи слева)/, 'win+left', 'Snapped window left'],
    [/(snap right|вправо окно|прикрепи справа)/, 'win+right', 'Snapped window right'],
    [/(new desktop|new virtual desktop|новый рабочий стол)/, 'ctrl+win+d', 'Created new desktop'],
    [/(next desktop|следующий рабочий стол)/, 'ctrl+win+right', 'Switched to next desktop'],
    [/(previous desktop|prev desktop|предыдущий рабочий стол)/, 'ctrl+win+left', 'Switched to previous desktop'],
    [/(alt tab|switch window|переключи окно|альт таб)/, 'alt+tab', 'Switched window'],
    [/(reopen tab|closed tab|верни вкладку)/, 'ctrl+shift+t', 'Reopened closed tab'],
    [/(next tab|следующая вкладка)/, 'ctrl+tab', 'Next tab'],
    [/(close tab|закрой вкладку)/, 'ctrl+w', 'Closed tab'],
    [/(new tab|новая вкладка)/, 'ctrl+t', 'Opened new tab'],
    [/(close window|alt f4|закрой окно|альт ф4)/, 'alt+f4', 'Closed window'],
    [/(fullscreen|full screen|полный экран|на весь экран)/, 'f11', 'Toggled fullscreen'],
    [/(refresh|reload|обнови|перезагрузи страниц)/, 'f5', 'Refreshed'],
    [/(zoom in|приблизь|увеличь масштаб)/, 'ctrl+=', 'Zoomed in'],
    [/(zoom out|отдали|уменьши масштаб)/, 'ctrl+-', 'Zoomed out'],
    [/(find on page|search page|найти на странице)/, 'ctrl+f', 'Opened Find'],
    [/^(copy|скопируй|копировать)$/, 'ctrl+c', 'Copied'],
    [/^(paste|вставь|вставить)$/, 'ctrl+v', 'Pasted'],
    [/^(undo|отмени|отменить)$/, 'ctrl+z', 'Undone'],
    [/^(redo|повтори действие|верни)$/, 'ctrl+y', 'Redone'],
    [/^(save|сохрани|сохранить)$/, 'ctrl+s', 'Saved'],
    [/(select all|выдели все|выбрать все)/, 'ctrl+a', 'Selected all'],
    [/(press enter|\benter\b|энтер|нажми ввод)/, 'enter', 'Pressed Enter'],
    [/(escape|\besc\b|эскейп)/, 'esc', 'Pressed Escape'],
    [/(backspace|бекспейс)/, 'backspace', 'Pressed Backspace'],
  ];

  // Confirmation / Cancellation detection across EN, RU
  function detectConfirmation(raw) {
    const f = fold(raw);
    if (/^(yes|yeah|yep|confirm|ok|okay|do it|sure|proceed|да|подтверждаю|подтверди|выполни|ок)$/.test(f)) {
      return 'confirm';
    }
    if (/^(no|nope|cancel|stop|abort|nevermind|never mind|нет|отмена|отмени|не надо|стоп)$/.test(f)) {
      return 'cancel';
    }
    return null;
  }

  // Strip polite wake words & filler phrases across EN/RU
  function cleanUtterance(raw) {
    return String(raw || '')
      .trim()
      .replace(/^(?:hey siri|ok google|hey remote|hey pc|привет|please|can you|could you|would you)[,\s]+/i, '')
      .replace(/[,\s]+(?:please|пожалуйста)$/i, '')
      .trim();
  }

  // Strip generic open/close/app verbs to isolate target entity name
  function stripEntityVerbs(f) {
    return f
      .replace(/\b(open|launch|start|run|close|kill|quit|exit|stop|switch|focus|mute|unmute|the|app|application|program|window|otkroy|zakroy|zapusti|vklyuchi|vyklyuchi|zaglushi|okno|prilozhenie)\b/g, ' ')
      .replace(/(открой|закрой|запусти|переключись|переключи|фокус|заглуши|включи|выключи|окно|программу|приложение|на|в)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Split compound multi-command sentences without breaking search/type/beam/clipboard payloads
  function splitCompoundClauses(raw) {
    const cleaned = cleanUtterance(raw);
    if (!cleaned) return [];
    const f = fold(cleaned);

    // Do NOT split if the whole utterance is a free-text payload command
    if (/^(?:type|write|dictate|напиши|напечатай|введи|beam|send message|отправь сообщение|clipboard)\b/.test(f)) {
      return [cleaned];
    }

    // Split on explicit separators across EN and RU
    const parts = cleaned
      .split(/(?:\s*[,;]\s*(?:(?:and then|then|after that|потом|затем|а также|and|и)\s+)?|\s+(?:and then|then|after that|потом|затем|а также|and|и)\s+)/i)
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length <= 1) return [cleaned];

    // Re-join accidental splits inside search queries like "play rock and roll on youtube"
    const merged = [];
    for (let i = 0; i < parts.length; i++) {
      const cur = parts[i];
      const next = parts[i + 1];
      if (
        next &&
        /^(?:play|search|watch|google|youtube|spotify|найди|включи)(?:\s|$)/i.test(fold(cur)) &&
        !/^(?:open|close|set|mute|unmute|turn|switch|lock|sleep|restart|shutdown|volume|brightness|громк|ярк|открой|закрой|выключи|включи|поставь|сделай)/i.test(fold(next)) &&
        /(?:youtube|spotify|google|ютуб)/i.test(fold(next))
      ) {
        merged.push(`${cur} and ${next}`);
        i++;
      } else {
        merged.push(cur);
      }
    }
    return merged.slice(0, 5); // cap at 5 chained steps for safety
  }

  // Safe arithmetic evaluator for local quick calculations (no eval!)
  function tryEvaluateMath(folded) {
    const m = folded.match(/(?:calculate|calc|what is|сколько будет|посчитай)?\s*(-?\d+(?:\.\d+)?)\s*([+\-*/x×÷])\s*(-?\d+(?:\.\d+)?)\s*\??$/);
    if (!m) return null;
    const a = Number(m[1]);
    const op = m[2];
    const b = Number(m[3]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    let res;
    if (op === '+') res = a + b;
    else if (op === '-') res = a - b;
    else if (op === '*' || op === 'x' || op === '×') res = a * b;
    else if (op === '/' || op === '÷') res = b === 0 ? null : a / b;
    if (res === null || !Number.isFinite(res)) return null;
    const nice = Number.isInteger(res) ? String(res) : Number(res.toFixed(4)).toString();
    return `${a} ${op} ${b} = ${nice}`;
  }

  /**
   * Parse a SINGLE clause into a structured action object (Tier 1 Local Semantic NLU).
   * Returns { type, ...params, confidence } or null if unrecognized.
   */
  function parseSingleClause(rawClause, context = {}) {
    const raw = String(rawClause || '').trim();
    if (!raw) return null;
    const f = fold(raw);
    const last = context.lastAction || null;
    const installedApps = context.installedApps || [];
    const openWindows = context.openWindows || [];
    const macros = context.macros || [];

    const wantsOff = /\b(off|disable|deactivate|turn off|switch off|stop|close)\b|(выключ|отключ|убрать|закрой|останови)/.test(f);
    const wantsOn = /\b(on|enable|activate|turn on|switch on|start|open)\b|(включ|активир|открой|запусти)/.test(f);
    const toggleState = wantsOff ? 'off' : wantsOn ? 'on' : 'toggle';

    // 0. Contextual Follow-ups ("more", "close it", "again")
    if (/^(again|repeat|do it again|do that again|повтори|еще раз|сделай еще раз)$/.test(f)) {
      if (context.lastPlan && context.lastPlan.length) {
        return { type: '__repeat__', plan: context.lastPlan };
      }
    }
    if (/^(close it|close that|закрой это|закрой его|закрой ее)$/.test(f)) {
      if (context.lastTargetApp) {
        return { type: 'window_close', query: context.lastTargetApp };
      }
      return { type: 'keyboard_key', key: 'alt+f4', label: 'Closed window' };
    }
    if (/^(more|higher|louder|up|a bit more|еще|прибавь|больше|выше|громче)$/.test(f)) {
      const delta = extractNumber(f) || 10;
      if (last && last.type && last.type.startsWith('brightness')) {
        return { type: 'brightness_step', delta: Math.abs(delta) };
      }
      if (last && last.type === 'mouse' && last.action === 'scroll') {
        return { type: 'mouse', action: 'scroll', delta: last.delta || -5 };
      }
      return { type: 'volume_step', delta: Math.abs(delta) };
    }
    if (/^(less|lower|quieter|down|a bit less|меньше|ниже|тише|убавь)$/.test(f)) {
      const delta = extractNumber(f) || 10;
      if (last && last.type && last.type.startsWith('brightness')) {
        return { type: 'brightness_step', delta: -Math.abs(delta) };
      }
      return { type: 'volume_step', delta: -Math.abs(delta) };
    }

    // 0.5. Exact User Custom Macro Match (takes priority over generic built-ins like "Discord Mute")
    if (macros.length) {
      const strippedMacro = normKey(f.replace(/\b(run|macro)\b|(запусти|макрос)/g, ' ').trim() || f);
      const exactMacro = macros.find((m) => m && m.label && normKey(m.label) === strippedMacro);
      if (exactMacro) {
        return { type: 'macro_run', label: exactMacro.label, value: exactMacro.value };
      }
    }

    // 1. Greeting, Help, Time, Date, Quick Math
    if (/^(hello|hi|hey|привет|здравствуй)\b/.test(f) && f.split(' ').length <= 3) {
      return { type: 'local_answer', kind: 'greeting' };
    }
    if (/(what can you do|help me|commands|что ты умеешь|помощь|команды)/.test(f)) {
      return { type: 'local_answer', kind: 'help' };
    }
    if (/(what time is it|current time|который час|сколько времени)/.test(f)) {
      return { type: 'local_answer', kind: 'time' };
    }
    if (/(what date|today'?s date|какое сегодня число|какая дата)/.test(f)) {
      return { type: 'local_answer', kind: 'date' };
    }
    const mathRes = tryEvaluateMath(f);
    if (mathRes) {
      return { type: 'local_answer', kind: 'math', text: mathRes };
    }

    // 2. Beam Message to PC Screen (explicit prefix)
    const beamMatch = raw.match(/^(?:beam(?:\s+message)?|send\s+message|show\s+message|покажи\s+сообщение|отправь\s+сообщение)\s+(.+)$/i);
    if (beamMatch && beamMatch[1].trim()) {
      return { type: 'toast_beam', message: beamMatch[1].trim() };
    }

    // 3. Clipboard Read / Write
    if (/(read clipboard|what'?s in clipboard|get clipboard|pc clipboard|прочитай буфер|что в буфере)/.test(f)) {
      return { type: 'clipboard_read' };
    }
    const clipWriteMatch = raw.match(/^(?:copy\s+to\s+(?:pc\s+)?clipboard|send\s+to\s+clipboard|скопируй\s+в\s+буфер)\s+(.+)$/i);
    if (clipWriteMatch && clipWriteMatch[1].trim()) {
      return { type: 'clipboard_write', text: clipWriteMatch[1].trim() };
    }

    // 4. Dictate / Type text on PC
    const typeMatch = raw.match(/^(?:type|write|dictate|напиши|напечатай|введи)\s+(.+)$/i);
    if (typeMatch && typeMatch[1].trim() && !/^clipboard$/i.test(fold(typeMatch[1]))) {
      let text = typeMatch[1].trim();
      let pressEnter = false;
      if (/\s+(?:and\s+(?:press\s+)?enter|и\s+(?:нажми\s+)?энтер)$/i.test(text)) {
        pressEnter = true;
        text = text.replace(/\s+(?:and\s+(?:press\s+)?enter|и\s+(?:нажми\s+)?энтер)$/i, '').trim();
      }
      return { type: 'keyboard_type', text, press_enter: pressEnter };
    }

    // 5. Wake-on-LAN
    if (/(wake pc|wake computer|wake on lan|wol|разбуди пк|разбуди компьютер)/.test(f)) {
      return { type: 'wol_wake' };
    }

    // 6. Stream Deck & Mobile Tab Navigation
    if (/(stream ?deck|стрим ?дек)/.test(f)) {
      return { type: 'open_deck' };
    }
    if (/(touchpad|pad tab|тачпад)/.test(f) && /(open|go|switch|show|открой|перейди)/.test(f)) {
      return { type: 'switch_tab', tab: 'pad' };
    }

    // 7. Live Screen / Webcam Capture
    if (/(webcam|camera|вебкам|камер)/.test(f) && /(show|open|snap|photo|take|покажи|сними|открой|фото)/.test(f)) {
      return { type: 'webcam_capture' };
    }
    if (/(show screen|view screen|live screen|my screen|покажи экран|смотреть экран)/.test(f)) {
      return { type: 'screen_capture' };
    }

    // 8. Air Laser & Screen Drawing
    if (/(air laser|\blaser\b|лазер)/.test(f)) {
      return { type: 'laser_toggle', active: !wantsOff };
    }
    if (/(clear draw|clear canvas|clear screen draw|очисти рисунок|сотри рисунок)/.test(f)) {
      return { type: 'draw_clear' };
    }

    // 9. Multi-Monitor Switching
    if (/(monitor|display|монитор)/.test(f) && /(next|switch|change|следующий|переключи|\d|первый|второй|третий)/.test(f) && !/(settings|настройк|brightness|яркост|curtain|blackout|lock)/.test(f)) {
      const num = extractNumber(f);
      if (num !== null && num >= 1 && num <= 8) {
        return { type: 'monitor_set', index: num };
      }
      return { type: 'monitor_next' };
    }

    // 10. Windows / OS System Controls
    if (/(low battery|battery saver|power saver|energy saver|low power|экономия заряда|энергосбережен)/.test(f)) {
      return { type: 'system_action', action: 'battery_saver', state: wantsOff ? 'off' : 'on' };
    }
    if (/(high performance|высок(?:ая|ую)\s+производительност)/.test(f)) {
      return { type: 'system_action', action: 'high_performance', state: 'on' };
    }
    if (/(balanced mode|balanced power|сбалансирован)/.test(f)) {
      return { type: 'system_action', action: 'balanced', state: 'on' };
    }
    if (/(dark mode|dark theme|темн(?:ая|ую|ый)\s+тем|темн(?:ый|ую)\s+режим)/.test(f)) {
      return { type: 'system_action', action: 'dark_mode', state: wantsOff ? 'off' : 'on' };
    }
    if (/(light mode|light theme|светл(?:ая|ую|ый)\s+тем|светл(?:ый|ую)\s+режим)/.test(f)) {
      return { type: 'system_action', action: 'dark_mode', state: 'off' };
    }
    if (/(night light|ночной свет)/.test(f)) {
      return { type: 'system_action', action: 'night_light', state: 'open' };
    }
    if (/(do not disturb|focus assist|не беспокоить)/.test(f)) {
      return { type: 'system_action', action: 'do_not_disturb', state: 'open' };
    }
    if (/(airplane mode|режим полета|авиарежим)/.test(f)) {
      return { type: 'system_action', action: 'airplane_mode', state: 'open' };
    }
    if (/(wi-?fi|вайфай)/.test(f)) {
      if (/(settings|настройк)/.test(f)) {
        return { type: 'system_action', action: 'settings_wifi', state: 'open' };
      }
      return { type: 'system_action', action: 'wifi', state: toggleState };
    }
    if (/(bluetooth|блютуз)/.test(f)) {
      if (/(settings|настройк)/.test(f)) {
        return { type: 'system_action', action: 'settings_bluetooth', state: 'open' };
      }
      return { type: 'system_action', action: 'bluetooth', state: toggleState };
    }
    if (/(empty recycle bin|empty trash|clear recycle bin|очистить корзину|очисти корзину)/.test(f)) {
      return { type: 'system_action', action: 'empty_recycle_bin', state: 'open' };
    }
    if (/(open recycle bin|recycle bin|trash|корзин)/.test(f)) {
      return { type: 'system_action', action: 'open_recycle_bin', state: 'open' };
    }
    if (/(downloads folder|open downloads|загрузки)/.test(f)) {
      return { type: 'system_action', action: 'open_downloads', state: 'open' };
    }
    if (/(documents folder|open documents|документы)/.test(f)) {
      return { type: 'system_action', action: 'open_documents', state: 'open' };
    }
    if (/(desktop folder|open desktop folder|папка рабочий стол)/.test(f)) {
      return { type: 'system_action', action: 'open_desktop', state: 'open' };
    }
    if (/(control panel|панель управления)/.test(f)) {
      return { type: 'system_action', action: 'open_control_panel', state: 'open' };
    }
    if (/(windows update|обновление windows)/.test(f)) {
      return { type: 'system_action', action: 'settings_update', state: 'open' };
    }
    if (/(hibernate|гибернация)/.test(f)) {
      return { type: 'system_action', action: 'hibernate', state: 'on' };
    }
    if (/(battery settings|power settings|настройки питания)/.test(f)) {
      return { type: 'system_action', action: 'settings_battery', state: 'open' };
    }
    if (/(display settings|настройки экрана)/.test(f)) {
      return { type: 'system_action', action: 'settings_display', state: 'open' };
    }
    if (/(sound settings|audio settings|настройки звука)/.test(f)) {
      return { type: 'system_action', action: 'settings_sound', state: 'open' };
    }
    if (/(open settings|windows settings|\bsettings\b|настройки)/.test(f) && !/(quick|быстрые)/.test(f)) {
      return { type: 'system_action', action: 'settings', state: 'open' };
    }

    // 11. Audio Output Devices (specific device by name OR next device OR list)
    if (/(list audio|audio devices|аудио устройства)/.test(f)) {
      return { type: 'audio_list' };
    }
    if (/(switch audio|switch output|change audio|audio output|переключи звук|смени звук)/.test(f)) {
      const devHint = f.match(/(?:to|на)\s+(.+)$/);
      if (devHint && devHint[1].trim().length >= 2) {
        return { type: 'audio_switch_device', query: devHint[1].trim() };
      }
      return { type: 'audio_switch_next' };
    }
    if (/(headphones|headset|earbuds|airpods|наушник)/.test(f) && /(switch|use|переключи|на)/.test(f)) {
      return { type: 'audio_switch_device', query: 'headphone' };
    }
    if (/(speakers|speaker|колонк|динамик)/.test(f) && /(switch|use|переключи|на)/.test(f)) {
      return { type: 'audio_switch_device', query: 'speaker' };
    }

    // 12. System Status & Now Playing
    if (/(what'?s playing|now playing|current song|which song|что играет|какая песня)/.test(f)) {
      return { type: 'now_playing' };
    }
    if (/(system status|pc status|battery level|cpu temp|gpu temp|temperature|\bstatus\b|статус|состояние|заряд|батарея|температур)/.test(f)) {
      return { type: 'system_status' };
    }

    // 13. Cancel Power Timer
    if (/(cancel timer|stop timer|abort shutdown|отмени таймер|останови таймер)/.test(f)) {
      return { type: 'cancel_timer' };
    }

    // 14. Scheduled Power Timer
    const hasDelay = /(\bin\s+\d|\bin\s+one|\bin\s+half|\bin\s+an\s+hour|minute|min\b|hour|second|через|минут|час|секунд)/.test(f);
    if (hasDelay && /(shutdown|shut down|turn off|power off|restart|reboot|sleep|выключ|перезагруз|сон|усыпи)/.test(f)) {
      const secs = extractDurationSeconds(f);
      if (secs && secs >= 5) {
        let act = 'shutdown';
        if (/(restart|reboot|перезагруз)/.test(f)) act = 'restart';
        else if (/(sleep|сон|усыпи)/.test(f)) act = 'sleep';
        return { type: 'power_timer', action: act, seconds: secs };
      }
    }

    // 15. Pomodoro / Focus Timer
    if (/(pomodoro|focus timer|deep work|\bbreak\b|помодоро|фокус)/.test(f)) {
      if (/(stop|cancel|стоп|отмен)/.test(f)) {
        return { type: 'pomodoro_stop' };
      }
      const isBreak = /(break|перерыв)/.test(f);
      const mins = extractNumber(f) || (isBreak ? 5 : 25);
      return { type: 'pomodoro_start', minutes: Math.max(1, Math.min(180, mins)), label: isBreak ? 'BREAK' : 'FOCUS' };
    }

    // 16. Quick Scenes (Cinema, Sleep 30m, Boss Key)
    if (/(cinema mode|movie mode|режим кино|кино)/.test(f)) {
      return { type: 'scene', scene: 'cinema' };
    }
    if (/(sleep scene|good ?night|спокойной ночи)/.test(f)) {
      return { type: 'scene', scene: 'sleep' };
    }
    if (/(boss key|panic mode|hide everything|скрыть все|паника|босс)/.test(f)) {
      return { type: 'scene', scene: 'panic' };
    }

    // 17. Screen Curtain / Blackout
    if (/(blackout|black out|screen curtain|turn off screen|выключи экран|погаси экран|затемни экран)/.test(f)) {
      return { type: 'blackout', active: true };
    }
    if (/(wake screen|turn on screen|unblackout|включи экран|разбуди экран)/.test(f)) {
      return { type: 'blackout', active: false };
    }

    // 18. Brightness
    if (/(brightness|яркост)/.test(f)) {
      const num = extractNumber(f);
      if (/(max|full|максимум)/.test(f)) return { type: 'brightness_set', level: 100 };
      if (/(min|minimum|минимум)/.test(f)) return { type: 'brightness_set', level: 10 };
      if (/(half|половина)/.test(f)) return { type: 'brightness_set', level: 50 };
      if (/(up|higher|brighter|increase|больше|выше|ярче|прибавь)/.test(f)) {
        return num !== null && /(by|на)/.test(f)
          ? { type: 'brightness_step', delta: Math.min(50, Math.max(5, num)) }
          : num !== null
            ? { type: 'brightness_set', level: Math.max(5, Math.min(100, num)) }
            : { type: 'brightness_step', delta: 15 };
      }
      if (/(down|lower|dim|decrease|меньше|ниже|темнее|убавь)/.test(f)) {
        return num !== null && /(by|на)/.test(f)
          ? { type: 'brightness_step', delta: -Math.min(50, Math.max(5, num)) }
          : num !== null
            ? { type: 'brightness_set', level: Math.max(5, Math.min(100, num)) }
            : { type: 'brightness_step', delta: -15 };
      }
      if (num !== null) {
        return { type: 'brightness_set', level: Math.max(5, Math.min(100, num)) };
      }
    }

    // 19. Immediate Power (Lock / Sleep / Restart / Shutdown)
    if (/(\block\b|lock pc|lock screen|lock computer|заблокир|блокировка)/.test(f)) {
      return { type: 'power', action: 'lock' };
    }
    if (/(put pc to sleep|sleep pc|sleep computer|\bsleep\b|спящий режим|усыпи)/.test(f)) {
      return { type: 'power', action: 'sleep' };
    }
    if (/(restart|reboot|перезагруз)/.test(f)) {
      return { type: 'power', action: 'restart' };
    }
    if (/(shutdown|shut down|turn off pc|turn off computer|power off|выключи компьютер|выключи пк)/.test(f)) {
      return { type: 'power', action: 'shutdown' };
    }

    // 20. Per-App Audio Mixer ("Mute Discord", "Spotify volume 30", "Заглуши Хром")
    const mixerAppMatch =
      f.match(/^(?:mute|unmute|заглуши)\s+([a-z0-9а-я .+-]{2,24})$/) ||
      f.match(/^(?:set\s+)?([a-z0-9а-я .+-]{2,24}?)\s+(?:volume|vol|sound|громкость)\s*(?:to|at|на)?\s*(\d{1,3}|mute|unmute|off|on)?$/);
    if (mixerAppMatch) {
      const candidateRaw = (mixerAppMatch[1] || '').trim();
      const genericWords = /^(master|system|pc|computer|all|my|the|volume|sound|звук|компьютер|система)$/;
      if (candidateRaw && !genericWords.test(candidateRaw)) {
        const cleanedTarget = candidateRaw;
        const isKnownApp =
          BUILTIN_APP_ALIASES.some(([re]) => re.test(candidateRaw)) ||
          Boolean(bestFuzzyMatch(cleanedTarget, installedApps, (a) => a.name, 0.7)) ||
          Boolean(bestFuzzyMatch(cleanedTarget, openWindows, (w) => w.title, 0.7));
        if (isKnownApp || /(discord|spotify|chrome|firefox|edge|brave|vlc|zoom|teams|telegram|obs|steam|game|youtube|opera|valorant|cs2)/.test(candidateRaw)) {
          const num = extractNumber(f);
          if (/\b(unmute)\b|(разглуши|включи звук)/.test(f)) {
            return { type: 'mixer_unmute', app: cleanedTarget };
          }
          if (/\b(mute|off)\b|(заглуши)/.test(f) && num === null) {
            return { type: 'mixer_mute', app: cleanedTarget };
          }
          if (num !== null) {
            return { type: 'mixer_set', app: cleanedTarget, volume: Math.max(0, Math.min(100, num)) };
          }
        }
      }
    }

    // 21. Master Volume
    if (/(\bmute\b|без звука|выключи звук|убери звук)/.test(f) && !/(unmute|включи звук)/.test(f)) {
      return { type: 'volume_mute' };
    }
    if (/(unmute|включи звук|верни звук)/.test(f)) {
      return { type: 'volume_unmute' };
    }
    if (/(volume|vol\b|sound|громкост|звук|громче|тише|louder|quieter|turn up|turn down)/.test(f)) {
      const num = extractNumber(f);
      if (/(max|full|максимум)/.test(f)) return { type: 'volume_set', value: 100 };
      if (/(half|половина|половину)/.test(f)) return { type: 'volume_set', value: 50 };
      if (/(up|louder|increase|turn up|higher|громче|прибавь|больше|выше)/.test(f)) {
        if (num !== null) {
          return /(by|на)/.test(f)
            ? { type: 'volume_step', delta: Math.min(50, Math.max(1, num)) }
            : { type: 'volume_set', value: Math.max(0, Math.min(100, num)) };
        }
        return { type: 'volume_step', delta: 10 };
      }
      if (/(down|quieter|lower|decrease|turn down|тише|убавь|меньше|ниже)/.test(f)) {
        if (num !== null) {
          return /(by|на)/.test(f)
            ? { type: 'volume_step', delta: -Math.min(50, Math.max(1, num)) }
            : { type: 'volume_set', value: Math.max(0, Math.min(100, num)) };
        }
        return { type: 'volume_step', delta: -10 };
      }
      if (num !== null) {
        return { type: 'volume_set', value: Math.max(0, Math.min(100, num)) };
      }
    }

    // 22. Presentation / PowerPoint
    if (/(next slide|следующий слайд)/.test(f)) {
      return { type: 'present', action: 'next' };
    }
    if (/(previous slide|prev slide|предыдущий слайд)/.test(f)) {
      return { type: 'present', action: 'prev' };
    }
    if (/(start presentation|start slideshow|начать презентацию)/.test(f)) {
      return { type: 'present', action: 'start' };
    }
    if (/(exit presentation|stop presentation|закрыть презентацию)/.test(f)) {
      return { type: 'present', action: 'exit' };
    }

    // 23. Media Playback
    if (/^(play|pause|resume|play pause|stop music|pause music|play music|pause video|play video|resume music|музыку на паузу|пауза|стоп|воспроизвести|продолжить|поставь на паузу|останови музыку|включи музыку)$/.test(f)) {
      return { type: 'media', action: 'play_pause' };
    }
    if (/(next track|next song|skip song|skip track|\bskip\b|\bnext\b|открой следующий|следующий трек|следующая песня|дальше|скип)/.test(f) && !/(slide|слайд|tab|desktop|monitor)/.test(f)) {
      return { type: 'media', action: 'next' };
    }
    if (/(previous track|previous song|prev track|предыдущий трек|предыдущая песня|назад)/.test(f) && !/(slide|слайд|tab|desktop|monitor)/.test(f)) {
      return { type: 'media', action: 'prev' };
    }

    // 24. Keyboard Shortcuts
    for (const [re, key, label] of KEY_SHORTCUTS) {
      if (re.test(f)) {
        return { type: 'keyboard_key', key, label };
      }
    }

    // 25. Mouse & Scroll
    if (/(scroll down|прокрути вниз|листай вниз)/.test(f)) {
      const fast = /(fast|lot|more|сильно)/.test(f);
      return { type: 'mouse', action: 'scroll', delta: fast ? -12 : -5 };
    }
    if (/(scroll up|прокрути вверх|листай вверх)/.test(f)) {
      const fast = /(fast|lot|more|сильно)/.test(f);
      return { type: 'mouse', action: 'scroll', delta: fast ? 12 : 5 };
    }
    if (/(double click|двойной клик)/.test(f)) {
      return { type: 'mouse', action: 'double_click', button: 'left' };
    }
    if (/(right click|правый клик|правой кнопкой)/.test(f)) {
      return { type: 'mouse', action: 'click', button: 'right' };
    }
    if (/^(click|left click|клик|нажми)$/.test(f)) {
      return { type: 'mouse', action: 'click', button: 'left' };
    }

    // 26. Window Management (List / Close / Focus)
    if (/(list windows|open windows|открытые окна|список окон)/.test(f)) {
      return { type: 'window_list' };
    }
    const closeMatch =
      f.match(/^(?:close|kill|quit|закрой)\s+(.+)$/) ||
      f.match(/^(.+?)\s+close$/);
    if (closeMatch && !/(pc|computer|tab|window|wifi|bluetooth)/.test(f)) {
      const target = stripEntityVerbs(closeMatch[1]).trim();
      if (target.length >= 2) {
        return { type: 'window_close', query: target };
      }
    }
    const focusMatch = f.match(/^(?:switch to|focus|go to|переключись на|фокус на)\s+(.+)$/);
    if (focusMatch && !/(tab|desktop|monitor|audio|headphone|speaker)/.test(f)) {
      const target = stripEntityVerbs(focusMatch[1]).trim();
      if (target.length >= 2) {
        return { type: 'window_focus', query: target };
      }
    }

    // 27. YouTube / Spotify / Wikipedia / Google Search
    if (/(youtube|ютуб)/.test(f)) {
      const q = raw
        .replace(/youtube|ютуб[еа]?/gi, ' ')
        .replace(/(?:^|\s)(?:open|play|search|for|on|in|watch|открой|запусти|найди|включи|посмотри|на|в)(?=\s|$)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return q ? { type: 'search_youtube', query: q } : { type: 'open_url', url: 'https://www.youtube.com', name: 'YouTube' };
    }
    if (/(spotify|спотифай|споти)/.test(f)) {
      const q = raw
        .replace(/spotify|спотифай[е]?/gi, ' ')
        .replace(/(?:^|\s)(?:open|play|search|for|on|in|открой|запусти|найди|включи|на|в)(?=\s|$)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return q ? { type: 'search_spotify', query: q } : { type: 'open_app', app_id: 'spotify', name: 'Spotify' };
    }
    if (/(wikipedia|wiki|википеди)/.test(f)) {
      const q = raw
        .replace(/wikipedia|wiki|википеди[яию]/gi, ' ')
        .replace(/(?:^|\s)(?:open|search|for|on|in|открой|найди|на|в)(?=\s|$)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return q ? { type: 'search_wiki', query: q } : { type: 'open_url', url: 'https://www.wikipedia.org', name: 'Wikipedia' };
    }
    const googleMatch = raw.match(/^(?:search(?:\s+google)?(?:\s+for)?|google|найди|поищи|гугл|загугли)\s+(.+)$/i);
    if (googleMatch && googleMatch[1].trim() && !/^open$/i.test(googleMatch[1].trim())) {
      return { type: 'search_google', query: googleMatch[1].trim() };
    }

    // 28. Direct URL
    const urlMatch = raw.match(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|org|net|io|app|dev|tv|ai|az|tr|ru|edu|gov)(?:\/\S*)?)\b/i);
    if (urlMatch) {
      return { type: 'open_url', url: urlMatch[1], name: urlMatch[1] };
    }

    // 29. User Custom Macros (fuzzy match by label!)
    if (macros.length) {
      const macroHit = bestFuzzyMatch(f.replace(/\b(run|macro|запусти|макрос)\b/g, '').trim() || f, macros, (m) => m.label, 0.78);
      if (macroHit) {
        return { type: 'macro_run', label: macroHit.item.label, value: macroHit.item.value };
      }
    }

    // 30. Built-in Apps, Popular Sites, and Fuzzy Installed PC Apps
    const wantsOpen =
      /\b(open|launch|start|run)\b/.test(f) ||
      /(открой|запусти)/.test(f) ||
      f.split(' ').length <= 3;

    if (wantsOpen) {
      for (const [re, id, name] of BUILTIN_APP_ALIASES) {
        if (re.test(f)) return { type: 'open_app', app_id: id, name };
      }
      for (const [re, name, url] of POPULAR_SITES) {
        if (re.test(f)) return { type: 'open_url', url, name };
      }
      const candidate = stripEntityVerbs(f);
      if (candidate.length >= 2) {
        // Fuzzy match against installed PC apps
        const appHit = bestFuzzyMatch(candidate, installedApps, (a) => a.name, 0.66);
        if (appHit) {
          return { type: 'open_app', app_id: appHit.item.id, name: appHit.item.name };
        }
        // Or fuzzy match against currently open windows
        const winHit = bestFuzzyMatch(candidate, openWindows, (w) => w.title, 0.72);
        if (winHit) {
          return { type: 'window_focus', query: winHit.item.title, hwnd: winHit.item.hwnd };
        }
      }
    }

    return null;
  }

  /**
   * Tier 1: Parse a full natural utterance (single or compound) into an action plan.
   * Returns { actions: [...], unresolved: [...], engine: 'local' }
   */
  function parseLocal(rawInput, context = {}) {
    const clauses = splitCompoundClauses(rawInput);
    if (!clauses.length) return { actions: [], unresolved: [], engine: 'local' };

    const actions = [];
    const unresolved = [];
    let runningCtx = { ...context };

    for (const clause of clauses) {
      const act = parseSingleClause(clause, runningCtx);
      if (act) {
        if (act.type === '__repeat__' && Array.isArray(act.plan)) {
          actions.push(...act.plan);
        } else {
          actions.push(act);
          runningCtx = { ...runningCtx, lastAction: act };
        }
      } else {
        unresolved.push(clause);
      }
    }

    return { actions, unresolved, engine: 'local' };
  }

  function isDestructiveAction(act) {
    if (!act) return false;
    if (act.type === 'power' && DESTRUCTIVE_ACTIONS.has(`power:${act.action}`)) return true;
    if (act.type === 'system_action' && DESTRUCTIVE_ACTIONS.has(`system:${act.action}`)) return true;
    return false;
  }

  // Strictly sanitize AI-produced JSON action plans so an LLM can NEVER inject unsafe calls
  function sanitizeAiPlan(parsed) {
    if (!parsed || typeof parsed !== 'object') return null;
    const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
    const clean = [];

    for (const item of rawActions.slice(0, 6)) {
      if (!item || typeof item !== 'object') continue;
      const type = String(item.type || '').trim();
      if (!ALLOWED_ACTION_TYPES.has(type)) continue;

      if (type === 'volume_set') {
        const v = Number(item.value);
        if (Number.isFinite(v)) clean.push({ type, value: Math.max(0, Math.min(100, Math.round(v))) });
      } else if (type === 'volume_step') {
        const d = Number(item.delta);
        if (Number.isFinite(d) && d !== 0) clean.push({ type, delta: Math.max(-50, Math.min(50, Math.round(d))) });
      } else if (type === 'brightness_set') {
        const l = Number(item.level ?? item.value);
        if (Number.isFinite(l)) clean.push({ type, level: Math.max(5, Math.min(100, Math.round(l))) });
      } else if (type === 'brightness_step') {
        const d = Number(item.delta);
        if (Number.isFinite(d) && d !== 0) clean.push({ type, delta: Math.max(-50, Math.min(50, Math.round(d))) });
      } else if (type === 'mixer_set') {
        const app = String(item.app || '').trim().slice(0, 40);
        const v = Number(item.volume ?? item.value);
        if (app && Number.isFinite(v)) clean.push({ type, app, volume: Math.max(0, Math.min(100, Math.round(v))) });
      } else if (type === 'mixer_mute' || type === 'mixer_unmute') {
        const app = String(item.app || '').trim().slice(0, 40);
        if (app) clean.push({ type, app });
      } else if (type === 'audio_switch_device') {
        const q = String(item.query || item.device || '').trim().slice(0, 40);
        if (q) clean.push({ type, query: q });
      } else if (type === 'media') {
        const a = String(item.action || 'play_pause');
        if (['play_pause', 'next', 'prev'].includes(a)) clean.push({ type, action: a });
      } else if (type === 'open_app') {
        const appId = String(item.app_id || item.app || '').trim().slice(0, 80);
        const name = String(item.name || appId).trim().slice(0, 60);
        if (appId) clean.push({ type, app_id: appId, name });
      } else if (type === 'open_url') {
        let url = String(item.url || '').trim().slice(0, 300);
        if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^https?:\/\//i.test(url)) {
          continue;
        }
        if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
        if (/^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#][^\s]*)?$/i.test(url)) {
          clean.push({ type, url, name: String(item.name || url).slice(0, 60) });
        }
      } else if (type === 'search_youtube' || type === 'search_spotify' || type === 'search_google' || type === 'search_wiki') {
        const q = String(item.query || '').trim().slice(0, 140);
        if (q) clean.push({ type, query: q });
      } else if (type === 'window_focus' || type === 'window_close') {
        const q = String(item.query || item.app || '').trim().slice(0, 60);
        if (q) clean.push({ type, query: q });
      } else if (type === 'system_action') {
        const act = String(item.action || '').trim().toLowerCase();
        const st = ['on', 'off', 'toggle', 'open'].includes(item.state) ? item.state : 'toggle';
        if (VALID_SYSTEM_ACTIONS.has(act)) clean.push({ type, action: act, state: st });
      } else if (type === 'power') {
        const a = String(item.action || '').trim().toLowerCase();
        if (['lock', 'sleep', 'restart', 'shutdown'].includes(a)) clean.push({ type, action: a });
      } else if (type === 'power_timer') {
        const a = ['shutdown', 'restart', 'sleep'].includes(item.action) ? item.action : 'shutdown';
        const secs = Number(item.seconds);
        if (Number.isFinite(secs) && secs >= 5 && secs <= 86400) clean.push({ type, action: a, seconds: Math.round(secs) });
      } else if (type === 'pomodoro_start') {
        const mins = Math.max(1, Math.min(180, Math.round(Number(item.minutes) || 25)));
        const label = String(item.label || 'FOCUS').toUpperCase() === 'BREAK' ? 'BREAK' : 'FOCUS';
        clean.push({ type, minutes: mins, label });
      } else if (type === 'scene') {
        const sc = String(item.scene || '').trim().toLowerCase();
        if (['cinema', 'sleep', 'panic'].includes(sc)) clean.push({ type, scene: sc });
      } else if (type === 'blackout' || type === 'laser_toggle') {
        clean.push({ type, active: Boolean(item.active) });
      } else if (type === 'monitor_set') {
        const idx = Math.max(1, Math.min(8, Math.round(Number(item.index) || 1)));
        clean.push({ type, index: idx });
      } else if (type === 'present') {
        const a = String(item.action || 'next');
        if (['start', 'next', 'prev', 'exit', 'black'].includes(a)) clean.push({ type, action: a });
      } else if (type === 'keyboard_type') {
        const txt = String(item.text || '').slice(0, 300);
        if (txt) clean.push({ type, text: txt, press_enter: Boolean(item.press_enter) });
      } else if (type === 'keyboard_key') {
        const key = String(item.key || '').trim().toLowerCase().slice(0, 32);
        if (/^[a-z0-9+._-]+$/.test(key)) clean.push({ type, key, label: String(item.label || `Pressed ${key}`).slice(0, 48) });
      } else if (type === 'mouse') {
        const a = String(item.action || 'click');
        if (['click', 'double_click', 'scroll'].includes(a)) {
          clean.push({
            type,
            action: a,
            button: item.button === 'right' ? 'right' : 'left',
            delta: Math.max(-20, Math.min(20, Math.round(Number(item.delta) || 0))),
          });
        }
      } else if (type === 'clipboard_write') {
        const txt = String(item.text || '').slice(0, 500);
        if (txt) clean.push({ type, text: txt });
      } else if (type === 'toast_beam') {
        const msg = String(item.message || item.text || '').trim().slice(0, 180);
        if (msg) clean.push({ type, message: msg });
      } else if (type === 'switch_tab') {
        const tab = String(item.tab || '');
        if (['remote', 'pad', 'apps', 'timer', 'screen', 'dev'].includes(tab)) clean.push({ type, tab });
      } else if (type === 'local_answer') {
        const txt = String(item.text || '').trim().slice(0, 220);
        if (txt) clean.push({ type, kind: 'ai', text: txt });
      } else {
        // Parameterless whitelisted actions (volume_mute, volume_unmute, audio_switch_next, audio_list, now_playing,
        // window_list, cancel_timer, pomodoro_stop, monitor_next, screen_capture, webcam_capture,
        // draw_clear, clipboard_read, open_deck, wol_wake, system_status)
        clean.push({ type });
      }
    }

    const reply = typeof parsed.reply === 'string' ? parsed.reply.trim().slice(0, 220) : '';
    if (!clean.length && !reply) return null;
    return { actions: clean, reply };
  }

  function buildAiSystemPrompt(langCode, ctxSummary) {
    return [
      'You are RemoteIt Voice AI, an ultra-fast PC remote controller planner.',
      'Convert the user natural speech (English or Russian) into a STRICT JSON object: {"actions":[...],"reply":"short reply in user language"}.',
      'Return ONLY raw JSON without markdown fences.',
      'Allowed action objects:',
      '- {"type":"volume_set","value":0..100} | {"type":"volume_step","delta":-50..50} | {"type":"volume_mute"} | {"type":"volume_unmute"}',
      '- {"type":"mixer_set","app":"name","volume":0..100} | {"type":"mixer_mute","app":"name"} | {"type":"mixer_unmute","app":"name"}',
      '- {"type":"audio_switch_next"} | {"type":"audio_switch_device","query":"headphones"} | {"type":"audio_list"}',
      '- {"type":"brightness_set","level":5..100} | {"type":"brightness_step","delta":-50..50}',
      '- {"type":"media","action":"play_pause|next|prev"} | {"type":"now_playing"}',
      '- {"type":"open_app","app_id":"chrome|vscode|terminal|spotify|discord|calculator|notes|files|<installed_name>","name":"App"}',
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
      '- {"type":"local_answer","text":"short helpful answer if user just asked a question"}',
      `User language: ${langCode || 'en-US'}. Reply concisely in that language.`,
      ctxSummary ? `PC state: ${ctxSummary}` : '',
    ].filter(Boolean).join('\n');
  }

  function extractJsonFromText(text) {
    if (!text || typeof text !== 'string') return null;
    const trimmed = text.trim();
    try { return JSON.parse(trimmed); } catch {}
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try { return JSON.parse(fenced[1].trim()); } catch {}
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try { return JSON.parse(trimmed.slice(start, end + 1)); } catch {}
    }
    return null;
  }

  // Tier 2: Chrome / Edge On-Device Built-in AI (Gemini Nano — 100% free, 0ms network)
  async function tryOnDeviceAi(rawText, langCode, ctxSummary) {
    try {
      const api = (typeof LanguageModel !== 'undefined' && LanguageModel) ||
        (typeof window !== 'undefined' && window.ai && window.ai.languageModel);
      if (!api || typeof api.create !== 'function') return null;
      if (typeof api.availability === 'function') {
        const avail = await api.availability();
        if (avail === 'unavailable' || avail === 'no') return null;
      }
      const session = await api.create({
        systemPrompt: buildAiSystemPrompt(langCode, ctxSummary),
      });
      try {
        const out = await session.prompt(rawText);
        const parsed = extractJsonFromText(out);
        const clean = sanitizeAiPlan(parsed);
        if (clean) return { ...clean, engine: 'nano' };
      } finally {
        try { session.destroy?.(); } catch {}
      }
    } catch {}
    return null;
  }

  // Tier 3A: Optional User Free-Tier Fast Provider (Groq Llama 3.1 8B or Gemini 2.5 Flash-Lite)
  async function tryDirectUserAi(rawText, langCode, ctxSummary, provider, apiKey) {
    if (!apiKey) return null;
    const sys = buildAiSystemPrompt(langCode, ctxSummary);
    try {
      if (provider === 'groq') {
        const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: 'llama-3.1-8b-instant',
            temperature: 0.1,
            max_tokens: 320,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: rawText },
            ],
          }),
          signal: AbortSignal.timeout(4500),
        });
        if (!r.ok) return null;
        const d = await r.json();
        const content = d?.choices?.[0]?.message?.content || '';
        const clean = sanitizeAiPlan(extractJsonFromText(content));
        if (clean) return { ...clean, engine: 'groq' };
      } else if (provider === 'gemini') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sys }] },
            contents: [{ role: 'user', parts: [{ text: rawText }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 320,
              responseMimeType: 'application/json',
            },
          }),
          signal: AbortSignal.timeout(4500),
        });
        if (!r.ok) return null;
        const d = await r.json();
        const content = d?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const clean = sanitizeAiPlan(extractJsonFromText(content));
        if (clean) return { ...clean, engine: 'gemini' };
      }
    } catch {}
    return null;
  }

  // Tier 3B: Free Zero-Key Relay AI Endpoint (/api/ai/intent) with safe timeout
  async function tryRelayFreeAi(rawText, langCode, ctxSummary, relayBase) {
    if (!relayBase) return null;
    try {
      const r = await fetch(`${relayBase.replace(/\/+$/, '')}/api/ai/intent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: rawText.slice(0, 320),
          lang: langCode || 'en-US',
          context: (ctxSummary || '').slice(0, 260),
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) return null;
      const d = await r.json();
      const clean = sanitizeAiPlan(d);
      if (clean) return { ...clean, engine: d.engine || 'ai' };
    } catch {}
    return null;
  }

  /**
   * Unified Hybrid Planner:
   * 1. Runs Tier 1 Local Semantic NLU immediately (<3ms).
   * 2. If fully resolved -> returns instantaneously!
   * 3. If partially or completely unresolved AND aiEnabled -> cascades to Tier 2 (Gemini Nano) -> Tier 3 (Direct Free Key / Free Relay AI).
   */
  async function planVoiceCommand(rawInput, options = {}) {
    const raw = String(rawInput || '').trim();
    if (!raw) return { actions: [], reply: '', engine: 'local' };

    const local = parseLocal(raw, options.context || {});
    if (local.actions.length > 0 && local.unresolved.length === 0) {
      return { actions: local.actions, reply: '', engine: 'local' };
    }

    if (options.aiEnabled !== false) {
      const langCode = options.lang || 'en-US';
      const ctxSummary = options.ctxSummary || '';

      // Tier 2: On-device Gemini Nano
      const nano = await tryOnDeviceAi(raw, langCode, ctxSummary);
      if (nano) return nano;

      // Tier 3A: Optional User Free Key (Groq / Gemini)
      if (options.apiKey && options.provider) {
        const direct = await tryDirectUserAi(raw, langCode, ctxSummary, options.provider, options.apiKey);
        if (direct) return direct;
      }

      // Tier 3B: Free Zero-Key Relay AI
      if (options.relayBase) {
        const relayAi = await tryRelayFreeAi(raw, langCode, ctxSummary, options.relayBase);
        if (relayAi) return relayAi;
      }
    }

    // If local matched at least part of a compound sentence, return what it understood
    if (local.actions.length > 0) {
      return { actions: local.actions, reply: '', engine: 'local' };
    }

    return { actions: [], reply: '', engine: 'none' };
  }

  return {
    SUPPORTED_LANGS,
    ALLOWED_ACTION_TYPES,
    VALID_SYSTEM_ACTIONS,
    fold,
    normKey,
    editDistance,
    fuzzyScore,
    bestFuzzyMatch,
    extractNumber,
    extractDurationSeconds,
    detectConfirmation,
    splitCompoundClauses,
    parseSingleClause,
    parseLocal,
    isDestructiveAction,
    sanitizeAiPlan,
    buildAiSystemPrompt,
    extractJsonFromText,
    planVoiceCommand,
  };
});
