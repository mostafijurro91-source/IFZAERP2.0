import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import MenuDemo from './components/MenuDemo';
import './index.css';
import { installTapGlow } from './lib/tapGlow';

installTapGlow(); // বোতামে চাপের নরম ঢেউ

// 📲 "হোম স্ক্রিনে বসান" বোতামের জন্য ব্রাউজারের ইনস্টল সুযোগটা ধরে রাখি
window.addEventListener('beforeinstallprompt', (e: any) => {
  e.preventDefault();
  (window as any).__ifzaInstallPrompt = e;
  window.dispatchEvent(new Event('ifza-install-ready'));
});

// 🚀 Service Worker Registration for PWA Support
if ('serviceWorker' in navigator && !location.search.includes('demo=menu')) {
  window.addEventListener('load', () => {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js')
      .then(reg => {
        console.log('✅ Service Worker Registered:', reg.scope);
        // 🔄 নতুন সংস্করণ এল কি না মাঝে মাঝে দেখে (অ্যাপ সারাদিন খোলা থাকলেও পুরোনোটা চলে না)
        const check = () => { reg.update().catch(() => {}); };
        setInterval(check, 10 * 60 * 1000);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      })
      .catch(err => console.log('❌ Service Worker Registration Failed:', err));
    // নতুন সংস্করণ চালু হলে: পাতা পেছনে থাকলে সাথে সাথে, সামনে থাকলে পরের বার ফিরে এলে নতুনটা খোলে
    let reloaded = false;
    let pending = false;
    // অর্ডার লেখার ঘর খোলা থাকলে নতুন সংস্করণের জন্য পাতা নতুন করে খোলে না (লেখা হারাবে না)
    const doReload = () => { if (reloaded) return; if (document.querySelector('[data-keep-open]')) { pending = true; return; } reloaded = true; window.location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return; // প্রথমবার বসানোর সময় নয়
      if (document.visibilityState === 'hidden') doReload(); else pending = true;
    });
    document.addEventListener('visibilitychange', () => { if (pending && document.visibilityState === 'visible') doReload(); });
  });
}

const rootElement = document.getElementById('root');
if (rootElement) {
  try {
    const root = createRoot(rootElement);
    root.render(
      <React.StrictMode>
        {location.search.includes('demo=menu') ? <MenuDemo /> : <App />}
      </React.StrictMode>
    );
  } catch (err: any) {
    console.error("Critical mount error:", err);
    // This will trigger the window.onerror in index.html
    throw err;
  }
}
