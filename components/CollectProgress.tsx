import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

// 💰 হোম পাতার "বাকি তোলা" বাক্স (মালিকের কথা, ৩০ ডিসেম্বর): আজ কত তুলতে হবে, কত উঠল, শেষ দিন পর্যন্ত কত বাকি।
// SR শুধু নিজের কোম্পানি দেখেন; শীতের বুকিংয়ের অংশ অ্যাডমিন, ডেলিভারি আর SQ Light-এর SR দেখেন।
const tk = (n: any) => '৳' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const fdate = (s: string) => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return `${d} ${['জানুয়ারি','ফেব্রুয়ারি','মার্চ','এপ্রিল','মে','জুন','জুলাই','আগস্ট','সেপ্টেম্বর','অক্টোবর','নভেম্বর','ডিসেম্বর'][m - 1]}`; };
const NAME: Record<string, string> = { 'SQ Light': 'SQ Light-এর পুরোনো বাকি', Transtec: 'Transtec-এর পুরোনো বাকি', 'SQ Cables': 'SQ Cables-এর বাকি' };

const Bar: React.FC<{ v: number; max: number; tone?: string }> = ({ v, max, tone = 'bg-emerald-500' }) => (
  <div className="h-2 rounded-full bg-slate-200 overflow-hidden mt-1"><div className={`h-full ${tone}`} style={{ width: `${max > 0 ? Math.min(Math.max(v / max, 0), 1) * 100 : 0}%` }} /></div>
);

export const CollectProgressCard: React.FC = () => {
  const [d, setD] = useState<any>(null);
  useEffect(() => { supabase.rpc('ifza_collect_progress').then(({ data }) => setD(data || null)); }, []);
  if (!d) return null;
  const rows: any[] = [...(d.companies || [])];
  const bk = d.booking;
  const todayNeed = rows.reduce((a, r) => a + (Number(r.per_day) || 0), 0) + (bk ? Number(bk.per_day) || 0 : 0);
  const todayGot = rows.reduce((a, r) => a + (Number(r.today) || 0), 0) + (bk ? Number(bk.today) || 0 : 0);
  const isFri = new Date(d.date + 'T12:00:00+06:00').getUTCDay() === 5;
  return (
    <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 mb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <b className="text-base">💰 আজকের লক্ষ্য: বিক্রি ও বাকি তোলা</b>
        <span className="text-xs text-slate-600">শুক্রবার বাদে দিন ধরে হিসাব</span>
      </div>
      {isFri ? <p className="text-sm mt-1">আজ শুক্রবার, SR-দের ছুটি। লক্ষ্য বাকি দিনগুলোতে ভাগ করা আছে।</p> : (
        <div className="mt-2">
          <div className="flex items-baseline gap-2 flex-wrap"><span className="text-sm">আজ তুলতে হবে</span><b className="text-2xl text-emerald-800">{tk(todayNeed)}</b><span className="text-sm">· উঠেছে <b>{tk(todayGot)}</b></span></div>
          <Bar v={todayGot} max={todayNeed} />
        </div>)}
      {(d.sales || []).length > 0 && !isFri && (
        <div className="mt-3 space-y-2">
          {(d.sales || []).map((x: any) => (
            <div key={'s' + x.company} className="p-2 rounded-xl bg-white border-2 border-sky-200 text-sm">
              <div className="flex justify-between gap-2 flex-wrap"><b>🛒 {x.company}: আজ বিক্রি করতে হবে</b><span><b className="text-sky-800">{tk(x.per_day)}</b> · হয়েছে {tk(x.today)}</span></div>
              <div className="text-xs text-slate-600 mt-0.5">মাসের লক্ষ্য {tk(x.month_target)} · এ মাসে হয়েছে {tk(x.month)}</div>
              <Bar v={Number(x.today)} max={Number(x.per_day)} tone="bg-sky-500" />
            </div>))}
        </div>)}
      <p className="mt-3 text-xs font-bold text-slate-600">বাকি তোলা: যে রুটে যত বাকি, সেই রুটে তত বেশি তুলতে হবে। দোকান ধরে আজ কত, তা "আজকের রুট" বাক্সে আছে।</p>
      <div className="mt-3 space-y-2">
        {rows.map(r => (
          <div key={r.company} className="p-2 rounded-xl bg-white border text-sm">
            <div className="flex justify-between gap-2 flex-wrap"><b>{NAME[r.company] || r.company}</b><span>আজ <b>{tk(r.per_day)}</b> · উঠেছে {tk(r.today)}</span></div>
            <div className="text-xs text-slate-600 mt-0.5">{r.company === 'SQ Cables'
              ? <>{fdate(r.until)} তারিখের মধ্যে সব দোকান-বাকি {tk(r.left)} তুলতে হবে · ৩০ ডিসেম্বর থেকে উঠেছে {tk(r.since)}</>
              : <>{fdate(r.until)} তারিখের মধ্যে লক্ষ্য {tk(r.need)} · উঠেছে {tk(r.done)} · আর বাকি {tk(r.left)}</>}</div>
            {r.company !== 'SQ Cables' && <Bar v={Number(r.done)} max={Number(r.need)} />}
          </div>))}
        {bk && (
          <div className="p-2 rounded-xl bg-white border text-sm">
            <div className="flex justify-between gap-2 flex-wrap"><b>শীতের ফ্যান বুকিংয়ের বাকি</b><span>আজ <b>{tk(bk.per_day)}</b> · উঠেছে {tk(bk.today)}</span></div>
            <div className="text-xs text-slate-600 mt-0.5">{fdate(bk.until)} তারিখের মধ্যে দোকানের কাছে বাকি {tk(bk.left)} তুলতে হবে (মোট বুকিং {tk(bk.total)}, দিয়েছে {tk(bk.paid)})</div>
            <Bar v={Number(bk.paid)} max={Number(bk.total)} tone="bg-amber-500" />
          </div>)}
      </div>
    </div>
  );
};

export default CollectProgressCard;
