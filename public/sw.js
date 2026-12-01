
const CACHE_NAME = 'ifza-pwa-v4.8.0'; // নতুন সংস্করণে নাম বদলালে পুরনো ক্যাশ মুছে যায়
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

// 🔔 Listen for background push events
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : { title: 'IFZA Electronics', message: 'নতুন একটি নোটিফিকেশন এসেছে!' };
  
  const options = {
    body: data.message,
    icon: 'https://r.jina.ai/i/0f7939be338446b5a32b904586927500',
    badge: 'https://r.jina.ai/i/0f7939be338446b5a32b904586927500',
    vibrate: [200, 100, 200],
    data: { url: './index.html' },
    actions: [
      { action: 'open', title: 'চেক করুন ➔' }
    ]
  };

  event.waitUntil(
    self.registration.showNotification(data.title, options)
  );
});

// Handle notification click
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window' }).then((clientList) => {
      for (const client of clientList) {
        if (client.url === event.notification.data.url && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(event.notification.data.url);
      }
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
