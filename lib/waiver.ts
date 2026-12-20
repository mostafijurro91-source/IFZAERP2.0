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
