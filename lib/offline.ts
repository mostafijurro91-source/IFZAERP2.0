import { useEffect, useState } from 'react';

/** নেট নেই অবস্থায় দেখানোর জন্য জমা রাখা তথ্য মুছে দেয় (লগ-আউটের সময়, যাতে পরের জন অন্যের তথ্য না দেখে) */
export const clearOfflineData = async () => {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'clear-data' });
    if ('caches' in window) await caches.delete('ifza-data-v1');
  } catch { /* ignore */ }
};

/** ফোনে নেট আছে কি না */
export const useOnline = () => {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
};

/** IFZA ERP-র Android অ্যাপের ভিতরে খোলা হয়েছে কি না (অ্যাপ একবার খুললে এই ফোনে মনে রাখে) */
export const isInAndroidApp = () => {
  try {
    if (document.referrer.startsWith('android-app://com.ifzaerp.app')) localStorage.setItem('ifza_in_app', '1');
    return localStorage.getItem('ifza_in_app') === '1';
  } catch { return false; }
};

/** Android ফোনে ব্রাউজার দিয়ে খোলা হয়েছে, অ্যাপ দিয়ে নয় (তখন অ্যাপ নামানোর বোতাম দেখায়) */
export const canOfferAndroidApp = () => {
  try { return /Android/i.test(navigator.userAgent) && !isInAndroidApp(); } catch { return false; }
};

export const APK_URL = '/ifza-erp.apk';
