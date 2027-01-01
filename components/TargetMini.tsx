import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

// 🎯 হোম পাতার উপরের ছোট লক্ষ্য বাক্স (মালিকের কথা, ৩১ ডিসেম্বর):
// SR / ডেলিভারি ম্যান: আজ কত বাকি তুলতে হবে (আজকের রুটের দোকান ধরে) আর কত বিক্রি করতে হবে, কত হলো।
// মালিক: প্রত্যেকে আজ কত তুলছেন, এক নজরে।
const tk = (n: any) => '৳' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const pct = (v: any, m: any) => (Number(m) > 0 ? Math.min(Math.max(Number(v) / Number(m), 0), 1) * 100 : 0);
const Bar: React.FC<{ v: any; m: any; tone: string }> = ({ v, m, tone }) => (
  <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden mt-1"><div className={`h-full ${tone}`} style={{ width: `${pct(v, m)}%` }} /></div>
);

export const TargetMini: React.FC<{ onOpen?: () => void }> = ({ onOpen }) => {
  const [d, setD] = useState<any>(null);
  useEffect(() => { supabase.rpc('ifza_target_today').then(({ data }) => setD(data || null)); }, []);
  if (!d || !(d.people || []).length) return null;
  const isFri = new Date(d.date + 'T12:00:00+06:00').getUTCDay() === 5;
  const people: any[] = d.people;

  if (d.role !== 'ADMIN') {
    const p = people[0];
    if (!p.route) return (
      <div className="rounded-2xl border bg-white px-4 py-2 mb-3 text-sm font-bold text-slate-600">🎯 আজ {isFri ? 'শুক্রবার, ছুটি; আজ কোনো লক্ষ্য নেই' : 'আপনার রুট নেই'}।
        {p.holiday && Number(p.yday_sales_target) > 0 && <span className="block text-xs font-normal mt-0.5">গতকাল কাটা মেমোতে বিক্রি <b className={Number(p.yday_sold) >= Number(p.yday_sales_target) ? 'text-emerald-700' : 'text-rose-700'}>{tk(p.yday_sold)}</b> / লক্ষ্য {tk(p.yday_sales_target)}</span>}</div>);
    return (
      <div className="rounded-2xl border-2 border-emerald-300 bg-white p-3 mb-3">
        <div className="flex items-center justify-between gap-2"><b className="text-sm">🎯 আজকের লক্ষ্য</b>
          {onOpen && <button onClick={onOpen} className="text-[11px] font-bold text-cyan-700">দোকান ধরে দেখুন ›</button>}</div>
        {p.sales_target ? (() => {
          // মালিকের কথা (৩১ ডিসেম্বর): বিক্রি আর বাকি তোলা মিলিয়ে এক লক্ষ্য; একটায় কম হলে অন্যটায় পূরণ
          const tot = (Number(p.sales_target) || 0) + (Number(p.collect_target) || 0);
          const got = (Number(p.sold) || 0) + (Number(p.collected) || 0);
          return (
            <div className="rounded-xl bg-emerald-50 p-2 mt-2">
              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                <p className="text-[11px] font-bold text-slate-600">মোট লক্ষ্য (বিক্রি + বাকি তোলা)</p>
                <p className="text-[11px] text-slate-600">হয়েছে <b className="text-emerald-700">{tk(got)}</b>{got < tot ? <> · আর {tk(tot - got)}</> : ' ✓'}</p>
              </div>
              <p className="text-xl font-black text-emerald-800 leading-tight">{tk(tot)}</p>
              <Bar v={got} m={tot} tone="bg-emerald-500" />
              <p className="text-[10px] text-slate-500 mt-1">একটায় কম হলে অন্যটায় বেশি করে পূরণ করা যায়।</p>
            </div>);
        })() : null}
        <div className={`grid ${p.sales_target ? 'grid-cols-2' : 'grid-cols-1'} gap-2 mt-2`}>
          <div className="rounded-xl bg-rose-50 p-2">
            <p className="text-[11px] font-bold text-slate-500">বাকি তুলতে হবে</p>
            <p className="text-lg font-black text-rose-700 leading-tight">{tk(p.collect_target)}</p>
            <p className="text-[11px] text-slate-600">উঠেছে {tk(p.collected)} · {p.shops}টা দোকান</p>
            <Bar v={p.collected} m={p.collect_target} tone="bg-rose-500" />
          </div>
          {p.sales_target ? (
            <div className="rounded-xl bg-sky-50 p-2">
              <p className="text-[11px] font-bold text-slate-500">বিক্রি করতে হবে</p>
              <p className="text-lg font-black text-sky-800 leading-tight">{tk(p.sales_target)}</p>
              <p className="text-[11px] text-slate-600">হয়েছে {tk(p.sold)}</p>
              <Bar v={p.sold} m={p.sales_target} tone="bg-sky-500" />
            </div>) : null}
        </div>
        {Number(p.month_collect_target) > 0 && (
          <div className="rounded-xl bg-amber-50 p-2 mt-2">
            <p className="text-[11px] font-bold text-slate-600">এ মাসে আপনার তোলার লক্ষ্য {tk(p.month_collect_target)} · উঠেছে {tk(p.month_collected)}</p>
            <Bar v={p.month_collected} m={p.month_collect_target} tone="bg-amber-500" />
          </div>)}
      </div>);
  }

  const totT = people.reduce((a, p) => a + (p.route ? Number(p.collect_target) || 0 : 0), 0);
  return (
    <div className="rounded-2xl border-2 border-emerald-300 bg-white p-3 mb-3">
      <div className="flex items-center justify-between gap-2 flex-wrap"><b className="text-sm">🎯 আজকের লক্ষ্য: কে কত তুলছেন{isFri ? ' (শুক্রবার: SR-দের ছুটি, শুধু ডেলিভারির বাকি তোলা)' : ''}</b>
        <span className="text-[11px] text-slate-600">আজ মোট উঠেছে <b className="text-emerald-700">{tk(d.collected_all)}</b> / লক্ষ্য {tk(totT)}</span></div>
      <div className="mt-2 divide-y">
        {people.map(p => (
          <div key={p.name} className="py-1.5 text-xs">
            <div className="flex justify-between gap-2 flex-wrap">
              <b>{p.name} <span className="font-normal text-slate-500">({p.role === 'DELIVERY' ? 'ডেলিভারি' : p.company})</span></b>
              {p.route
                ? <span>{p.sales_target ? <>মোট <b className="text-emerald-700">{tk((Number(p.sold) || 0) + (Number(p.collected) || 0))}</b> / {tk((Number(p.sales_target) || 0) + (Number(p.collect_target) || 0))} · </> : null}তোলা <b>{tk(p.collected)}</b> / <b className="text-rose-700">{tk(p.collect_target)}</b>{p.sales_target ? <> · বিক্রি {tk(p.sold)} / {tk(p.sales_target)}</> : null}</span>
                : p.holiday
                  ? <span className="text-slate-500">আজ ছুটি{Number(p.yday_sales_target) > 0 ? <> · গতকালের মেমোতে বিক্রি <b className={Number(p.yday_sold) >= Number(p.yday_sales_target) ? 'text-emerald-700' : 'text-rose-700'}>{tk(p.yday_sold)}</b> / {tk(p.yday_sales_target)}</> : null}</span>
                  : <span className="text-slate-500">আজ রুট নেই</span>}
            </div>
            {p.route && <Bar v={(Number(p.collected) || 0) + (p.sales_target ? Number(p.sold) || 0 : 0)} m={(Number(p.collect_target) || 0) + (Number(p.sales_target) || 0)} tone="bg-emerald-500" />}
            {Number(p.month_collect_target) > 0 && !p.holiday && <p className="text-[10px] text-slate-500 mt-0.5">এ মাসে তোলার লক্ষ্য {tk(p.month_collect_target)} · উঠেছে <b className="text-amber-700">{tk(p.month_collected)}</b></p>}
          </div>))}
      </div>
    </div>);
};

export default TargetMini;
