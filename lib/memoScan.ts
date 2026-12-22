import { supabase } from './supabase';

// 📷 মেমোর ছবি → সার্ভারে AI দিয়ে পড়া (api/memo-scan)। কিছুই সেভ হয় না।

// ফোনের বড় ছবি ছোট করে পাঠাই (দ্রুত আর কম খরচ), লেখা পড়ার মতো পরিষ্কার রেখে
export const shrinkImage = (file: File, max = 2000): Promise<string> => new Promise((res, rej) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const ctx = c.getContext('2d');
    if (!ctx) { URL.revokeObjectURL(url); return rej(new Error('ছবি খোলা যায়নি')); }
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    res(c.toDataURL('image/jpeg', 0.85));
  };
  img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('এটা ছবি নয় বা খোলা যায়নি')); };
  img.src = url;
});

export type ScannedItem = { text: string; qty: number; rate: number | null; amount: number | null; action: 'SALE' | 'RETURN' | 'REPLACE'; productId: string | null; sure: boolean };
export type ScannedMemo = {
  shopText: string; customer: { id: string; name: string; address: string } | null; shopSure: boolean; dateText: string;
  memoTotal: number | null; cashReceived: number | null; discountPercent: number | null; note: string; items: ScannedItem[];
};

export const scanMemo = async (company: string, image: string): Promise<{ memos: ScannedMemo[]; cost: number | null }> => {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('লগইনের মেয়াদ শেষ, আবার লগইন করুন');
  const r = await fetch('/api/memo-scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ company, image })
  });
  const j = await r.json().catch(() => ({ error: `সার্ভারের উত্তর বোঝা যায়নি (${r.status})` }));
  if (!r.ok || j.error) throw new Error(j.error || `সমস্যা (${r.status})`);
  return { memos: j.memos || [], cost: j.usage?.cost ?? null };
};
