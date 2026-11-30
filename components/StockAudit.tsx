import React, { useEffect, useMemo, useState } from 'react';
import { Company } from '../types';
import { supabase, mapToDbCompany } from '../lib/supabase';

// 🧮 স্টক মিলানো: প্রতিটা পণ্যের খাতা (কেনা, বিক্রি, ফেরত, রিপ্লেস, সমন্বয়) আর গুদামে গোনা সংখ্যা মিলিয়ে দেখা
const KIND: Record<string, string> = {
  OPENING: 'শুরুর স্টক', PURCHASE: 'কোম্পানি থেকে কেনা', SALE: 'বিক্রি (মেমো)', RETURN: 'দোকান থেকে ফেরত',
  REPLACE_OUT: 'রিপ্লেসে ভালো মাল দেওয়া', REPLACE_IN: 'রিপ্লেস থেকে স্টকে', ADJUST: 'হাতে সমন্বয়', COUNT: 'গুদামে গণনা',
  MEMO_DELETE: 'মেমো মোছায় ফেরত', OTHER: 'পুরনো স্ক্রিন থেকে'
};

const StockAudit: React.FC<{ company: Company }> = ({ company }) => {
  const dbCo = mapToDbCompany(company);
  const [rows, setRows] = useState<any[]>([]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [onlyProblem, setOnlyProblem] = useState(false);
  const [hist, setHist] = useState<{ name: string, list: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const me = (() => { try { return JSON.parse(localStorage.getItem('ifza_user') || '{}').name || null; } catch { return null; } })();

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase.from('ifza_stock_audit').select('*').eq('company', dbCo).order('name');
    if (error) alert('স্টকের খাতা পাওয়া যায়নি। ডেটাবেস আপডেট (SQL) চালানো হয়েছে তো? ' + error.message);
    setRows(data || []); setLoading(false);
  };
  useEffect(() => { load(); setCounts({}); }, [dbCo]);

  const list = useMemo(() => rows.filter(r =>
    r.name?.toLowerCase().includes(q.toLowerCase()) &&
    (!onlyProblem || r.stock !== r.ledger_stock || (counts[r.id] !== undefined && counts[r.id] !== '' && Number(counts[r.id]) !== r.stock))), [rows, q, onlyProblem, counts]);

  const diffs = rows.filter(r => counts[r.id] !== undefined && counts[r.id] !== '' && Number(counts[r.id]) !== r.stock);

  const applyCounts = async () => {
    if (!diffs.length) return alert('কোনো পার্থক্য নেই।');
    if (!confirm(`${diffs.length}টি পণ্যের স্টক গুদামে গোনা সংখ্যার সাথে মিলিয়ে দেওয়া হবে। প্রতিটার পার্থক্য খাতায় "গুদামে গণনা" হিসেবে লেখা থাকবে। চালিয়ে যাবেন?`)) return;
    setSaving(true);
    try {
      for (const r of diffs) {
        const delta = Math.round(Number(counts[r.id]) - r.stock);
        const { error } = await supabase.rpc('ifza_adjust_stock', { p_product: r.id, p_delta: delta, p_reason: `গুদামে গণনা: ${counts[r.id]} পিস (সফটওয়্যারে ছিল ${r.stock})`, p_by: me, p_kind: 'COUNT' });
        if (error) throw error;
      }
      alert('স্টক মিলিয়ে দেওয়া হয়েছে ✅'); setCounts({}); load();
    } catch (e: any) { alert('ত্রুটি: ' + e.message); } finally { setSaving(false); }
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
        <p className="text-sm text-slate-500 mt-1">প্রতিটা পণ্যে কত এল, কত গেল, তার হিসাব। গুদামে গুনে "গুনে পেলাম" ঘরে লিখুন, তারপর নিচের বোতাম চাপুন।</p>
        <div className="flex flex-wrap gap-3 mt-4">
          <input className="flex-1 min-w-[220px] p-3 rounded-xl border border-slate-200" placeholder="পণ্য খুঁজুন" value={q} onChange={e => setQ(e.target.value)} />
          <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={onlyProblem} onChange={e => setOnlyProblem(e.target.checked)} /> শুধু যেগুলো মিলছে না</label>
          <button onClick={load} className="px-4 py-3 rounded-xl border font-bold">রিফ্রেশ</button>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-500 text-xs">
            <tr>
              <th className="p-3 text-left">পণ্য</th><th className="p-3 text-right">শুরু</th><th className="p-3 text-right">কেনা</th><th className="p-3 text-right">বিক্রি</th>
              <th className="p-3 text-right">ফেরত</th><th className="p-3 text-right">রিপ্লেস দেওয়া</th><th className="p-3 text-right">রিপ্লেস থেকে</th>
              <th className="p-3 text-right">মেমো মোছা</th><th className="p-3 text-right">সমন্বয়</th><th className="p-3 text-right">সফটওয়্যারে স্টক</th><th className="p-3 text-right">গুনে পেলাম</th><th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {loading ? <tr><td colSpan={12} className="p-10 text-center text-slate-400">লোড হচ্ছে…</td></tr> :
              list.map(r => {
                const bad = r.stock !== r.ledger_stock;
                const c = counts[r.id]; const d = c !== undefined && c !== '' ? Number(c) - r.stock : 0;
                return (
                  <tr key={r.id} className={`border-t ${bad ? 'bg-rose-50' : ''}`}>
                    <td className="p-3 font-bold">{r.name}{bad && <div className="text-[11px] text-rose-600">খাতায় {n(r.ledger_stock)}, কিন্তু পণ্যে {n(r.stock)} — কেউ খাতার বাইরে সরাসরি বদলেছে</div>}</td>
                    <td className="p-3 text-right">{n(r.opening)}</td><td className="p-3 text-right">{n(r.purchased)}</td><td className="p-3 text-right">{n(r.sold)}</td>
                    <td className="p-3 text-right">{n(r.returned)}</td><td className="p-3 text-right">{n(r.replace_out)}</td><td className="p-3 text-right">{n(r.replace_in)}</td>
                    <td className="p-3 text-right">{n(r.memo_deleted)}</td><td className="p-3 text-right">{n(r.adjusted)}</td>
                    <td className="p-3 text-right font-black">{n(r.stock)}</td>
                    <td className="p-3 text-right"><input type="number" className="w-24 p-2 rounded-lg border text-right" value={c ?? ''} onChange={e => setCounts({ ...counts, [r.id]: e.target.value })} />
                      {d !== 0 && <div className={`text-[11px] font-bold ${d < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{d > 0 ? '+' : ''}{n(d)}</div>}</td>
                    <td className="p-3"><button onClick={() => openHistory(r)} className="px-3 py-1 rounded-lg border text-xs font-bold">খাতা</button></td>
                  </tr>);
              })}
          </tbody>
        </table>
      </div>

      <div className="bg-slate-900 text-white p-5 rounded-3xl flex flex-wrap items-center justify-between gap-3">
        <p className="font-bold">{diffs.length ? `${diffs.length}টি পণ্যে গোনা সংখ্যা সফটওয়্যার থেকে আলাদা` : 'গোনা সংখ্যা লিখলে এখানে পার্থক্য দেখাবে'}</p>
        <button disabled={saving || !diffs.length} onClick={applyCounts} className="px-5 py-3 rounded-xl bg-amber-400 text-slate-900 font-black disabled:opacity-40">গোনা সংখ্যা অনুযায়ী স্টক মিলিয়ে দিন</button>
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
