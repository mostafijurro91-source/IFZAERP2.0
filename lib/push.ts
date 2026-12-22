import { supabase } from './supabase';

// 📲 ফোনের নোটিফিকেশন (Web Push)। সাইট বন্ধ থাকলেও ফোনের উপরের নোটিফিকেশন বারে আসে।
// এটা শুধু "পাবলিক" চাবি (গোপন নয়); গোপন চাবি সার্ভারে থাকে।
const VAPID_PUBLIC = 'BKznNLWlop6yx_HVIlHoFeO1Sn_d4Xc6-Dvt4Ibo7oV2co_D5TEB7yvpadecgXr1klWsSfK2Tw4DewRlYcL6VRY';

const b64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
};
const bufToB64 = (buf: ArrayBuffer | null) => buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '';

export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const pushPermission = (): NotificationPermission | 'unsupported' => (pushSupported() ? Notification.permission : 'unsupported');

/** কোথায় আটকাল তা সার্ভারে লিখে রাখে (কারণ খুঁজতে); ব্যর্থ হলেও কিছু আটকায় না */
export const reportPush = (stage: string, err?: unknown) => {
  try {
    const msg = err == null ? null : String((err as any)?.message || err).slice(0, 500);
    supabase.rpc('ifza_push_report', { p_stage: stage, p_err: msg, p_ua: navigator.userAgent.slice(0, 200) }).then(() => {}, () => {});
  } catch { /* ignore */ }
};

const withTimeout = <T,>(p: Promise<T>, ms: number, label: string): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(label)), ms))]);

/** সার্ভিস ওয়ার্কার চালু আছে কি না নিশ্চিত করে; না থাকলে আবার বসায় */
const getRegistration = async (): Promise<ServiceWorkerRegistration> => {
  let reg = await navigator.serviceWorker.getRegistration();
  if (!reg) reg = await navigator.serviceWorker.register('sw.js');
  if (reg.active) return reg;
  return withTimeout(navigator.serviceWorker.ready, 15000, 'সার্ভিস ওয়ার্কার চালু হয়নি (পাতাটা একবার বন্ধ করে আবার খুলুন)');
};

/** ফোনটাকে নোটিফিকেশনের তালিকায় যোগ করে। ask=true হলে অনুমতি চাইবে (বোতাম চাপার পরেই ডাকতে হয়)। */
export const ensurePushSubscription = async (ask: boolean): Promise<{ ok: boolean; reason?: string }> => {
  if (!pushSupported()) { if (ask) reportPush('unsupported'); return { ok: false, reason: 'unsupported' }; }
  let perm = Notification.permission;
  if (perm === 'default' && ask) {
    try { perm = await Notification.requestPermission(); } catch (e) { reportPush('permission', e); }
  }
  if (perm !== 'granted') { if (ask) reportPush('permission', perm); return { ok: false, reason: perm }; }
  let stage = 'sw';
  try {
    const reg = await getRegistration();
    stage = 'subscribe';
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await withTimeout(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) }), 20000, 'ফোনের নোটিফিকেশন সার্ভিস সাড়া দেয়নি');
    stage = 'save';
    const { error } = await supabase.rpc('ifza_push_subscribe', {
      p_endpoint: sub.endpoint, p_p256dh: bufToB64(sub.getKey('p256dh')), p_auth: bufToB64(sub.getKey('auth')), p_ua: navigator.userAgent.slice(0, 200),
    });
    if (error) { reportPush('save', error.message); return { ok: false, reason: error.message }; }
    try { localStorage.setItem('ifza_push_on', '1'); } catch { /* ignore */ }
    if (ask) reportPush('ok');
    return { ok: true };
  } catch (e: any) {
    reportPush(stage, e);
    return { ok: false, reason: e?.message || String(e) };
  }
};

export const isPushSubscribed = async () => {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  try {
    // সার্ভিস ওয়ার্কার তৈরি না হলে ready কখনো শেষ হয় না; তাই ৪ সেকেন্ড পর হাল ছেড়ে দেয়
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
    return !!(reg && (await reg.pushManager.getSubscription()));
  } catch { return false; }
};

/** ঘটনা ঘটার পর অন্যদের ফোনে নোটিফিকেশন পাঠাতে সার্ভারকে জানায় (ব্যর্থ হলেও কাজ আটকায় না)। */
export const notifyPush = (event: 'chat' | 'team' | 'order_status' | 'order_delivery' | 'collection' | 'test', id?: string | number) =>
  supabase.functions.invoke('ifza-push', { body: { event, id: id ?? '' } }).then(r => r.data).catch(() => null);
