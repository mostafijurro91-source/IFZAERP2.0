import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// 📲 "হোম স্ক্রিনে বসান" বোতামের জন্য ব্রাউজারের ইনস্টল সুযোগটা ধরে রাখি
window.addEventListener('beforeinstallprompt', (e: any) => {
  e.preventDefault();
  (window as any).__ifzaInstallPrompt = e;
  window.dispatchEvent(new Event('ifza-install-ready'));
});

// 🚀 Service Worker Registration for PWA Support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js')
      .then(reg => console.log('✅ Service Worker Registered:', reg.scope))
      .catch(err => console.log('❌ Service Worker Registration Failed:', err));
  });
}

const rootElement = document.getElementById('root');
if (rootElement) {
  try {
    const root = createRoot(rootElement);
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  } catch (err: any) {
    console.error("Critical mount error:", err);
    // This will trigger the window.onerror in index.html
    throw err;
  }
}
