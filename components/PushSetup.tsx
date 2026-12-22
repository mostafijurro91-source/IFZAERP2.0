import React, { useEffect, useState } from 'react';
import { APK_URL, isInAndroidApp } from '../lib/offline';
import { ensurePushSubscription, isIOS, isPushSubscribed, isStandalone, notifyPush, pushPermission, pushSupported } from '../lib/push';

// 📲 ড্যাশবোর্ডের উপরে ছোট কার্ড: এই ফোনে নোটিফিকেশন চালু করা, পরীক্ষা করা আর হোম স্ক্রিনে বসানো।

const SETUP_HIDE_KEY = 'ifza_push_card_hidden';
const APK_HIDE_KEY = 'ifza_apk_card_hidden';

const PushSetup: React.FC = () => {
  const [state, setState] = useState<'loading' | 'on' | 'off' | 'denied' | 'unsupported' | 'ios_install'>('loading');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [canInstall, setCanInstall] = useState<boolean>(!!(window as any).__ifzaInstallPrompt);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(SETUP_HIDE_KEY) === '1'; } catch { return false; } });
  const inApp = isInAndroidApp();
  // Android ফোনে ব্রাউজার দিয়ে খুললে অ্যাপ নামানোর বোতাম দেখায়
  const [showApk, setShowApk] = useState(() => {
    try { return /Android/i.test(navigator.userAgent) && !inApp && !isStandalone() && localStorage.getItem(APK_HIDE_KEY) !== '1'; } catch { return false; }
  });

  const refresh = async () => {
    if (isIOS() && !isStandalone()) return setState('ios_install');
    if (!pushSupported()) return setState('unsupported');
    const p = pushPermission();
    if (p === 'denied') return setState('denied');
    setState((await isPushSubscribed()) ? 'on' : 'off');
  };

  useEffect(() => {
    refresh();
    const onPrompt = () => setCanInstall(true);
    window.addEventListener('ifza-install-ready', onPrompt);
    return () => window.removeEventListener('ifza-install-ready', onPrompt);
  }, []);

  const turnOn = async () => {
    setBusy(true); setMsg('');
    const r = await ensurePushSubscription(true);
    setBusy(false);
    if (r.ok) { setState('on'); setMsg('চালু হয়েছে। এখন "পরীক্ষা" চাপুন, ফোনের উপরে একটা নোটিফিকেশন আসবে।'); }
    else if (r.reason === 'denied') setState('denied');
    else setMsg('চালু হয়নি: ' + (r.reason || ''));
  };

  const test = async () => {
    setBusy(true); setMsg('');
    const r: any = await notifyPush('test');
    setBusy(false);
    if (r?.ok && r.sent > 0) setMsg('পাঠানো হয়েছে ✅ কয়েক সেকেন্ডের মধ্যে ফোনের উপরে আসবে।');
    else if (r?.ok) setMsg('এই ফোনটা তালিকায় পাওয়া যায়নি। "চালু করুন" আবার চাপুন।');
    else setMsg('পরীক্ষা পাঠানো যায়নি' + (r?.error ? `: ${r.error}` : ''));
  };

  const install = async () => {
    const ev = (window as any).__ifzaInstallPrompt;
    if (!ev) return;
    ev.prompt();
    try { await ev.userChoice; } catch { /* ignore */ }
    (window as any).__ifzaInstallPrompt = null;
    setCanInstall(false);
  };

  if (state === 'loading') return null;
  if (state === 'on' && hidden && !canInstall && !showApk) return null;

  const box = 'bg-white rounded-2xl border border-slate-200 p-4 mb-4 space-y-2';
  const btn = 'px-4 py-2 rounded-xl text-[12px] font-black disabled:opacity-60';

  return (
    <div className={box}>
      {state === 'on' && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex-1 text-[13px] font-black text-emerald-700">✅ এই ফোনে নোটিফিকেশন চালু আছে</p>
          <button onClick={test} disabled={busy} className={`${btn} bg-slate-100 text-slate-700`}>পরীক্ষা</button>
          <button onClick={() => { setHidden(true); try { localStorage.setItem(SETUP_HIDE_KEY, '1'); } catch { /* ignore */ } }} className="text-slate-400 font-black px-2">✕</button>
        </div>
      )}
      {state === 'off' && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex-1 text-[13px] font-black text-slate-800">🔔 সাইট বন্ধ থাকলেও ফোনের উপরে নোটিফিকেশন পেতে চালু করুন</p>
          <button onClick={turnOn} disabled={busy} className={`${btn} bg-blue-600 text-white`}>{busy ? '…' : 'চালু করুন'}</button>
        </div>
      )}
      {state === 'denied' && (
        <p className="text-[12px] font-bold text-rose-700">{inApp
          ? '🔕 এই ফোনে অ্যাপের নোটিফিকেশন বন্ধ করা আছে। ফোনের Settings → Apps → IFZA ERP → Notifications চালু করে অ্যাপটা আবার খুলুন।'
          : '🔕 এই ফোনে নোটিফিকেশন বন্ধ করা আছে। Chrome-এ ঠিকানার পাশের 🔒 চিহ্নে চাপুন → "Notifications" → "Allow", তারপর পাতাটা আবার খুলুন।'}</p>
      )}
      {state === 'unsupported' && (
        <p className="text-[12px] font-bold text-slate-500">এই ব্রাউজারে ফোনের নোটিফিকেশন চলে না। ফোনে Google Chrome দিয়ে ifzaerp.com খুলুন।</p>
      )}
      {state === 'ios_install' && (
        <p className="text-[12px] font-bold text-slate-600">📱 আইফোনে নোটিফিকেশন পেতে আগে সাইটটা হোম স্ক্রিনে বসাতে হয়: Safari-র নিচের শেয়ার বোতাম (⬆️) → "Add to Home Screen"। তারপর হোম স্ক্রিনের IFZA ERP থেকে খুলে এখানে "চালু করুন" চাপুন।</p>
      )}
      {showApk && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <p className="flex-1 text-[12px] font-bold text-slate-600">📱 IFZA ERP-র Android অ্যাপ নামিয়ে ফোনে বসান: এক চাপে খুলবে, নোটিফিকেশন আসবে।</p>
          <a href={APK_URL} download="IFZA-ERP.apk" className={`${btn} bg-emerald-600 text-white`}>অ্যাপ নামান</a>
          <button onClick={() => { setShowApk(false); try { localStorage.setItem(APK_HIDE_KEY, '1'); } catch { /* ignore */ } }} className="text-slate-400 font-black px-2">✕</button>
        </div>
      )}
      {canInstall && !showApk && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <p className="flex-1 text-[12px] font-bold text-slate-600">📲 ERP-টা অ্যাপের মতো হোম স্ক্রিনে বসিয়ে নিন, এক চাপে খুলবে।</p>
          <button onClick={install} className={`${btn} bg-slate-900 text-white`}>হোম স্ক্রিনে বসান</button>
        </div>
      )}
      {msg && <p className="text-[12px] font-bold text-slate-600">{msg}</p>}
    </div>
  );
};

export default PushSetup;
