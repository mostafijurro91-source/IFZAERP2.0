import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

// 📉📈 ETP থেকে কম/বেশি দামে বিক্রি — মাসভিত্তিক (SQ Light, Transtec)
// কম = ETP-র নিচে দেওয়া টাকা (আপনার কমিশন থেকে যায়), বেশি = ETP-র উপরে পাওয়া টাকা
const MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const tk = (n: number) => (n < 0 ? '−৳' : '৳') + Math.abs(Math.round(n || 0)).toLocaleString('en-IN');
const ETP_COS = ['SQ Light', 'Transtec'];

const EtpDiffPanel: React.FC<{ year: number; co: string }> = ({ year, co }) => {
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState<{ company: string; ym: string } | null>(null);
  const [memos, setMemos] = useState<any[] | null>(null);
  useEffect(() => { supabase.rpc('ifza_etp_diff', { p_year: year }).then(({ data }) => setRows(data || [])); }, [year]);
  useEffect(() => {
    if (!open) return; setMemos(null);
    supabase.rpc('ifza_etp_diff_memos', { p_company: open.company, p_ym: open.ym }).then(({ data }) => setMemos(data || []));
  }, [open]);
  if (co !== 'ALL' && !ETP_COS.includes(co)) return null;
  const list = rows.filter(r => co === 'ALL' || r.company === co);
  const sum = (k: string) => list.reduce((s, r) => s + Number(r[k] || 0), 0);
  const months = Array.from(new Set(list.map(r => r.ym))).sort();
  return (
    <div className="mt-8">
      <h3 className="text-lg font-black mb-1">📉📈 ETP থেকে কম / বেশি দামে বিক্রি — {year}</h3>
      <p className="text-[12px] text-slate-500 mb-3">মেমোতে ETP-র নিচে দিলে সেই টাকা আপনার কমিশন থেকে যায় (কম)। ETP-র উপরে বিক্রি করলে বাড়তি পান (বেশি)। “নিট” = বেশি − কম। গ্লোবাল ছাড় % প্রতিটা মালে ভাগ করে ধরা হয়েছে; ফেরত দেওয়া মাল হিসাব থেকে বাদ।</p>
      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-100"><p className="text-[11px] font-bold text-rose-500">মোট কম গেছে</p><p className="text-xl font-black text-rose-600">{tk(sum('below'))}</p></div>
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-100"><p className="text-[11px] font-bold text-emerald-600">মোট বেশি পেয়েছেন</p><p className="text-xl font-black text-emerald-700">{tk(sum('above'))}</p></div>
        <div className={`p-4 rounded-2xl border ${sum('net') < 0 ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'}`}><p className="text-[11px] font-bold opacity-80">নিট {sum('net') < 0 ? '(কম গেছে)' : '(লাভ)'}</p><p className="text-xl font-black">{tk(sum('net'))}</p></div>
      </div>
      <div className="overflow-x-auto rounded-2xl border">
        <table className="w-full text-sm min-w-[560px]">
          <thead className="bg-slate-50 text-[11px] text-slate-500"><tr><th className="p-3 text-left">মাস</th><th className="p-3 text-left">কোম্পানি</th><th className="p-3 text-right">কম গেছে</th><th className="p-3 text-right">বেশি পেয়েছেন</th><th className="p-3 text-right">নিট</th><th className="p-3"></th></tr></thead>
          <tbody>
            {months.map(m => list.filter(r => r.ym === m).map((r, i) => (
              <tr key={m + r.company} className={i === 0 ? 'border-t-2' : 'border-t'}>
                <td className="p-3 font-bold">{i === 0 ? MONTHS[Number(m.slice(5)) - 1] : ''}</td>
                <td className="p-3">{r.company}</td>
                <td className="p-3 text-right text-rose-600">{tk(r.below)}</td>
                <td className="p-3 text-right text-emerald-700">{tk(r.above)}</td>
                <td className={`p-3 text-right font-black ${Number(r.net) < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{tk(r.net)}</td>
                <td className="p-3 text-right"><button onClick={() => setOpen({ company: r.company, ym: r.ym })} className="text-[11px] font-black text-indigo-600">মেমো দেখুন ›</button></td>
              </tr>)))}
            {!months.length && <tr><td colSpan={6} className="p-6 text-center text-slate-400">এই বছরে কোনো হিসাব নেই</td></tr>}
          </tbody>
        </table>
      </div>
      {open && (
        <div className="fixed inset-0 z-[3000] bg-black/50 flex items-center justify-center p-4" onClick={() => setOpen(null)}>
          <div className="bg-white rounded-3xl w-full max-w-lg max-h-[85vh] overflow-auto p-5" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3"><h4 className="font-black">{open.company} · {MONTHS[Number(open.ym.slice(5)) - 1]} — কোন মেমোতে কত</h4><button onClick={() => setOpen(null)} className="text-slate-400 text-xl">✕</button></div>
            {!memos ? <p className="text-center text-slate-400 py-6">লোড হচ্ছে…</p> :
              <table className="w-full text-sm"><thead className="text-[11px] text-slate-400"><tr><th className="text-left p-1">তারিখ · দোকান</th><th className="text-right p-1">কম</th><th className="text-right p-1">বেশি</th></tr></thead>
                <tbody>{memos.map(x => <tr key={x.tx_id} className="border-t"><td className="p-1">{new Date(x.created_at).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short' })} · <b>{x.customer || '—'}</b></td>
                  <td className="p-1 text-right text-rose-600">{Number(x.below) ? tk(x.below) : ''}</td><td className="p-1 text-right text-emerald-700">{Number(x.above) ? tk(x.above) : ''}</td></tr>)}</tbody></table>}
          </div>
        </div>
      )}
    </div>
  );
};
export default EtpDiffPanel;
