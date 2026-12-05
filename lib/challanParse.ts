// চালান/ইনভয়েসের লেখা থেকে পণ্যের লাইন বের করা ও খাতার পণ্যের সাথে মেলানো
// (PDF বা ছবি — যেকোনো উৎসের লেখা এখানে আসে, লাইন ধরে)

export type ParsedLine = { raw: string; name: string; qty: number; rate: number; amount: number; sure: boolean };
export type Match = { productId: string | null; score: number; via: 'alias' | 'auto' | 'none' };

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export const toEnDigits = (s: string) => s.replace(/[০-৯]/g, d => String(BN_DIGITS.indexOf(d)));

const NUM_RE = /^[-+]?\(?\d{1,3}(?:,\d{2,3})*(?:\.\d+)?\)?$|^[-+]?\d+(?:\.\d+)?$/;
const isNum = (t: string) => NUM_RE.test(t.replace(/[৳tk/=-]+$/i, '').replace(/^tk\.?/i, ''));
const num = (t: string) => parseFloat(t.replace(/[^\d.]/g, '')) || 0;

const UNIT_WORDS = /^(pcs?|pieces?|nos?|no|pc|set|sets|box|boxes|coil|coils|roll|rolls|mtr|m|meter|meters|kg|dz|dozen|ctn|carton|cartons|unit|units|পিস|টি|টা|বক্স|কয়েল|রোল)\.?$/i;
const SKIP_LINE = /(sub\s*-?\s*total|grand\s*total|^total|net\s*(payable|amount)|vat|discount|in\s*words|taka\s+only|signature|prepared|authori[sz]ed|received\s*by|মোট|সর্বমোট|কথায়|স্বাক্ষর)/i;

// লাইন থেকে সংখ্যা: নাম, পরিমাণ, দর, টাকা
export function parseLine(rawIn: string): ParsedLine | null {
  const raw = toEnDigits(rawIn).replace(/\s+/g, ' ').trim();
  if (raw.length < 4 || SKIP_LINE.test(raw)) return null;
  const toks = raw.split(' ');
  const numIdx: number[] = [];
  toks.forEach((t, i) => { if (isNum(t)) numIdx.push(i); });
  if (numIdx.length < 1) return null;

  // নামের অংশ: প্রথম "অক্ষরওয়ালা" টোকেন থেকে শুরু করে শেষ সংখ্যা-গুচ্ছের আগ পর্যন্ত
  let firstText = toks.findIndex(t => /[A-Za-zঀ-৿]/.test(t) && !UNIT_WORDS.test(t));
  if (firstText < 0) return null;
  // নামের পরে যে সংখ্যাগুলো আছে (একক শব্দ বাদ দিয়ে) সেগুলোই পরিমাণ/দর/টাকা
  let tailStart = toks.length;
  for (let i = toks.length - 1; i > firstText; i--) {
    if (isNum(toks[i]) || UNIT_WORDS.test(toks[i])) tailStart = i; else break;
  }
  const tailNums = toks.slice(tailStart).filter(isNum).map(num);
  const name = toks.slice(firstText, tailStart).join(' ').replace(/^[-–:|.]+|[-–:|.]+$/g, '').trim();
  if (!name || !/[A-Za-zঀ-৿]/.test(name) || tailNums.length === 0) return null;

  // q × r ≈ a খুঁজি (যেকোনো তিনটা সংখ্যার মধ্যে, ডান দিক থেকে)
  let best: { q: number; r: number; a: number } | null = null;
  for (let a = tailNums.length - 1; a >= 2 && !best; a--) {
    for (let r = a - 1; r >= 1 && !best; r--) {
      for (let q = r - 1; q >= 0 && !best; q--) {
        const Q = tailNums[q], R = tailNums[r], A = tailNums[a];
        if (Q > 0 && R > 0 && A > 0 && Math.abs(Q * R - A) <= Math.max(1, A * 0.012) && Q <= 100000) best = { q: Q, r: R, a: A };
        // কোনো চালানে দর আগে, পরিমাণ পরে
        else if (Q > 0 && R > 0 && A > 0 && Math.abs(Q * R - A) <= Math.max(1, A * 0.012) && R <= 100000 && Number.isInteger(R)) best = { q: R, r: Q, a: A };
      }
    }
  }
  if (best) return { raw: rawIn, name, qty: best.q, rate: best.r, amount: best.a, sure: Number.isInteger(best.q) };
  // গুণফল মেলেনি: প্রথম পূর্ণসংখ্যা = পরিমাণ, পরেরটা = দর
  const qi = tailNums.findIndex(n => Number.isInteger(n) && n > 0 && n < 100000);
  if (qi < 0) return null;
  const rate = tailNums[qi + 1] || 0;
  return { raw: rawIn, name, qty: tailNums[qi], rate, amount: rate * tailNums[qi], sure: false };
}

export function parseText(lines: string[]) {
  const out: ParsedLine[] = [];
  lines.forEach(l => { const p = parseLine(l); if (p) out.push(p); });
  const all = toEnDigits(lines.join('\n'));
  // চালানের মোট টাকা (যদি থাকে)
  let total = 0;
  const tm = all.match(/(?:grand\s*total|net\s*(?:payable|amount)|total\s*amount|সর্বমোট|মোট)[^\d\n]{0,25}([\d,]+(?:\.\d+)?)/gi);
  if (tm) tm.forEach(s => { const v = num((s.match(/([\d,]+(?:\.\d+)?)\s*$/) || ['', '0'])[1]); if (v > total) total = v; });
  const no = (all.match(/(?:challan|invoice|inv|chalan|bill|dc|do|চালান)\s*(?:no|number|#|নং)?\s*[.:#-]?\s*([A-Z0-9][A-Z0-9/-]{2,})/i) || [])[1] || '';
  const dm = all.match(/(\d{1,2})[-/.](\d{1,2}|[A-Za-z]{3})[-/.](\d{2,4})/) || all.match(/(\d{4})-(\d{2})-(\d{2})/);
  return { lines: out, total, challanNo: no, dateText: dm ? dm[0] : '' };
}

// নাম স্বাভাবিক করা: ছোট হাতের, শুধু অক্ষর-সংখ্যা, প্রচলিত শব্দ এক রকম
export function normName(s: string) {
  return toEnDigits(s).toLowerCase()
    .replace(/\b(sqp?|sq\s*light|transtec|transtech|sq\s*cables?)\b[-\s]*/g, ' ')
    .replace(/(\d)\s*(w|watt|watts)\b/g, '$1w').replace(/(\d)\s*a(mp)?s?\b/g, '$1a')
    .replace(/\b(base|pin|screw|led|bulb|light|cdl|ww|r\/s)\b/g, m => m) // রাখা হলো, শুধু বিভাজক বদল
    .replace(/[^a-z0-9ঀ-৿]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const bigrams = (s: string) => { const t = s.replace(/ /g, ''); const m: Record<string, number> = {}; for (let i = 0; i < t.length - 1; i++) { const b = t.slice(i, i + 2); m[b] = (m[b] || 0) + 1; } return m; };
// মেলানোর জন্য: কোম্পানির প্রোডাক্ট কোড (SQL-1023, 60051 ইত্যাদি) বাদ
const stripCodes = (raw: string) => toEnDigits(raw).replace(/\b[A-Za-z]{1,5}[-/]\d{3,}\b/g, ' ').replace(/\b\d{4,}\b/g, ' ');
export function similarity(a: string, b: string) {
  const A = bigrams(a), B = bigrams(b); let inter = 0, na = 0, nb = 0;
  Object.values(A).forEach(v => na += v); Object.values(B).forEach(v => nb += v);
  Object.keys(A).forEach(k => { if (B[k]) inter += Math.min(A[k], B[k]); });
  let s = na + nb ? (2 * inter) / (na + nb) : 0;
  // শব্দ ধরে মেলানো: চালানের প্রায় সব শব্দ পণ্যের নামে থাকলে ভালো মিল
  const ta = a.split(' ').filter(Boolean), tb = b.split(' ').filter(Boolean);
  if (ta.length && tb.length) {
    const covA = ta.filter(t => tb.includes(t)).length / ta.length, covB = tb.filter(t => ta.includes(t)).length / tb.length;
    s = Math.max(s, covA * 0.6 + covB * 0.4);
  }
  // ওয়াট/অ্যাম্প/সাইজের সংখ্যা না মিললে বড় কাটা (৯W আর ১২W যেন না মেলে)
  const nums = (x: string) => (x.match(/\d+(?:\.\d+)?[wa]?/g) || []).filter(n => /[wa]$/.test(n) || n.includes('.'));
  const na2 = nums(a), nb2 = nums(b);
  if (na2.length && nb2.length && !na2.some(n => nb2.includes(n))) s *= 0.45;
  return s;
}

export function matchProduct(name: string, products: { id: string; name: string }[], aliases: Record<string, string>): Match {
  const key = normName(name);
  if (aliases[key]) return { productId: aliases[key], score: 1, via: 'alias' };
  const mkey = normName(stripCodes(name)) || key;
  if (aliases[mkey]) return { productId: aliases[mkey], score: 1, via: 'alias' };
  let best = { id: null as string | null, s: 0 }, second = 0;
  products.forEach(p => {
    const s = similarity(mkey, normName(p.name));
    if (s > best.s) { second = best.s; best = { id: p.id, s }; } else if (s > second) second = s;
  });
  if (!best.id || best.s < 0.35) return { productId: null, score: best.s, via: 'none' };
  // নিশ্চিত ধরা হবে শুধু যখন ভালো মেলে এবং দ্বিতীয়টা থেকে স্পষ্ট এগিয়ে
  const sure = best.s >= 0.8 && best.s - second >= 0.08;
  return { productId: best.id, score: sure ? best.s : Math.min(best.s, 0.79), via: 'auto' };
}

// PDF-এর লেখা টুকরোগুলোকে লাইনে সাজানো (একই উচ্চতার টুকরো এক লাইনে, বাঁ থেকে ডানে)
export function groupPdfItems(items: { str: string; transform: number[] }[]) {
  const rows: { y: number; parts: { x: number; s: string }[] }[] = [];
  items.forEach(it => {
    if (!it.str || !it.str.trim()) return;
    const x = it.transform[4], y = it.transform[5];
    let row = rows.find(r => Math.abs(r.y - y) < 3);
    if (!row) { row = { y, parts: [] }; rows.push(row); }
    row.parts.push({ x, s: it.str });
  });
  rows.sort((a, b) => b.y - a.y);
  return rows.map(r => r.parts.sort((a, b) => a.x - b.x).map(p => p.s.trim()).join(' '));
}
