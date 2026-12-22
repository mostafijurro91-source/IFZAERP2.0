// 📷 ছবি থেকে মেমো: একটা মেমোর ছবি নিয়ে AI দিয়ে পড়ে দোকান আর পণ্য খাতার সাথে মেলায়।
// কিছুই সেভ করে না — শুধু পড়া ফল ফেরত দেয়, সেভ করেন মানুষ নিজে মেমো পাতায়।
// AI কী (চাবি) ব্রাউজারে যায় না: Vercel AI Gateway-তে Vercel-এর নিজের OIDC টোকেন দিয়ে ঢোকে।

const SUPABASE_URL = 'https://vtlsluworsdcluuruneo.supabase.co';
const SUPABASE_KEY = 'sb_publishable_jW3_lTufbsuNDax_0OIgGQ__U09OUtb';
const ENV: Record<string, string | undefined> = (globalThis as any).process?.env || {};
const MODEL = ENV.MEMO_SCAN_MODEL || 'google/gemini-3-flash';
const MAX_IMAGE_CHARS = 4_000_000; // ~৩ MB ছবি (base64)

type Json = Record<string, any>;

// ডেটাবেস পড়া হয় যিনি পাঠালেন তাঁর নিজের লগইন-চাবি দিয়ে (নিরাপত্তার নিয়মে চাবি ছাড়া কিছুই পড়া যায় না)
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

const EXAMPLE = {
  memos: [{
    shop_text: 'মা ইলেকট্রিক, সলঙ্গা', shop_code: 'C12', shop_sure: true, date_text: '১২/১২/২৬',
    items: [{ text: 'LED 12W ১০ পিস ১২০', qty: 10, rate: 120, amount: 1200, action: 'SALE', product_code: 'P7', sure: true }],
    memo_total: 1200, cash_received: null, discount_percent: null, note: ''
  }]
};
const extractJson = (s: string) => {
  try { return JSON.parse(s); } catch { /* next */ }
  const m = s.match(/\{[\s\S]*\}/);
  if (m) return JSON.parse(m[0]);
  throw new Error('AI-এর উত্তর বোঝা যায়নি');
};

export async function POST(request: Request) {
  let body: Json;
  try { body = await request.json(); } catch { return bad('অনুরোধ ঠিক নেই'); }
  const { company, image } = body || {};
  const userToken = String(request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!userToken) return bad('লগইন ঠিক নেই', 401);
  const userId = jwtUid(userToken);
  if (!company || typeof image !== 'string') return bad('তথ্য অসম্পূর্ণ');
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image)) return bad('শুধু ছবি (JPG/PNG) দিন');
  if (image.length > MAX_IMAGE_CHARS) return bad('ছবি অনেক বড়');
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return bad('লগইন ঠিক নেই', 401);

  try {
    // ১. যিনি পাঠালেন তিনি ERP-র অ্যাডমিন বা স্টাফ কিনা
    const users = await sb(`users?id=eq.${userId}&select=id,username,role`, userToken);
    const u = users && users[0];
    if (!u || !/ADMIN|STAFF|DELIVERY/i.test(String(u.role))) return bad('এই কাজের অনুমতি নেই', 403);

    // ২. খাতার দোকান আর এই কোম্পানির পণ্য
    const [customers, products] = await Promise.all([
      sb('customers?select=id,name,address&order=name', userToken),
      sb(`products?select=id,name,mrp,tp,etp&company=eq.${encodeURIComponent(company)}&order=name`, userToken)
    ]);
    const shopList = customers.map((c: Json, i: number) => `C${i + 1} | ${c.name} | ${c.address || ''}`).join('\n');
    const prodList = products.map((p: Json, i: number) => `P${i + 1} | ${p.name} | TP ${p.tp ?? ''} | MRP ${p.mrp ?? ''}${Number(p.etp) > 0 ? ` | ETP ${p.etp}` : ''}`).join('\n');

    const prompt = `You read photos of sales memos (handwritten or printed) for an electrical goods dealer in Bangladesh. Company: ${company}.
The memo may be in Bengali or English, with Bengali or English digits, and may use short names for products.
Read every memo in the photo (usually one). For each memo:
- shop_text: the shop name and place as written. shop_code: pick the matching shop from SHOPS only if it is clearly the same shop (same name, and same place if a place is written); otherwise null.
- items: every product line. qty = pieces (or coils/meters as written). rate = per-unit price if written. amount = line total if written.
  action: SALE normally; RETURN if marked as return (ফেরত, রিটার্ন, R); REPLACE if marked as replacement (রিপ্লেস, বদল, Rp).
  product_code: pick from PRODUCTS only when the written name, size/watt/gang and price clearly point to one product; otherwise null. Never guess. Watts, sizes (1x2.5 etc.) and gang counts must match exactly.
- sure: true only when you are confident about the match and the numbers.
- memo_total, cash_received (জমা / নগদ / paid), discount_percent: only if written, else null.
- note: short Bengali note about anything unclear (blurry, cut off, unreadable), else "".
Do not invent lines that are not on the memo. Return JSON only, exactly in this shape (use null where a value is not written):
${JSON.stringify(EXAMPLE)}

SHOPS:
${shopList}

PRODUCTS (${company}):
${prodList}`;

    // ৩. AI Gateway (Vercel OIDC — আলাদা চাবি লাগে না)
    const token = request.headers.get('x-vercel-oidc-token') || ENV.VERCEL_OIDC_TOKEN || ENV.AI_GATEWAY_API_KEY;
    if (!token) return bad('AI সংযোগ চালু নেই (OIDC টোকেন পাওয়া যায়নি)', 500);

    const t0 = Date.now();
    const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }] }]
      })
    });
    const raw = await r.text();
    if (!r.ok) {
      console.error('memo-scan gateway', r.status, raw.slice(0, 500));
      const credit = /credit|insufficient|quota|billing|payment/i.test(raw);
      return bad(credit ? 'AI-এর ক্রেডিট শেষ বা চালু নেই। Vercel-এর AI Gateway পাতায় দেখতে হবে।' : `AI পড়তে পারেনি (${r.status})`, 502);
    }
    const resp = JSON.parse(raw);
    const content = resp?.choices?.[0]?.message?.content || '';
    const parsed = extractJson(typeof content === 'string' ? content : JSON.stringify(content));

    const custByCode = (code: any) => { const m = /^C(\d+)$/i.exec(String(code || '').trim()); return m ? customers[Number(m[1]) - 1] || null : null; };
    const prodByCode = (code: any) => { const m = /^P(\d+)$/i.exec(String(code || '').trim()); return m ? products[Number(m[1]) - 1] || null : null; };

    const memos = (parsed.memos || []).map((m: Json) => {
      const c = custByCode(m.shop_code);
      return {
        shopText: String(m.shop_text || ''),
        customer: c ? { id: c.id, name: c.name, address: c.address } : null,
        shopSure: !!(c && m.shop_sure),
        dateText: String(m.date_text || ''),
        memoTotal: m.memo_total ?? null,
        cashReceived: m.cash_received ?? null,
        discountPercent: m.discount_percent ?? null,
        note: String(m.note || ''),
        items: (m.items || []).map((it: Json) => {
          const p = prodByCode(it.product_code);
          return {
            text: String(it.text || ''),
            qty: Number(it.qty) || 0,
            rate: it.rate == null ? null : Number(it.rate),
            amount: it.amount == null ? null : Number(it.amount),
            action: ['SALE', 'RETURN', 'REPLACE'].includes(it.action) ? it.action : 'SALE',
            productId: p ? p.id : null,
            sure: !!(p && it.sure)
          };
        })
      };
    });

    const usage = resp?.usage || {};
    console.log('memo-scan ok', JSON.stringify({ model: MODEL, ms: Date.now() - t0, usage, memos: memos.length }));
    return Response.json({ memos, model: MODEL, usage: { input: usage.prompt_tokens, output: usage.completion_tokens, cost: usage.cost ?? resp?.providerMetadata?.gateway?.cost ?? null } });
  } catch (e: any) {
    console.error('memo-scan error', e?.message);
    return bad(e?.message || 'সমস্যা হয়েছে', e?.status || 500);
  }
}
