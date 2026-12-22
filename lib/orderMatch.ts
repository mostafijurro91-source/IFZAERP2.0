// 🧾 মেসেজের মতো লেখা অর্ডার থেকে পণ্য আর সংখ্যা বের করা।
// যেমন: "ইকো 5 ওয়াট 20 পিস" → পণ্য "LED ECO 5W - Pin/Screw", সংখ্যা 20।
// বাংলা বা ইংরেজি, বানান একটু এদিক-ওদিক হলেও মিলানোর চেষ্টা করে; মিল না হলে পাঠানোর আগে হাতে ঠিক করা যায়।

const BN_DIGITS: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };

// প্রচলিত বাংলা শব্দ → পণ্যের নামে যেমন ইংরেজি থাকে
const WORDS: [RegExp, string][] = [
  [/ও[য়য][াা]ট|ওয়াট|ওয়াড|ওয়াড|ওয়াট/g, ' w '],
  [/\bwatt?s?\b/g, ' w '],
  [/সুই?চ|সুইস/g, ' switch '],
  [/সকেট|সোকেট/g, ' socket '],
  [/বা[লল]্?ব|বাল্ভ/g, ' bulb '],
  [/টিউব|টিউভ/g, ' tube '],
  [/লাইট/g, ' light '],
  [/ফ্যান|ফেন/g, ' fan '],
  [/হো[লল]্?ডার/g, ' holder '],
  [/প্যানেল|পেনেল/g, ' panel '],
  [/গ্যাং|গেং/g, ' gang '],
  [/ওয়ে|ওয়ে/g, ' way '],
  [/পিন/g, ' pin '],
  [/স্ক্রু|স্ক্রু/g, ' screw '],
  [/ক্যাবল|কেবল|তার/g, ' cable '],
  [/ফ্লেক্সিবল|ফ্লেক্সি/g, ' flexible '],
  [/প্রিমিয়াম|প্রিমিয়াম/g, ' premium '],
  [/প্লাটিনাম|প্লাটিনাম/g, ' platinum '],
  [/রেগুলেটর/g, ' regulator '],
  [/ইমার্জেন্সি|ইমারজেন্সি/g, ' emergency '],
  [/ব্যাকআপ|বেকআপ/g, ' backup '],
  [/সোলার/g, ' solar '],
  [/বেল/g, ' bell '],
  [/ইকো/g, ' eco '],
];

// ইংরেজি অক্ষরের বাংলা উচ্চারণ (এমসিবি = MCB, টিটি = TT); আলাদা শব্দ হলেই বদলায়
const B = '(?<![\\u0980-\\u09FF])', E = '(?![\\u0980-\\u09FF])';
const LETTERS: [RegExp, string][] = ([
  ['এল ?ই ?ডি', 'led'], ['এম ?সি ?বি', 'mcb'], ['সি ?ডি ?এল', 'cdl'], ['জি ?এল ?এস', 'gls'], ['ডব্লিউ ?ডব্লিউ', 'ww'],
  ['ইউ ?এস ?বি', 'usb'], ['এম ?এফ', 'mf'], ['ডি ?পি', 'dp'], ['এস ?পি', 'sp'], ['টি ?পি', 'tp'], ['টি ?টি', 'tt'], ['এফ ?টি', 'ft'],
  ['আর ?এম', 'rm'], ['আর ?ই', 're'], ['এস ?ডব্লিউ ?জি', 'swg'], ['এস ?কিউ', 'sq'], ['টি ?ভি', 'tv'], ['ইউ ?এফ ?ও', 'ufo'],
] as [string, string][]).map(([bn, en]) => [new RegExp(B + '(?:' + bn + ')' + E, 'g'), ' ' + en + ' ']);

// বাংলা বর্ণ → মোটামুটি ইংরেজি উচ্চারণ
const BN_MAP: Record<string, string> = {
  'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u', 'ঋ': 'ri', 'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou',
  'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng', 'চ': 'c', 'ছ': 'ch', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
  'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n', 'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
  'প': 'p', 'ফ': 'f', 'ব': 'b', 'ভ': 'v', 'ম': 'm', 'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 's', 'ষ': 's', 'স': 's', 'হ': 'h',
  'ড়': 'r', 'ঢ়': 'r', 'য়': 'y', 'ৎ': 't', 'ং': 'ng', 'ঃ': '', 'ঁ': '', '্': '', '়': '',
};

/** লেখা সাধারণ করা: ছোট হাতের অক্ষর, বাংলা সংখ্যা → ইংরেজি, বাংলা শব্দ → ইংরেজি উচ্চারণ */
export const normalizeText = (s: string): string => {
  let t = String(s || '').toLowerCase().normalize('NFC');
  t = t.replace(/[০-৯]/g, d => BN_DIGITS[d] || d);
  for (const [re, rep] of WORDS) t = t.replace(re, rep);
  for (const [re, rep] of LETTERS) t = t.replace(re, rep);
  t = t.replace(/(\d)\s*(?:এ|এম্প|অ্যাম্প)(?![\u0980-\u09FF])/g, '$1 a ');   // ৩২ এ → 32 a
  t = t.replace(/(\d)\s*(?:ইঞ্চি|ইঞ্চ|"|”|inch)/g, '$1 ');                   // ৫৬ ইঞ্চি → 56
  t = t.replace(/[\u0980-\u09FF]/g, ch => (BN_MAP[ch] ?? ''));
  t = t.replace(/(\d)\s*(w|watt)\b/g, '$1 w');      // 5w → 5 w
  t = t.replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2');
  t = t.replace(/[^a-z0-9.\/]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
};

/** উচ্চারণের কঙ্কাল: স্বরবর্ণ এক, কাছাকাছি ব্যঞ্জন এক (eco ≈ iko, philips ≈ filips) */
const phonKey = (w: string): string => {
  if (/^\d/.test(w)) return w;
  let k = w.replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/sh/g, 's').replace(/ch/g, 'c')
    .replace(/([bcdgjkpt])h/g, '$1').replace(/[q]/g, 'k').replace(/c/g, 'k').replace(/x/g, 'ks')
    .replace(/[vw]/g, 'b').replace(/z/g, 'j').replace(/y/g, 'i').replace(/[aeiou]+/g, 'a');
  k = k.replace(/(.)\1+/g, '$1');
  return k;
};

const lev = (a: string, b: string): number => {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return m + n;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
};

const tokenScore = (q: string, p: string): number => {
  if (q === p) return 3;
  const qd = /^\d/.test(q), pd = /^\d/.test(p);
  if (qd || pd) return qd && pd && parseFloat(q) === parseFloat(p) ? 3 : 0;
  if (q.length >= 2 && p.startsWith(q)) return 2.2;
  const kq = phonKey(q), kp = phonKey(p);
  if (kq && kq === kp) return 2.2;
  if (kq.length >= 2 && kp.startsWith(kq)) return 1.6;
  const d = lev(q, p);
  const r = 1 - d / Math.max(q.length, p.length);
  if (r >= 0.75) return 1.5;
  const dk = lev(kq, kp);
  if (kq.length >= 3 && dk <= 1) return 1.2;
  return 0;
};

export interface Matchable { id: string; name: string }

const tokenCache = new Map<string, string[]>();
const tokensOf = (name: string) => {
  let t = tokenCache.get(name);
  if (!t) { t = normalizeText(name).split(' ').filter(Boolean); tokenCache.set(name, t); }
  return t;
};

/** নামের সাথে লেখা কতটা মেলে (০ = একদম না) */
export const matchScore = (query: string, name: string): number => {
  const qt = normalizeText(query).split(' ').filter(x => x && x !== '-');
  const pt = tokensOf(name);
  if (!qt.length || !pt.length) return 0;
  let sum = 0, hits = 0, numMiss = 0;
  for (const q of qt) {
    let best = 0;
    for (const p of pt) { const s = tokenScore(q, p); if (s > best) best = s; }
    if (/^\d/.test(q) && best === 0) numMiss++;
    if (best > 0) hits++;
    sum += best;
  }
  if (hits === 0) return 0;
  // সংখ্যা (৫ ওয়াট, ৩৬ ইঞ্চি) না মিললে বড় কাটা; নামে বাড়তি শব্দ থাকলে সামান্য কাটা
  return sum / qt.length - numMiss * 1.5 - Math.max(0, pt.length - qt.length) * 0.03;
};

/** সবচেয়ে ভালো মিলগুলো, বড় থেকে ছোট */
export const bestMatches = <T extends Matchable>(query: string, items: T[], limit = 6): { item: T; score: number }[] => {
  if (!normalizeText(query)) return [];
  return items.map(item => ({ item, score: matchScore(query, item.name) }))
    .filter(x => x.score > 0.6)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
};

const QTY_UNITS = '(?:পিস|পিচ|পিছ|পিসি|টা|টি|খানা|কয়েল|কয়েল|কয়েল|রোল|বক্স|সেট|জোড়া|pcs?|pieces?|piece|ps|nos?|ta|ti|coil|roll|box|set)';
const qtyAfter = new RegExp(`([0-9০-৯]+(?:\\.[0-9০-৯]+)?)\\s*${QTY_UNITS}(?![a-z\\u0980-\\u09FF])`, 'i');
const qtyBefore = new RegExp(`(?:^|\\s)(?:x|×)\\s*([0-9০-৯]+)`, 'i');

const toNum = (s: string) => Number(String(s).replace(/[০-৯]/g, d => BN_DIGITS[d] || d)) || 0;

export interface ParsedLine { raw: string; query: string; qty: number; altQuery?: string }

/** লেখা অর্ডারকে লাইনে ভাঙা: নতুন লাইন, কমা বা দাঁড়ি দিয়ে আলাদা; প্রতিটা লাইনে পণ্যের নাম আর সংখ্যা */
export const parseOrderText = (text: string): ParsedLine[] => {
  const parts = String(text || '').split(/\n|,|;|।|\+|،/).map(s => s.trim()).filter(Boolean);
  const out: ParsedLine[] = [];
  for (const raw of parts) {
    let rest = raw.replace(/\s+/g, ' ');
    let qty = 0;
    let alt: string | undefined;
    let m = rest.match(qtyAfter);
    if (m) { qty = toNum(m[1]); rest = rest.replace(m[0], ' '); }
    else if ((m = rest.match(qtyBefore))) { qty = toNum(m[1]); rest = rest.replace(m[0], ' '); }
    else {
      // শেষে একা একটা সংখ্যা থাকলে সেটাই সংখ্যা (যেমন "ইকো 5 ওয়াট 20"); তবে নামের একমাত্র সংখ্যা হলে নয়
      const nums = rest.match(/[0-9০-৯]+(?:\.[0-9০-৯]+)?/g) || [];
      const tail = rest.match(/(?:^|\s)([0-9০-৯]+)\s*$/);
      if (tail && nums.length >= 2) { qty = toNum(tail[1]); rest = rest.slice(0, rest.length - tail[0].length); }
      else if (tail && nums.length === 1 && rest.trim() !== tail[1]) {
        // যেমন "ইকো লাইট 20" — সংখ্যার আগে ওয়াট/ইঞ্চি নেই, তাই এটা সংখ্যা
        // তবে "Super SWG 20"-এর মতো নামেও সংখ্যা থাকে; তাই দুইভাবেই মিলিয়ে দেখা হবে
        alt = rest.trim();
        qty = toNum(tail[1]); rest = rest.slice(0, rest.length - tail[0].length);
      }
    }
    const query = rest.replace(/\s+/g, ' ').trim();
    if (!query) continue;
    out.push({ raw, query, qty: qty > 0 ? qty : 1, ...(alt ? { altQuery: alt } : {}) });
  }
  return out;
};

/** দোকানের নাম খোঁজা (বাংলা/ইংরেজি দুটোই) */
export const searchShops = <T extends { id: string; name: string; address?: string }>(q: string, list: T[], limit = 8): T[] => {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const direct = list.filter(c => (c.name || '').toLowerCase().includes(s) || (c.address || '').toLowerCase().includes(s));
  if (direct.length >= limit) return direct.slice(0, limit);
  const seen = new Set(direct.map(c => c.id));
  const fuzzy = bestMatches(q, list, limit * 2).map(x => x.item).filter(c => !seen.has(c.id));
  return [...direct, ...fuzzy].slice(0, limit);
};
