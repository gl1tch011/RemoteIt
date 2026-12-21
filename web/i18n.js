// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
// Complete reversible EN / TR localization engine for desktop.html & mobile.html.
(() => {
  'use strict';

  const STORAGE_KEY = 'remoteit_lang';

  const TR_MAP = {
    // --- Main Desktop Website (desktop.html) ---
    'Download .exe': '.exe İndir',
    'Download RemoteIt.exe': 'RemoteIt.exe İndir',
    'How it works': 'Nasıl çalışır',
    'Tutorial': 'Kurulum',
    'Features': 'Özellikler',
    'Setup': 'Kurulum',
    'Security': 'Güvenlik',
    'About': 'Hakkında',
    'FAQ': 'SSS',
    'Support': 'Destek',
    'Privacy': 'Gizlilik',
    'Terms': 'Koşullar',
    'v1.3 · Open source · Windows, macOS & Linux': 'v1.3 · Açık kaynak · Windows, macOS & Linux',
    'Remote control for your own computer.': 'Kendi bilgisayarın için uzaktan kumanda.',
    'Volume, touchpad, keyboard, PowerPoint presenter, Air Laser, live screen, and shutdown timer from your phone—no accounts, no router setup, just a 6-digit pairing code.':
      'Telefondan ses, dokunmatik yüzey, klavye, sunum kumandası, lazer işaretçi, canlı ekran ve kapatma zamanlayıcısı — hesap yok, modem ayarı yok, sadece 6 haneli kod.',
    'SmartScreen? Click More info → Run anyway': 'SmartScreen? Ek bilgi → Yine de çalıştır',
    'PAIRING CODE': 'EŞLEŞTİRME KODU',
    'Copy Code': 'Kodu Kopyala',
    'New Code': 'Yeni Kod',
    'LIVE ACTIVITY': 'CANLI AKIŞ',
    'Volume set to': 'Ses ayarlandı:',
    'just now': 'şimdi',
    'Opened': 'Açıldı:',
    '1m ago': '1dk önce',
    'Phone paired': 'Telefon eşleşti',

    // Tutorial section
    'Connect your phone in three steps.': 'Telefonunu üç adımda bağla.',
    'Takes under a minute. No account or browser extension needed.': 'Bir dakikadan kısa sürer. Hesap veya tarayıcı eklentisi gerekmez.',
    'Download & open RemoteIt.exe': 'RemoteIt.exe indir ve aç',
    'Run the single Windows file on your PC—no installer, no Python, and no setup wizard. A small dark window opens and shows your 6-digit pairing code automatically.':
      'Tek Windows dosyasını PC\'nde çalıştır — kurulum yok, Python yok, sihirbaz yok. Küçük koyu pencere açılır ve 6 haneli kodunu otomatik gösterir.',
    'Open this site on your phone': 'Bu siteyi telefonunda aç',
    'Visit the link below in Chrome (Android) or Safari (iOS). The touch-friendly mobile remote opens automatically—no app store download required.':
      'Aşağıdaki bağlantıyı Chrome (Android) veya Safari (iOS) ile aç. Dokunmatik mobil kumanda otomatik açılır — mağaza indirmesi gerekmez.',
    'Enter the 6-digit code': '6 haneli kodu gir',
    'Type the code displayed on your PC screen. Control volume, media, Google, apps, live screen snapshots, and shutdown timers from anywhere over Wi-Fi or mobile data.':
      'PC ekranında görünen kodu yaz. Wi-Fi veya mobil veri üzerinden her yerden ses, medya, Google, uygulamalar, canlı ekran ve kapatma zamanlayıcısını kontrol et.',

    // Other Platforms
    'Other Platforms': 'Diğer Platformlar',
    'macOS & Linux': 'macOS & Linux',
    'needed — run the cross-platform Python agent directly from source with one script.':
      'gerekmez — çapraz platform Python ajanını tek komutla doğrudan kaynaktan çalıştır.',
    'Untested on real hardware': 'Gerçek donanımda test edilmedi',
    'report it on GitHub': 'GitHub\'da bildir',

    // About & Security
    'About RemoteIt': 'RemoteIt Hakkında',
    'Built to be small, honest, and stay out of your way.': 'Küçük, dürüst ve seni yormayacak şekilde tasarlandı.',
    'RemoteIt started with a simple annoyance: lowering your PC\'s volume from bed, opening a link, or setting a shutdown timer after a download shouldn\'t require creating an account, paying for a bloated remote-desktop suite, or configuring port forwarding on your router.':
      'RemoteIt basit bir ihtiyaçtan doğdu: yataktan PC\'nin sesini kısmak, bir link açmak veya indirme sonrası kapatma zamanlayıcısı kurmak için hesap açmaya, pahalı uygulamalara veya modem port yönlendirmeye gerek olmamalı.',
    'RemoteIt is an independent open-source project.': 'RemoteIt bağımsız, açık kaynaklı bir projedir.',
    'The Windows desktop app is compiled directly from the public GitHub repository using GitHub Actions, and shows a live activity log of every command your computer receives—nothing runs hidden in the background.':
      'Windows masaüstü uygulaması GitHub Actions ile doğrudan açık kaynak repodan derlenir ve bilgisayarının aldığı her komutu canlı olarak gösterir — arka planda gizli hiçbir şey çalışmaz.',
    'No accounts or emails': 'Hesap veya e-posta yok',
    'Connect exclusively with a temporary 6-digit pairing code. Close the desktop app to invalidate it immediately.':
      'Yalnızca geçici 6 haneli kodla bağlan. Masaüstü uygulamasını kapattığında kod anında geçersiz olur.',
    'Zero tracking or storage': 'Sıfır takip ve kayıt',
    'Commands and on-demand screenshots are relayed in memory only. Nothing is saved to a database or disk.':
      'Komutlar ve ekran görüntüleri yalnızca bellek üzerinden iletilir. Hiçbir veri diske veya veritabanına kaydedilmez.',
    'Encrypted transport': 'Şifreli iletişim',
    'Both your PC and phone connect outbound over HTTPS/WSS with per-IP brute-force rate limiting on the relay.':
      'Hem PC hem telefon HTTPS/WSS + E2EE üzerinden bağlanır; sunucuda IP başına brute-force koruması vardır.',
    'Fully open source': 'Tamamen açık kaynak',
    'Inspect every line of the desktop GUI, Python agent, web UI, and Node.js relay directly on GitHub.':
      'Masaüstü uygulaması, Python ajanı, web arayüzü ve Node.js sunucusunun her satırını GitHub\'da inceleyebilirsin.',

    // FAQ
    'Questions': 'Sorular',
    'Frequently asked.': 'Sıkça sorulanlar.',
    'Why does Windows SmartScreen warn when opening RemoteIt.exe?': 'RemoteIt.exe açılırken Windows SmartScreen neden uyarı veriyor?',
    'Do I have to install an app on my phone?': 'Telefonuma uygulama indirmem gerekiyor mu?',
    'Can anyone else see my screen or control my PC?': 'Başkası ekranımı görebilir veya PC\'mi kontrol edebilir mi?',
    'Can I run RemoteIt completely offline (LAN only)?': 'RemoteIt\'i tamamen çevrimdışı (sadece LAN) kullanabilir miyim?',
    'Is RemoteIt free?': 'RemoteIt ücretsiz mi?',

    // Rating, Reviews, Footer & Modals
    'Overall Rating': 'Genel Puan',
    'Be the first to rate': 'İlk değerlendiren sen ol',
    'Click a star to rate RemoteIt': 'RemoteIt\'i puanlamak için bir yıldıza tıkla',
    'Reviews': 'Yorumlar',
    'Community Reviews': 'Topluluk Yorumları',
    'What people say': 'Kullanıcı yorumları',
    'Public · Profanity = auto-ban': 'Herkese açık · Argo = otomatik ban',
    'Your rating': 'Puanın',
    'Post Review': 'Yorum Gönder',
    'Loading reviews…': 'Yorumlar yükleniyor…',
    'No reviews yet. Be the first to share your thoughts!': 'Henüz yorum yok. İlk yorumu sen yaz!',
    'You have been banned from commenting due to inappropriate language.': 'Uygunsuz dil (argo) nedeniyle yorum yapman engellendi.',
    'Minimal open-source remote control for your own computer. WAN & LAN, zero accounts.':
      'Kendi bilgisayarın için sade, açık kaynaklı uzaktan kumanda. WAN & LAN, sıfır hesap.',
    'Product': 'Ürün',
    'Resources': 'Kaynaklar',
    'GitHub Repository': 'GitHub Deposu',
    'Releases': 'Sürümler',
    'Buy me a coffee': 'Bana bir kahve ısmarla',
    'Legal & Info': 'Yasal & Bilgi',
    'Privacy Policy': 'Gizlilik Politikası',
    'Terms of Use': 'Kullanım Koşulları',
    'Downloading RemoteIt.exe': 'RemoteIt.exe İndiriliyor',
    'Later': 'Sonra',
    'FREE': 'ÜCRETSİZ',
    'ZERO ADS': 'REKLAMSIZ',
    'OPEN SOURCE': 'AÇIK KAYNAK',
    'Quick feedback': 'Hızlı geri bildirim',
    'How’s RemoteIt?': 'RemoteIt nasıl?',
    'Tap a star — helps other people find it.': 'Bir yıldıza dokun — başkalarının bulmasına yardımcı olur.',
    'Skip': 'Geç',

    // --- Mobile Web Controller (mobile.html) ---
    'WAN · Not paired': 'WAN · Bağlı değil',
    'LAN · Not paired': 'LAN · Bağlı değil',
    'Unpair': 'Ayır',
    'Pair your PC': 'PC\'ni Eşleştir',
    'Enter the 6-digit code displayed on': 'Bilgisayarındaki',
    'on your computer.': 'uygulamasında görünen 6 haneli kodu gir.',
    'LAN PC URL': 'Yerel PC Adresi',
    'Need': 'Windows için',
    'for Windows? Download →': 'lazım mı? İndir →',
    'Connect': 'Bağlan',
    'Connecting…': 'Bağlanıyor…',
    'Reconnecting…': 'Yeniden bağlanıyor…',

    // Remote Tab
    'Volume': 'Ses',
    'Down': 'Azalt',
    'Mute': 'Sessiz',
    'Unmute': 'Sesi Aç',
    'MUTED': 'SESSİZ',
    'Up': 'Artır',
    'Screen Brightness': 'Ekran Parlaklığı',
    'App Mixer': 'Uygulama Mikseri',
    'Refresh': 'Yenile',
    'Open': 'Aç',
    'Loading audio sessions…': 'Ses oturumları yükleniyor…',
    'Google & Web': 'Google & Web',
    'Media Playback': 'Medya Kontrolü',
    'Now Playing': 'Şu An Çalıyor',
    'Nothing playing': 'Şu an bir şey çalmıyor',
    'Quick Scenes': 'Hızlı Sahneler',
    'Cinema': 'Sinema',
    'Sleep 30m': 'Uyku 30dk',
    'Boss Key': 'Patron Tuşu',
    'Lock': 'Kilitle',
    'Sleep': 'Uyku',
    'Restart': 'Yeniden Başlat',
    'Off': 'Kapat',
    'Search or open URL on PC…': 'PC\'de ara veya URL aç…',

    // Pad / Touchpad / Laser / Draw / Present Tab
    'Mouse': 'Fare',
    'Laser': 'Lazer',
    'Draw': 'Çiz',
    'Present': 'Sunum',
    'Touchpad': 'Dokunmatik Yüzey',
    '2-finger: scroll / right-click': '2 parmak: kaydır / sağ tık',
    'Drag to move · Tap to click': 'Sürükle: hareket · Dokun: tıkla',
    'Left': 'Sol',
    '2× Click': '2× Tık',
    'Right': 'Sağ',
    'Keyboard': 'Klavye',
    'Type text to send to PC…': 'PC\'ye yazılacak metin…',
    'Send': 'Gönder',
    'Copy': 'Kopyala',
    'Paste': 'Yapıştır',
    'Undo': 'Geri Al',
    'Close Tab': 'Sekme Kapat',
    'Snip': 'Ekran Al',
    'Task Mgr': 'Görev Yön.',
    'On-Screen Laser Pointer': 'Ekran Lazer İşaretçisi',
    'Hold & drag to shine a glowing laser on your PC': 'PC ekranında lazer göstermek için basılı tutup sürükle',
    'Floats above PowerPoint, YouTube & any window without stealing clicks.': 'PowerPoint, YouTube ve tüm pencerelerin üstünde tıklama çalmadan durur.',
    'Air Draw · Annotate PC': 'Ekrana Çiz · Not Al',
    'Clear': 'Temizle',
    'Draws live strokes on your PC screen. Tap Clear to erase.': 'PC ekranına canlı çizim yapar. Silmek için Temizle\'ye dokun.',
    'Presenter Timer': 'Sunum Sayacı',
    'Start': 'Başlat',
    'Reset': 'Sıfırla',
    'Prev': 'Önceki',
    'Next Slide': 'Sonraki Slayt',
    'Slideshow Controls': 'Slayt Kontrolleri',
    'Start (F5)': 'Başlat (F5)',
    'Current': 'Mevcut',
    'Exit': 'Çıkış',
    'Black Screen (B)': 'Siyah Ekran (B)',
    'White Screen (W)': 'Beyaz Ekran (W)',

    // Apps & Stream Deck Tab
    'Open Stream Deck': 'Stream Deck\'i Aç',
    'All PC apps & macros · full-screen grid': 'Tüm PC uygulamaları & makrolar · tam ekran',
    'Landscape ↗': 'Yatay ↗',
    'Stream Deck · Macros': 'Stream Deck · Makrolar',
    '+ Add': '+ Ekle',
    'Save': 'Kaydet',
    'Open Windows': 'Açık Pencereler',
    'Tap Refresh to list open PC windows.': 'Açık PC pencerelerini görmek için Yenile\'ye dokun.',
    'Stream Deck': 'Stream Deck',
    'Loading…': 'Yükleniyor…',
    'All': 'Tümü',
    'Running': 'Açık',
    'Macros': 'Makrolar',
    '★ Pin': '★ Sabitle',
    '+ Macro': '+ Makro',
    'Cancel': 'İptal',
    'Search installed apps…': 'Uygulama ara…',
    'Filter apps…': 'Uygulama filtrele…',

    // Timer & Focus Tab
    'Shutdown Timer': 'Kapatma Zamanlayıcısı',
    'Ready': 'Hazır',
    'Cancel Timer': 'Zamanlayıcıyı İptal Et',
    'Shutdown': 'Kapat',
    '10s demo': '10sn test',
    '5 min': '5 dk',
    '15 min': '15 dk',
    '30 min': '30 dk',
    '1 hour': '1 saat',
    '2 hours': '2 saat',
    'Focus Timer · PC Overlay': 'Odaklanma Sayacı · PC',
    'Top-right pill': 'Sağ üst sayaç',
    '25m Focus': '25dk Odak',
    '50m Deep': '50dk Derin',
    '5m Break': '5dk Mola',
    'Stop': 'Durdur',

    // Live Screen & Phone Cam/Mic Studio Tab
    'Phone → PC Cam & Mic': 'Telefon → PC Kamera & Mik',
    'Use your phone as a real Windows Webcam & Microphone (Discord, OBS, Zoom)': 'Telefonunu gerçek Windows Webcam & Mikrofon olarak kullan (Discord, OBS, Zoom)',
    'Start Virtual Cam': 'Sanal Kamerayı Başlat',
    '● Stop Camera': '● Kamerayı Durdur',
    'Start Virtual Mic': 'Sanal Mikrofonu Başlat',
    '● Stop Mic': '● Mikrofonu Durdur',
    'Flip': 'Çevir',
    'Flash': 'Flaş',
    'Mirror': 'Ayna',
    'Mic Level & Gain': 'Mikrofon Seviyesi & Kazanç',
    'Noise suppression & echo cancel': 'Gürültü engelleme & yankı iptali',
    'Install Driver': 'Sürücüyü Kur',
    'Switch USB': 'USB\'ye Geç',
    'Live PC Screen': 'Canlı PC Ekranı',
    'Auto: Off': 'Oto: Kapalı',
    'Auto: On': 'Oto: Açık',
    'Tap Refresh to capture your PC screen.': 'PC ekranını görmek için Yenile\'ye dokun.',
    'Tip: tap anywhere on the screen image to click on your PC.': 'İpucu: PC\'de tıklamak için ekran görüntüsünde herhangi bir yere dokun.',

    // More Tab
    'File Shared from PC': 'PC\'den Paylaşılan Dosya',
    'Dismiss': 'Kapat',
    'Download to Phone': 'Telefona İndir',
    'Beam Message to PC Screen': 'PC Ekranına Mesaj Gönder',
    'Beam': 'Gönder',
    'BRB': 'Hemen dönüyorum',
    'Check phone': 'Telefona bak',
    'Lower volume': 'Sesi kıs',
    'Dinner ready': 'Yemek hazır',
    'Screen Curtain': 'Ekran Perdesi',
    'Keep PC awake, screen black': 'PC açık kalsın, ekran kararsın',
    'Curtain: Off — Black Out Screen': 'Perde: Kapalı — Ekranı Karart',
    'Curtain: On — Wake Screen': 'Perde: Açık — Ekranı Uyandır',
    'Shake phone for Boss Key': 'Patron Tuşu için telefonu salla',
    'Audio Output': 'Ses Çıkışı',
    'Tap Refresh to list speakers & headphones.': 'Hoparlör ve kulaklıkları görmek için Yenile\'ye dokun.',
    'Clipboard Sync': 'Pano Senkronu',
    'Send → PC': 'Gönder → PC',
    'Copy ← PC': 'Al ← PC',
    'Quick Drop · Send File': 'Hızlı Gönder · Dosya',
    'Choose Photo or File': 'Fotoğraf veya Dosya Seç',
    'Saved straight to PC Downloads · up to 50 MB': 'Doğrudan PC İndirilenler\'e kaydedilir · en fazla 50 MB',
    'Open automatically on PC': 'PC\'de otomatik aç',
    'System Telemetry': 'Sistem Bilgisi',
    'Device': 'Cihaz',
    'Mode': 'Mod',
    'Battery': 'Pil',
    'CPU': 'İşlemci',
    'Memory': 'Bellek',
    'Notify when CPU drops < 10%': 'CPU %10 altına düşünce bildir',
    'Wake-on-LAN': 'Uzaktan Uyandır (WoL)',
    'Broadcast magic packet': 'Sihirli paket gönder',
    'Wake': 'Uyandır',
    'Unpair Device': 'Cihaz Bağlantısını Kes',

    // Bottom Dock
    'Remote': 'Kumanda',
    'Pad': 'Yüzey',
    'Apps': 'Uyg.',
    'Timer': 'Sayaç',
    'Screen': 'Ekran',
    'More': 'Diğer',
    'Deck': 'Deck',
    'Voice Assistant': 'Sesli Asistan',

    // PWA Add to Home Screen
    'Install': 'Yükle',
    'Add to Home Screen': 'Ana Ekrana Ekle',
    'Use RemoteIt like a native app': 'RemoteIt\'i uygulama gibi kullan',
    'Home Screen App': 'Ana Ekran Uygulaması',
    'Install RemoteIt on your home screen for instant full-screen access.':
      'Tam ekran hızlı erişim için RemoteIt\'i ana ekranına yükle.',
    'Add RemoteIt to Home Screen': 'RemoteIt\'i Ana Ekrana Ekle',
    'Launch full-screen with one tap — no app store needed.':
      'Tek dokunuşla tam ekran aç — uygulama mağazası gerekmez.',
    'Tap Share in Safari\'s toolbar': 'Safari araç çubuğunda Paylaş\'a dokun',
    'Scroll down and tap Add to Home Screen': 'Aşağı kaydır ve Ana Ekrana Ekle\'ye dokun',
    'Tap Add in the top-right corner': 'Sağ üst köşedeki Ekle\'ye dokun',
    'On iPhone, open this page in Safari to add it to your Home Screen.':
      'iPhone\'da ana ekrana eklemek için bu sayfayı Safari\'de aç.',
    'Tap the browser menu (⋮) in the top-right corner':
      'Sağ üst köşedeki tarayıcı menüsüne (⋮) dokun',
    'Tap Add to Home screen or Install app':
      'Ana ekrana ekle veya Uygulamayı yükle\'ye dokun',
    'Tap Install to confirm': 'Onaylamak için Yükle\'ye dokun',
    'Got it': 'Anladım',
    'Added to Home Screen!': 'Ana ekrana eklendi!',

    // Webcam Peek & Lock Screen Media
    'PC Webcam': 'PC Kamerası',
    'Snap': 'Çek',
    'Tap Snap to capture from your PC webcam.': 'PC kamerasından foto çekmek için Çek\'e dokun.',
    'Lock Screen: Off': 'Kilit Ekranı: Kapalı',
    'Lock Screen: On': 'Kilit Ekranı: Açık',
    'Search Google, URL, or tap mic…': 'Google\'da ara, URL yaz veya mikrofona dokun…',
    'Search apps…': 'Uygulama ara…',
    'Flash a floating banner on PC…': 'PC ekranında mesaj göster…',
    'Paste text/link here to send to PC…': 'PC\'ye göndermek için metin veya link yapıştır…',
    'Minutes': 'Dakika',
    'Pause': 'Duraklat',
    'Close': 'Kapat',
    'Update RemoteIt.exe on PC for Webcam': 'Kamera için PC\'deki RemoteIt.exe\'yi güncelle',
  };

  function detectDefaultLang() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'tr' || saved === 'en') return saved;
    } catch {}
    const nav = (navigator.language || '').toLowerCase();
    if (nav.startsWith('tr')) return 'tr';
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
    if (!parent || /^(SCRIPT|STYLE|CODE|PRE|TEXTAREA|OPTION)$/i.test(parent.tagName)) return;
    if (parent.closest && parent.closest('[data-no-i18n], [data-lang-toggle]')) return;

    const norm = normalizeText(raw);
    if (node._i18nKey === undefined) {
      if (Object.prototype.hasOwnProperty.call(TR_MAP, norm)) {
        node._i18nEn = raw;
        node._i18nKey = norm;
      } else {
        return;
      }
    }
    const target = currentLang === 'tr' ? TR_MAP[node._i18nKey] : node._i18nEn;
    if (target === undefined) return;
    if (currentLang === 'tr') {
      const lead = node._i18nEn.match(/^\s*/)[0];
      const trail = node._i18nEn.match(/\s*$/)[0];
      const formatted = `${lead}${target}${trail}`;
      if (node.nodeValue !== formatted) node.nodeValue = formatted;
    } else if (node.nodeValue !== node._i18nEn) {
      node.nodeValue = node._i18nEn;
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

  let applying = false;
  function apply(root = document.body) {
    if (!root || applying) return;
    applying = true;
    try {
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
    } finally {
      applying = false;
    }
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
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-lang-toggle]') : null;
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      toggleLang();
    });
    apply(document.body);
    // Re-apply once after dynamic components (pill-nav, etc.) finish mounting
    setTimeout(() => apply(document.body), 150);
    let pending = false;
    const obs = new MutationObserver(() => {
      if (applying || pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        apply(document.body);
      });
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
