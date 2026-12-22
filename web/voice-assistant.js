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

  const SUPPORTED_LANGS = new Set(['tr-TR', 'en-US', 'ru-RU']);

  function detectDefaultVoiceLang() {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved && SUPPORTED_LANGS.has(saved)) return saved;
    } catch {}
    const nav = (navigator.language || '').toLowerCase();
    if (nav.startsWith('tr')) return 'tr-TR';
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
    if (code === 'tr-TR' || code === 'ru-RU') return code;
    return 'en-US';
  }

  const UI_COPY = {
    'tr-TR': {
      title: 'Sesli Asistan',
      idleHint: 'Konuşmak için küreye dokun',
      listening: 'Dinliyorum…',
      thinking: 'Uygulanıyor…',
      placeholder: 'Komut yaz (örn: "sesi 50 yap")…',
      send: 'Gönder',
      noSpeech: 'Tarayıcı ses tanımayı desteklemiyor — aşağıdan yazabilirsin.',
      micDenied: 'Mikrofon izni reddedildi.',
      noHeard: 'Seni duyamadım, tekrar dener misin?',
      pairFirst: 'Önce bir PC eşleştir.',
      ttsOn: 'Sesli yanıt: Açık',
      ttsOff: 'Sesli yanıt: Kapalı',
      chips: [
        'Sesi 50 yap',
        'YouTube\'da müzik aç',
        'Spotify aç',
        'Pil tasarrufunu aç',
        'Ekranı kilitle',
        'Sistem durumu',
      ],
    },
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

  // Normalize Latin diacritics & Turkic chars while keeping Cyrillic, Arabic, CJK intact
  function fold(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/ç/g, 'c')
      .replace(/ğ/g, 'g')
      .replace(/ı/g, 'i')
      .replace(/ö/g, 'o')
      .replace(/ş/g, 's')
      .replace(/ü/g, 'u')
      .replace(/ə/g, 'e')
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
    sifir: 0, zero: 0, bir: 1, one: 1, iki: 2, two: 2, uc: 3, three: 3,
    dort: 4, four: 4, bes: 5, five: 5, alti: 6, six: 6, yedi: 7, seven: 7,
    sekiz: 8, eight: 8, dokuz: 9, nine: 9, on: 10, ten: 10, onbes: 15, fifteen: 15,
    yirmi: 20, twenty: 20, otuz: 30, thirty: 30, kirk: 40, forty: 40,
    elli: 50, fifty: 50, altmis: 60, sixty: 60, yetmis: 70, seventy: 70,
    seksen: 80, eighty: 80, doksan: 90, ninety: 90, yuz: 100, hundred: 100,
    yarim: 50, yari: 50, yariya: 50, half: 50,
  };

  function extractNumber(folded) {
    const m = folded.match(/\b(\d{1,4})\b/);
    if (m) return Number(m[1]);
    // Compound tens + ones in TR/EN (e.g. "yirmi bes", "twenty five")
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
    if (/(yarim saat|half an? hour|полчаса)/.test(folded)) return 1800;
    if (/(bir saat|1 saat|an hour|one hour|через час|один час)/.test(folded) && (num === null || num === 1)) return 3600;
    if (num === null) return null;
    if (/(saat|hour|hr|hrs)\b|час/.test(folded)) return Math.min(86400, Math.max(5, num * 3600));
    if (/(saniye|sn|sec|second|seconds)\b|секунд/.test(folded)) return Math.min(86400, Math.max(5, num));
    if (/(dakika|dk|min|minute|minutes)\b|минут/.test(folded)) return Math.min(86400, Math.max(5, num * 60));
    return Math.min(86400, Math.max(5, num * 60));
  }

  const POPULAR_SITES = [
    [/\b(youtube|yutub)\b/, 'YouTube', 'https://www.youtube.com'],
    [/\b(google|gugil)\b/, 'Google', 'https://www.google.com'],
    [/\b(github)\b/, 'GitHub', 'https://github.com'],
    [/\b(gmail|e-?posta|mail)\b/, 'Gmail', 'https://mail.google.com'],
    [/\b(whatsapp|vatsap)\b/, 'WhatsApp', 'https://web.whatsapp.com'],
    [/\b(instagram|insta)\b/, 'Instagram', 'https://www.instagram.com'],
    [/\b(netflix)\b/, 'Netflix', 'https://www.netflix.com'],
    [/\b(twitch)\b/, 'Twitch', 'https://www.twitch.tv'],
    [/\b(chatgpt|chat gpt)\b/, 'ChatGPT', 'https://chatgpt.com'],
    [/\b(twitter|x\.com)\b/, 'X', 'https://x.com'],
    [/\b(reddit)\b/, 'Reddit', 'https://www.reddit.com'],
    [/\b(wikipedia|vikipedi)\b/, 'Wikipedia', 'https://www.wikipedia.org'],
    [/\b(linkedin)\b/, 'LinkedIn', 'https://www.linkedin.com'],
  ];

  const BUILTIN_APP_ALIASES = [
    [/\b(chrome|krom|tarayici|browser)\b/, 'chrome', 'Chrome'],
    [/\b(vs ?code|visual studio code|kod editoru)\b/, 'vscode', 'VS Code'],
    [/\b(terminal|konsol|komut istemi|cmd|powershell)\b/, 'terminal', 'Terminal'],
    [/\b(spotify|spotifay)\b/, 'spotify', 'Spotify'],
    [/\b(discord|diskord)\b/, 'discord', 'Discord'],
    [/\b(calculator|hesap makinesi|hesapla)\b/, 'calculator', 'Calculator'],
    [/\b(notepad|notes|not defteri|notlar)\b/, 'notes', 'Notes'],
    [/\b(files|explorer|dosyalar|dosya gezgini|dosya yoneticisi)\b/, 'files', 'Files'],
  ];

  const KEY_SHORTCUTS = [
    [/\b(ekran goruntusu|screenshot|ss al)\b/, 'win+shift+s', 'Ekran görüntüsü alınıyor', 'Taking screenshot'],
    [/\b(gorev yoneticisi|task manager)\b/, 'ctrl+shift+esc', 'Görev yöneticisi açıldı', 'Opened Task Manager'],
    [/\b(masaustunu goster|masaustune don|show desktop|minimize all)\b/, 'win+d', 'Masaüstü gösteriliyor', 'Showing desktop'],
    [/\b(hizli ayarlar|quick settings|action center)\b/, 'win+a', 'Hızlı ayarlar açıldı', 'Opened Quick Settings'],
    [/\b(bildirimler|bildirimleri ac|notifications|open notifications)\b/, 'win+n', 'Bildirimler açıldı', 'Opened Notifications'],
    [/\b(pano gecmisi|clipboard history)\b/, 'win+v', 'Pano geçmişi açıldı', 'Opened Clipboard History'],
    [/\b(pencereyi buyut|tam boy|maximize|maximize window)\b/, 'win+up', 'Pencere büyütüldü', 'Maximized window'],
    [/\b(pencereyi kucult|simge durumuna|minimize|minimize window)\b/, 'win+down', 'Pencere küçültüldü', 'Minimized window'],
    [/\b(sola yasla|snap left)\b/, 'win+left', 'Pencere sola yaslandı', 'Snapped window left'],
    [/\b(saga yasla|snap right)\b/, 'win+right', 'Pencere sağa yaslandı', 'Snapped window right'],
    [/\b(yeni masaustu|new desktop|new virtual desktop)\b/, 'ctrl+win+d', 'Yeni masaüstü oluşturuldu', 'Created new desktop'],
    [/\b(sonraki masaustu|next desktop)\b/, 'ctrl+win+right', 'Sonraki masaüstüne geçildi', 'Switched to next desktop'],
    [/\b(onceki masaustu|previous desktop|prev desktop)\b/, 'ctrl+win+left', 'Önceki masaüstüne geçildi', 'Switched to previous desktop'],
    [/\b(pencere degistir|uygulama degistir|alt tab|switch window)\b/, 'alt+tab', 'Pencere değiştirildi', 'Switched window'],
    [/\b(sekmeyi kapat|sekme kapat|close tab)\b/, 'ctrl+w', 'Sekme kapatıldı', 'Closed tab'],
    [/\b(yeni sekme|new tab)\b/, 'ctrl+t', 'Yeni sekme açıldı', 'Opened new tab'],
    [/\b(pencereyi kapat|pencere kapat|close window|alt f4)\b/, 'alt+f4', 'Pencere kapatıldı', 'Closed window'],
    [/\b(tam ekran|fullscreen|full screen)\b/, 'f11', 'Tam ekran değiştirildi', 'Toggled fullscreen'],
    [/\b(sayfayi yenile|yenile|refresh|reload)\b/, 'f5', 'Sayfa yenilendi', 'Refreshed'],
    [/\b(kopyala|copy)\b/, 'ctrl+c', 'Kopyalandı', 'Copied'],
    [/\b(yapistir|paste)\b/, 'ctrl+v', 'Yapıştırıldı', 'Pasted'],
    [/\b(geri al|undo)\b/, 'ctrl+z', 'Geri alındı', 'Undone'],
    [/\b(ileri al|redo)\b/, 'ctrl+y', 'İleri alındı', 'Redone'],
    [/\b(kaydet|save)\b/, 'ctrl+s', 'Kaydedildi', 'Saved'],
    [/\b(hepsini sec|tumunu sec|select all)\b/, 'ctrl+a', 'Tümü seçildi', 'Selected all'],
    [/\b(entera bas|enter bas|press enter|enter)\b/, 'enter', 'Enter basıldı', 'Pressed Enter'],
    [/\b(escape|esc bas|vazgec)\b/, 'esc', 'ESC basıldı', 'Pressed Escape'],
    [/\b(geri sil|backspace)\b/, 'backspace', 'Silindi', 'Pressed Backspace'],
  ];

  function normApp(s) {
    return fold(s).replace(/[^a-z0-9]+/g, '');
  }

  function stripSuffixes(s) {
    return s
      .replace(/['’](i|yi|u|yu|a|e|da|de|ta|te|ni|nu|in|un)\b/g, '')
      .replace(/\b(ac|baslat|calistir|getir|goster|open|launch|start|run|the|app|uygulamasini|uygulamayi|programini|programi)\b/g, ' ')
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
    const isTr = () => uiLocaleOf(lang) === 'tr-TR';
    const msg = (tr, en) => (isTr() ? tr : en);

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

    async function runSystemAction(action, stateVal, trOk, enOk, raw) {
      const st = ctx.getState();
      if (st.mode === 'simulated') {
        return showReply(raw, msg(trOk, enOk), true);
      }
      try {
        const res = await ctx.sendCmd('POST', '/api/system', { action, state: stateVal || 'toggle' });
        if (res && res.ok === false) {
          return showReply(raw, res.detail || msg('Bu işlem Windows\'ta destekleniyor.', 'Action not available on this PC.'), false);
        }
        if (res && res.device_name) {
          return showReply(raw, msg(`Ses çıkışı: ${res.device_name}`, `Audio output: ${res.device_name}`), true);
        }
        return showReply(raw, msg(trOk, enOk), true);
      } catch (err) {
        const errMsg = String(err?.message || '');
        if (/404|Unknown endpoint/i.test(errMsg)) {
          // Graceful fallback if PC is still running an older RemoteIt.exe
          if (action === 'battery_saver' && stateVal !== 'off') {
            await ctx.setBrightness(30).catch(() => {});
            return showReply(raw, msg('Parlaklık %30\'a düşürüldü (tam pil tasarrufu için RemoteIt.exe\'yi güncelle).', 'Dimmed to 30% (update RemoteIt.exe for full Windows Battery Saver).'), true);
          }
          return showReply(raw, msg('Bu Windows komutu için PC\'deki RemoteIt.exe\'yi güncelle.', 'Update RemoteIt.exe on your PC to use this Windows control.'), false);
        }
        return showReply(raw, errMsg || msg('Komut çalıştırılamadı.', 'Command failed.'), false);
      }
    }

    async function matchAndExecute(rawInput, opts = {}) {
      const raw = String(rawInput || '').trim();
      if (!raw) return;
      const f = fold(raw)
        .replace(/^(?:hey siri|ok google|hey remote|lutfen|please|can you|could you|would you|bilgisayarda|pc'?de)\s+/i, '')
        .replace(/\s+(?:lutfen|please)$/i, '')
        .trim();
      const st = ctx.getState();
      if (!st.paired) {
        showReply(raw, getCopy().pairFirst, false);
        return;
      }

      setOrbState('thinking');
      ctx.vibe(10);

      const wantsOff = /\b(kapat|kapali|durdur|devre disi|iptal|off|disable|deactivate|turn off|switch off|aus|ausschalten|desactivar|apagar|eteindre|desactiver)\b|(выключ|отключ|убрать|إيقاف|إلغاء)/.test(f);
      const wantsOn = /\b(ac|acik|etkinlestir|baslat|on|enable|activate|turn on|switch on|ein|einschalten|activar|encender|allumer|activer)\b|(включ|активир|تشغيل|تفعيل)/.test(f);
      const toggleState = wantsOff ? 'off' : wantsOn ? 'on' : 'toggle';

      try {
        // 1. Greeting / Help
        if (/^(merhaba|selam|salam|hey siri|hey remote|hello|hi|hey|hallo|bonjour|hola|привет|здравствуй|مرحبا)\b/.test(f) && f.split(' ').length <= 3) {
          return showReply(raw, msg('Dinliyorum! Ne yapmamı istersin?', 'I\'m listening! What would you like me to do?'), true);
        }
        if (/(ne yapabilirsin|yardim|komutlar|what can you do|help me|hilfe|aide|ayuda|что ты умеешь|помощь)/.test(f)) {
          return showReply(
            raw,
            msg(
              'Ses, müzik, uygulama açma, pil tasarrufu, koyu tema, Wi-Fi, Bluetooth, parlaklık, zamanlayıcı ve Windows kontrolü yapabilirim.',
              'I can control volume, media, apps, battery saver, dark mode, Wi-Fi, Bluetooth, brightness, windows, and power.'
            ),
            true
          );
        }

        // 2. Windows System Controls (Battery Saver, Power Plans, Dark Mode, Wi-Fi, Bluetooth, Settings, Folders, Recycle Bin, Audio Switch, Hibernate)
        if (/(low battery|battery saver|power saver|energy saver|low power|pil tasarruf|guc tasarruf|enerji tasarruf|enerji qenaet|dusuk guc|dusuk pil|batarya tasarruf|energiespar|economie d'energie|ahorro de bateria|экономия заряда|энергосбережен|توفير الطاقة)/.test(f)) {
          const target = wantsOff ? 'off' : 'on';
          return await runSystemAction(
            'battery_saver',
            target,
            target === 'on' ? 'Pil tasarrufu modu açıldı.' : 'Pil tasarrufu modu kapatıldı.',
            target === 'on' ? 'Battery saver mode turned on.' : 'Battery saver mode turned off.',
            raw
          );
        }
        if (/(high performance|yuksek performans|performans modu|hochstleistung|alto rendimiento|высок(?:ая|ую)\s+производительност)/.test(f)) {
          return await runSystemAction('high_performance', 'on', 'Yüksek performans güç planı aktif.', 'Switched to High Performance power plan.', raw);
        }
        if (/(balanced mode|balanced power|dengeli mod|dengeli guc|сбалансирован)/.test(f)) {
          return await runSystemAction('balanced', 'on', 'Dengeli güç planı aktif.', 'Switched to Balanced power plan.', raw);
        }
        if (/(dark mode|dark theme|karanlik mod|qaranliq|koyu tema|koyu mod|gece modu|dunkelmodus|mode sombre|modo oscuro|темн(?:ая|ую|ый)\s+тем|темн(?:ый|ую)\s+режим|الوضع الداكن)/.test(f)) {
          const target = wantsOff ? 'off' : 'on';
          return await runSystemAction(
            'dark_mode',
            target,
            target === 'on' ? 'Windows koyu tema açıldı.' : 'Windows aydınlık tema açıldı.',
            target === 'on' ? 'Windows Dark Mode enabled.' : 'Windows Light Mode enabled.',
            raw
          );
        }
        if (/(light mode|light theme|aydinlik mod|isiqli|acik tema|gunduz modu|hellmodus|mode clair|modo claro|светл(?:ая|ую|ый)\s+тем|светл(?:ый|ую)\s+режим)/.test(f)) {
          return await runSystemAction('dark_mode', 'off', 'Windows aydınlık tema açıldı.', 'Windows Light Mode enabled.', raw);
        }
        if (/(night light|gece isigi|mavi isik|nachtlicht|eclairage nocturne|luz nocturna|ночной свет)/.test(f)) {
          return await runSystemAction('night_light', 'open', 'Gece ışığı ayarları açıldı.', 'Opened Night Light settings.', raw);
        }
        if (/(do not disturb|focus assist|rahatsiz etme|odaklanma yardimi|nicht storen|ne pas deranger|no molestar|не беспокоить)/.test(f)) {
          return await runSystemAction('do_not_disturb', 'open', 'Rahatsız Etme ayarları açıldı.', 'Opened Do Not Disturb settings.', raw);
        }
        if (/(airplane mode|ucak modu|teyyare modu|flugmodus|mode avion|modo avion|режим полета|авиарежим)/.test(f)) {
          return await runSystemAction('airplane_mode', 'open', 'Uçak modu ayarları açıldı.', 'Opened Airplane Mode settings.', raw);
        }
        if (/(wi-?fi|vayfay|вайфай|واي فاي)/.test(f)) {
          if (/(ayar|settings|настройк|einstellung|parametre|ajustes)/.test(f)) {
            return await runSystemAction('settings_wifi', 'open', 'Wi-Fi ayarları açıldı.', 'Opened Wi-Fi settings.', raw);
          }
          return await runSystemAction(
            'wifi',
            toggleState,
            toggleState === 'off' ? 'Wi-Fi kapatıldı.' : toggleState === 'on' ? 'Wi-Fi açıldı.' : 'Wi-Fi ayarları açıldı.',
            toggleState === 'off' ? 'Wi-Fi turned off.' : toggleState === 'on' ? 'Wi-Fi turned on.' : 'Opened Wi-Fi settings.',
            raw
          );
        }
        if (/(bluetooth|blutut|блютуз|بلوتوث)/.test(f)) {
          if (/(ayar|settings|настройк|einstellung|parametre|ajustes)/.test(f)) {
            return await runSystemAction('settings_bluetooth', 'open', 'Bluetooth ayarları açıldı.', 'Opened Bluetooth settings.', raw);
          }
          return await runSystemAction(
            'bluetooth',
            toggleState,
            toggleState === 'off' ? 'Bluetooth kapatıldı.' : toggleState === 'on' ? 'Bluetooth açıldı.' : 'Bluetooth ayarları açıldı.',
            toggleState === 'off' ? 'Bluetooth turned off.' : toggleState === 'on' ? 'Bluetooth turned on.' : 'Opened Bluetooth settings.',
            raw
          );
        }
        if (/(cop kutusunu bosalt|geri donusumu bosalt|empty recycle bin|empty trash|clear recycle bin|papierkorb leeren|vider la corbeille|vaciar papelera|очистить корзину)/.test(f)) {
          return await runSystemAction('empty_recycle_bin', 'open', 'Çöp kutusu boşaltıldı.', 'Recycle Bin emptied.', raw);
        }
        if (/(cop kutusunu ac|geri donusum|open recycle bin|recycle bin|trash|корзин)/.test(f)) {
          return await runSystemAction('open_recycle_bin', 'open', 'Çöp kutusu açıldı.', 'Opened Recycle Bin.', raw);
        }
        if (/(indirilenler|yuklemeler|downloads folder|open downloads|загрузки|telechargement|descargas)/.test(f)) {
          return await runSystemAction('open_downloads', 'open', 'İndirilenler klasörü açıldı.', 'Opened Downloads folder.', raw);
        }
        if (/(belgeler|senedler|documents folder|open documents|документы|dokumente|documentos)/.test(f)) {
          return await runSystemAction('open_documents', 'open', 'Belgeler klasörü açıldı.', 'Opened Documents folder.', raw);
        }
        if (/(denetim masasi|control panel|панель управления|systemsteuerung)/.test(f)) {
          return await runSystemAction('open_control_panel', 'open', 'Denetim Masası açıldı.', 'Opened Control Panel.', raw);
        }
        if (/(windows update|guncelleme|guncellemeleri|обновление windows)/.test(f)) {
          return await runSystemAction('settings_update', 'open', 'Windows Update açıldı.', 'Opened Windows Update.', raw);
        }
        if (/(ses cikisini degistir|kulakliga gec|hoparlore gec|switch audio|switch output|switch to headphones|switch to speakers|change audio|переключи звук|наушники|колонки)/.test(f)) {
          return await runSystemAction('switch_audio_next', 'toggle', 'Ses çıkışı değiştirildi.', 'Switched audio output.', raw);
        }
        if (/(hazirda beklet|hibernate|гибернация|ruhezustand)/.test(f)) {
          return await runSystemAction('hibernate', 'on', 'Bilgisayar hazırda bekletiliyor.', 'Hibernating PC.', raw);
        }
        if (/(pil ayarlari|battery settings|power settings|настройки питания)/.test(f)) {
          return await runSystemAction('settings_battery', 'open', 'Pil ayarları açıldı.', 'Opened Battery & Power settings.', raw);
        }
        if (/(ekran ayarlari|display settings|настройки экрана)/.test(f)) {
          return await runSystemAction('settings_display', 'open', 'Ekran ayarları açıldı.', 'Opened Display settings.', raw);
        }
        if (/(ses ayarlari|sound settings|audio settings|настройки звука)/.test(f)) {
          return await runSystemAction('settings_sound', 'open', 'Ses ayarları açıldı.', 'Opened Sound settings.', raw);
        }
        if (/(ayarlari ac|parametrler|open settings|windows settings|\bsettings\b|einstellungen|parametres|ajustes|настройки|الإعدادات)/.test(f) && !/(quick|hizli)/.test(f)) {
          return await runSystemAction('settings', 'open', 'Windows Ayarları açıldı.', 'Opened Windows Settings.', raw);
        }

        // 3. System status / Now playing
        if (/(ne caliyor|hangi sarki|what'?s playing|now playing|current song|что играет)/.test(f)) {
          const np = st.nowPlaying;
          if (np && np.playing && np.title) {
            const info = np.artist ? `${np.title} — ${np.artist}` : np.title;
            return showReply(raw, msg(`Şu an çalıyor: ${info}`, `Now playing: ${info}`), true);
          }
          return showReply(raw, msg('Şu an çalan medya bulunamadı.', 'Nothing appears to be playing right now.'), true);
        }
        if (/(sistem durumu|bilgisayar durumu|pil durumu|sarj kac|cpu kac|system status|battery level|pc status|\bstatus\b|статус|заряд|батарея)/.test(f)) {
          const parts = [
            `CPU ${st.cpu}%`,
            `RAM ${st.ram}%`,
            msg(`Ses ${st.muted ? 'kapalı' : st.volume + '%'}`, `Volume ${st.muted ? 'muted' : st.volume + '%'}`),
          ];
          if (st.battery !== null && st.battery !== undefined) {
            parts.push(msg(`Pil %${st.battery}`, `Battery ${st.battery}%`));
          }
          return showReply(raw, parts.join(' · '), true);
        }

        // 4. Cancel Power Timer
        if (/(zamanlayiciyi iptal|sayaci iptal|kapatmayi iptal|iptal et.*(kapat|sayac|zaman)|cancel timer|stop timer|abort shutdown|отмени таймер)/.test(f)) {
          await ctx.cancelTimer();
          return showReply(raw, msg('Zamanlayıcı iptal edildi.', 'Power timer cancelled.'), true);
        }

        // 5. Scheduled Power Timer
        const hasDelay = /(sonra|icinde|in \d|in one|in half|in an hour|dakika|deqiqe|dk|saat|saniye|minute|min|hour|second|через|минут|час|секунд|minuten|minutos)/.test(f);
        if (hasDelay && /(kapat|sondur|shutdown|turn off|power off|yeniden baslat|restart|reboot|uyut|uyku|sleep|выключ|перезагруз|сон|herunterfahren|apagar|eteindre)/.test(f)) {
          const secs = extractDurationSeconds(f);
          if (secs && secs >= 5) {
            let act = 'shutdown';
            let trAct = 'kapatılacak';
            let enAct = 'Shutting down';
            if (/(yeniden baslat|restart|reboot|перезагруз|neustart|reiniciar)/.test(f)) { act = 'restart'; trAct = 'yeniden başlatılacak'; enAct = 'Restarting'; }
            else if (/(uyut|uyku|sleep|сон|schlafen|suspender)/.test(f)) { act = 'sleep'; trAct = 'uykuya geçecek'; enAct = 'Sleeping'; }
            await ctx.startTimer(secs, act);
            const mins = Math.round(secs / 60);
            const durTr = secs < 60 ? `${secs} saniye` : mins >= 60 && mins % 60 === 0 ? `${mins / 60} saat` : `${mins} dakika`;
            const durEn = secs < 60 ? `${secs}s` : mins >= 60 && mins % 60 === 0 ? `${mins / 60}h` : `${mins}m`;
            return showReply(raw, msg(`Bilgisayar ${durTr} sonra ${trAct}.`, `${enAct} in ${durEn}.`), true);
          }
        }

        // 6. Pomodoro / Focus timer
        if (/(pomodoro|odaklan|focus timer|deep work|\bmola\b|\bbreak\b|помодоро|фокус)/.test(f)) {
          if (/(durdur|bitir|iptal|stop|cancel|стоп|отмен)/.test(f)) {
            await ctx.run('Focus timer stopped', 'POST', '/api/pomodoro', { action: 'stop' });
            return showReply(raw, msg('Odaklanma sayacı durduruldu.', 'Focus timer stopped.'), true);
          }
          const mins = extractNumber(f) || (/(mola|break|перерыв)/.test(f) ? 5 : 25);
          const label = /(mola|break|перерыв)/.test(f) ? 'BREAK' : 'FOCUS';
          await ctx.run(`${mins}m ${label}`, 'POST', '/api/pomodoro', { action: 'start', minutes: Math.max(1, Math.min(180, mins)), label });
          return showReply(raw, msg(`${mins} dakikalık ${label === 'BREAK' ? 'mola' : 'odaklanma'} başlatıldı.`, `Started ${mins}m ${label.toLowerCase()} timer.`), true);
        }

        // 7. Quick Scenes (Cinema, Sleep 30m, Boss Key)
        if (/(sinema modu|film modu|cinema mode|movie mode|режим кино|кино)/.test(f)) {
          await ctx.runScene('cinema');
          return showReply(raw, msg('Sinema modu aktif.', 'Cinema mode activated.'), true);
        }
        if (/(iyi geceler|gecen xeyre|uyku sahnesi|sleep scene|good ?night|спокойной ночи)/.test(f)) {
          await ctx.runScene('sleep');
          return showReply(raw, msg('İyi geceler! Uyku modu (30 dk) başlatıldı.', 'Good night! Sleep mode (30m) started.'), true);
        }
        if (/(patron geldi|panik|her seyi gizle|boss key|panic mode|hide everything|скрыть все|паника)/.test(f)) {
          await ctx.runScene('panic');
          return showReply(raw, msg('Patron modu! Ses kapatıldı ve pencereler gizlendi.', 'Boss key! Muted and hidden.'), true);
        }

        // 8. Screen Curtain / Blackout
        if (/(ekrani karart|ekrani qaralt|ekrani sondur|ekrani bagla|perdeyi kapat|ekran perdesi|blackout|black out|screen curtain|turn off screen|выключи экран|погаси экран)/.test(f)) {
          await ctx.setBlackout(true);
          return showReply(raw, msg('Ekran karartıldı.', 'Screen curtain enabled.'), true);
        }
        if (/(ekrani uyandir|ekrani oyat|ekrani geri ac|ekrani ac|perdeyi ac|wake screen|turn on screen|unblackout|включи экран)/.test(f)) {
          await ctx.setBlackout(false);
          return showReply(raw, msg('Ekran uyandırıldı.', 'Screen awake.'), true);
        }

        // 9. Brightness
        if (/(parlaklik|parlakligi|parlaqliq|parlaqligi|parlaqligini|isigi|isigini|ekran isigi|brightness|helligkeit|luminosite|brillo|яркост|السطوع)/.test(f)) {
          let level = extractNumber(f);
          if (/(maksimum|max|fulle|full|en yuksek|tam|максимум)/.test(f)) level = 100;
          else if (/(minimum|min|en dusuk|минимум)/.test(f)) level = 10;
          else if (/(artir|yukselt|qaldir|coxalt|ac|up|higher|brighter|increase|больше|выше|ярче|heller|subir)/.test(f) && level === null) level = Math.min(100, (st.brightness || 70) + 15);
          else if (/(azalt|kis|dusur|endir|down|lower|dim|decrease|меньше|ниже|темнее|dunkler|bajar)/.test(f) && level === null) level = Math.max(10, (st.brightness || 70) - 15);
          if (level !== null) {
            level = Math.max(5, Math.min(100, level));
            await ctx.setBrightness(level);
            return showReply(raw, msg(`Parlaklık %${level} yapıldı.`, `Brightness set to ${level}%.`), true);
          }
        }

        // 10. Immediate Power (Lock / Sleep / Restart / Shutdown)
        if (/(kilitle|kilidle|ekrani kilitle|bilgisayari kilitle|\block\b|lock pc|lock screen|lock computer|заблокир|блокировка|sperren|verrouiller|bloquear|قفل)/.test(f)) {
          await ctx.run('Locked PC', 'POST', '/api/power', { action: 'lock' });
          return showReply(raw, msg('Bilgisayar kilitlendi.', 'Computer locked.'), true);
        }
        if (/(bilgisayari uyut|pc uyut|uyku modu|uykuya al|\buyut\b|put pc to sleep|sleep pc|sleep computer|\bsleep\b|спящий режим|усыпи|schlafen|veille|suspender)/.test(f)) {
          await ctx.run('PC Sleep', 'POST', '/api/power', { action: 'sleep' });
          return showReply(raw, msg('Bilgisayar uyku moduna alınıyor.', 'Putting PC to sleep.'), true);
        }
        if (/(yeniden baslat|bilgisayari yeniden|restart|reboot|перезагруз|neustart|redemarrer|reiniciar|إعادة تشغيل)/.test(f)) {
          await ctx.run('Restarting PC', 'POST', '/api/power', { action: 'restart' });
          return showReply(raw, msg('Bilgisayar yeniden başlatılıyor.', 'Restarting computer.'), true);
        }
        if (/(bilgisayari kapat|pc kapat|pc yi kapat|bilgisayari sondur|komputeri sondur|\bsondur\b|shutdown|shut down|turn off pc|turn off computer|power off|выключи компьютер|выключи пк|herunterfahren|eteindre|apagar|إيقاف التشغيل)/.test(f)) {
          await ctx.run('Shutting down PC', 'POST', '/api/power', { action: 'shutdown' });
          return showReply(raw, msg('Bilgisayar kapatılıyor.', 'Shutting down computer.'), true);
        }

        // 11. Volume
        if (/(sessize al|sesi kapat|sesi kes|sesi bagla|sesi sondur|sessiz|susdur|\bmute\b|без звука|выключи звук|stumm|muet|silenciar|silencio|كتم)/.test(f) && !/(unmute|sesi ac|sesi geri ac|включи звук)/.test(f)) {
          if (!st.muted) await ctx.vol('mute');
          return showReply(raw, msg('Ses kapatıldı.', 'Muted.'), true);
        }
        if (/(unmute|sesi geri ac|sesi yandir|sessizden cikar|включи звук)/.test(f) || (st.muted && /^sesi ac$/.test(f))) {
          if (st.muted) await ctx.vol('mute');
          return showReply(raw, msg('Ses açıldı.', 'Unmuted.'), true);
        }
        if (/(ses|sesi|volume|vol|sound|lautstarke|volumen|громкост|звук|громче|тише|lauter|leiser|الصوت)/.test(f) || /(louder|quieter|turn up|turn down|plus fort|moins fort)/.test(f)) {
          const num = extractNumber(f);
          if (/(maksimum|max|fulle|full|son ses|en yuksek|tam|максимум)/.test(f)) {
            await ctx.vol('set', 100);
            return showReply(raw, msg('Ses %100 yapıldı.', 'Volume set to 100%.'), true);
          }
          if (/(yariya|yarim|half|половина)/.test(f)) {
            await ctx.vol('set', 50);
            return showReply(raw, msg('Ses %50 yapıldı.', 'Volume set to 50%.'), true);
          }
          if (num !== null) {
            const clamped = Math.max(0, Math.min(100, num));
            await ctx.vol('set', clamped);
            return showReply(raw, msg(`Ses %${clamped} yapıldı.`, `Volume set to ${clamped}%.`), true);
          }
          if (/(artir|yukselt|qaldir|coxalt|ac|up|louder|increase|turn up|higher|громче|прибавь|больше|lauter|plus fort|subir|ارفع)/.test(f)) {
            await ctx.vol('up');
            return showReply(raw, msg(`Ses artırıldı (%${ctx.getState().volume}).`, `Volume up (${ctx.getState().volume}%).`), true);
          }
          if (/(azalt|kis|dusur|endir|asagi|down|quieter|lower|decrease|turn down|тише|убавь|меньше|leiser|moins fort|bajar|اخفض)/.test(f)) {
            await ctx.vol('down');
            return showReply(raw, msg(`Ses azaltıldı (%${ctx.getState().volume}).`, `Volume down (${ctx.getState().volume}%).`), true);
          }
        }

        // 12. Presentation / Slides
        if (/(sonraki slayt|ileri slayt|next slide|следующий слайд)/.test(f)) {
          await ctx.run('Next slide', 'POST', '/api/present', { action: 'next' });
          return showReply(raw, msg('Sonraki slayta geçildi.', 'Next slide.'), true);
        }
        if (/(onceki slayt|geri slayt|previous slide|prev slide|предыдущий слайд)/.test(f)) {
          await ctx.run('Prev slide', 'POST', '/api/present', { action: 'prev' });
          return showReply(raw, msg('Önceki slayta dönüldü.', 'Previous slide.'), true);
        }
        if (/(sunumu baslat|start presentation|start slideshow|начать презентацию)/.test(f)) {
          await ctx.run('Start presentation', 'POST', '/api/present', { action: 'start' });
          return showReply(raw, msg('Sunum başlatıldı.', 'Presentation started.'), true);
        }
        if (/(sunumu bitir|sunumdan cik|exit presentation|stop presentation|закрыть презентацию)/.test(f)) {
          await ctx.run('Exit presentation', 'POST', '/api/present', { action: 'exit' });
          return showReply(raw, msg('Sunumdan çıkıldı.', 'Exited presentation.'), true);
        }

        // 13. Media Playback
        if (/^(oynat|durdur|duraklat|devam et|devam|dayandir|baslat|play|pause|resume|play pause|stop music|pause music|play music|pause video|play video|resume music|muzigi durdur|muzigi baslat|musiqini dayandir|musiqini baslat|mahniyi dayandir|mahniyi baslat|videoyu durdur|videoyu oynat|sarkiyi durdur|пауза|стоп|воспроизвести|продолжить|поставь на паузу|останови музыку|включи музыку|wiedergabe|musik pausieren|musik abspielen|pausar|pausar musica|reproducir|mettre en pause|lancer la musique|تشغيل|إيقاف)$/.test(f)) {
          await ctx.run('Play / Pause', 'POST', '/api/media', { action: 'play_pause' });
          return showReply(raw, msg('Oynat / Duraklat gönderildi.', 'Toggled play / pause.'), true);
        }
        if (/(sonraki sarki|sonraki parca|sonraki video|siradaki|novbeti|next track|next song|skip song|skip track|\bskip\b|\bnext\b|^\bg?ec$|^atla$|следующий|дальше|nachster|suivant|siguiente|التالي)/.test(f) && !/(slayt|slide|слайд)/.test(f)) {
          await ctx.run('Next track', 'POST', '/api/media', { action: 'next' });
          return showReply(raw, msg('Sonraki parçaya geçildi.', 'Skipped to next track.'), true);
        }
        if (/(onceki sarki|onceki parca|onceki video|evvelki|previous track|previous song|prev track|go back|\bprevious\b|\bprev\b|предыдущий|назад|vorheriger|precedent|anterior|السابق)/.test(f) && !/(slayt|slide|слайд)/.test(f)) {
          await ctx.run('Previous track', 'POST', '/api/media', { action: 'prev' });
          return showReply(raw, msg('Önceki parçaya dönüldü.', 'Went to previous track.'), true);
        }

        // 13. Beam Message to PC Screen
        const beamMatch = raw.match(/^(?:ekrana\s+yaz|ekrana\s+mesaj\s+g[öo]nder|mesaj\s+g[öo]nder|beam(?:\s+message)?|send\s+message)\s+(.+)$/i);
        if (beamMatch && beamMatch[1].trim()) {
          const text = beamMatch[1].trim();
          await ctx.run(`Beamed "${text}"`, 'POST', '/api/toast', { message: text, duration: 5 });
          return showReply(raw, msg(`Ekrana gönderildi: "${text}"`, `Beamed: "${text}"`), true);
        }

        // 14. Type / Dictate text onto PC
        const typeMatch = raw.match(/^(?:bilgisayara\s+yaz|yaz|type|write)\s+(.+)$/i);
        if (typeMatch && typeMatch[1].trim()) {
          let text = typeMatch[1].trim();
          let pressEnter = false;
          if (/\s+(ve\s+enter(?:'?a\s+bas)?|and\s+(?:press\s+)?enter)$/i.test(text)) {
            pressEnter = true;
            text = text.replace(/\s+(ve\s+enter(?:'?a\s+bas)?|and\s+(?:press\s+)?enter)$/i, '').trim();
          }
          await ctx.run('Typed text', 'POST', '/api/keyboard', { text, press_enter: pressEnter });
          return showReply(raw, msg(`Yazıldı: "${text}"`, `Typed: "${text}"`), true);
        }

        // 15. Keyboard Shortcuts
        for (const [re, key, trLabel, enLabel] of KEY_SHORTCUTS) {
          if (re.test(f)) {
            await ctx.run(enLabel, 'POST', '/api/keyboard', { key });
            return showReply(raw, msg(trLabel, enLabel), true);
          }
        }

        // 16. Mouse & Scroll
        if (/(asagi kaydir|scroll down)/.test(f)) {
          await ctx.run('Scroll down', 'POST', '/api/mouse', { action: 'scroll', delta: -5 });
          return showReply(raw, msg('Aşağı kaydırıldı.', 'Scrolled down.'), true);
        }
        if (/(yukari kaydir|scroll up)/.test(f)) {
          await ctx.run('Scroll up', 'POST', '/api/mouse', { action: 'scroll', delta: 5 });
          return showReply(raw, msg('Yukarı kaydırıldı.', 'Scrolled up.'), true);
        }
        if (/(cift tikla|double click)/.test(f)) {
          await ctx.run('Double click', 'POST', '/api/mouse', { action: 'double_click', button: 'left' });
          return showReply(raw, msg('Çift tıklandı.', 'Double clicked.'), true);
        }
        if (/(sag tikla|right click)/.test(f)) {
          await ctx.run('Right click', 'POST', '/api/mouse', { action: 'click', button: 'right' });
          return showReply(raw, msg('Sağ tıklandı.', 'Right clicked.'), true);
        }
        if (/^(tikla|sol tikla|click|left click)$/.test(f)) {
          await ctx.run('Click', 'POST', '/api/mouse', { action: 'click', button: 'left' });
          return showReply(raw, msg('Tıklandı.', 'Clicked.'), true);
        }

        // 17. Close or Focus specific open window (e.g. "Chrome'u kapat", "close Discord", "switch to VS Code")
        const closeWinMatch = f.match(/^(?:close|kapat)\s+(.+)$/) || f.match(/^(.+?)\s+(?:kapat|close)$/);
        if (closeWinMatch && !/(bilgisayar|pc|sekme|tab|pencere|window|ses)/.test(f)) {
          const target = stripSuffixes(closeWinMatch[1]);
          if (target.length >= 2) {
            const wins = st.mode === 'simulated'
              ? [{ hwnd: 1, title: 'Google Chrome' }, { hwnd: 2, title: 'VS Code' }, { hwnd: 3, title: 'Spotify' }]
              : ((await ctx.sendCmd('GET', '/api/windows').catch(() => ({ windows: [] }))).windows || []);
            const hit = wins.find((w) => fold(w.title).includes(target));
            if (hit) {
              await ctx.run(`Closed ${hit.title}`, 'POST', '/api/windows/action', { hwnd: hit.hwnd, action: 'close' });
              return showReply(raw, msg(`${hit.title} kapatıldı.`, `Closed ${hit.title}.`), true);
            }
          }
        }
        const focusWinMatch = f.match(/^(?:switch to|focus|gec|one getir)\s+(.+)$/) || f.match(/^(.+?)\s+(?:gec|one getir)$/);
        if (focusWinMatch) {
          const target = stripSuffixes(focusWinMatch[1]);
          if (target.length >= 2) {
            const wins = st.mode === 'simulated'
              ? [{ hwnd: 1, title: 'Google Chrome' }, { hwnd: 2, title: 'VS Code' }, { hwnd: 3, title: 'Spotify' }]
              : ((await ctx.sendCmd('GET', '/api/windows').catch(() => ({ windows: [] }))).windows || []);
            const hit = wins.find((w) => fold(w.title).includes(target));
            if (hit) {
              await ctx.run(`Focused ${hit.title}`, 'POST', '/api/windows/action', { hwnd: hit.hwnd, action: 'focus' });
              return showReply(raw, msg(`${hit.title} öne getirildi.`, `Switched to ${hit.title}.`), true);
            }
          }
        }

        // 18. YouTube search / open
        if (/(youtube|yutub)/.test(f)) {
          const q = raw
            .replace(/youtube['’]?(?:da|de|ta|te)?/gi, ' ')
            .replace(/yutub['’]?(?:da|de|ta|te)?/gi, ' ')
            .replace(/(?:^|\s)(?:a[çc]|ara|arat|[çc]al|oynat|izle|open|play|search|for|on|in|watch|ouvre|ouvrir|lance|lancer|[öo]ffne|abre|abrir|открой|запусти|найди|افتح|شغل)(?=\s|$)/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const url = q ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` : 'https://www.youtube.com';
          await ctx.run(q ? `YouTube: ${q}` : 'Opened YouTube', 'POST', '/api/open-url', { url });
          return showReply(raw, q ? msg(`YouTube'da "${q}" açılıyor.`, `Searching YouTube for "${q}".`) : msg('YouTube açıldı.', 'Opened YouTube.'), true);
        }

        // 19. Spotify search / open
        if (/(spotify|spotifay)/.test(f)) {
          const q = raw
            .replace(/spotif(?:y|ay)['’]?(?:da|de|ta|te)?/gi, ' ')
            .replace(/(?:^|\s)(?:a[çc]|ara|arat|[çc]al|oynat|dinle|open|play|search|for|on|in|ouvre|ouvrir|lance|lancer|[öo]ffne|abre|abrir|открой|запусти|найди|افتح|شغل)(?=\s|$)/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (q) {
            await ctx.run(`Spotify: ${q}`, 'POST', '/api/open-url', { url: `https://open.spotify.com/search/${encodeURIComponent(q)}` });
            return showReply(raw, msg(`Spotify'da "${q}" aranıyor.`, `Searching Spotify for "${q}".`), true);
          }
          await ctx.run('Opened Spotify', 'POST', '/api/open-app', { app_id: 'spotify' });
          return showReply(raw, msg('Spotify açıldı.', 'Opened Spotify.'), true);
        }

        // 20. Explicit Google Search (multilingual)
        const googleMatch =
          raw.match(/^(?:google['’]?(?:da|de)?\s+)(.+?)(?:\s+(?:ara|arat|axtar|bul|search))?$/i) ||
          raw.match(/^(?:search(?:\s+google)?(?:\s+for)?|google|axtar|ara|найди|поищи|гугл|suche|buscar|busca|cherche|chercher|ابحث(?:\s+عن)?)\s+(.+)$/i) ||
          raw.match(/^(.+?)\s+(?:ara|arat|axtar|google['’]?da\s+(?:ara|axtar))$/i);
        if (googleMatch && googleMatch[1].trim() && !/^(ac|aç|open)$/i.test(googleMatch[1].trim())) {
          const q = googleMatch[1].trim();
          await ctx.run(`Search: ${q}`, 'POST', '/api/open-url', { url: `https://www.google.com/search?q=${encodeURIComponent(q)}` });
          return showReply(raw, msg(`Google'da "${q}" aranıyor.`, `Searching Google for "${q}".`), true);
        }

        // 21. Direct URL
        const urlMatch = raw.match(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|org|net|io|app|dev|tv|ai|tr|az|edu|gov)(?:\/\S*)?)\b/i);
        if (urlMatch) {
          const targetUrl = urlMatch[1];
          await ctx.run(`Opened ${targetUrl}`, 'POST', '/api/open-url', { url: targetUrl });
          return showReply(raw, msg(`${targetUrl} açılıyor.`, `Opening ${targetUrl}.`), true);
        }

        // 22. Open Built-in App, Installed PC App, or Popular Site
        const wantsOpen =
          /\b(ac|baslat|calistir|ise sal|open|launch|start|run|ouvre|ouvrir|offne|abre|abrir)\b/.test(f) ||
          /(открой|запусти|افتح)/.test(f) ||
          f.split(' ').length <= 3;
        if (wantsOpen) {
          // Built-in apps
          for (const [re, id, name] of BUILTIN_APP_ALIASES) {
            if (re.test(f)) {
              await ctx.run(`Opened ${name}`, 'POST', '/api/open-app', { app_id: id });
              return showReply(raw, msg(`${name} açılıyor.`, `Opening ${name}.`), true);
            }
          }
          // Popular websites
          for (const [re, name, url] of POPULAR_SITES) {
            if (re.test(f)) {
              await ctx.run(`Opened ${name}`, 'POST', '/api/open-url', { url });
              return showReply(raw, msg(`${name} açılıyor.`, `Opening ${name}.`), true);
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
              return showReply(raw, msg(`${partial.name} açılıyor.`, `Opening ${partial.name}.`), true);
            }
          }
        }

        // 23. Unrecognized speech: NEVER hijack PC with random Google searches!
        if (opts && opts.silentMiss) return false;
        showReply(
          raw,
          msg(
            `Anlamadım: “${raw}”. Yukarıdan konuştuğun dili seç veya aramak için “Google ${raw}” de.`,
            `Didn't catch a command: “${raw}”. Pick your spoken language above, or say “Google ${raw}” to search.`
          ),
          false
        );
        return false;
      } catch (err) {
        showReply(raw, err?.message || msg('Komut çalıştırılamadı.', 'Command failed.'), false);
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
          showReply('', msg('Ses algılanamadı, tekrar dene.', 'Voice recognition error, try again.'), false);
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
