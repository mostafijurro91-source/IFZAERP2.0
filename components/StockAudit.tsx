import React, { useEffect, useMemo, useState } from 'react';
import { Company } from '../types';
import { supabase, mapToDbCompany } from '../lib/supabase';

// 🧮 স্টক মিলানো: প্রতিটা পণ্যের খাতা (কেনা, বিক্রি, ফেরত, রিপ্লেস, সমন্বয়) আর গুদামে গোনা সংখ্যা মিলিয়ে দেখা
const KIND: Record<string, string> = {
  OPENING: 'শুরুর স্টক', PURCHASE: 'কোম্পানি থেকে কেনা', SALE: 'বিক্রি (মেমো)', RETURN: 'দোকান থেকে ফেরত',
  REPLACE_OUT: 'রিপ্লেসে ভালো মাল দেওয়া', REPLACE_IN: 'রিপ্লেস থেকে স্টকে', ADJUST: 'হাতে সমন্বয়', COUNT: 'গুদামে গণনা',
  MEMO_DELETE: 'মেমো মোছায় ফেরত', OTHER: 'পুরনো স্ক্রিন থেকে', REPLACE_CANCEL: 'রিপ্লেস বাতিলে স্টকে ফেরত'
};
const DAY = 86400000;

const StockAudit: React.FC<{ company: Company }> = ({ company }) => {
  const dbCo = mapToDbCompany(company);
  const [rows, setRows] = useState<any[]>([]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  // রিপ্লেস গোনা: হাতে থাকা খারাপ মাল আর কোম্পানির কাছে পাওনা (পাঠানো, এখনো ফেরত আসেনি)
  const [rpHand, setRpHand] = useState<Record<string, number>>({});
  const [rpCo, setRpCo] = useState<Record<string, number>>({});
  const [rpIn, setRpIn] = useState<Record<string, { h?: string; c?: string }>>({});
  const [q, setQ] = useState('');
  const [onlyProblem, setOnlyProblem] = useState(false);
  const [view, setView] = useState<'all' | 'negative' | 'nocount'>('all');
  // কোম্পানি থেকে মাল আসা (লেজারে "মাল কেনা") আর রিপ্লেসের খারাপ মাল
  const [info, setInfo] = useState<{ lastPurchase: string | null; badInHand: number; badOld: number; shopSaid: number; atCompany: number }>({ lastPurchase: null, badInHand: 0, badOld: 0, shopSaid: 0, atCompany: 0 });
  const [hist, setHist] = useState<{ name: string, list: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const me = (() => { try { return JSON.parse(localStorage.getItem('ifza_user') || '{}').name || null; } catch { return null; } })();

  const load = async () => {
    setLoading(true);
    const [{ data, error }, lp, rp] = await Promise.all([
      supabase.from('ifza_stock_audit').select('*').eq('company', dbCo).order('name'),
      supabase.from('company_ledger').select('created_at').eq('company', dbCo).eq('type', 'PURCHASE').order('created_at', { ascending: false }).limit(1),
      supabase.from('replacements').select('product_id, qty, status, received_at, created_at').eq('company', dbCo).in('status', ['RECEIVED', 'PENDING', 'SENT_TO_COMPANY']),
    ]);
    if (error) alert('স্টকের খাতা পাওয়া যায়নি। ডেটাবেস আপডেট (SQL) চালানো হয়েছে তো? ' + error.message);
    const now = Date.now();
    const rec = (rp.data || []).filter((r: any) => r.status === 'RECEIVED');
    setInfo({
      lastPurchase: lp.data?.[0]?.created_at || null,
      badInHand: rec.reduce((a: number, r: any) => a + (Number(r.qty) || 0), 0),
      badOld: rec.filter((r: any) => now - new Date(r.received_at || r.created_at).getTime() > 60 * DAY).reduce((a: number, r: any) => a + (Number(r.qty) || 0), 0),
      shopSaid: (rp.data || []).filter((r: any) => r.status === 'PENDING').reduce((a: number, r: any) => a + (Number(r.qty) || 0), 0),
      atCompany: (rp.data || []).filter((r: any) => r.status === 'SENT_TO_COMPANY').reduce((a: number, r: any) => a + (Number(r.qty) || 0), 0),
    });
    const h: Record<string, number> = {}, c: Record<string, number> = {};
    (rp.data || []).forEach((r: any) => { if (!r.product_id) return; const q = Number(r.qty) || 0; if (r.status === 'RECEIVED') h[r.product_id] = (h[r.product_id] || 0) + q; if (r.status === 'SENT_TO_COMPANY') c[r.product_id] = (c[r.product_id] || 0) + q; });
    setRpHand(h); setRpCo(c);
    setRows(data || []); setLoading(false);
  };
  useEffect(() => { load(); setCounts({}); setRpIn({}); }, [dbCo]);

  const rpVal = (v?: string) => (v === undefined || v.trim() === '' ? null : Math.round(Number(v)));
  const rpChanged = (id: string) => { const e = rpIn[id]; if (!e) return false; const h = rpVal(e.h), c = rpVal(e.c); return (h !== null && h !== (rpHand[id] || 0)) || (c !== null && c !== (rpCo[id] || 0)); };
  const neverCounted = (r: any) => !r.last_count_at || Date.now() - new Date(r.last_count_at).getTime() > 60 * DAY;
  const list = useMemo(() => rows.filter(r =>
    r.name?.toLowerCase().includes(q.toLowerCase()) &&
    (view !== 'negative' || r.stock < 0) && (view !== 'nocount' || (neverCounted(r) && r.stock !== 0)) &&
    (!onlyProblem || r.stock !== r.ledger_stock || (counts[r.id] !== undefined && counts[r.id] !== '' && Number(counts[r.id]) !== r.stock) || rpChanged(r.id))), [rows, q, onlyProblem, counts, view, rpIn, rpHand, rpCo]);

  const diffs = rows.filter(r => counts[r.id] !== undefined && counts[r.id] !== '' && Number(counts[r.id]) !== r.stock);
  const rpDiffs = rows.filter(r => rpChanged(r.id));

  const applyCounts = async () => {
    if (!diffs.length && !rpDiffs.length) return alert('কোনো পার্থক্য নেই।');
    const bad = rows.some(r => { const e = rpIn[r.id]; return e && [e.h, e.c].some(v => v !== undefined && v.trim() !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0)); });
    if (bad) return alert('রিপ্লেসের ঘরে শুধু ০ বা তার বেশি সংখ্যা লিখুন।');
    if (!confirm(`ভালো মাল: ${n(diffs.length)}টি পণ্যের স্টক গোনা সংখ্যায় বসবে।\nরিপ্লেস: ${n(rpDiffs.length)}টি পণ্যের হাতে থাকা / কোম্পানির কাছে পাওনা নতুন সংখ্যায় বসবে।\nপুরনো হিসাব মুছবে না, সব আলাদা এন্ট্রি হয়ে থাকবে। চালিয়ে যাবেন?`)) return;
    setSaving(true);
    try {
      for (const r of diffs) {
        const delta = Math.round(Number(counts[r.id]) - r.stock);
        const { error } = await supabase.rpc('ifza_adjust_stock', { p_product: r.id, p_delta: delta, p_reason: `গুদামে গণনা: ${counts[r.id]} পিস (সফটওয়্যারে ছিল ${r.stock})`, p_by: me, p_kind: 'COUNT' });
        if (error) throw error;
      }
      for (const r of rpDiffs) {
        const e = rpIn[r.id] || {};
        const { error } = await supabase.rpc('ifza_rp_set_count', { p_product: r.id, p_in_hand: rpVal(e.h), p_at_company: rpVal(e.c), p_by: me });
        if (error) throw error;
      }
      alert('গোনা সংখ্যা বসানো হয়েছে ✅'); setCounts({}); setRpIn({}); load();
    } catch (e: any) { alert('ত্রুটি: ' + e.message); load(); } finally { setSaving(false); }
  };

  const openHistory = async (r: any) => {
    const { data } = await supabase.from('stock_movements').select('*').eq('product_id', r.id).order('created_at', { ascending: false }).limit(200);
    setHist({ name: r.name, list: data || [] });
  };

  const n = (v: any) => Number(v || 0).toLocaleString('bn-BD');
  return (
    <div className="space-y-5 pb-40 text-slate-900 mt-2">
      <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
        <h2 className="text-2xl font-black">🧮 স্টক মিলানো — {company}</h2>
        <p className="text-sm text-slate-500 mt-1">প্রতিটা পণ্যে কত এল, কত গেল, তার হিসাব। গুদামে গুনে "গুনে পেলাম" ঘরে ভালো মাল, "রিপ্লেস হাতে" ঘরে খারাপ মাল আর "কোম্পানির কাছে পাওনা" ঘরে কোম্পানিতে পাঠানো কিন্তু এখনো ফেরত না আসা মাল লিখুন, তারপর নিচের বোতাম চাপুন। খালি ঘর বদলাবে না।</p>
        <div className="flex flex-wrap gap-3 mt-4">
          <input className="flex-1 min-w-[220px] p-3 rounded-xl border border-slate-200" placeholder="পণ্য খুঁজুন" value={q} onChange={e => setQ(e.target.value)} />
          <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={onlyProblem} onChange={e => setOnlyProblem(e.target.checked)} /> শুধু যেগুলো মিলছে না</label>
          <button onClick={load} className="px-4 py-3 rounded-xl border font-bold">রিফ্রেশ</button>
        </div>
      </div>

      {!loading && (() => {
        const mism = rows.filter(r => r.stock !== r.ledger_stock).length;
        const neg = rows.filter(r => r.stock < 0);
        const negPcs = neg.reduce((a, r) => a + r.stock, 0);
        const noCount = rows.filter(r => neverCounted(r) && r.stock !== 0).length;
        const lpDays = info.lastPurchase ? Math.floor((Date.now() - new Date(info.lastPurchase).getTime()) / DAY) : null;
        const sold = rows.reduce((a, r) => a + (r.sold || 0), 0);
        const bought = rows.reduce((a, r) => a + (r.purchased || 0), 0);
        const card = 'text-left bg-white rounded-2xl border p-4';
        return (<>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className={`${card} ${mism ? 'border-rose-300 bg-rose-50' : 'border-slate-200'}`}><p className="text-[11px] font-black text-slate-500">খাতা আর স্টক মিলছে না</p><p className={`text-xl font-black ${mism ? 'text-rose-600' : 'text-emerald-600'}`}>{mism ? `${n(mism)}টা পণ্য` : 'সব মিলছে ✅'}</p></div>
            <button onClick={() => setView(view === 'negative' ? 'all' : 'negative')} className={`${card} ${neg.length ? 'border-rose-300' : 'border-slate-200'} ${view === 'negative' ? 'ring-2 ring-rose-400' : ''}`}><p className="text-[11px] font-black text-slate-500">স্টক মাইনাসে (স্টকের বেশি বিক্রি)</p><p className="text-xl font-black text-rose-600">{n(neg.length)}টা পণ্য</p><p className="text-[11px] font-bold text-slate-400">মোট {n(negPcs)} পিস · চাপলে শুধু এগুলো</p></button>
            <div className={`${card} ${lpDays === null || lpDays > 30 ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}><p className="text-[11px] font-black text-slate-500">কোম্পানি থেকে শেষ মাল আসার এন্ট্রি</p><p className="text-xl font-black text-slate-800">{lpDays === null ? 'কখনো না' : lpDays === 0 ? 'আজ' : `${n(lpDays)} দিন আগে`}</p><p className="text-[11px] font-bold text-slate-400">খাতা শুরুর পর কেনা {n(bought)} · বিক্রি {n(sold)} পিস</p></div>
            <button onClick={() => setView(view === 'nocount' ? 'all' : 'nocount')} className={`${card} border-slate-200 ${view === 'nocount' ? 'ring-2 ring-sky-400' : ''}`}><p className="text-[11px] font-black text-slate-500">৬০ দিনে গুদামে গোনা হয়নি</p><p className="text-xl font-black text-sky-700">{n(noCount)}টা পণ্য</p><p className="text-[11px] font-bold text-slate-400">চাপলে শুধু এগুলো</p></button>
            <div className={`${card} ${info.badOld ? 'border-amber-300' : 'border-slate-200'}`}><p className="text-[11px] font-black text-slate-500">রিপ্লেসের খারাপ মাল হাতে</p><p className="text-xl font-black text-amber-600">{n(info.badInHand)} পিস</p><p className="text-[11px] font-bold text-slate-400">৬০ দিনের বেশি: {n(info.badOld)} · দোকান বলেছে: {n(info.shopSaid)}</p><p className="text-[11px] font-black text-rose-600 mt-1">কোম্পানির কাছে পাওনা (এখনো আসেনি): {n(info.atCompany)} পিস</p></div>
          </div>
          {(lpDays === null || lpDays > 30) && sold > 0 && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm font-bold text-amber-800">
              ⚠️ {lpDays === null ? 'খাতা শুরুর পর কোম্পানি থেকে মাল আসার কোনো এন্ট্রি নেই' : `${n(lpDays)} দিন ধরে কোম্পানি থেকে মাল আসার এন্ট্রি নেই`}, অথচ বিক্রি চলছে। তাই অনেক পণ্যের স্টক মাইনাসে যাচ্ছে। মাল এলে "📒 কোম্পানি লেজার" পাতায় "📦 বাল্ক পারচেজ" বা "📄 চালান থেকে মাল তুলুন" দিয়ে লিখুন। আর বছরে একবার হলেও গুদামে গুনে নিচের "গুনে পেলাম" ঘরে লিখুন।
            </div>)}
          {info.badOld > 0 && <div className="rounded-2xl border border-amber-200 bg-white p-3 text-xs font-bold text-amber-700">🔄 {n(info.badOld)} পিস রিপ্লেসের খারাপ মাল ৬০ দিনের বেশি হাতে পড়ে আছে, কোম্পানিতে পাঠানো হয়নি। "🔄 রিপ্লেসমেন্ট" পাতা থেকে পাঠানো লিখুন।</div>}
        </>);
      })()}

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-500 text-xs">
            <tr>
              <th className="p-3 text-left">পণ্য</th><th className="p-3 text-right">শুরু</th><th className="p-3 text-right">কেনা</th><th className="p-3 text-right">বিক্রি</th>
              <th className="p-3 text-right">ফেরত</th><th className="p-3 text-right">রিপ্লেস দেওয়া</th><th className="p-3 text-right">রিপ্লেস থেকে</th>
              <th className="p-3 text-right">মেমো মোছা</th><th className="p-3 text-right">সমন্বয়</th><th className="p-3 text-right">সফটওয়্যারে স্টক</th><th className="p-3 text-right">গুনে পেলাম</th><th className="p-3 text-right bg-amber-50">রিপ্লেস হাতে</th><th className="p-3 text-right bg-rose-50">কোম্পানির কাছে পাওনা</th><th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {loading ? <tr><td colSpan={14} className="p-10 text-center text-slate-400">লোড হচ্ছে…</td></tr> :
              list.map(r => {
                const bad = r.stock !== r.ledger_stock;
                const c = counts[r.id]; const d = c !== undefined && c !== '' ? Number(c) - r.stock : 0;
                return (
                  <tr key={r.id} className={`border-t ${bad ? 'bg-rose-50' : ''}`}>
                    <td className="p-3 font-bold">{r.name}{bad && <div className="text-[11px] text-rose-600">খাতায় {n(r.ledger_stock)}, কিন্তু পণ্যে {n(r.stock)} — কেউ খাতার বাইরে সরাসরি বদলেছে</div>}</td>
                    <td className="p-3 text-right">{n(r.opening)}</td><td className="p-3 text-right">{n(r.purchased)}</td><td className="p-3 text-right">{n(r.sold)}</td>
                    <td className="p-3 text-right">{n(r.returned)}</td><td className="p-3 text-right">{n(r.replace_out)}</td><td className="p-3 text-right">{n(r.replace_in)}</td>
                    <td className="p-3 text-right">{n(r.memo_deleted)}</td><td className="p-3 text-right">{n((r.adjusted || 0) + (r.replace_cancel || 0))}</td>
                    <td className="p-3 text-right font-black">{n(r.stock)}</td>
                    <td className="p-3 text-right"><input type="number" className="w-24 p-2 rounded-lg border text-right" value={c ?? ''} onChange={e => setCounts({ ...counts, [r.id]: e.target.value })} />
                      {d !== 0 && <div className={`text-[11px] font-bold ${d < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{d > 0 ? '+' : ''}{n(d)}</div>}</td>
                    <td className="p-3 text-right bg-amber-50/50"><input type="number" min={0} className="w-20 p-2 rounded-lg border text-right" placeholder={n(rpHand[r.id] || 0)} value={rpIn[r.id]?.h ?? ''} onChange={e => setRpIn({ ...rpIn, [r.id]: { ...rpIn[r.id], h: e.target.value } })} />
                      <div className="text-[10px] text-slate-400">খাতায় {n(rpHand[r.id] || 0)}</div></td>
                    <td className="p-3 text-right bg-rose-50/50"><input type="number" min={0} className="w-20 p-2 rounded-lg border text-right" placeholder={n(rpCo[r.id] || 0)} value={rpIn[r.id]?.c ?? ''} onChange={e => setRpIn({ ...rpIn, [r.id]: { ...rpIn[r.id], c: e.target.value } })} />
                      <div className="text-[10px] text-slate-400">খাতায় {n(rpCo[r.id] || 0)}</div></td>
                    <td className="p-3"><button onClick={() => openHistory(r)} className="px-3 py-1 rounded-lg border text-xs font-bold">খাতা</button></td>
                  </tr>);
              })}
          </tbody>
        </table>
      </div>

      <div className="bg-slate-900 text-white p-5 rounded-3xl flex flex-wrap items-center justify-between gap-3">
        <p className="font-bold">{diffs.length || rpDiffs.length ? `ভালো মাল ${n(diffs.length)}টি · রিপ্লেস ${n(rpDiffs.length)}টি পণ্যে নতুন সংখ্যা` : 'গোনা সংখ্যা লিখলে এখানে পার্থক্য দেখাবে'}</p>
        <button disabled={saving || (!diffs.length && !rpDiffs.length)} onClick={applyCounts} className="px-5 py-3 rounded-xl bg-amber-400 text-slate-900 font-black disabled:opacity-40">গোনা সংখ্যা বসিয়ে দিন</button>
      </div>

      {hist && (
        <div className="fixed inset-0 bg-black/50 z-[500] flex items-center justify-center p-4" onClick={() => setHist(null)}>
          <div className="bg-white rounded-3xl p-6 w-full max-w-3xl max-h-[85vh] overflow-auto" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-3"><h3 className="text-xl font-black">{hist.name} — স্টকের খাতা</h3><button onClick={() => setHist(null)} className="px-3 py-1 border rounded-lg">✕</button></div>
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500"><tr><th className="p-2 text-left">সময়</th><th className="p-2 text-left">কী হলো</th><th className="p-2 text-left">কে / নোট</th><th className="p-2 text-right">পিস</th></tr></thead>
              <tbody>{hist.list.map(m => (
                <tr key={m.id} className="border-t"><td className="p-2">{new Date(m.created_at).toLocaleString('bn-BD')}</td><td className="p-2">{KIND[m.kind] || m.kind}</td>
                  <td className="p-2 text-slate-500">{[m.by_name, m.note].filter(Boolean).join(' · ')}</td>
                  <td className={`p-2 text-right font-black ${m.qty < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{m.qty > 0 ? '+' : ''}{n(m.qty)}</td></tr>))}</tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
export default StockAudit;
