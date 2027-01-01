import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

// 📦 IMS মেলানোর রিপোর্ট (মালিকের কথা, ১ জানুয়ারি ২০২৭):
// "কোম্পানিতে আইএমএস করে স্যাররা... এই মাসে ইকো কত পিস বিক্রি করলো এবং কোন মাল কত পিস বিক্রি করলো"
// মাস বেছে মেমো থেকে প্রতিটা মাল কত পিস গেল; একই ধরনের মাল (যেমন LED ECO-র সব ওয়াট) একসাথে মোট; রিপ্লেস আলাদা, বিক্রিতে ধরা নয়।
const MN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const COS = ['SQ Light', 'Transtec', 'SQ Cables'];
const n0 = (v: any) => Math.round(Number(v) || 0).toLocaleString('en-IN');
const tk = (v: any) => '৳' + n0(v);
const addYm = (ym: string, k: number) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + k, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const nowYm = () => { const d = new Date(Date.now() + 6 * 3600 * 1000); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };

const ImsReport: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [ym, setYm] = useState(nowYm());
  const [co, setCo] = useState<string>('SQ Light');
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setRows(null); setErr('');
    supabase.rpc('ifza_ims_report', { p_ym: ym }).then(({ data, error }) => {
      if (error) { setErr(error.message); setRows([]); } else setRows((data as any)?.rows || []);
    });
  }, [ym]);
  const [y, m] = ym.split('-').map(Number);
  const mine = useMemo(() => (rows || []).filter(r => r.company === co), [rows, co]);
  const fams = useMemo(() => {
    const g: Record<string, { family: string; net: number; replaced: number; k: number }> = {};
    mine.forEach(r => { const f = r.family || r.name; g[f] = g[f] || { family: f, net: 0, replaced: 0, k: 0 }; g[f].net += Number(r.net) || 0; g[f].replaced += Number(r.replaced) || 0; g[f].k += 1; });
    return Object.values(g).filter(x => x.k > 1).sort((a, b) => (/eco/i.test(b.family) ? 1 : 0) - (/eco/i.test(a.family) ? 1 : 0) || b.net - a.net);
  }, [mine]);
  const cats = useMemo(() => {
    const g: Record<string, any[]> = {};
    mine.forEach(r => { (g[r.category] = g[r.category] || []).push(r); });
    Object.values(g).forEach(list => list.sort((a, b) => String(a.family).localeCompare(String(b.family)) || String(a.name).localeCompare(String(b.name), undefined, { numeric: true })));
    return Object.entries(g);
  }, [mine]);
  const sum = (list: any[], k: string) => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const hasBook = mine.some(r => Number(r.booked) > 0);

  return (
    <div className="bg-white p-4 md:p-8 rounded-3xl shadow-xl min-h-[80vh] border text-black">
      <div className="flex justify-between items-center gap-2 flex-wrap no-print">
        <button onClick={onBack} className="bg-slate-900 text-white px-5 py-3 rounded-2xl font-black text-xs">← ফিরে যান</button>
        <div className="flex gap-1 text-xs">
          <button onClick={() => setYm(addYm(ym, -1))} className="border rounded-lg px-3 py-2">‹ আগের মাস</button>
          <button onClick={() => setYm(addYm(ym, 1))} className="border rounded-lg px-3 py-2">পরের মাস ›</button>
          <button onClick={() => window.print()} className="bg-indigo-600 text-white rounded-lg px-3 py-2 font-black">🖨️ প্রিন্ট</button>
        </div>
      </div>
      <div className="flex gap-1 mt-3 flex-wrap no-print">
        {COS.map(c => <button key={c} onClick={() => setCo(c)} className={`px-4 py-2 rounded-xl text-xs font-black border ${co === c ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white'}`}>{c}</button>)}
      </div>

      <h2 className="text-lg font-black mt-4">📦 {co}: {MN[m - 1]} {y}-এ কোন মাল কত পিস বিক্রি (IMS মেলানোর জন্য)</h2>
      <p className="text-[11px] text-slate-500">মেমো থেকে হিসাব। নিট = বিক্রি − ফেরত{hasBook ? ' (বুকিংয়ের মেমো সহ)' : ''}। রিপ্লেস আলাদা দেখানো, বিক্রিতে ধরা নয়।</p>
      {err && <p className="text-rose-700 text-sm mt-2">খোলা যায়নি: {err}</p>}
      {rows === null ? <p className="text-sm mt-4">লোড হচ্ছে...</p> : !mine.length ? <p className="text-sm mt-4">এ মাসে {co}-এর কোনো মেমো নেই।</p> : (<>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3">
          <div className="rounded-xl bg-indigo-50 p-3"><p className="text-[11px] text-slate-600">মোট নিট বিক্রি</p><p className="text-xl font-black">{n0(sum(mine, 'net'))} পিস</p></div>
          <div className="rounded-xl bg-rose-50 p-3"><p className="text-[11px] text-slate-600">ফেরত</p><p className="text-xl font-black">{n0(sum(mine, 'returned'))} পিস</p></div>
          <div className="rounded-xl bg-amber-50 p-3"><p className="text-[11px] text-slate-600">রিপ্লেস (আলাদা)</p><p className="text-xl font-black">{n0(sum(mine, 'replaced'))} পিস</p></div>
          <div className="rounded-xl bg-emerald-50 p-3"><p className="text-[11px] text-slate-600">বিক্রির টাকা (ফেরত বাদে)</p><p className="text-xl font-black">{tk(sum(mine, 'value'))}</p></div>
        </div>

        {fams.length > 0 && (<>
          <p className="text-sm font-black mt-4">একই ধরনের মাল একসাথে</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-1">
            {fams.map(f => (
              <div key={f.family} className={`rounded-xl p-3 border-2 ${/eco/i.test(f.family) ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200'}`}>
                <p className="text-xs font-bold">{f.family} <span className="font-normal text-slate-500">({f.k} রকম)</span></p>
                <p className="text-lg font-black">{n0(f.net)} পিস</p>
                {f.replaced > 0 && <p className="text-[10px] text-slate-500">রিপ্লেস {n0(f.replaced)} পিস</p>}
              </div>))}
          </div>
        </>)}

        {cats.map(([cat, list]) => (
          <div key={cat} className="mt-5">
            <p className="text-sm font-black border-b-2 border-black pb-1">{cat} <span className="font-normal text-slate-500">· নিট {n0(sum(list, 'net'))} পিস</span></p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs mt-1">
                <thead><tr className="text-left text-slate-500">
                  <th className="py-1 pr-2">মাল</th><th className="text-right px-1">বিক্রি</th>{hasBook && <th className="text-right px-1">বুকিং</th>}<th className="text-right px-1">ফেরত</th><th className="text-right px-1 text-black">নিট পিস</th><th className="text-right px-1">রিপ্লেস</th><th className="text-right pl-1">টাকা</th>
                </tr></thead>
                <tbody>
                  {list.map((r: any) => (
                    <tr key={r.name} className="border-t">
                      <td className="py-1 pr-2">{r.name}</td>
                      <td className="text-right px-1">{n0(r.sold)}</td>
                      {hasBook && <td className="text-right px-1">{n0(r.booked)}</td>}
                      <td className="text-right px-1">{Number(r.returned) ? n0(r.returned) : '–'}</td>
                      <td className="text-right px-1 font-black">{n0(r.net)}</td>
                      <td className="text-right px-1">{Number(r.replaced) ? n0(r.replaced) : '–'}</td>
                      <td className="text-right pl-1">{tk(r.value)}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>
          </div>))}
      </>)}
    </div>
  );
};

export default ImsReport;
