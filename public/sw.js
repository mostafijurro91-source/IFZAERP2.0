
const CACHE_NAME = 'ifza-pwa-v4.9.1'; // নতুন সংস্করণে নাম বদলালে পুরনো ক্যাশ মুছে যায়
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  'https://cdn.tailwindcss.com'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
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
      return self.registration.showNotification(title, {
        body: data.body || data.message || '',
        icon: './icon-192.png',
        badge: './icon-192.png',
        tag: data.tag || ('ifza-' + Date.now()),
        renotify: true,
        silent: visible,
        vibrate: visible ? [] : [200, 100, 200],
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
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok && new URL(event.request.url).origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((r) => r || caches.match('./index.html')))
  );
});
