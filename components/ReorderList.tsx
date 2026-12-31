import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

// 📦 অর্ডার দিতে হবে (মালিকের কথা, ৩১ ডিসেম্বর): "কোন কোন মাল কম আছে … সেগুলো মালই অর্ডার দিতে হবে … স্টকে আলাদা একটা সেক্টর"
// মাসে কত চলে = গত ৩০ দিন, গত ৬০ দিনের অর্ধেক, আর গত শীতের মাসের গড়ের মধ্যে যেটা বেশি। অর্ডার = দেড় মাসের চাহিদা − গুদামে আছে।
const tk = (n: any) => '৳' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const COS = ['SQ Light', 'Transtec', 'SQ Cables'];

export const ReorderList: React.FC<{ company?: string }> = ({ company }) => {
  const [d, setD] = useState<any>(null);
  const [co, setCo] = useState<string>(COS.includes(String(company)) ? String(company) : 'SQ Light');
  const [open, setOpen] = useState(true);
  useEffect(() => { supabase.rpc('ifza_reorder_list').then(({ data }) => setD(data || null)); }, []);
  useEffect(() => { if (COS.includes(String(company))) setCo(String(company)); }, [company]);
  const rows = useMemo(() => (d?.items || []).filter((x: any) => x.company === co), [d, co]);
  if (!d) return null;
  const total = Number(d.totals?.[co] || 0);
  return (
    <div className="rounded-[2rem] border-2 border-amber-300 bg-amber-50/60 p-4 md:p-6">
      <button onClick={() => setOpen(!open)} className="w-full flex justify-between items-center text-left">
        <b className="text-base">📦 অর্ডার দিতে হবে: কম পড়া মাল</b><span className="text-xs">{open ? '▲' : '▼'}</span>
      </button>
      {open && (<>
        <div className="flex flex-wrap gap-1 mt-2">
          {COS.map(c => <button key={c} onClick={() => setCo(c)} className={`px-3 py-1.5 rounded-xl text-xs font-black border ${co === c ? 'bg-amber-500 text-white border-amber-500' : 'bg-white'}`}>{c} · {tk(d.totals?.[c] || 0)}</button>)}
        </div>
        <p className="text-xs mt-2"><b>{rows.length}</b>টা মাল কম আছে, অর্ডারের দাম (কেনা দামে) প্রায় <b>{tk(total)}</b>।</p>
        <p className="text-[11px] text-slate-600">মাসে কত চলে = গত ৩০ দিন, গত ৬০ দিনের অর্ধেক, আর গত শীতের (জানুয়ারি–ফেব্রুয়ারি) মাসের গড়ের মধ্যে যেটা বেশি। দেড় মাস চলার মতো মাল রেখে বাকিটা অর্ডার। ERP-র স্টক গুদামের সাথে না মিললে আগে গুনে নিন।</p>
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-xs bg-white rounded-xl">
            <thead><tr className="text-left text-slate-500 border-b"><th className="p-2">মাল</th><th className="p-2">গুদামে</th><th className="p-2">মাসে চলে</th><th className="p-2">কত দিন চলবে</th><th className="p-2">অর্ডার দিন</th><th className="p-2">দাম</th></tr></thead>
            <tbody>{rows.map((x: any) => (
              <tr key={x.id} className={`border-b ${Number(x.stock) <= 0 ? 'bg-rose-50' : ''}`}>
                <td className="p-2 font-bold">{x.name}</td>
                <td className={`p-2 ${Number(x.stock) <= 0 ? 'text-rose-700 font-black' : ''}`}>{Number(x.stock) <= 0 ? 'নেই' : x.stock}</td>
                <td className="p-2">{x.per_month}</td>
                <td className="p-2">{x.days_left != null ? `${x.days_left} দিন` : '—'}</td>
                <td className="p-2 font-black text-amber-800">{x.order_qty}</td>
                <td className="p-2">{tk(x.value)}</td>
              </tr>))}
              {rows.length === 0 && <tr><td colSpan={6} className="p-3 text-slate-500">এই কোম্পানির কোনো মাল এখন কম নেই।</td></tr>}
            </tbody>
          </table>
        </div>
      </>)}
    </div>
  );
};

export default ReorderList;
