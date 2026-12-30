import { supabase } from './supabase';

// 💡 ট্রান্সটেক লাইটের মাসের ফ্রি-পিস অফার → প্রতি পিসের আসল দাম (ETP)
// হিসাব (কোম্পানির ETP ফাইলও এভাবেই করে, পয়সা পর্যন্ত মেলে):
//   আসল দাম = TP − (কয়টা ফ্রি × ফ্রি পণ্যের আসল দাম) ÷ কত পিস
//   একই পণ্য ফ্রি হলে: আসল দাম = TP × কত পিস ÷ (কত পিস + কয়টা ফ্রি)
// ডাটাবেসের ifza_light_offer_calc একই হিসাব করে; এখানেরটা শুধু সেভের আগে দেখানোর জন্য।

export type LightGroup = { key: string; label: string; pattern: string };
export const LIGHT_GROUPS: LightGroup[] = [
  { key: 'bright', label: 'LED Bright Bulb (Bright 3W, 7W…)', pattern: '^Bright [0-9.]+\\s*W' },
  { key: 'bright_power', label: 'LED Bright Power Bulb', pattern: '^Bright Power ' },
  { key: 'green_power', label: 'LED Green Power Bulb', pattern: '^Green Power ' },
  { key: 'backup', label: 'LED Backup Bulb', pattern: '^Backup ' },
  { key: 'candle', label: 'Candle LED Bulb', pattern: '^Candle ' },
  { key: 'surface', label: 'LED Surface Panel', pattern: '^Surface Panel ' },
  { key: 'conceal', label: 'LED Conceal Panel', pattern: '^Conceal Panel ' },
  { key: 'down', label: 'LED Down Light', pattern: 'Down Light' },
  { key: 'spot', label: 'LED Spot Light', pattern: 'Spot Light' },
  { key: 'flood', label: 'Flood Light', pattern: 'Flood Light' },
  { key: 't8', label: 'LED T8 টিউব (LED 10W T8…)', pattern: '^LED [0-9.]+\\s*W T8' },
  { key: 'green_tube', label: 'Green LED টিউব (T5/T8)', pattern: '^Green LED ' },
  { key: 'power_tube', label: 'Power Tube', pattern: '^Power Tube ' },
  { key: 'sb3d', label: 'SB 3D / 3D+ টিউব', pattern: '^SB 3D' },
  { key: 'power_glow', label: 'SB Power Glow টিউব', pattern: '^SB Power Glow' },
  { key: 'slim', label: 'Slim Oval / Square টিউব', pattern: '^Slim ' },
  { key: 'gls', label: 'GLS Bulb', pattern: 'GLS Bulb' },
];
export const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const groupOfPattern = (p: string) => LIGHT_GROUPS.find(g => g.pattern === p) || null;
export const customPattern = (nameStart: string) => '^' + escRe(nameStart.trim());
export const patternLabel = (p: string) => groupOfPattern(p)?.label || (p.startsWith('^') ? `নাম শুরু: ${p.slice(1).replace(/\\(.)/g, '$1')}` : `নামে আছে: ${p}`);

export const wattOf = (name: string): number | null => {
  const m = /([0-9]+(?:\.[0-9]+)?)\s*[wW]/.exec(name || '');
  return m ? Number(m[1]) : null;
};

export type LightProduct = { id: string; name: string; tp: number; etp: number; db_price: number; stock: number };
export type OfferRow = {
  id?: number; title: string; name_pattern: string; watt_min: number | null; watt_max: number | null;
  slab: number; free_qty: number; free_product_id: string | null; valid_from: string; valid_to: string;
  single_memo: boolean; active: boolean; sort: number; note?: string;
};
export type CalcLine = {
  rowIndex: number; product: LightProduct; watt: number | null; tp: number; eff: number; off: number;
  freeName: string; same: boolean; dp: number; dpEff: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export const rowMatches = (r: OfferRow, p: LightProduct) => {
  let re: RegExp;
  try { re = new RegExp(r.name_pattern, 'i'); } catch { return false; }
  if (!re.test(p.name)) return false;
  const w = wattOf(p.name);
  if (r.watt_min != null && (w == null || w < r.watt_min)) return false;
  if (r.watt_max != null && (w == null || w > r.watt_max)) return false;
  return true;
};

// দেওয়া তারিখে যে সারিগুলো চালু, সেগুলো ধরে প্রতিটা মেলানো পণ্যের আসল দাম
export const calcOffers = (rows: OfferRow[], products: LightProduct[], date: string): CalcLine[] => {
  const live = rows.map((r, i) => ({ r, i })).filter(x => x.r.active && x.r.valid_from <= date && date <= x.r.valid_to && x.r.slab > 0 && x.r.free_qty > 0)
    .sort((a, b) => (a.r.sort - b.r.sort) || ((a.r.id ?? 1e9 + a.i) - (b.r.id ?? 1e9 + b.i)));
  const byId = new Map(products.map(p => [p.id, p]));
  const match = new Map<string, { r: OfferRow; i: number }>();
  products.forEach(p => { const hit = live.find(x => rowMatches(x.r, p)); if (hit) match.set(p.id, hit); });
  const e = new Map<string, number>(), c = new Map<string, number>();
  match.forEach((_, pid) => { const p = byId.get(pid)!; e.set(pid, p.tp); c.set(pid, p.db_price); });
  for (let k = 0; k < 40; k++) {
    match.forEach(({ r }, pid) => {
      const p = byId.get(pid)!;
      const fid = r.free_product_id || pid;
      if (fid === pid) { e.set(pid, p.tp * r.slab / (r.slab + r.free_qty)); c.set(pid, p.db_price * r.slab / (r.slab + r.free_qty)); }
      else {
        const f = byId.get(fid);
        const fe = e.get(fid) ?? (f ? f.tp : 0), fc = c.get(fid) ?? (f ? f.db_price : 0);
        e.set(pid, p.tp - r.free_qty * fe / r.slab); c.set(pid, p.db_price - r.free_qty * fc / r.slab);
      }
    });
  }
  const out: CalcLine[] = [];
  match.forEach(({ r, i }, pid) => {
    const p = byId.get(pid)!; const fid = r.free_product_id || pid; const same = fid === pid;
    out.push({ rowIndex: i, product: p, watt: wattOf(p.name), tp: p.tp, eff: r2(e.get(pid)!), off: r2(p.tp - e.get(pid)!),
      freeName: same ? 'একই পণ্য' : (byId.get(fid)?.name || '?'), same, dp: p.db_price, dpEff: p.db_price > 0 ? r2(c.get(pid)!) : 0 });
  });
  return out.sort((a, b) => (a.rowIndex - b.rowIndex) || ((a.watt ?? 0) - (b.watt ?? 0)) || a.product.name.localeCompare(b.product.name));
};

// সোজা ক্যালকুলেটর: TP, কত পিস, কয়টা ফ্রি, ফ্রি পণ্যের দাম (খালি = একই পণ্য)
export const quickCalc = (tp: number, slab: number, free: number, freePrice: number | null) => {
  if (!(tp > 0) || !(slab > 0) || !(free > 0)) return null;
  const eff = freePrice == null ? tp * slab / (slab + free) : tp - free * freePrice / slab;
  return { eff: r2(eff), off: r2(tp - eff), memo: r2(eff * slab) };
};

// 📷 অফারের ছবি → সার্ভারে AI দিয়ে পড়া (api/offer-scan)। কিছুই সেভ হয় না।
export type ScannedOffer = {
  product_text: string; group_key: string | null; watt_min: number | null; watt_max: number | null;
  slab: number | null; free_qty: number | null; free_text: string; free_same: boolean; free_product_id: string | null;
  valid_from: string | null; valid_to: string | null; single_memo: boolean; sure: boolean;
};
export const scanOffer = async (image: string): Promise<{ offers: ScannedOffer[]; month: string | null; note: string }> => {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('লগইনের মেয়াদ শেষ, আবার লগইন করুন');
  const r = await fetch('/api/offer-scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ image, groups: LIGHT_GROUPS.map(g => ({ key: g.key, label: g.label })) })
  });
  const j = await r.json().catch(() => ({ error: `সার্ভারের উত্তর বোঝা যায়নি (${r.status})` }));
  if (!r.ok || j.error) throw new Error(j.error || `সমস্যা (${r.status})`);
  return { offers: j.offers || [], month: j.month || null, note: j.note || '' };
};
