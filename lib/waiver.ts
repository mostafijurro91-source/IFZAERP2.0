// মকুব/ছাড়: দোকান মেমোর চেয়ে অল্প কম দিলে (যেমন ১৫৫-র বদলে ১৫০) সেই কম অংশটা আলাদা রেকর্ড হিসেবে রাখা।
// SR/ডেলিভারি জমার সময় "কত টাকা কম দিল" লেখেন, অ্যাডমিন অনুমোদন করলে ifza_waive চলে।
// এতে দুটো রেকর্ড হয়: লেনদেনে "🤝 মকুব" (বাকি কমে, নগদ আদায়ে গোনা হয় না) আর খরচের খাতায় WAIVER (লাভ থেকে বাদ)।
// কিছুই মোছা হয় না; প্রতিটা মকুব কে, কবে, কোন দোকানে, কত টাকা — সব আলাদা থাকে।
import { supabase } from './supabase';

let cachedMax: number | null = null;
let cachedAt = 0;

export async function getWaiverMax(force = false): Promise<number> {
  if (!force && cachedMax !== null && Date.now() - cachedAt < 60_000) return cachedMax;
  try {
    const { data } = await supabase.from('ifza_settings').select('value').eq('key', 'waiver_max').maybeSingle();
    const n = Number((data as any)?.value);
    cachedMax = Number.isFinite(n) && n >= 0 ? n : 20;
  } catch { cachedMax = cachedMax ?? 20; }
  cachedAt = Date.now();
  return cachedMax;
}

export async function setWaiverMax(n: number): Promise<void> {
  const { error } = await supabase.rpc('ifza_set_setting', { p_key: 'waiver_max', p_value: n });
  if (error) throw error;
  cachedMax = n; cachedAt = Date.now();
}

/** লেনদেনটা কি মকুবের রেকর্ড? (নগদ আদায়ের যোগফলে এটা ধরা হয় না) */
export const isWaiverTx = (tx: any): boolean => tx?.payment_type === 'COLLECTION' && (tx?.meta?.waiver === true || tx?.meta?.waiver === 'true');

/** জমার অনুরোধে লেখা "কম দিল" অঙ্ক */
export const requestShort = (req: any): number => {
  const n = Number(req?.meta?.short ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

export async function recordWaiver(opts: { customerId: string; company: string; amount: number; note?: string; memo?: string | null; requestedBy?: string | null }): Promise<string> {
  const { data, error } = await supabase.rpc('ifza_waive', {
    p_customer: opts.customerId,
    p_company: opts.company,
    p_amount: opts.amount,
    p_note: opts.note || null,
    p_memo: opts.memo || null,
    p_requested_by: opts.requestedBy || null,
  });
  if (error) throw error;
  return String(data);
}

// ───────── জমার নগদ ছাড়া অংশ (রিপ্লেস মাল, গিফট, ফেরত মাল) ─────────
// দোকানের বাকি এগুলো দিয়েও কমে, কিন্তু "আদায়/কালেকশন" মানে শুধু হাতে পাওয়া নগদ টাকা।
export type ExtraLine = { id: string; name: string; qty: number; price: number };
export type DepositExtras = { replace: ExtraLine[]; gift: number; gift_note?: string; ret: ExtraLine[] };
export const emptyExtras = (): DepositExtras => ({ replace: [], gift: 0, gift_note: '', ret: [] });

/** লেনদেনটা কি নগদ ছাড়া (রিপ্লেস/গিফট) আদায়? */
export const nonCashKind = (tx: any): 'REPLACE' | 'GIFT' | null => {
  if (tx?.payment_type !== 'COLLECTION') return null;
  const k = String(tx?.meta?.noncash || '');
  return k === 'REPLACE' || k === 'GIFT' ? k : null;
};
/** নগদ আদায়ের যোগফলে ধরা হবে না: মকুব, রিপ্লেস মাল নিয়ে টাকা কাটা, গিফট */
export const isNonCashTx = (tx: any): boolean => isWaiverTx(tx) || nonCashKind(tx) !== null;
export const nonCashLabel = (tx: any): string => isWaiverTx(tx) ? '🤝 মকুব' : nonCashKind(tx) === 'REPLACE' ? '🔁 রিপ্লেস' : nonCashKind(tx) === 'GIFT' ? '🎁 গিফট' : '';

const lineTotal = (l: ExtraLine[]) => Math.round(l.reduce((s, x) => s + (Number(x.qty) || 0) * (Number(x.price) || 0), 0) * 100) / 100;
const cleanLines = (v: any): ExtraLine[] => Array.isArray(v) ? v.filter(x => x && x.id && Number(x.qty) > 0).map(x => ({ id: String(x.id), name: String(x.name || ''), qty: Math.round(Number(x.qty)), price: Math.round(Number(x.price || 0) * 100) / 100 })) : [];

/** জমার অনুরোধে লেখা নগদ ছাড়া অংশ */
export const requestExtras = (req: any): DepositExtras => {
  const m = req?.meta || {};
  const g = Number(m.gift || 0);
  return { replace: cleanLines(m.replace), gift: Number.isFinite(g) && g > 0 ? Math.round(g * 100) / 100 : 0, gift_note: m.gift_note || '', ret: cleanLines(m.ret) };
};
export const extrasTotals = (e: DepositExtras) => {
  const replace = lineTotal(e.replace), ret = lineTotal(e.ret), gift = Number(e.gift) || 0;
  return { replace, ret, gift, total: Math.round((replace + ret + gift) * 100) / 100 };
};
export const hasExtras = (e: DepositExtras) => e.replace.length > 0 || e.ret.length > 0 || (Number(e.gift) || 0) > 0;
/** অনুরোধের meta-তে রাখার মতো করে (খালি হলে কিছু না) */
export const extrasMeta = (e: DepositExtras): Record<string, any> => {
  const out: Record<string, any> = {};
  if (e.replace.length) out.replace = cleanLines(e.replace);
  if ((Number(e.gift) || 0) > 0) { out.gift = Math.round(Number(e.gift) * 100) / 100; if (e.gift_note?.trim()) out.gift_note = e.gift_note.trim(); }
  if (e.ret.length) out.ret = cleanLines(e.ret);
  return out;
};
export const linesText = (l: ExtraLine[]) => l.map(x => `${x.name} ${x.qty} পিস`).join(', ');
/** এক লাইনে: "রিপ্লেস ৳১৩৫ (GLS 5 পিস) • গিফট ৳২০০ • ফেরত ৳১১৪" */
export const extrasSummary = (e: DepositExtras): string => {
  const t = extrasTotals(e); const parts: string[] = [];
  if (e.replace.length) parts.push(`🔁 রিপ্লেস ৳${t.replace.toLocaleString()} (${linesText(e.replace)})`);
  if (t.gift > 0) parts.push(`🎁 গিফট ৳${t.gift.toLocaleString()}`);
  if (e.ret.length) parts.push(`↩️ ফেরত মাল ৳${t.ret.toLocaleString()} (${linesText(e.ret)})`);
  return parts.join(' • ');
};

/** অ্যাডমিন অনুমোদনের সময়: নগদ ছাড়া অংশগুলো ডেটাবেসে লেখা (রিপ্লেস তালিকা, গিফট খরচ, ফেরতের মেমো) */
export async function recordDepositExtras(opts: { customerId: string; company: string; extras: DepositExtras; memo?: string | null; requestedBy?: string | null; cash?: number }) {
  const { data, error } = await supabase.rpc('ifza_deposit_extras', {
    p_customer: opts.customerId, p_company: opts.company, p_memo: opts.memo || null, p_requested_by: opts.requestedBy || null,
    p_replace: cleanLines(opts.extras.replace), p_gift: Number(opts.extras.gift) || 0, p_gift_note: opts.extras.gift_note || null,
    p_return: cleanLines(opts.extras.ret), p_cash: opts.cash || 0,
  });
  if (error) throw error;
  return data as any;
}
