// 📷 ছবি থেকে লাইট অফার: কোম্পানির মাসের ট্রেড অফারের ছবি AI দিয়ে পড়ে অফারের সারি বানায়।
// কিছুই সেভ করে না — পড়া সারি ফেরত দেয়, অ্যাডমিন মিলিয়ে নিজে সেভ করেন।
// AI চাবি ব্রাউজারে যায় না: Vercel AI Gateway-তে Vercel-এর নিজের OIDC টোকেন দিয়ে ঢোকে।

const SUPABASE_URL = 'https://vtlsluworsdcluuruneo.supabase.co';
const SUPABASE_KEY = 'sb_publishable_jW3_lTufbsuNDax_0OIgGQ__U09OUtb';
const ENV: Record<string, string | undefined> = (globalThis as any).process?.env || {};
const MODEL = ENV.MEMO_SCAN_MODEL || 'google/gemini-3-flash';
const MAX_IMAGE_CHARS = 4_000_000;

type Json = Record<string, any>;

const sb = async (path: string, userToken: string) => {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${userToken}` } });
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error('লগইনের মেয়াদ শেষ, আবার লগইন করুন'), { status: 401 });
  if (!r.ok) throw new Error(`ডেটাবেস পড়া যায়নি (${r.status})`);
  return r.json();
};
const jwtUid = (t: string): string | null => {
  try {
    const part = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const j = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4)));
    return j?.app_metadata?.uid ? String(j.app_metadata.uid) : null;
  } catch { return null; }
};
const bad = (msg: string, status = 400) => Response.json({ error: msg }, { status });
const extractJson = (s: string) => {
  try { return JSON.parse(s); } catch { /* next */ }
  const m = s.match(/\{[\s\S]*\}/);
  if (m) return JSON.parse(m[0]);
  throw new Error('AI-এর উত্তর বোঝা যায়নি');
};
const num = (v: any) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const isDate = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

const EXAMPLE = {
  month: '2026-12',
  offers: [
    { product_text: 'LED Bright Bulb 3w-9w', group_key: 'bright', watt_min: 3, watt_max: 9, slab: 12, free_qty: 1, free_text: '1 Pcs Bright Bulb 7w Free', free_same: false, free_code: 'P12', valid_from: '2026-12-01', valid_to: '2026-12-31', single_memo: true, sure: true },
    { product_text: 'LED Surface Panel 6w-24w', group_key: 'surface', watt_min: 6, watt_max: 24, slab: 9, free_qty: 3, free_text: '3 Pcs Same Watt Free', free_same: true, free_code: null, valid_from: '2026-12-01', valid_to: '2026-12-31', single_memo: true, sure: true }
  ],
  note: ''
};

export async function POST(request: Request) {
  let body: Json;
  try { body = await request.json(); } catch { return bad('অনুরোধ ঠিক নেই'); }
  const { image, groups } = body || {};
  const userToken = String(request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!userToken) return bad('লগইন ঠিক নেই', 401);
  const userId = jwtUid(userToken);
  if (typeof image !== 'string' || !Array.isArray(groups)) return bad('তথ্য অসম্পূর্ণ');
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image)) return bad('শুধু ছবি (JPG/PNG) দিন');
  if (image.length > MAX_IMAGE_CHARS) return bad('ছবি অনেক বড়');
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return bad('লগইন ঠিক নেই', 401);

  try {
    const users = await sb(`users?id=eq.${userId}&select=id,role`, userToken);
    const u = users && users[0];
    if (!u || !/ADMIN/i.test(String(u.role))) return bad('শুধু অ্যাডমিন অফার পড়াতে পারেন', 403);

    const products = await sb('products?select=id,name,tp&company=eq.Transtec&category=ilike.light&order=name', userToken);
    const prodList = products.map((p: Json, i: number) => `P${i + 1} | ${p.name} | TP ${p.tp ?? ''}`).join('\n');
    const groupKeys = new Set(groups.map((g: Json) => String(g.key)));
    const groupList = groups.map((g: Json) => `${String(g.key).slice(0, 30)} | ${String(g.label).slice(0, 80)}`).join('\n');

    const prompt = `You read a photo of a monthly "Trade Offer" sheet for Transtec (Bangladesh Lamps PLC) lighting products.
The sheet has a table: product, channel, watt range, slab (how many pieces must be bought), and trade offer (what is given free).
It may be in Bengali or English with Bengali or English digits. Read every row of the table (a product may have several rows for different watt ranges; give each its own row).
For each row:
- product_text: the product and watt as written.
- group_key: pick the matching product group from GROUPS by meaning (e.g. "LED Bright Bulb" -> bright, "LED Bright Power Bulb" -> bright_power, "LED Green Power Bulb" -> green_power). null if none fits.
- watt_min, watt_max: the watt range as numbers ("3w-9w" -> 3 and 9; a single watt "7w" -> 7 and 7). null if not written.
- slab: number of pieces ("12 Pcs (1 Dozen)" -> 12).
- free_qty: number of free pieces.
- free_same: true when the free piece is the same product/same watt ("Same Watt Free").
- free_code: when a different product is free (e.g. "Bright Bulb 7w"), pick it from PRODUCTS only if the name and watt clearly match one product; otherwise null. null when free_same is true.
- free_text: the free offer exactly as written.
- valid_from, valid_to: the offer period as YYYY-MM-DD (from the sheet's মেয়াদকাল / validity line). null if not written.
- single_memo: true if the sheet says the offer is only on a single memo (সিঙ্গেল মেমো).
- sure: true only when every number in the row is clearly readable.
month: the offer month as YYYY-MM. note: short Bengali note about anything unclear, else "".
Do not invent rows. Return JSON only, in exactly this shape:
${JSON.stringify(EXAMPLE)}

GROUPS (key | name):
${groupList}

PRODUCTS (Transtec lights):
${prodList}`;

    const token = request.headers.get('x-vercel-oidc-token') || ENV.VERCEL_OIDC_TOKEN || ENV.AI_GATEWAY_API_KEY;
    if (!token) return bad('AI সংযোগ চালু নেই (OIDC টোকেন পাওয়া যায়নি)', 500);
    const t0 = Date.now();
    const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL, temperature: 0, response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }] }]
      })
    });
    const raw = await r.text();
    if (!r.ok) {
      console.error('offer-scan gateway', r.status, raw.slice(0, 500));
      const credit = /credit|insufficient|quota|billing|payment/i.test(raw);
      return bad(credit ? 'AI-এর ক্রেডিট শেষ বা চালু নেই। Vercel-এর AI Gateway পাতায় দেখতে হবে।' : `AI পড়তে পারেনি (${r.status})`, 502);
    }
    const resp = JSON.parse(raw);
    const content = resp?.choices?.[0]?.message?.content || '';
    const parsed = extractJson(typeof content === 'string' ? content : JSON.stringify(content));
    const prodByCode = (code: any) => { const m = /^P(\d+)$/i.exec(String(code || '').trim()); return m ? products[Number(m[1]) - 1] || null : null; };

    const offers = (Array.isArray(parsed.offers) ? parsed.offers : []).slice(0, 40).map((o: Json) => {
      const fp = o.free_same ? null : prodByCode(o.free_code);
      const gk = groupKeys.has(String(o.group_key)) ? String(o.group_key) : null;
      return {
        product_text: String(o.product_text || '').slice(0, 120),
        group_key: gk,
        watt_min: num(o.watt_min), watt_max: num(o.watt_max),
        slab: num(o.slab), free_qty: num(o.free_qty),
        free_text: String(o.free_text || '').slice(0, 120),
        free_same: !!o.free_same,
        free_product_id: fp ? fp.id : null,
        valid_from: isDate(o.valid_from) ? o.valid_from : null,
        valid_to: isDate(o.valid_to) ? o.valid_to : null,
        single_memo: o.single_memo !== false,
        sure: !!o.sure && !!gk && (!!o.free_same || !!fp)
      };
    });
    const usage = resp?.usage || {};
    console.log('offer-scan ok', JSON.stringify({ model: MODEL, ms: Date.now() - t0, usage, rows: offers.length }));
    return Response.json({ offers, month: /^\d{4}-\d{2}$/.test(String(parsed.month || '')) ? parsed.month : null, note: String(parsed.note || '').slice(0, 300) });
  } catch (e: any) {
    console.error('offer-scan error', e?.message);
    return bad(e?.message || 'সমস্যা হয়েছে', e?.status || 500);
  }
}
