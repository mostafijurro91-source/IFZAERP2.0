import React, { useMemo, useRef, useState } from 'react';

// 📷 ছবি থেকে মেমো: মেমোর ছবি → AI পড়ে → দোকান আর পণ্য খাতার সাথে মেলায় → আপনি দেখে কার্টে নেন → মেমো পাতায় নিজে সেভ
// এখানে কিছুই ডেটাবেসে লেখা হয় না।

type Line = { text: string; qty: number; rate: number | null; amount: number | null; action: 'SALE' | 'RETURN' | 'REPLACE'; productId: string; sure: boolean; include: boolean };
type Entry = {
  key: string; fileName: string; thumb: string;
  status: 'wait' | 'reading' | 'done' | 'error'; error?: string;
  shopText: string; customerId: string; shopSure: boolean; dateText: string;
  memoTotal: number | null; cashReceived: number | null; discountPercent: number | null; note: string;
  items: Line[]; loaded: boolean; cost?: number | null;
};
export type PhotoMemoPayload = {
  customer: any;
  lines: { productId: string; qty: number; action: 'SALE' | 'RETURN' | 'REPLACE'; rate: number | null }[];
  useWrittenRate: boolean;
  cashReceived: number;
};
type Props = {
  open: boolean;
  company: string;
  products: any[];
  customers: any[];
  user: { id: string; username: string; name: string };
  onClose: () => void;
  onLoad: (p: PhotoMemoPayload) => void;
};

const tk = (n: number) => '৳' + (Math.round((n || 0) * 100) / 100).toLocaleString('en-IN');

// ফোনের বড় ছবি ছোট করে পাঠাই (দ্রুত আর কম খরচ), লেখা পড়ার মতো পরিষ্কার রেখে
const shrink = (file: File, max = 2000): Promise<string> => new Promise((res, rej) => {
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

let seq = 0;

const PhotoMemoImport: React.FC<Props> = ({ open, company, products, customers, user, onClose, onLoad }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [useWrittenRate, setUseWrittenRate] = useState(true);
  const [bigImg, setBigImg] = useState<string | null>(null);
  const [shopSearch, setShopSearch] = useState<Record<string, string>>({});
  const sortedProducts = useMemo(() => [...products].sort((a, b) => String(a.name).localeCompare(String(b.name))), [products]);
  const custById = useMemo(() => { const m: Record<string, any> = {}; customers.forEach(c => { m[c.id] = c; }); return m; }, [customers]);

  const upd = (key: string, patch: Partial<Entry>) => setEntries(es => es.map(e => e.key === key ? { ...e, ...patch } : e));
  const updLine = (key: string, i: number, patch: Partial<Line>) => setEntries(es => es.map(e => e.key !== key ? e : { ...e, items: e.items.map((l, k) => k === i ? { ...l, ...patch } : l) }));

  const readOne = async (key: string, file: File) => {
    upd(key, { status: 'reading' });
    try {
      const image = await shrink(file);
      upd(key, { thumb: image });
      const r = await fetch('/api/memo-scan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company, userId: user.id, username: user.username, image })
      });
      const data = await r.json().catch(() => ({ error: `সার্ভারের উত্তর বোঝা যায়নি (${r.status})` }));
      if (!r.ok || data.error) throw new Error(data.error || `সমস্যা (${r.status})`);
      const memos: any[] = data.memos || [];
      if (!memos.length) throw new Error('এই ছবিতে কোনো মেমো পাওয়া যায়নি। আরও সোজা ও পরিষ্কার করে তুলুন।');
      const cost = data.usage?.cost ?? null;
      setEntries(es => {
        const idx = es.findIndex(e => e.key === key);
        if (idx < 0) return es;
        const base = es[idx];
        const made: Entry[] = memos.map((m, j) => ({
          ...base, key: j === 0 ? key : `${key}-${j}`, status: 'done', thumb: image,
          shopText: m.shopText || '', customerId: m.customer?.id || '', shopSure: !!m.shopSure, dateText: m.dateText || '',
          memoTotal: m.memoTotal, cashReceived: m.cashReceived, discountPercent: m.discountPercent, note: m.note || '',
          items: (m.items || []).map((it: any) => ({ ...it, productId: it.productId || '', include: it.qty > 0 })),
          cost: j === 0 ? cost : null
        }));
        return [...es.slice(0, idx), ...made, ...es.slice(idx + 1)];
      });
    } catch (e: any) {
      upd(key, { status: 'error', error: e.message || 'সমস্যা হয়েছে' });
    }
  };

  const addFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const list = Array.from(files).slice(0, 30);
    const fresh: Entry[] = list.map(f => ({
      key: `m${++seq}`, fileName: f.name, thumb: '', status: 'wait', shopText: '', customerId: '', shopSure: false, dateText: '',
      memoTotal: null, cashReceived: null, discountPercent: null, note: '', items: [], loaded: false
    }));
    setEntries(es => [...es, ...fresh]);
    // একসাথে ২টা করে পড়ি
    let next = 0;
    const worker = async () => { while (next < list.length) { const i = next++; await readOne(fresh[i].key, list[i]); } };
    await Promise.all([worker(), worker()]);
  };

  const loadEntry = (e: Entry) => {
    const cust = custById[e.customerId];
    if (!cust) return alert('আগে দোকান বাছাই করুন');
    const chosen = e.items.filter(l => l.include && l.qty > 0);
    if (!chosen.length) return alert('কোনো পণ্যের লাইন বাছাই করা নেই');
    const missing = chosen.filter(l => !l.productId).length;
    if (missing) return alert(`${missing}টি লাইনে পণ্য মেলানো হয়নি। পণ্য বাছুন অথবা টিক তুলে দিন।`);
    onLoad({
      customer: cust,
      lines: chosen.map(l => ({ productId: l.productId, qty: l.qty, action: l.action, rate: l.rate })),
      useWrittenRate,
      cashReceived: Number(e.cashReceived) || 0
    });
    upd(e.key, { loaded: true });
  };

  const doneCount = entries.filter(e => e.loaded).length;
  const readingCount = entries.filter(e => e.status === 'wait' || e.status === 'reading').length;

  return (
    <div className={`fixed inset-0 bg-slate-950/90 z-[3500] items-center justify-center p-2 md:p-4 ${open ? 'flex' : 'hidden'}`}>
      <div className="bg-white rounded-3xl w-full max-w-5xl max-h-[95vh] flex flex-col overflow-hidden text-slate-900">
        <div className="p-4 md:p-5 bg-slate-900 text-white flex flex-wrap gap-3 items-center justify-between">
          <div>
            <h3 className="text-lg md:text-xl font-black">📷 ছবি থেকে মেমো — {company}</h3>
            <p className="text-xs text-slate-300 mt-1">মেমোর ছবি দিন। সফটওয়্যার পড়ে দোকান আর পণ্য বসাবে। আপনি মিলিয়ে কার্টে নেবেন, তারপর আগের মতো দেখে সেভ করবেন।</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={ev => { addFiles(ev.target.files); ev.target.value = ''; }} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={ev => { addFiles(ev.target.files); ev.target.value = ''; }} />
            <button onClick={() => fileRef.current?.click()} className="bg-emerald-600 px-4 py-3 rounded-xl font-black text-sm">🖼️ ছবি বাছুন (একাধিক)</button>
            <button onClick={() => camRef.current?.click()} className="bg-cyan-600 px-4 py-3 rounded-xl font-black text-sm">📸 ক্যামেরা</button>
            <button onClick={onClose} className="bg-white/10 px-4 py-3 rounded-xl font-black">✕</button>
          </div>
        </div>

        <div className="px-4 md:px-5 py-3 border-b bg-slate-50 flex flex-wrap gap-4 items-center text-xs font-bold">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={useWrittenRate} onChange={e => setUseWrittenRate(e.target.checked)} />
            মেমোতে লেখা দর থাকলে সেই দর বসাও (না থাকলে সফটওয়্যারের দর)
          </label>
          <span className="text-slate-500">মোট ছবি-মেমো: {entries.length} · কার্টে নেওয়া: {doneCount}{readingCount ? ` · পড়া বাকি: ${readingCount}` : ''}</span>
          {entries.length > 0 && <button onClick={() => { if (confirm('তালিকা খালি করবেন?')) setEntries([]); }} className="ml-auto text-rose-600">তালিকা খালি</button>}
        </div>

        <div className="flex-1 overflow-y-auto p-3 md:p-5 space-y-4">
          {!entries.length && (
            <div className="text-center text-slate-500 py-16 text-sm font-bold space-y-2">
              <p>এখনো কোনো ছবি নেই।</p>
              <p>মেমো সমান জায়গায় রেখে, আলোতে, পুরো মেমো ফ্রেমে এনে ছবি তুলুন।</p>
            </div>
          )}

          {entries.map(e => {
            const cust = custById[e.customerId];
            const sum = e.items.filter(l => l.include && l.action !== 'REPLACE').reduce((s, l) => s + (l.action === 'RETURN' ? -1 : 1) * l.qty * (Number(l.rate) || 0), 0);
            const q = (shopSearch[e.key] || '').toLowerCase().trim();
            const shopHits = q ? customers.filter(c => `${c.name} ${c.address || ''} ${c.phone || ''}`.toLowerCase().includes(q)).slice(0, 8) : [];
            return (
              <div key={e.key} className={`border-2 rounded-2xl overflow-hidden ${e.loaded ? 'border-emerald-300 opacity-70' : 'border-slate-200'}`}>
                <div className="flex flex-col md:flex-row">
                  <div className="md:w-48 bg-slate-100 flex items-center justify-center p-2">
                    {e.thumb ? <img src={e.thumb} onClick={() => setBigImg(e.thumb)} className="max-h-48 md:max-h-64 object-contain cursor-zoom-in rounded-lg" alt="মেমো" /> : <span className="text-xs text-slate-400 font-bold p-6">{e.fileName}</span>}
                  </div>
                  <div className="flex-1 p-3 md:p-4 space-y-3 min-w-0">
                    {(e.status === 'wait' || e.status === 'reading') && <p className="text-sm font-black text-cyan-700 animate-pulse">{e.status === 'wait' ? 'লাইনে আছে…' : 'ছবি পড়া হচ্ছে… (১০–৩০ সেকেন্ড)'}</p>}
                    {e.status === 'error' && <p className="text-sm font-black text-rose-600">সমস্যা: {e.error}</p>}
                    {e.status === 'done' && (
                      <>
                        {/* দোকান */}
                        <div className="space-y-1">
                          <p className="text-[11px] font-bold text-slate-500">মেমোতে লেখা দোকান: <span className="text-slate-900">{e.shopText || '—'}</span>{e.dateText ? ` · তারিখ: ${e.dateText}` : ''}</p>
                          {cust ? (
                            <div className={`flex items-center justify-between gap-2 p-2 rounded-xl text-sm font-black ${e.shopSure ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                              <span>{e.shopSure ? '✅' : '⚠️ মিলিয়ে দেখুন:'} {cust.name} — {cust.address}</span>
                              {!e.loaded && <button onClick={() => upd(e.key, { customerId: '', shopSure: false })} className="text-xs text-slate-500 underline">বদলান</button>}
                            </div>
                          ) : (
                            <div className="p-2 rounded-xl bg-rose-50 space-y-2">
                              <p className="text-sm font-black text-rose-700">❌ দোকান মেলেনি। নিচে খুঁজে বাছুন:</p>
                              <input value={shopSearch[e.key] ?? ''} onChange={ev => setShopSearch(s => ({ ...s, [e.key]: ev.target.value }))} placeholder="দোকানের নাম / এলাকা / ফোন লিখুন" className="w-full p-2 border rounded-lg text-sm font-bold bg-white" />
                              {shopHits.map(c => (
                                <div key={c.id} onClick={() => { upd(e.key, { customerId: c.id, shopSure: true }); setShopSearch(s => ({ ...s, [e.key]: '' })); }} className="p-2 bg-white border rounded-lg text-sm font-bold cursor-pointer hover:bg-cyan-50">{c.name} — {c.address}</div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* পণ্য */}
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead><tr className="text-left text-slate-500"><th className="p-1">নিন</th><th className="p-1">মেমোতে লেখা</th><th className="p-1 min-w-[180px]">খাতার পণ্য</th><th className="p-1">পরিমাণ</th><th className="p-1">লেখা দর</th><th className="p-1">ধরন</th></tr></thead>
                            <tbody>
                              {e.items.map((l, i) => (
                                <tr key={i} className={`border-t ${!l.productId && l.include ? 'bg-rose-50' : !l.sure && l.include ? 'bg-amber-50' : ''}`}>
                                  <td className="p-1"><input type="checkbox" disabled={e.loaded} checked={l.include} onChange={ev => updLine(e.key, i, { include: ev.target.checked })} /></td>
                                  <td className="p-1 font-bold">{l.text}</td>
                                  <td className="p-1">
                                    <select disabled={e.loaded} value={l.productId} onChange={ev => updLine(e.key, i, { productId: ev.target.value, sure: true })} className={`w-full p-1 border rounded font-bold ${!l.productId ? 'border-rose-400 text-rose-700' : ''}`}>
                                      <option value="">— পণ্য বাছুন (মেলেনি) —</option>
                                      {sortedProducts.map(p => <option key={p.id} value={p.id}>{p.name} (TP {p.tp})</option>)}
                                    </select>
                                    {l.productId && !l.sure && <span className="text-[10px] text-amber-700 font-bold">মিলিয়ে দেখুন</span>}
                                  </td>
                                  <td className="p-1"><input type="number" disabled={e.loaded} value={l.qty} onChange={ev => updLine(e.key, i, { qty: Number(ev.target.value) })} className="w-16 p-1 border rounded text-center font-bold" /></td>
                                  <td className="p-1"><input type="number" disabled={e.loaded} value={l.rate ?? ''} placeholder="—" onChange={ev => updLine(e.key, i, { rate: ev.target.value === '' ? null : Number(ev.target.value) })} className="w-20 p-1 border rounded text-center font-bold" /></td>
                                  <td className="p-1">
                                    <select disabled={e.loaded} value={l.action} onChange={ev => updLine(e.key, i, { action: ev.target.value as any })} className="p-1 border rounded font-bold">
                                      <option value="SALE">বিক্রি</option><option value="RETURN">ফেরত</option><option value="REPLACE">রিপ্লেস</option>
                                    </select>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {!e.items.length && <p className="text-sm font-bold text-rose-600 p-2">কোনো পণ্যের লাইন পড়া যায়নি।</p>}
                        </div>

                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-bold text-slate-600">
                          {sum !== 0 && <span>লেখা দরে হিসাব: {tk(sum)}</span>}
                          {e.memoTotal != null && <span className={e.memoTotal && sum && Math.abs(e.memoTotal - sum) > 1 ? 'text-rose-600' : ''}>মেমোতে লেখা মোট: {tk(e.memoTotal)}{e.memoTotal && sum && Math.abs(e.memoTotal - sum) > 1 ? ' (হিসাব মেলেনি, দেখে নিন)' : ''}</span>}
                          {e.cashReceived != null && <span>নগদ জমা: {tk(e.cashReceived)}</span>}
                          {e.discountPercent != null && <span>পুরো মেমোতে ছাড়: {e.discountPercent}%</span>}
                        </div>
                        {e.note && <p className="text-[11px] font-bold text-amber-700">নোট: {e.note}</p>}

                        <div className="flex justify-end">
                          {e.loaded
                            ? <span className="text-sm font-black text-emerald-700">✅ কার্টে নেওয়া হয়েছে</span>
                            : <button onClick={() => loadEntry(e)} className="bg-slate-900 text-white px-5 py-3 rounded-xl font-black text-sm">এই মেমো কার্টে নিন →</button>}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {bigImg && (
        <div className="fixed inset-0 z-[3600] bg-black/90 flex items-center justify-center p-2" onClick={() => setBigImg(null)}>
          <img src={bigImg} className="max-w-full max-h-full object-contain" alt="মেমো বড় করে" />
        </div>
      )}
    </div>
  );
};

export default PhotoMemoImport;
