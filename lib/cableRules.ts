// 🧮 SQ Cables-এর নিয়ম (ifza_settings.cable_rules, অ্যাডমিন বদলাতে পারেন)
// - কোম্পানি বিলে সবসময় দেয়: MRP থেকে ১০%, তারপর ৪% (cost_steps) — এটা আপনার কেনা দাম
// - তার পরের অফার বছর বছর বদলায়, ২-৩ ভাগে আসে (offers["বছর"]): প্রতিটা ভাগের %, শর্ত (বছরের টার্নওভার / মাসের টার্গেট / শর্ত নেই),
//   কখন পান (বছর শেষে / বিলেই), আর দোকানকে দেওয়া যাবে কি না (সবসময় / শুধু বড় অর্ডারে / না)
// - মেমোর সর্বনিম্ন দর = MRP × (১-১০%) × (১-৪%) × "সবসময়" ভাগগুলো; বড় অর্ডারে "বড় অর্ডারে" ভাগগুলোও
// - বাইরে থেকে কেনা লটের মাল (যেমন সেল সেন্টার ২২%): সর্বনিম্ন দর = সেই লটের কেনা দাম (এর নিচে নয়)
// ডেটাবেসও একই নিয়মে পরীক্ষা করে (ifza_cable_cap_guard): অ্যাডমিন ছাড়া কেউ সীমার বেশি ছাড়ে মেমো সেভ করতে পারে না।
import { supabase } from './supabase';

export type CableOffer = {
  name: string;
  pct: number;
  cond: 'year' | 'month' | 'none';
  target: number;
  paid: 'year_end' | 'bill';
  shop: 'always' | 'big' | 'never';
};
export type CableRules = {
  cost_steps: number[];
  cut_months: Record<string, number>;
  big_min: number;
  offers: Record<string, CableOffer[]>;
};
export type CableLot = {
  id: number; product_id: string; product_name: string; qty: number; sold: number; remaining: number; mrp: number;
  buy_pct: number; unit_cost: number; source: string; bought_on: string; note: string | null; closed: boolean; added_to_stock: boolean; created_by: string | null;
};

export const DEFAULT_OFFERS: CableOffer[] = [
  { name: 'বছরের টার্নওভার অফার', pct: 4, cond: 'year', target: 4800000, paid: 'year_end', shop: 'always' },
  { name: 'মাসের টার্গেট অফার', pct: 2, cond: 'month', target: 1065000, paid: 'year_end', shop: 'big' }
];
export const CABLE_DEFAULTS: CableRules = { cost_steps: [10, 4], cut_months: {}, big_min: 200000, offers: { '2026': DEFAULT_OFFERS } };

const num = (v: any, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const steps = (v: any, d: number[]) => Array.isArray(v) ? v.map(x => Number(x)).filter(x => Number.isFinite(x) && x >= 0 && x < 100) : d;
const normOffer = (x: any): CableOffer => ({
  name: String(x?.name || 'অফার'), pct: num(x?.pct, 0),
  cond: ['year', 'month', 'none'].includes(x?.cond) ? x.cond : 'none', target: num(x?.target, 0),
  paid: x?.paid === 'bill' ? 'bill' : 'year_end', shop: ['always', 'big', 'never'].includes(x?.shop) ? x.shop : 'never'
});

export const normalizeRules = (v: any): CableRules => {
  const o = v && typeof v === 'object' ? v : {};
  const cm: Record<string, number> = {};
  if (o.cut_months && typeof o.cut_months === 'object') Object.entries(o.cut_months).forEach(([k, x]) => { const n = Number(x); if (/^\d{4}-\d{2}$/.test(k) && Number.isFinite(n)) cm[k] = n; });
  const offers: Record<string, CableOffer[]> = {};
  if (o.offers && typeof o.offers === 'object') Object.entries(o.offers).forEach(([y, list]) => { if (/^\d{4}$/.test(y) && Array.isArray(list)) offers[y] = list.map(normOffer); });
  return { cost_steps: steps(o.cost_steps, CABLE_DEFAULTS.cost_steps), cut_months: cm, big_min: num(o.big_min, CABLE_DEFAULTS.big_min), offers };
};

/** এই বছরের অফার: সেই বছর না থাকলে আগের সবচেয়ে কাছের বছর, তাও না থাকলে সবচেয়ে পুরোনোটা (ডেটাবেসের নিয়মের মতো) */
export const offersFor = (r: CableRules, year: number): CableOffer[] => {
  const ys = Object.keys(r.offers).map(Number).sort((a, b) => a - b);
  if (!ys.length) return [];
  const y = [...ys].reverse().find(x => x <= year) ?? ys[0];
  return r.offers[String(y)] || [];
};

let cached: CableRules | null = null;
let cachedAt = 0;
export async function getCableRules(force = false): Promise<CableRules> {
  if (!force && cached && Date.now() - cachedAt < 60_000) return cached;
  try {
    const { data } = await supabase.from('ifza_settings').select('value').eq('key', 'cable_rules').maybeSingle();
    cached = (data as any)?.value ? normalizeRules((data as any).value) : CABLE_DEFAULTS;
  } catch { cached = cached || CABLE_DEFAULTS; }
  cachedAt = Date.now();
  return cached;
}

export async function saveCableRules(r: CableRules): Promise<void> {
  const { error } = await supabase.rpc('ifza_set_setting', { p_key: 'cable_rules', p_value: r });
  if (error) throw error;
  cached = r; cachedAt = Date.now();
}

export async function getOpenLots(): Promise<CableLot[]> {
  const { data, error } = await supabase.rpc('ifza_cable_lots_list', { p_open_only: true });
  if (error) return [];
  return (data || []) as CableLot[];
}

/** [10,4,4] -> 0.9 × 0.96 × 0.96 */
export const stepsFactor = (s: number[]) => s.reduce((f, p) => f * (1 - p / 100), 1);
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const pctOff = (f: number) => r2((1 - f) * 100);

/** দোকানকে কোন কোন ধাপ পর্যন্ত দেওয়া যায় */
export const shopSteps = (r: CableRules, year: number) => {
  const o = offersFor(r, year);
  return { base: [...r.cost_steps, ...o.filter(x => x.shop === 'always').map(x => x.pct)], big: o.filter(x => x.shop === 'big').map(x => x.pct) };
};

/** MRP থেকে প্রতিটা ধাপের পরের দাম: [{pct:10, price}, {pct:4, price}, ...] */
export const stepPrices = (mrp: number, s: number[]) => {
  let p = mrp; const out: { pct: number; price: number }[] = [];
  s.forEach(x => { p = p * (1 - x / 100); out.push({ pct: x, price: r2(p) }); });
  return out;
};

type Line = { action: string; qty: number; mrp?: any; tp?: any; sellingPrice: any; lotCost?: number | null };
/** কার্ট দেখে সীমা: স্বাভাবিক সর্বোচ্চ ছাড়ে মেমোর দাম বড় অর্ডারের সীমা ছুঁলে বাড়তি %; লটের লাইনে লটের কেনা দাম পর্যন্ত */
export function cableCap(cart: Line[], r: CableRules, year: number, globalPct = 0) {
  const st = shopSteps(r, year);
  const baseF = stepsFactor(st.base);
  const bigX = stepsFactor(st.big);
  const bigF = baseF * bigX;
  let saleMrp = 0, retCredit = 0;
  cart.forEach(i => {
    const m = Number(i.mrp) || Number(i.tp) || 0;
    if (i.action === 'SALE') saleMrp += m * (Number(i.qty) || 0);
    else if (i.action === 'RETURN') retCredit += (Number(i.sellingPrice) || 0) * (Number(i.qty) || 0);
  });
  const baseValue = saleMrp * baseF;
  const big = bigX < 1 && baseValue >= r.big_min;
  const f = big ? bigF : baseF;
  const floorOf = (i: Line) => {
    const m = Number(i.mrp) || Number(i.tp) || 0;
    const co = r2(m * f);
    return i.lotCost != null && i.lotCost > 0 ? Math.min(co, Number(i.lotCost)) : co;
  };
  const badLines = cart.map((i, idx) => i.action === 'SALE' && (Number(i.mrp) || Number(i.tp)) > 0 && Number(i.sellingPrice) < floorOf(i) - 0.5 ? idx : -1).filter(x => x >= 0);
  let lines = 0, minLines = 0;
  cart.forEach(i => {
    const q = Number(i.qty) || 0;
    if (i.action === 'SALE') { lines += (Number(i.sellingPrice) || 0) * q; minLines += floorOf(i) * q; }
    else if (i.action === 'RETURN') lines -= (Number(i.sellingPrice) || 0) * q;
  });
  const subtotalMrp = cart.reduce((s, i) => i.action === 'REPLACE' ? s : s + (i.action === 'RETURN' ? -1 : 1) * (Number(i.tp) || 0) * (Number(i.qty) || 0), 0);
  const net = lines - (subtotalMrp > 0 ? subtotalMrp * globalPct / 100 : 0);
  const minNet = r2(minLines - retCredit);
  const totalBad = saleMrp > 0 && net < minNet - 1;
  return { st, baseF, bigF, f, big, saleMrp, baseValue, badLines, floorOf, net, minNet, totalBad, over: badLines.length > 0 || totalBad, maxPct: pctOff(f) };
}
