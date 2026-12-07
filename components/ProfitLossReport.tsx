import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import EtpDiffPanel from './EtpDiffPanel';

// 📊 লাভ-লোকসান খসড়া: মাসভিত্তিক ও পুরো বছর, কোম্পানিভিত্তিক
const MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const COS = ['SQ Light', 'SQ Cables', 'Transtec'];
const tk = (n: number) => (n < 0 ? '−৳' : '৳') + Math.abs(Math.round(n || 0)).toLocaleString('en-IN');
type Row = { sales: number; trade: number; rebate: number; rebateDue: number; van: number; gift: number; other: number };
const zero = (): Row => ({ sales: 0, trade: 0, rebate: 0, rebateDue: 0, van: 0, gift: 0, other: 0 });
const net = (r: Row) => r.trade + r.rebate - r.van - r.gift - r.other;

const ProfitLossReport: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [co, setCo] = useState('ALL');
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    supabase.rpc('ifza_profit_loss', { p_year: year }).then(({ data, error }) => {
      if (error) alert('হিসাব আনা যায়নি: ' + error.message);
      setData(data || []); setLoading(false);
    });
  }, [year]);

  const { months, byCo, total } = useMemo(() => {
    const months: Row[] = MONTHS.map(zero); const byCo: Record<string, Row> = {}; const total = zero();
    data.filter(d => co === 'ALL' || d.company === co).forEach(d => {
      const i = Number(String(d.ym).slice(5, 7)) - 1; if (i < 0 || i > 11) return;
      const r: Row = {
        sales: +d.sales || 0, trade: +d.trade_profit || 0, rebate: +d.rebate || 0, rebateDue: d.rebate_got ? 0 : (+d.rebate || 0),
        van: +d.van || 0, gift: (+d.gift || 0) + (+d.memo_gift || 0), other: +d.other || 0
      };
      const c = (byCo[d.company] = byCo[d.company] || zero());
      (Object.keys(r) as (keyof Row)[]).forEach(k => { months[i][k] += r[k]; c[k] += r[k]; total[k] += r[k]; });
    });
    return { months, byCo, total };
  }, [data, co]);

  const cm = year === thisYear ? months[new Date().getMonth()] : null;
  const Card = ({ label, v, sub }: { label: string; v: number; sub?: string }) => (
    <div className={`rounded-2xl p-4 border ${v < 0 ? 'bg-rose-50 border-rose-200' : 'bg-emerald-50 border-emerald-200'}`}>
      <div className="text-xs font-bold text-slate-500">{label}</div>
      <div className={`text-2xl font-black ${v < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{v < 0 ? 'লস ' : 'লাভ '}{tk(Math.abs(v))}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-1">{sub}</div>}
    </div>
  );

  return (
    <div className="bg-white p-4 md:p-10 rounded-[2.5rem] shadow-xl border text-slate-900 pb-32">
      <div className="flex flex-wrap items-center gap-3 mb-6 no-print">
        <button onClick={onBack} className="bg-slate-900 text-white px-6 py-4 rounded-2xl font-black text-xs">← ফিরে যান</button>
        <select value={co} onChange={e => setCo(e.target.value)} className="border rounded-xl p-3 font-bold">
          <option value="ALL">সব কোম্পানি একসাথে</option>{COS.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={year} onChange={e => setYear(Number(e.target.value))} className="border rounded-xl p-3 font-bold">
          {[0, 1, 2].map(k => <option key={k} value={thisYear - k}>{thisYear - k}</option>)}
        </select>
        <button onClick={() => window.print()} className="ml-auto border px-5 py-3 rounded-xl font-bold">🖨 প্রিন্ট</button>
      </div>

      <h2 className="text-2xl font-black">📊 লাভ-লোকসান হিসাব — {year} {co === 'ALL' ? '(সব কোম্পানি)' : `(${co})`}</h2>
      <p className="text-xs text-slate-500 mt-1 mb-5">আসল লাভ = মালের লাভ + কোম্পানির কমিশন − ডেলিভারি খরচ − গিফট − অন্যান্য খরচ। মালের লাভ: SQ লাইট/ট্রান্সটেকে মেমোর দর − ETP, ক্যাবলে মেমোর দর − কেনা দাম। আগের বকেয়া ও ব্যালেন্স সমন্বয় বিক্রিতে ধরা হয়নি।</p>

      {loading ? <div className="p-10 text-center font-bold text-slate-400">হিসাব হচ্ছে…</div> : <>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          {cm && <Card label={`এই মাস (${MONTHS[new Date().getMonth()]})`} v={net(cm)} sub={`বিক্রি ${tk(cm.sales)}`} />}
          <Card label={`${year} সালে মোট`} v={net(total)} sub={`বিক্রি ${tk(total.sales)}`} />
          <div className="rounded-2xl p-4 border bg-amber-50 border-amber-200"><div className="text-xs font-bold text-slate-500">বছরে মোট খরচ</div>
            <div className="text-2xl font-black text-amber-700">{tk(total.van + total.gift + total.other)}</div>
            <div className="text-[11px] text-slate-600 mt-1">ডেলিভারি {tk(total.van)} · গিফট {tk(total.gift)} · অন্যান্য {tk(total.other)}</div></div>
          <div className="rounded-2xl p-4 border bg-sky-50 border-sky-200"><div className="text-xs font-bold text-slate-500">কোম্পানির কমিশন (বছরে)</div>
            <div className="text-2xl font-black text-sky-700">{tk(total.rebate)}</div>
            <div className="text-[11px] text-slate-600 mt-1">এখনো পাওনা {tk(total.rebateDue)}</div></div>
        </div>

        {cm && <div className="grid grid-cols-3 gap-3 mb-6 text-sm">
          <div className="rounded-xl border p-3"><div className="text-xs text-slate-500">এই মাসের ডেলিভারি খরচ</div><b>{tk(cm.van)}</b></div>
          <div className="rounded-xl border p-3"><div className="text-xs text-slate-500">এই মাসের গিফট</div><b>{tk(cm.gift)}</b></div>
          <div className="rounded-xl border p-3"><div className="text-xs text-slate-500">এই মাসের অন্যান্য খরচ</div><b>{tk(cm.other)}</b></div>
        </div>}

        <div className="overflow-x-auto rounded-2xl border">
          <table className="w-full text-sm min-w-[860px]">
            <thead className="bg-slate-50 text-[11px] text-slate-500"><tr>
              <th className="p-3 text-left">মাস</th><th className="p-3 text-right">বিক্রি</th><th className="p-3 text-right">মালের লাভ</th>
              <th className="p-3 text-right">কোম্পানির কমিশন</th><th className="p-3 text-right">ডেলিভারি খরচ</th><th className="p-3 text-right">গিফট</th>
              <th className="p-3 text-right">অন্যান্য খরচ</th><th className="p-3 text-right">আসল লাভ / লস</th></tr></thead>
            <tbody>
              {months.map((r, i) => (r.sales || r.van || r.gift || r.other || r.rebate) ? (
                <tr key={i} className="border-t">
                  <td className="p-3 font-bold">{MONTHS[i]}</td>
                  <td className="p-3 text-right">{tk(r.sales)}</td>
                  <td className={`p-3 text-right ${r.trade < 0 ? 'text-rose-600' : ''}`}>{tk(r.trade)}</td>
                  <td className="p-3 text-right text-sky-700">{tk(r.rebate)}{r.rebateDue > 0 && <div className="text-[9px] text-amber-600">পাওনা</div>}</td>
                  <td className="p-3 text-right text-rose-500">{r.van ? '−' + tk(r.van) : '-'}</td>
                  <td className="p-3 text-right text-rose-500">{r.gift ? '−' + tk(r.gift) : '-'}</td>
                  <td className="p-3 text-right text-rose-500">{r.other ? '−' + tk(r.other) : '-'}</td>
                  <td className={`p-3 text-right font-black ${net(r) < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{net(r) < 0 ? 'লস ' : ''}{tk(Math.abs(net(r)))}</td>
                </tr>) : null)}
              <tr className="border-t-2 border-slate-800 bg-slate-50 font-black">
                <td className="p-3">মোট</td><td className="p-3 text-right">{tk(total.sales)}</td><td className="p-3 text-right">{tk(total.trade)}</td>
                <td className="p-3 text-right">{tk(total.rebate)}</td><td className="p-3 text-right">−{tk(total.van)}</td><td className="p-3 text-right">−{tk(total.gift)}</td>
                <td className="p-3 text-right">−{tk(total.other)}</td>
                <td className={`p-3 text-right ${net(total) < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{net(total) < 0 ? 'লস ' : ''}{tk(Math.abs(net(total)))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {co === 'ALL' && <>
          <h3 className="text-lg font-black mt-8 mb-3">কোম্পানিভিত্তিক — {year}</h3>
          <div className="overflow-x-auto rounded-2xl border">
            <table className="w-full text-sm min-w-[700px]">
              <thead className="bg-slate-50 text-[11px] text-slate-500"><tr>
                <th className="p-3 text-left">কোম্পানি</th><th className="p-3 text-right">বিক্রি</th><th className="p-3 text-right">মালের লাভ</th>
                <th className="p-3 text-right">কমিশন</th><th className="p-3 text-right">খরচ</th><th className="p-3 text-right">আসল লাভ / লস</th></tr></thead>
              <tbody>{COS.map(c => { const r = byCo[c] || zero(); const n = net(r); return (
                <tr key={c} className="border-t"><td className="p-3 font-bold">{c}</td><td className="p-3 text-right">{tk(r.sales)}</td>
                  <td className={`p-3 text-right ${r.trade < 0 ? 'text-rose-600' : ''}`}>{tk(r.trade)}</td><td className="p-3 text-right">{tk(r.rebate)}</td>
                  <td className="p-3 text-right">−{tk(r.van + r.gift + r.other)}</td>
                  <td className={`p-3 text-right font-black ${n < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{n < 0 ? 'লস ' : ''}{tk(Math.abs(n))}</td></tr>); })}</tbody>
            </table>
          </div>
        </>}
        <EtpDiffPanel year={year} co={co} />
        <p className="text-[11px] text-slate-500 mt-4">কোম্পানির কমিশন: "💰 কোম্পানির কমিশন" পাতায় লেখা % বা অ্যাপের বিক্রি থেকে; টাকা পেলে সেই টাকা। ক্যাবলের % না বসালে ক্যাবলের কমিশন শূন্য ধরা হয়।</p>
      </>}
    </div>
  );
};

export default ProfitLossReport;
