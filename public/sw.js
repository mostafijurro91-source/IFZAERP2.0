
const CACHE_NAME = 'ifza-pwa-v4.32.0'; // নতুন সংস্করণে নাম বদলালে পুরনো ক্যাশ মুছে যায়
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  'https://cdn.tailwindcss.com'
];

// নেট না থাকলে শেষবার দেখা তথ্য দেখানোর জন্য আলাদা ঘর; লগ-আউট করলে মুছে যায়
const DATA_CACHE = 'ifza-data-v1';
const DATA_HOST = 'vtlsluworsdcluuruneo.supabase.co';

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'clear-data') event.waitUntil(caches.delete(DATA_CACHE));
});

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // কোনো একটা ফাইল আনতে না পারলেও সার্ভিস ওয়ার্কার বসে যায় (নইলে ফোনের নোটিফিকেশন চালুই হয় না)
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => Promise.all(ASSETS.map((a) => cache.add(a).catch(() => null))))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== DATA_CACHE).map((k) => caches.delete(k))))
      .then(() => clients.claim())
  );
});

// 🔔 ফোনের নোটিফিকেশন: সাইট বন্ধ থাকলেও সার্ভার পাঠালে ফোনের উপরে দেখায়
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'IFZA ERP';
  const tab = data.tab || 'dashboard';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      // সাইট সামনে খোলা থাকলে পাতার ভেতরেই বার্তা আর টুং শব্দ হয়, তাই ফোনের নোটিফিকেশন চুপচাপ দেখায়
      const visible = list.some((c) => c.visibilityState === 'visible');
      const tag = data.tag || ('ifza-' + Date.now());
      const important = /^(order|chat|coll|team)-/.test(tag);
      return self.registration.showNotification(title, {
        body: data.body || data.message || '',
        icon: './icon-192.png',
        badge: './icon-192.png',
        tag,
        renotify: true,
        silent: visible,
        // লম্বা কাঁপুনি আর "না সরানো পর্যন্ত থাকবে" — ফোন অনুমতি দিলে স্ক্রিনে ভেসে ওঠে
        vibrate: visible ? [] : [400, 150, 400, 150, 400],
        requireInteraction: important && !visible,
        timestamp: Date.now(),
        data: { url: './?tab=' + encodeURIComponent(tab) }
      });
    })
  );
});

// নোটিফিকেশনে চাপলে সাইটের ঠিক পাতাটা খোলে
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) { c.postMessage({ type: 'open-tab', url }); return c.focus(); }
      }
      return clients.openWindow ? clients.openWindow(url) : undefined;
    })
  );
});

// আগে নেটওয়ার্ক থেকে নতুন ফাইল, নেট না থাকলে তবেই ক্যাশ — তাই আপডেটের পর সবাই নতুন সংস্করণ পায়
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // ডাটাবেসের তথ্য (শুধু পড়া): নেট থাকলে নতুন, না থাকলে শেষবার দেখা তথ্য
  if (url.hostname === DATA_HOST) {
    if (!url.pathname.startsWith('/rest/v1/')) return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(DATA_CACHE).then((c) => c.put(req, copy)); }
          return res;
        })
        .catch(() => caches.open(DATA_CACHE).then((c) => c.match(req, { ignoreVary: true })).then((r) => r || Response.error()))
    );
    return;
  }

  const sameOrigin = url.origin === self.location.origin;
  // অন্য সাইটের ফাইল (ডিজাইন, ফন্ট, লাইব্রেরি) — নেট না থাকলেও যেন অ্যাপ খোলে
  const staticAsset = ['script', 'style', 'font'].includes(req.destination);
  if (!sameOrigin && !staticAsset) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok || (!sameOrigin && res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
  );
});
