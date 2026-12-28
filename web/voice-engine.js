// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
/**
 * RemoteIt Hybrid Voice AI & Semantic NLU Engine (v2.0)
 *
 * Tier 1 (~1-3ms, 100% free, offline):
 *   Multilingual Semantic NLU + Compound Multi-Step Planner + Fuzzy Matcher + Context Memory
 *   Supports Azerbaijani (az-AZ), Turkish (tr-TR), English (en-US), Russian (ru-RU), and mixed phrasing.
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

  const SUPPORTED_LANGS = new Set(['az-AZ', 'tr-TR', 'en-US', 'ru-RU']);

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

  // Fold Latin + AZ/TR diacritics while preserving Cyrillic cleanly
  function fold(str) {
    return String(str || '')
      .replace(/İ/g, 'i')
      .replace(/I/g, 'i')
      .toLowerCase()
      .replace(/[əä]/g, 'e')
      .replace(/[ıİ]/g, 'i')
      .replace(/[öóòôõ]/g, 'o')
      .replace(/[üúùû]/g, 'u')
      .replace(/[ş]/g, 's')
      .replace(/[ç]/g, 'c')
      .replace(/[ğ]/g, 'g')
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

  // Multilingual spoken number dictionary (AZ, TR, EN, RU)
  const WORD_NUMS = {
    // EN
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15,
    twenty: 20, twentyfive: 25, thirty: 30, forty: 40, fifty: 50,
    sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, half: 50,
    // AZ / TR (folded)
    sifir: 0, bir: 1, birinci: 1, iki: 2, ikinci: 2, uc: 3, ucuncu: 3,
    dord: 4, dort: 4, bes: 5, alti: 6, yeddi: 7, yedi: 7, sekkiz: 8, sekiz: 8,
    doqquz: 9, dokuz: 9, on: 10, onbes: 15, iyirmi: 20, yirmi: 20,
    otuz: 30, qirx: 40, kirk: 40, elli: 50, altmis: 60, yetmis: 70,
    seksen: 80, doxsan: 90, doksan: 90, yuz: 100, yarim: 50, yari: 50,
    // RU (folded)
    'ноль': 0, 'один': 1, 'первый': 1, 'два': 2, 'второй': 2, 'три': 3, 'третий': 3,
    'четыре': 4, 'пять': 5, 'шесть': 6, 'семь': 7, 'восемь': 8, 'девять': 9,
    'десять': 10, 'пятнадцать': 15, 'двадцать': 20, 'тридцать': 30,
    'сорок': 40, 'пятьдесят': 50, 'шестьдесят': 60, 'семьдесят': 70,
    'восемьдесят': 80, 'девяносто': 90, 'сто': 100, 'половина': 50, 'половину': 50,
  };

  function extractNumber(folded) {
    const m = folded.match(/(?:^|\s|[^\d])(\d{1,4})(?:\s*%|\b|-?(?:ci|cu|uncu|inci|ncu)?)/);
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
    if (/(half an? hour|yarim saat|полчаса)/.test(folded)) return 1800;
    if (/(quarter of an hour|15 deqiqe|15 dakika|четверть часа)/.test(folded)) return 900;
    const num = extractNumber(folded);
    if (/(an hour|one hour|bir saat|1 saat|через час|один час)/.test(folded) && (num === null || num === 1)) {
      return 3600;
    }
    if (num === null) return null;
    if (/(hour|hr|hrs|saat|час)/.test(folded)) return Math.min(86400, Math.max(5, num * 3600));
    if (/(sec|second|seconds|saniye|san|секунд)/.test(folded)) return Math.min(86400, Math.max(5, num));
    if (/(min|minute|minutes|deqiqe|deq|dakika|dk|минут)/.test(folded)) return Math.min(86400, Math.max(5, num * 60));
    return Math.min(86400, Math.max(5, num * 60));
  }

  const wb = (pat) => new RegExp(`(?:^|[\\s,.;:!?])(${pat})(?=$|[\\s,.;:!?])`, 'i');

  const POPULAR_SITES = [
    [wb('youtube|yutub|ютуб'), 'YouTube', 'https://www.youtube.com'],
    [wb('google|quql|гугл'), 'Google', 'https://www.google.com'],
    [wb('github|githab|гитхаб'), 'GitHub', 'https://github.com'],
    [wb('gmail|mail|почта'), 'Gmail', 'https://mail.google.com'],
    [wb('whatsapp|vatsap|ватсап'), 'WhatsApp', 'https://web.whatsapp.com'],
    [wb('instagram|insta|инстаграм|инста'), 'Instagram', 'https://www.instagram.com'],
    [wb('netflix|нетфликс'), 'Netflix', 'https://www.netflix.com'],
    [wb('twitch|tvic|твич'), 'Twitch', 'https://www.twitch.tv'],
    [wb('chatgpt|chat gpt|чат гпт|чатгпт'), 'ChatGPT', 'https://chatgpt.com'],
    [wb('twitter|x\\.com|твиттер'), 'X', 'https://x.com'],
    [wb('reddit|реддит'), 'Reddit', 'https://www.reddit.com'],
    [wb('wikipedia|wiki|vikipediya|vikipedi|википеди[яию]?|вики'), 'Wikipedia', 'https://www.wikipedia.org'],
    [wb('linkedin|линкедин'), 'LinkedIn', 'https://www.linkedin.com'],
    [wb('telegram web|teleqram web'), 'Telegram Web', 'https://web.telegram.org'],
    [wb('tiktok|тикток'), 'TikTok', 'https://www.tiktok.com'],
  ];

  const BUILTIN_APP_ALIASES = [
    [wb('chrome|xrom|browser|brauzer|tarayici|хром|браузер'), 'chrome', 'Chrome'],
    [wb('vs ?code|vskod|visual studio code|визуал студио|вс код'), 'vscode', 'VS Code'],
    [wb('terminal|cmd|powershell|konsol|терминал|консоль'), 'terminal', 'Terminal'],
    [wb('spotify|spoti|спотифай|споти'), 'spotify', 'Spotify'],
    [wb('discord|diskord|дискорд'), 'discord', 'Discord'],
    [wb('calculator|kalkulyator|hesap makinesi|калькулятор'), 'calculator', 'Calculator'],
    [wb('notepad|notes|qeydler|not defteri|блокнот|заметки'), 'notes', 'Notes'],
    [wb('files|explorer|fayllar|dosyalar|проводник|файлы'), 'files', 'Files'],
  ];

  const KEY_SHORTCUTS = [
    [/(screenshot|screen shot|ekran sekli|ekran goruntusu|skrin|скриншот|снимок экрана)/, 'win+shift+s', 'Taking screenshot'],
    [/(task manager|tapshiriq meneceri|gorev yoneticisi|диспетчер задач)/, 'ctrl+shift+esc', 'Opened Task Manager'],
    [/(show desktop|minimize all|is masasi|masaustu|hamisini kicilt|рабочий стол|сверни все)/, 'win+d', 'Showing desktop'],
    [/(quick settings|action center|suretli ayarlar|hizli ayarlar|быстрые настройки)/, 'win+a', 'Opened Quick Settings'],
    [/(notifications|bildirisler|bildirimler|уведомления)/, 'win+n', 'Opened Notifications'],
    [/(clipboard history|kopya tarixcesi|pano gecmisi|история буфера)/, 'win+v', 'Opened Clipboard History'],
    [/(emoji|emoci|эмодзи)/, 'win+.', 'Opened Emoji Picker'],
    [/(maximize|boyut|tam ekran pencere|разверни окно|максимизир)/, 'win+up', 'Maximized window'],
    [/(minimize|kicilt|kucult|сверни окно|минимизир)/, 'win+down', 'Minimized window'],
    [/(snap left|sola yapisdir|sola yasla|влево окно|прикрепи слева)/, 'win+left', 'Snapped window left'],
    [/(snap right|saga yapisdir|saga yasla|вправо окно|прикрепи справа)/, 'win+right', 'Snapped window right'],
    [/(new desktop|new virtual desktop|yeni masaustu|yeni is masasi|новый рабочий стол)/, 'ctrl+win+d', 'Created new desktop'],
    [/(next desktop|novbeti masaustu|sonraki masaustu|следующий рабочий стол)/, 'ctrl+win+right', 'Switched to next desktop'],
    [/(previous desktop|prev desktop|evvelki masaustu|onceki masaustu|предыдущий рабочий стол)/, 'ctrl+win+left', 'Switched to previous desktop'],
    [/(alt tab|switch window|pencere deyis|pencere degistir|переключи окно|альт таб)/, 'alt+tab', 'Switched window'],
    [/(reopen tab|closed tab|bagli tab|kapali sekme|верни вкладку)/, 'ctrl+shift+t', 'Reopened closed tab'],
    [/(next tab|novbeti tab|sonraki sekme|следующая вкладка)/, 'ctrl+tab', 'Next tab'],
    [/(close tab|tabi bagla|sekmeyi kapat|закрой вкладку)/, 'ctrl+w', 'Closed tab'],
    [/(new tab|yeni tab|yeni sekme|новая вкладка)/, 'ctrl+t', 'Opened new tab'],
    [/(close window|alt f4|pencereni bagla|pencereyi kapat|закрой окно|альт ф4)/, 'alt+f4', 'Closed window'],
    [/(fullscreen|full screen|tam ekran|полный экран|на весь экран)/, 'f11', 'Toggled fullscreen'],
    [/(refresh|reload|yenile|обнови|перезагрузи страниц)/, 'f5', 'Refreshed'],
    [/(zoom in|yaxinlasdir|yakinlastir|приблизь|увеличь масштаб)/, 'ctrl+=', 'Zoomed in'],
    [/(zoom out|uzaqlasdir|uzaklastir|отдали|уменьши масштаб)/, 'ctrl+-', 'Zoomed out'],
    [/(find on page|search page|sehifede axtar|sayfada ara|найти на странице)/, 'ctrl+f', 'Opened Find'],
    [/^(copy|kopyala|скопируй|копировать)$/, 'ctrl+c', 'Copied'],
    [/^(paste|yapisdir|yapistir|вставь|вставить)$/, 'ctrl+v', 'Pasted'],
    [/^(undo|geri al|geri qaytar|отмени|отменить)$/, 'ctrl+z', 'Undone'],
    [/^(redo|ireli al|yeniden et|повтори действие|верни)$/, 'ctrl+y', 'Redone'],
    [/^(save|yadda saxla|kaydet|сохрани|сохранить)$/, 'ctrl+s', 'Saved'],
    [/(select all|hamisini sec|hepsini sec|выдели все|выбрать все)/, 'ctrl+a', 'Selected all'],
    [/(press enter|\benter\b|entere bas|энтер|нажми ввод)/, 'enter', 'Pressed Enter'],
    [/(escape|\besc\b|эскейп)/, 'esc', 'Pressed Escape'],
    [/(backspace|sil|бекспейс)/, 'backspace', 'Pressed Backspace'],
  ];

  // Confirmation / Cancellation detection across AZ, TR, EN, RU
  function detectConfirmation(raw) {
    const f = fold(raw);
    if (/^(yes|yeah|yep|confirm|ok|okay|do it|sure|proceed|beli|he|tesdiq|tesdiqle|et|ele|olsun|evet|onayla|tamam|да|подтверждаю|подтверди|выполни|ок)$/.test(f)) {
      return 'confirm';
    }
    if (/^(no|nope|cancel|stop|abort|nevermind|never mind|xeyr|yox|legv|legv et|dayan|hayir|iptal|vazgec|нет|отмена|отмени|не надо|стоп)$/.test(f)) {
      return 'cancel';
    }
    return null;
  }

  // Strip polite wake words & filler phrases across AZ/TR/EN/RU
  function cleanUtterance(raw) {
    return String(raw || '')
      .trim()
      .replace(/^(?:hey siri|ok google|hey remote|hey pc|salam|merhaba|привет|lütfen|zehmet olmasa|zəhmət olmasa|please|can you|could you|would you|abi|qaqa|dostum)[,\s]+/i, '')
      .replace(/[,\s]+(?:please|lütfen|zehmet olmasa|zəhmət olmasa|пожалуйста)$/i, '')
      .trim();
  }

  // Strip generic open/close/app verbs to isolate target entity name
  function stripEntityVerbs(f) {
    return f
      .replace(/\b(open|launch|start|run|close|kill|quit|exit|stop|switch|focus|mute|unmute|the|app|application|program|window|proqram|proqrami|uygulama|uygulamayi|pencere|pencereni|ac|ach|bagla|kapat|baslat|calistir|sustur|sesini|sesi|un|in|ni|nu|yi|yu|du|di|otkroy|zakroy|zapusti|vklyuchi|vyklyuchi|zaglushi|okno|prilozhenie)\b/g, ' ')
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
    if (/^(?:type|write|dictate|yaz|dikte|напиши|напечатай|введи|beam|ekrana yaz|ekranda goster|send message|отправь сообщение|clipboard|kopyala|panoya)\b/.test(f)) {
      return [cleaned];
    }

    // Split on explicit separators across EN, AZ, TR, RU without breaking "15 dakika sonra" duration phrases
    const parts = cleaned
      .split(/(?:\s*[,;]\s*(?:(?:and then|then|after that|və sonra|ve sonra|sonra|bir d[əe]|h[əe]m d[əe]|потом|затем|а также|and|və|ve|и)\s+)?|\s+(?:and then|then|after that|və sonra|ve sonra|bir d[əe]|h[əe]m d[əe]|потом|затем|а также|and|və|ve|и)\s+|(?<!(?:deqiqe|dəqiqə|dakika|saat|saniye|saniyə|deq|dk|san))\s+sonra\s+)/i)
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
        /^(?:play|search|watch|google|youtube|spotify|axtar|qosh|qos|ara|найди|включи)(?:\s|$)/i.test(fold(cur)) &&
        !/^(?:open|close|set|mute|unmute|turn|switch|lock|sleep|restart|shutdown|volume|brightness|ses|parlaq|ekran|громк|ярк|открой|закрой|выключи|включи|поставь|сделай)/i.test(fold(next)) &&
        /(?:youtube|spotify|google|yutub|ютуб)/i.test(fold(next))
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
    const m = folded.match(/(?:calculate|calc|what is|hesabla|hesapla|сколько будет|посчитай)?\s*(-?\d+(?:\.\d+)?)\s*([+\-*/x×÷])\s*(-?\d+(?:\.\d+)?)\s*\??$/);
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

    const wantsOff = /\b(off|disable|deactivate|turn off|switch off|stop|close|bagla|sondur|kapat|deaktiv)\b|(выключ|отключ|убрать|закрой|останови)/.test(f);
    const wantsOn = /\b(on|enable|activate|turn on|switch on|start|open|ac|ach|aktiv|qosh|qos|yandir)\b|(включ|активир|открой|запусти)/.test(f);
    const toggleState = wantsOff ? 'off' : wantsOn ? 'on' : 'toggle';

    // 0. Contextual Follow-ups ("biraz da artır", "more", "close it", "again")
    if (/^(again|repeat|do it again|do that again|tekrarla|yene ele|yene et|bir daha|повтори|еще раз|сделай еще раз)$/.test(f)) {
      if (context.lastPlan && context.lastPlan.length) {
        return { type: '__repeat__', plan: context.lastPlan };
      }
    }
    if (/^(close it|close that|onu bagla|bunu bagla|onu kapat|kapat onu|закрой это|закрой его|закрой ее)$/.test(f)) {
      if (context.lastTargetApp) {
        return { type: 'window_close', query: context.lastTargetApp };
      }
      return { type: 'keyboard_key', key: 'alt+f4', label: 'Closed window' };
    }
    if (/^(more|higher|louder|up|a bit more|biraz da|biraz artir|biraz da artir|daha cox|artir|qaldir|biraz daha|yukselt|еще|прибавь|больше|выше|громче)$/.test(f)) {
      const delta = extractNumber(f) || 10;
      if (last && last.type && last.type.startsWith('brightness')) {
        return { type: 'brightness_step', delta: Math.abs(delta) };
      }
      if (last && last.type === 'mouse' && last.action === 'scroll') {
        return { type: 'mouse', action: 'scroll', delta: last.delta || -5 };
      }
      return { type: 'volume_step', delta: Math.abs(delta) };
    }
    if (/^(less|lower|quieter|down|a bit less|biraz azalt|biraz da azalt|daha az|azalt|endir|asagi|kis|biraz kis|меньше|ниже|тише|убавь)$/.test(f)) {
      const delta = extractNumber(f) || 10;
      if (last && last.type && last.type.startsWith('brightness')) {
        return { type: 'brightness_step', delta: -Math.abs(delta) };
      }
      return { type: 'volume_step', delta: -Math.abs(delta) };
    }

    // 0.5. Exact User Custom Macro Match (takes priority over generic built-ins like "Discord Mute")
    if (macros.length) {
      const strippedMacro = normKey(f.replace(/\b(run|macro|makro|et|ele|calistir)\b|(запусти|макрос)/g, ' ').trim() || f);
      const exactMacro = macros.find((m) => m && m.label && normKey(m.label) === strippedMacro);
      if (exactMacro) {
        return { type: 'macro_run', label: exactMacro.label, value: exactMacro.value };
      }
    }

    // 1. Greeting, Help, Time, Date, Quick Math
    if (/^(hello|hi|hey|salam|merhaba|selam|привет|здравствуй)\b/.test(f) && f.split(' ').length <= 3) {
      return { type: 'local_answer', kind: 'greeting' };
    }
    if (/(what can you do|help me|commands|ne ede bilirsen|neler ede bilirsen|komek|yardim|ne yapabilirsin|что ты умеешь|помощь|команды)/.test(f)) {
      return { type: 'local_answer', kind: 'help' };
    }
    if (/(what time is it|current time|saat necedir|saat nece|saat kac|который час|сколько времени)/.test(f)) {
      return { type: 'local_answer', kind: 'time' };
    }
    if (/(what date|today'?s date|bugun ayin necesidir|bu gun hansi gundur|bugun gunlerden|какое сегодня число|какая дата)/.test(f)) {
      return { type: 'local_answer', kind: 'date' };
    }
    const mathRes = tryEvaluateMath(f);
    if (mathRes) {
      return { type: 'local_answer', kind: 'math', text: mathRes };
    }

    // 2. Beam Message to PC Screen (explicit prefix)
    const beamMatch = raw.match(/^(?:beam(?:\s+message)?|send\s+message|show\s+message|ekrana\s+yaz(?:\s+ki)?|ekranda\s+g[oö]st[eə]r|ekrana\s+mesaj|покажи\s+сообщение|отправь\s+сообщение)\s+(.+)$/i);
    if (beamMatch && beamMatch[1].trim()) {
      return { type: 'toast_beam', message: beamMatch[1].trim() };
    }

    // 3. Clipboard Read / Write
    if (/(read clipboard|what'?s in clipboard|get clipboard|pc clipboard|kopyalanani oxu|kopyada ne var|panoyu oku|прочитай буфер|что в буфере)/.test(f)) {
      return { type: 'clipboard_read' };
    }
    const clipWriteMatch = raw.match(/^(?:copy\s+to\s+(?:pc\s+)?clipboard|send\s+to\s+clipboard|clipboard(?:\s*-?a)?\s+yaz|panoya\s+kopyala|скопируй\s+в\s+буфер)\s+(.+)$/i);
    if (clipWriteMatch && clipWriteMatch[1].trim()) {
      return { type: 'clipboard_write', text: clipWriteMatch[1].trim() };
    }

    // 4. Dictate / Type text on PC
    const typeMatch = raw.match(/^(?:type|write|dictate|yaz|klaviaturada\s+yaz|dikte\s+et|напиши|напечатай|введи)\s+(.+)$/i);
    if (typeMatch && typeMatch[1].trim() && !/^(ekrana|clipboard)/i.test(fold(typeMatch[1]))) {
      let text = typeMatch[1].trim();
      let pressEnter = false;
      if (/\s+(?:and\s+(?:press\s+)?enter|v[əe]\s+enter(?:\s+bas)?|и\s+(?:нажми\s+)?энтер)$/i.test(text)) {
        pressEnter = true;
        text = text.replace(/\s+(?:and\s+(?:press\s+)?enter|v[əe]\s+enter(?:\s+bas)?|и\s+(?:нажми\s+)?энтер)$/i, '').trim();
      }
      return { type: 'keyboard_type', text, press_enter: pressEnter };
    }

    // 5. Wake-on-LAN
    if (/(wake pc|wake computer|wake on lan|wol|komputeri oyat|pcni oyat|pc yi ac|bilgisayari uyandir|разбуди пк|разбуди компьютер)/.test(f)) {
      return { type: 'wol_wake' };
    }

    // 6. Stream Deck & Mobile Tab Navigation
    if (/(stream ?deck|strim ?dek|стрим ?дек)/.test(f)) {
      return { type: 'open_deck' };
    }
    if (/(touchpad|pad tab|pad bolme|тачпад)/.test(f) && /(open|go|switch|show|kec|ac|git|открой|перейди)/.test(f)) {
      return { type: 'switch_tab', tab: 'pad' };
    }

    // 7. Live Screen / Webcam Capture
    if (/(webcam|camera|kamera|vebkam|вебкам|камер)/.test(f) && /(show|open|snap|photo|take|goster|cek|ac|cek|покажи|сними|открой|фото)/.test(f)) {
      return { type: 'webcam_capture' };
    }
    if (/(show screen|view screen|live screen|my screen|ekrani goster|ekrana bax|ekrani gor|покажи экран|смотреть экран)/.test(f)) {
      return { type: 'screen_capture' };
    }

    // 8. Air Laser & Screen Drawing
    if (/(air laser|\blaser\b|lazer|лазер)/.test(f)) {
      return { type: 'laser_toggle', active: !wantsOff };
    }
    if (/(clear draw|clear canvas|clear screen draw|cizimi sil|sekli sil|cizimi temizle|очисти рисунок|сотри рисунок)/.test(f)) {
      return { type: 'draw_clear' };
    }

    // 9. Multi-Monitor Switching
    if (/(monitor|display|ekran|монитор)/.test(f) && /(next|switch|change|novbeti|diger|kec|deyis|degistir|следующий|переключи|\d|birinci|ikinci|ucuncu|первый|второй|третий)/.test(f) && !/(settings|ayar|настройк|brightness|parlaq|яркост|curtain|blackout|qaralt|lock|kilid)/.test(f)) {
      const num = extractNumber(f);
      if (num !== null && num >= 1 && num <= 8) {
        return { type: 'monitor_set', index: num };
      }
      return { type: 'monitor_next' };
    }

    // 10. Windows / OS System Controls
    if (/(low battery|battery saver|power saver|energy saver|low power|batareya qenaet|enerji qenaet|pil tasarruf|guc tasarruf|экономия заряда|энергосбережен)/.test(f)) {
      return { type: 'system_action', action: 'battery_saver', state: wantsOff ? 'off' : 'on' };
    }
    if (/(high performance|yuksek performans|yuksek mehsuldarliq|высок(?:ая|ую)\s+производительност)/.test(f)) {
      return { type: 'system_action', action: 'high_performance', state: 'on' };
    }
    if (/(balanced mode|balanced power|balansli rejim|dengeli mod|сбалансирован)/.test(f)) {
      return { type: 'system_action', action: 'balanced', state: 'on' };
    }
    if (/(dark mode|dark theme|qaranliq rejim|qaranliq tema|gece rejimi|karanlik mod|koyu tema|темн(?:ая|ую|ый)\s+тем|темн(?:ый|ую)\s+режим)/.test(f)) {
      return { type: 'system_action', action: 'dark_mode', state: wantsOff ? 'off' : 'on' };
    }
    if (/(light mode|light theme|isiqli rejim|aciq tema|aydinlik mod|acik tema|светл(?:ая|ую|ый)\s+тем|светл(?:ый|ую)\s+режим)/.test(f)) {
      return { type: 'system_action', action: 'dark_mode', state: 'off' };
    }
    if (/(night light|gece isigi|gece isiq|ночной свет)/.test(f)) {
      return { type: 'system_action', action: 'night_light', state: 'open' };
    }
    if (/(do not disturb|focus assist|narahat etme|rahatsiz etme|не беспокоить)/.test(f)) {
      return { type: 'system_action', action: 'do_not_disturb', state: 'open' };
    }
    if (/(airplane mode|ucus rejimi|ucak modu|режим полета|авиарежим)/.test(f)) {
      return { type: 'system_action', action: 'airplane_mode', state: 'open' };
    }
    if (/(wi-?fi|vayfay|вайфай)/.test(f)) {
      if (/(settings|ayar|parametr|настройк)/.test(f)) {
        return { type: 'system_action', action: 'settings_wifi', state: 'open' };
      }
      return { type: 'system_action', action: 'wifi', state: toggleState };
    }
    if (/(bluetooth|blutuz|блютуз)/.test(f)) {
      if (/(settings|ayar|parametr|настройк)/.test(f)) {
        return { type: 'system_action', action: 'settings_bluetooth', state: 'open' };
      }
      return { type: 'system_action', action: 'bluetooth', state: toggleState };
    }
    if (/(empty recycle bin|empty trash|clear recycle bin|zibil qutusunu bosalt|cop kutusunu bosalt|очистить корзину|очисти корзину)/.test(f)) {
      return { type: 'system_action', action: 'empty_recycle_bin', state: 'open' };
    }
    if (/(open recycle bin|recycle bin|trash|zibil qutusu|cop kutusu|корзин)/.test(f)) {
      return { type: 'system_action', action: 'open_recycle_bin', state: 'open' };
    }
    if (/(downloads folder|open downloads|yuklemeler|indirilenler|загрузки)/.test(f)) {
      return { type: 'system_action', action: 'open_downloads', state: 'open' };
    }
    if (/(documents folder|open documents|senedler|belgeler|документы)/.test(f)) {
      return { type: 'system_action', action: 'open_documents', state: 'open' };
    }
    if (/(desktop folder|open desktop folder|masaustu qovluq|папка рабочий стол)/.test(f)) {
      return { type: 'system_action', action: 'open_desktop', state: 'open' };
    }
    if (/(control panel|idareetme paneli|denetim masasi|панель управления)/.test(f)) {
      return { type: 'system_action', action: 'open_control_panel', state: 'open' };
    }
    if (/(windows update|sistem yenileme|windows guncelleme|обновление windows)/.test(f)) {
      return { type: 'system_action', action: 'settings_update', state: 'open' };
    }
    if (/(hibernate|hibernasiya|hazirda beklet|гибернация)/.test(f)) {
      return { type: 'system_action', action: 'hibernate', state: 'on' };
    }
    if (/(battery settings|power settings|batareya ayar|guc ayar|настройки питания)/.test(f)) {
      return { type: 'system_action', action: 'settings_battery', state: 'open' };
    }
    if (/(display settings|ekran ayar|настройки экрана)/.test(f)) {
      return { type: 'system_action', action: 'settings_display', state: 'open' };
    }
    if (/(sound settings|audio settings|ses ayar|настройки звука)/.test(f)) {
      return { type: 'system_action', action: 'settings_sound', state: 'open' };
    }
    if (/(open settings|windows settings|\bsettings\b|ayarlar|parametrler|настройки)/.test(f) && !/(quick|suretli|hizli|быстрые)/.test(f)) {
      return { type: 'system_action', action: 'settings', state: 'open' };
    }

    // 11. Audio Output Devices (specific device by name OR next device OR list)
    if (/(list audio|audio devices|ses cihazlari|аудио устройства)/.test(f)) {
      return { type: 'audio_list' };
    }
    if (/(switch audio|switch output|change audio|audio output|ses cixisi|sesi deyis|ses degistir|переключи звук|смени звук)/.test(f)) {
      const devHint = f.match(/(?:to|на)\s+(.+)$/);
      if (devHint && devHint[1].trim().length >= 2) {
        return { type: 'audio_switch_device', query: devHint[1].trim() };
      }
      return { type: 'audio_switch_next' };
    }
    if (/(headphones|headset|earbuds|airpods|qulaqliq|qulaqliga|kulaklik|kulakliga|наушник)/.test(f) && /(switch|use|kec|gec|bagla|переключи|на)/.test(f)) {
      return { type: 'audio_switch_device', query: 'headphone' };
    }
    if (/(speakers|speaker|dinamik|dinamike|hoparlor|колонк|динамик)/.test(f) && /(switch|use|kec|gec|переключи|на)/.test(f)) {
      return { type: 'audio_switch_device', query: 'speaker' };
    }

    // 12. System Status & Now Playing
    if (/(what'?s playing|now playing|current song|which song|ne oxuyur|hansi mahni|ne caliyor|hangi sarki|что играет|какая песня)/.test(f)) {
      return { type: 'now_playing' };
    }
    if (/(system status|pc status|battery level|cpu temp|gpu temp|temperature|\bstatus\b|sistem statusu|veziyyet|batareya nece|temperatur|istilik|sistem durumu|pil durumu|статус|состояние|заряд|батарея|температур)/.test(f)) {
      return { type: 'system_status' };
    }

    // 13. Cancel Power Timer
    if (/(cancel timer|stop timer|abort shutdown|taymeri legv|taymeri dayandir|zamanlayiciyi iptal|отмени таймер|останови таймер)/.test(f)) {
      return { type: 'cancel_timer' };
    }

    // 14. Scheduled Power Timer
    const hasDelay = /(\bin\s+\d|\bin\s+one|\bin\s+half|\bin\s+an\s+hour|minute|min\b|hour|second|deqiqe|deq|saat|saniye|dakika|sonra|yarim|через|минут|час|секунд)/.test(f);
    if (hasDelay && /(shutdown|shut down|turn off|power off|restart|reboot|sleep|sondur|bagla|yeniden baslat|yuxu|kapat|uyku|выключ|перезагруз|сон|усыпи)/.test(f)) {
      const secs = extractDurationSeconds(f);
      if (secs && secs >= 5) {
        let act = 'shutdown';
        if (/(restart|reboot|yeniden baslat|перезагруз)/.test(f)) act = 'restart';
        else if (/(sleep|yuxu|uyku|сон|усыпи)/.test(f)) act = 'sleep';
        return { type: 'power_timer', action: act, seconds: secs };
      }
    }

    // 15. Pomodoro / Focus Timer
    if (/(pomodoro|focus timer|deep work|fokus taymer|odaklan|fasile|mola|\bbreak\b|помодоро|фокус)/.test(f)) {
      if (/(stop|cancel|dayandir|legv|durdur|iptal|стоп|отмен)/.test(f)) {
        return { type: 'pomodoro_stop' };
      }
      const isBreak = /(break|fasile|mola|перерыв)/.test(f);
      const mins = extractNumber(f) || (isBreak ? 5 : 25);
      return { type: 'pomodoro_start', minutes: Math.max(1, Math.min(180, mins)), label: isBreak ? 'BREAK' : 'FOCUS' };
    }

    // 16. Quick Scenes (Cinema, Sleep 30m, Boss Key)
    if (/(cinema mode|movie mode|kino rejimi|film rejimi|sinema modu|режим кино|кино)/.test(f)) {
      return { type: 'scene', scene: 'cinema' };
    }
    if (/(sleep scene|good ?night|gecen xeyre|geceniz xeyre|iyi geceler|спокойной ночи)/.test(f)) {
      return { type: 'scene', scene: 'sleep' };
    }
    if (/(boss key|panic mode|hide everything|panika|hamisini gizlet|her seyi gizle|скрыть все|паника|босс)/.test(f)) {
      return { type: 'scene', scene: 'panic' };
    }

    // 17. Screen Curtain / Blackout
    if (/(blackout|black out|screen curtain|turn off screen|ekrani qaralt|ekrani sondur|ekrani karart|ekrani kapat|выключи экран|погаси экран|затемни экран)/.test(f)) {
      return { type: 'blackout', active: true };
    }
    if (/(wake screen|turn on screen|unblackout|ekrani ac|ekrani yandir|ekrani uyandir|включи экран|разбуди экран)/.test(f)) {
      return { type: 'blackout', active: false };
    }

    // 18. Brightness
    if (/(brightness|parlaqliq|parlaqlig|parlaklik|parlaklig|isiq|isig|яркост)/.test(f)) {
      const num = extractNumber(f);
      if (/(max|full|maksimum|en cox|en yuksek|максимум)/.test(f)) return { type: 'brightness_set', level: 100 };
      if (/(min|minimum|en az|en asagi|минимум)/.test(f)) return { type: 'brightness_set', level: 10 };
      if (/(half|yari|yarim|половина)/.test(f)) return { type: 'brightness_set', level: 50 };
      if (/(up|higher|brighter|increase|artir|qaldir|yukselt|ac|больше|выше|ярче|прибавь)/.test(f)) {
        return num !== null && /(by|qeder|на)/.test(f)
          ? { type: 'brightness_step', delta: Math.min(50, Math.max(5, num)) }
          : num !== null
            ? { type: 'brightness_set', level: Math.max(5, Math.min(100, num)) }
            : { type: 'brightness_step', delta: 15 };
      }
      if (/(down|lower|dim|decrease|azalt|endir|kis|dusur|tutqun|меньше|ниже|темнее|убавь)/.test(f)) {
        return num !== null && /(by|qeder|на)/.test(f)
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
    if (/(\block\b|lock pc|lock screen|lock computer|kilidle|ekrani kilidle|komputeri kilidle|kilitle|ekrani kilitle|заблокир|блокировка)/.test(f)) {
      return { type: 'power', action: 'lock' };
    }
    if (/(put pc to sleep|sleep pc|sleep computer|\bsleep\b|yuxuya ver|yuxu rejimi|uyku modu|uyut|спящий режим|усыпи)/.test(f)) {
      return { type: 'power', action: 'sleep' };
    }
    if (/(restart|reboot|yeniden baslat|restart ver|perezaqruz|перезагруз)/.test(f)) {
      return { type: 'power', action: 'restart' };
    }
    if (/(shutdown|shut down|turn off pc|turn off computer|power off|komputeri sondur|pcni sondur|komputeri bagla|bilgisayari kapat|выключи компьютер|выключи пк)/.test(f)) {
      return { type: 'power', action: 'shutdown' };
    }

    // 20. Per-App Audio Mixer ("Mute Discord", "Spotify volume 30", "Discordun sesini bagla", "Заглуши Хром")
    const mixerAppMatch =
      f.match(/^(?:mute|unmute|sustur|заглуши)\s+([a-z0-9а-я .+-]{2,24})$/) ||
      f.match(/^(?:set\s+)?([a-z0-9а-я .+-]{2,24}?)\s+(?:volume|vol|sound|sesini|sesi|громкость)\s*(?:to|at|на)?\s*(\d{1,3}|mute|unmute|bagla|kapat|ac|off|on)?$/) ||
      f.match(/^([a-z0-9а-я .+-]{2,24}?)(?:'?un|'?in|'?nin|'?nun)\s+(?:sesini|sesi)\s+(?:(\d{1,3})|bagla|sondur|kapat|ac|sustur)/);
    if (mixerAppMatch) {
      const candidateRaw = (mixerAppMatch[1] || '').trim();
      const genericWords = /^(master|system|pc|computer|all|my|the|volume|sound|ses|səs|komputer|bilgisayar|звук|компьютер|система)$/;
      if (candidateRaw && !genericWords.test(candidateRaw)) {
        const cleanedTarget = candidateRaw.replace(/(?:'?un|'?in|'?nin|'?nun|u|i)$/i, '');
        const isKnownApp =
          BUILTIN_APP_ALIASES.some(([re]) => re.test(candidateRaw)) ||
          Boolean(bestFuzzyMatch(cleanedTarget, installedApps, (a) => a.name, 0.7)) ||
          Boolean(bestFuzzyMatch(cleanedTarget, openWindows, (w) => w.title, 0.7));
        if (isKnownApp || /(discord|spotify|chrome|firefox|edge|brave|vlc|zoom|teams|telegram|obs|steam|game|youtube|opera|valorant|cs2)/.test(candidateRaw)) {
          const num = extractNumber(f);
          if (/\b(unmute)\b|(sesini ac|sesi ac|разглуши|включи звук)/.test(f)) {
            return { type: 'mixer_unmute', app: cleanedTarget };
          }
          if (/\b(mute|sustur|bagla|sondur|kapat|off)\b|(заглуши)/.test(f) && num === null) {
            return { type: 'mixer_mute', app: cleanedTarget };
          }
          if (num !== null) {
            return { type: 'mixer_set', app: cleanedTarget, volume: Math.max(0, Math.min(100, num)) };
          }
        }
      }
    }

    // 21. Master Volume
    if (/(\bmute\b|sesi bagla|sesi kes|sesi sondur|sessiz|sesi kapat|sustur|без звука|выключи звук|убери звук)/.test(f) && !/(unmute|sesi ac|включи звук)/.test(f)) {
      return { type: 'volume_mute' };
    }
    if (/(unmute|sesi ac|sesi qaytar|sesi yandir|включи звук|верни звук)/.test(f)) {
      return { type: 'volume_unmute' };
    }
    if (/(volume|vol\b|sound|\bses\b|sesi|sesin|громкост|звук|громче|тише|louder|quieter|turn up|turn down)/.test(f)) {
      const num = extractNumber(f);
      if (/(max|full|maksimum|en cox|en yuksek|максимум)/.test(f)) return { type: 'volume_set', value: 100 };
      if (/(half|yari|yarim|половина|половину)/.test(f)) return { type: 'volume_set', value: 50 };
      if (/(up|louder|increase|turn up|higher|artir|qaldir|yukselt|ac|громче|прибавь|больше|выше)/.test(f)) {
        if (num !== null) {
          return /(by|qeder|daha|на)/.test(f)
            ? { type: 'volume_step', delta: Math.min(50, Math.max(1, num)) }
            : { type: 'volume_set', value: Math.max(0, Math.min(100, num)) };
        }
        return { type: 'volume_step', delta: 10 };
      }
      if (/(down|quieter|lower|decrease|turn down|azalt|endir|kis|asagi|тише|убавь|меньше|ниже)/.test(f)) {
        if (num !== null) {
          return /(by|qeder|daha|на)/.test(f)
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
    if (/(next slide|novbeti slayd|sonraki slayt|следующий слайд)/.test(f)) {
      return { type: 'present', action: 'next' };
    }
    if (/(previous slide|prev slide|evvelki slayd|onceki slayt|предыдущий слайд)/.test(f)) {
      return { type: 'present', action: 'prev' };
    }
    if (/(start presentation|start slideshow|teqdimati baslat|sunumu baslat|начать презентацию)/.test(f)) {
      return { type: 'present', action: 'start' };
    }
    if (/(exit presentation|stop presentation|teqdimati bagla|sunumu kapat|закрыть презентацию)/.test(f)) {
      return { type: 'present', action: 'exit' };
    }

    // 23. Media Playback
    if (/^(play|pause|resume|play pause|stop music|pause music|play music|pause video|play video|resume music|pauza|dayandir|davam et|durdur|oynat|mahnini dayandir|musiqini dayandir|музыку на паузу|пауза|стоп|воспроизвести|продолжить|поставь на паузу|останови музыку|включи музыку)$/.test(f)) {
      return { type: 'media', action: 'play_pause' };
    }
    if (/(next track|next song|skip song|skip track|\bskip\b|\bnext\b|novbeti mahni|sonraki sarki|kec|открой следующий|следующий трек|следующая песня|дальше|скип)/.test(f) && !/(slide|slayd|slayt|слайд|tab|desktop|monitor)/.test(f)) {
      return { type: 'media', action: 'next' };
    }
    if (/(previous track|previous song|prev track|evvelki mahni|onceki sarki|geri qayit|предыдущий трек|предыдущая песня|назад)/.test(f) && !/(slide|slayd|slayt|слайд|tab|desktop|monitor)/.test(f)) {
      return { type: 'media', action: 'prev' };
    }

    // 24. Keyboard Shortcuts
    for (const [re, key, label] of KEY_SHORTCUTS) {
      if (re.test(f)) {
        return { type: 'keyboard_key', key, label };
      }
    }

    // 25. Mouse & Scroll
    if (/(scroll down|asagi surusdur|asagi kaydir|asagi en|прокрути вниз|листай вниз)/.test(f)) {
      const fast = /(fast|lot|more|cox|cok|сильно)/.test(f);
      return { type: 'mouse', action: 'scroll', delta: fast ? -12 : -5 };
    }
    if (/(scroll up|yuxari surusdur|yukari kaydir|yuxari qalx|прокрути вверх|листай вверх)/.test(f)) {
      const fast = /(fast|lot|more|cox|cok|сильно)/.test(f);
      return { type: 'mouse', action: 'scroll', delta: fast ? 12 : 5 };
    }
    if (/(double click|iki defe klik|cift tikla|двойной клик)/.test(f)) {
      return { type: 'mouse', action: 'double_click', button: 'left' };
    }
    if (/(right click|sag klik|sag tikla|правый клик|правой кнопкой)/.test(f)) {
      return { type: 'mouse', action: 'click', button: 'right' };
    }
    if (/^(click|left click|klik|tikla|клик|нажми)$/.test(f)) {
      return { type: 'mouse', action: 'click', button: 'left' };
    }

    // 26. Window Management (List / Close / Focus)
    if (/(list windows|open windows|aciq pencereler|acik pencereler|открытые окна|список окон)/.test(f)) {
      return { type: 'window_list' };
    }
    const closeMatch =
      f.match(/^(?:close|kill|quit|bagla|kapat|закрой)\s+(.+)$/) ||
      f.match(/^(.+?)\s+(?:bagla|kapat|close)$/);
    if (closeMatch && !/(pc|computer|komputer|bilgisayar|tab|window|pencere|ekran|ses|wifi|bluetooth)/.test(f)) {
      const target = stripEntityVerbs(closeMatch[1]).replace(/(?:'?u|'?i|'?nu|'?ni|'?yi|'?yu)$/i, '').trim();
      if (target.length >= 2) {
        return { type: 'window_close', query: target };
      }
    }
    const focusMatch =
      f.match(/^(?:switch to|focus|go to|kec|gec|переключись на|фокус на)\s+(.+)$/) ||
      f.match(/^(.+?)\s+(?:kec|gec)$/);
    if (focusMatch && !/(tab|desktop|monitor|audio|ses|headphone|speaker|qulaqliq|dinamik)/.test(f)) {
      const target = stripEntityVerbs(focusMatch[1]).replace(/(?:'?a|'?e|'?ya|'?ye)$/i, '').trim();
      if (target.length >= 2) {
        return { type: 'window_focus', query: target };
      }
    }

    // 27. YouTube / Spotify / Wikipedia / Google Search
    if (/(youtube|yutub|ютуб)/.test(f)) {
      const q = raw
        .replace(/youtube-?(?:da|de)?|yutub-?(?:da|de)?|ютуб[еа]?/gi, ' ')
        .replace(/(?:^|\s)(?:open|play|search|for|on|in|watch|ac|aç|qosh|qoş|axtar|izle|izlə|oynat|cal|çal|открой|запусти|найди|включи|посмотри|на|в)(?=\s|$)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return q ? { type: 'search_youtube', query: q } : { type: 'open_url', url: 'https://www.youtube.com', name: 'YouTube' };
    }
    if (/(spotify|spoti|спотифай|споти)/.test(f)) {
      const q = raw
        .replace(/spotify-?(?:da|de)?|spoti-?(?:da|de)?|спотифай[е]?/gi, ' ')
        .replace(/(?:^|\s)(?:open|play|search|for|on|in|ac|aç|qosh|qoş|axtar|cal|çal|открой|запусти|найди|включи|на|в)(?=\s|$)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return q ? { type: 'search_spotify', query: q } : { type: 'open_app', app_id: 'spotify', name: 'Spotify' };
    }
    if (/(wikipedia|wiki|vikipediya|vikipedi|википеди)/.test(f)) {
      const q = raw
        .replace(/wikipedia|wiki|vikipediya|vikipedi|википеди[яию]/gi, ' ')
        .replace(/(?:^|\s)(?:open|search|for|on|in|axtar|ara|ac|aç|открой|найди|на|в)(?=\s|$)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return q ? { type: 'search_wiki', query: q } : { type: 'open_url', url: 'https://www.wikipedia.org', name: 'Wikipedia' };
    }
    const googleMatch =
      raw.match(/^(?:search(?:\s+google)?(?:\s+for)?|google|axtar|google-?da\s+axtar|ara|google'?da\s+ara|найди|поищи|гугл|загугли)\s+(.+)$/i) ||
      raw.match(/^(.+?)\s+(?:axtar|google-?da\s+axtar|ara)$/i);
    if (googleMatch && googleMatch[1].trim() && !/^(open|ac|aç)$/i.test(googleMatch[1].trim())) {
      return { type: 'search_google', query: googleMatch[1].trim() };
    }

    // 28. Direct URL
    const urlMatch = raw.match(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|org|net|io|app|dev|tv|ai|az|tr|ru|edu|gov)(?:\/\S*)?)\b/i);
    if (urlMatch) {
      return { type: 'open_url', url: urlMatch[1], name: urlMatch[1] };
    }

    // 29. User Custom Macros (fuzzy match by label!)
    if (macros.length) {
      const macroHit = bestFuzzyMatch(f.replace(/\b(run|macro|makro|et|ele|calistir|запусти|макрос)\b/g, '').trim() || f, macros, (m) => m.label, 0.78);
      if (macroHit) {
        return { type: 'macro_run', label: macroHit.item.label, value: macroHit.item.value };
      }
    }

    // 30. Built-in Apps, Popular Sites, and Fuzzy Installed PC Apps
    const wantsOpen =
      /\b(open|launch|start|run|ac|ach|baslat|calistir)\b/.test(f) ||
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
      'Convert the user natural speech (Azerbaijani, Turkish, English, or Russian) into a STRICT JSON object: {"actions":[...],"reply":"short reply in user language"}.',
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
