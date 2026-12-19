// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
// Shared reversible EN / TR localization engine for desktop.html & mobile.html.
(() => {
  'use strict';

  const STORAGE_KEY = 'remoteit_lang';

  const TR_MAP = {
    // --- Main Desktop Website (desktop.html) ---
    'Download .exe': '.exe İndir',
    'Download RemoteIt.exe': 'RemoteIt.exe İndir',
    'How it works': 'Nasıl çalışır',
    'Features': 'Özellikler',
    'Setup': 'Kurulum',
    'Security': 'Güvenlik',
    'FAQ': 'SSS',
    'Support': 'Destek',
    'Privacy': 'Gizlilik',
    'Terms': 'Koşullar',
    'v1.3 · Open source · Windows, macOS & Linux': 'v1.3 · Açık kaynak · Windows, macOS & Linux',
    'Remote control for your own computer.': 'Kendi bilgisayarın için uzaktan kumanda.',
    'Volume, touchpad, keyboard, PowerPoint presenter, Air Laser, live screen, and shutdown timer from your phone—no accounts, no router setup, just a 6-digit pairing code.':
      'Telefondan ses, dokunmatik yüzey, klavye, sunum kumandası, lazer işaretçi, canlı ekran ve kapatma zamanlayıcısı — hesap yok, modem ayarı yok, sadece 6 haneli kod.',
    'PAIRING CODE': 'EŞLEŞTİRME KODU',
    'Copy Code': 'Kodu Kopyala',
    'New Code': 'Yeni Kod',
    'LIVE ACTIVITY': 'CANLI AKIŞ',
    'just now': 'şimdi',
    'Everything you need to control your PC.': 'PC\'ni kontrol etmek için ihtiyacın olan her şey.',
    'Built for speed, privacy, and zero setup friction.': 'Hız, gizlilik ve sıfır kurulum zahmeti için tasarlandı.',
    'Up and running in 30 seconds.': '30 saniyede hazır.',
    'Download & run RemoteIt.exe': 'RemoteIt.exe indir ve çalıştır',
    'Open remoteit.app on your phone': 'Telefonda remoteit.app aç',
    'Enter the 6-digit code': '6 haneli kodu gir',
    'Rate RemoteIt': 'RemoteIt\'i Değerlendir',
    'SmartScreen? Click More info → Run anyway': 'SmartScreen? Ek bilgi → Yine de çalıştır',
    'End-to-End Encrypted': 'Uçtan Uca Şifreli',
    'No Account Required': 'Hesap Gerektirmez',
    'Open Source': 'Açık Kaynak',

    // --- Mobile Web Controller (mobile.html) ---
    'WAN · Not paired': 'WAN · Bağlı değil',
    'LAN · Not paired': 'LAN · Bağlı değil',
    'Unpair': 'Ayır',
    'Pair your PC': 'PC\'ni Eşleştir',
    'Enter the 6-digit code displayed on': 'Bilgisayarındaki',
    'on your computer.': 'uygulamasında görünen 6 haneli kodu gir.',
    'Internet (WAN)': 'İnternet (WAN)',
    'Local Wi-Fi': 'Yerel Wi-Fi',
    'Connect': 'Bağlan',
    'Connecting…': 'Bağlanıyor…',
    'Reconnecting…': 'Yeniden bağlanıyor…',

    // Bottom Dock & Tabs
    'Remote': 'Kumanda',
    'Deck': 'Deck',
    'Pad': 'Yüzey',
    'Screen': 'Ekran',
    'More': 'Diğer',
    'Voice': 'Sesli',

    // Remote Tab
    'Now Playing': 'Şu An Çalıyor',
    'Nothing playing': 'Şu an bir şey çalmıyor',
    'Media & Volume': 'Medya & Ses',
    'Volume': 'Ses',
    'Mute': 'Sessiz',
    'Unmute': 'Sesi Aç',
    'MUTED': 'SESSİZ',
    'Prev': 'Önceki',
    'Next': 'Sonraki',
    'Play': 'Oynat',
    'Pause': 'Duraklat',
    'Screen Brightness': 'Ekran Parlaklığı',
    'Quick Scenes': 'Hızlı Sahneler',
    'Cinema': 'Sinema',
    'Sleep 30m': 'Uyku 30dk',
    'Boss Key': 'Patron Tuşu',
    'Power & Timer': 'Güç & Zamanlayıcı',
    'Shutdown': 'Kapat',
    'Restart': 'Yeniden Başlat',
    'Sleep': 'Uyku',
    'Lock': 'Kilitle',
    'Lock PC': 'PC Kilitle',
    'Cancel Timer': 'Zamanlayıcıyı İptal Et',
    'Ready': 'Hazır',
    'Start': 'Başlat',
    'Quick Launch': 'Hızlı Başlat',
    'Open Google': 'Google Aç',
    'Search or open URL on PC…': 'PC\'de ara veya URL aç…',
    'Go': 'Git',

    // Stream Deck Tab
    'Stream Deck': 'Stream Deck',
    'Refresh': 'Yenile',
    'All': 'Tümü',
    'Running': 'Açık',
    'Web': 'Web',
    'Media': 'Medya',
    'Dev': 'Geliştirici',
    'Social': 'Sosyal',
    'Games': 'Oyunlar',
    'Tools': 'Araçlar',
    'Custom': 'Özel',
    'Search installed apps…': 'Uygulama ara…',
    'Pinned': 'Sabitli',

    // Touchpad / Input Tab
    'Touchpad': 'Dokunmatik Yüzey',
    'Laser': 'Lazer',
    'Draw': 'Çiz',
    'Left Click': 'Sol Tık',
    'Right Click': 'Sağ Tık',
    'Scroll': 'Kaydır',
    'Keyboard': 'Klavye',
    'Type text to send to PC…': 'PC\'ye yazılacak metin…',
    'Send': 'Gönder',
    'Copy': 'Kopyala',
    'Paste': 'Yapıştır',
    'Undo': 'Geri Al',
    'Close Tab': 'Sekme Kapat',
    'Snip': 'Ekran Al',
    'Task Mgr': 'Görev Yön.',
    'Presenter': 'Sunum',
    'Start Slides': 'Sunumu Başlat',
    'Exit Slides': 'Sunumdan Çık',
    'Blackout': 'Ekran Karart',
    'Clear': 'Temizle',

    // Screen Tab
    'Live Screen': 'Canlı Ekran',
    'Auto: Off': 'Oto: Kapalı',
    'Auto: On': 'Oto: Açık',
    'Save': 'Kaydet',
    'Monitor': 'Monitör',
    'Tap Refresh to capture your PC screen.': 'PC ekranını görmek için Yenile\'ye dokun.',

    // More Tab
    'Device Info': 'Cihaz Bilgisi',
    'Clipboard Sync': 'Pano Senkronu',
    'Get from PC': 'PC\'den Al',
    'Send to PC': 'PC\'ye Gönder',
    'Send File to PC': 'PC\'ye Dosya Gönder',
    'Choose Photo or File': 'Fotoğraf veya Dosya Seç',
    'Open Windows': 'Açık Pencereler',
    'Audio Mixer': 'Ses Mikseri',
    'Audio Outputs': 'Ses Çıkışları',
    'Focus Timer (Pomodoro)': 'Odaklanma Sayacı',
    'Beam Message to PC': 'PC\'ye Mesaj Gönder',
    'Disconnect PC': 'PC Bağlantısını Kes',
    'Wake-on-LAN': 'Uzaktan Uyandır (WoL)',
  };

  function detectDefaultLang() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'tr' || saved === 'en') return saved;
    } catch {}
    const nav = (navigator.language || '').toLowerCase();
    if (nav.startsWith('tr') || nav.startsWith('az')) return 'tr';
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (tz === 'Europe/Istanbul' || tz === 'Asia/Baku') return 'tr';
    } catch {}
    return 'en';
  }

  let currentLang = detectDefaultLang();

  function normalizeText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function translateTextNode(node) {
    const raw = node.nodeValue;
    if (!raw || !raw.trim()) return;
    const parent = node.parentElement;
    if (!parent || /^(SCRIPT|STYLE|CODE|PRE|TEXTAREA)$/i.test(parent.tagName)) return;
    if (parent.closest && parent.closest('[data-no-i18n]')) return;

    const norm = normalizeText(raw);
    if (node._i18nEn === undefined) {
      if (Object.prototype.hasOwnProperty.call(TR_MAP, norm)) {
        node._i18nEn = raw;
        node._i18nKey = norm;
      } else {
        return;
      }
    }
    const desired = currentLang === 'tr' ? TR_MAP[node._i18nKey] : node._i18nEn;
    if (desired !== undefined && node.nodeValue !== desired) {
      const lead = raw.match(/^\s*/)[0];
      const trail = raw.match(/\s*$/)[0];
      node.nodeValue = currentLang === 'tr' ? `${lead}${desired}${trail}` : node._i18nEn;
    }
  }

  function translateAttr(el, attr) {
    const val = el.getAttribute(attr);
    if (!val) return;
    const storeKey = `i18nOrig_${attr}`;
    if (!el.dataset[storeKey]) {
      const norm = normalizeText(val);
      if (!Object.prototype.hasOwnProperty.call(TR_MAP, norm)) return;
      el.dataset[storeKey] = norm;
    }
    const enKey = el.dataset[storeKey];
    const next = currentLang === 'tr' ? TR_MAP[enKey] : enKey;
    if (next && el.getAttribute(attr) !== next) el.setAttribute(attr, next);
  }

  function apply(root = document.body) {
    if (!root) return;
    document.documentElement.lang = currentLang;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) {
      translateTextNode(n);
    }
    const inputs = root.querySelectorAll ? root.querySelectorAll('input[placeholder], textarea[placeholder]') : [];
    inputs.forEach((el) => translateAttr(el, 'placeholder'));

    document.querySelectorAll('[data-lang-toggle]').forEach((btn) => {
      btn.textContent = currentLang === 'tr' ? 'TR' : 'EN';
      btn.title = currentLang === 'tr' ? 'Switch to English' : 'Türkçe\'ye geç';
    });
  }

  function setLang(next) {
    currentLang = next === 'tr' ? 'tr' : 'en';
    try { localStorage.setItem(STORAGE_KEY, currentLang); } catch {}
    apply(document.body);
    window.dispatchEvent(new CustomEvent('remoteit:langchange', { detail: { lang: currentLang } }));
  }

  function toggleLang() {
    setLang(currentLang === 'tr' ? 'en' : 'tr');
  }

  window.RemoteItI18n = {
    getLang: () => currentLang,
    setLang,
    toggleLang,
    apply,
    t: (en, tr) => (currentLang === 'tr' ? (tr || TR_MAP[en] || en) : en),
  };

  function boot() {
    document.querySelectorAll('[data-lang-toggle]').forEach((btn) => {
      btn.addEventListener('click', toggleLang);
    });
    apply(document.body);
    let pending = false;
    const obs = new MutationObserver(() => {
      if (pending || currentLang !== 'tr') return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        apply(document.body);
      });
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
