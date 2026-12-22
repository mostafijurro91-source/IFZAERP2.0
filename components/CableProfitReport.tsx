import React, { useEffect, useState } from 'react';
import { supabase, bdMonth, bdToday } from '../lib/supabase';
import { CableRules, CableOffer, CableLot, DEFAULT_OFFERS, normalizeRules, saveCableRules, offersFor, shopSteps, stepsFactor, pctOff, stepPrices } from '../lib/cableRules';

// 📉 SQ Cables লাভ-লস: কাগজে (কেনা দাম বনাম দোকানের দেওয়া টাকা) আর আসল (বছর শেষের অফারগুলো সহ)
// হিসাব ডেটাবেসে: rpc ifza_cable_pl(year). নিয়ম: ifza_settings.cable_rules (অফার বছর অনুযায়ী)। বাইরে থেকে কেনা মাল: ifza_cable_lots
const MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const tk = (n: number) => (n < 0 ? '−৳' : '৳') + Math.abs(Math.round(n || 0)).toLocaleString('en-IN');
const lakh = (n: number) => `${(Math.round((n || 0) / 1000) / 100).toLocaleString('en-IN')} লাখ`;
const pl = (n: number) => <span className={n < 0 ? 'text-rose-600 font-black' : 'text-emerald-700 font-black'}>{n < 0 ? 'লস ' : 'লাভ '}{tk(Math.abs(n))}</span>;
const COND: Record<string, string> = { year: 'বছরের টার্নওভার', month: 'মাসের টার্গেট', none: 'শর্ত নেই' };
const SHOP: Record<string, string> = { always: 'দোকানকে সবসময়', big: 'শুধু বড় অর্ডারে', never: 'দোকানকে না' };
const PAID: Record<string, string> = { year_end: 'বছর শেষে পাই', bill: 'বিলেই কম' };

const CableProfitReport: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const thisYear = Number(bdToday().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [d, setD] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [reload, setReload] = useState(0);
  const [allShops, setAllShops] = useState(false);
  const [panel, setPanel] = useState<'' | 'rules' | 'lots'>('');

  useEffect(() => {
    setLoading(true); setErr('');
    supabase.rpc('ifza_cable_pl', { p_year: year }).then(({ data, error }) => {
      if (error) setErr(error.message); else setD(data);
      setLoading(false);
    });
  }, [year, reload]);

  const rules: CableRules = normalizeRules(d?.rules);
  const offers: CableOffer[] = d?.offers ? (d.offers as any[]).map(o => ({ ...o, pct: Number(o.pct), target: Number(o.target) })) : offersFor(rules, year);
  const yeOffers = offers.filter(o => o.paid !== 'bill');
  const months: any[] = d?.months || [];
  const sum = (k: string) => months.reduce((s, m) => s + (Number(m[k]) || 0), 0);
  const T = { mrp: sum('mrp'), paid: sum('paid'), paper: sum('paper'), reb: sum('reb'), real: sum('real'), memos: sum('memos'), lotMrp: sum('mrp_lot'), lotPl: sum('lot_pl') };
  const sliceTotal = (i: number) => months.reduce((s, m) => s + ((m.slices?.[i]?.met || m.slices?.[i]?.cond === 'year') ? Number(m.slices?.[i]?.amt) || 0 : 0), 0);
  const disc = T.mrp > 0 ? (1 - T.paid / T.mrp) * 100 : 0;
  const costF = stepsFactor(rules.cost_steps);
  const capPct = pctOff(stepsFactor(shopSteps(rules, year).base));
  const cur = year === thisYear ? months.find(m => m.ym === bdMonth()) : null;
  const shops: any[] = d?.shops || [];
  const yearMrp = Number(d?.year_mrp) || 0;

  const Card = ({ label, v, sub }: { label: string; v: number; sub?: string }) => (
    <div className={`rounded-2xl p-4 border ${v < 0 ? 'bg-rose-50 border-rose-200' : 'bg-emerald-50 border-emerald-200'}`}>
      <div className="text-xs font-bold text-slate-500">{label}</div>
      <div className={`text-2xl font-black ${v < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{v < 0 ? 'লস ' : 'লাভ '}{tk(Math.abs(v))}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-1">{sub}</div>}
    </div>
  );

  return (
    <div className="print-report bg-white p-4 md:p-10 rounded-[2.5rem] shadow-xl border text-slate-900 pb-32">
      <div className="flex flex-wrap items-center gap-3 mb-6 no-print">
        <button onClick={onBack} className="bg-slate-900 text-white px-6 py-4 rounded-2xl font-black text-xs">← ফিরে যান</button>
        <select value={year} onChange={e => setYear(Number(e.target.value))} className="border rounded-xl p-3 font-bold">
          {[thisYear - 1, thisYear, thisYear + 1].map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <button onClick={() => setPanel(p => p === 'rules' ? '' : 'rules')} className={`border rounded-xl px-4 py-3 font-bold text-sm ${panel === 'rules' ? 'bg-amber-100' : ''}`}>⚙️ অফার ও সীমা</button>
        <button onClick={() => setPanel(p => p === 'lots' ? '' : 'lots')} className={`border rounded-xl px-4 py-3 font-bold text-sm ${panel === 'lots' ? 'bg-amber-100' : ''}`}>📦 বাইরে থেকে কেনা মাল</button>
        <button onClick={() => { setAllShops(true); setPanel(''); setTimeout(() => window.print(), 300); }} className="border rounded-xl px-4 py-3 font-bold text-sm bg-slate-900 text-white">🖨️ প্রিন্ট / PDF</button>
      </div>

      <h2 className="text-2xl font-black mb-1">📉 SQ Cables লাভ-লস ({year})</h2>
      <p className="text-xs text-slate-500 mb-5">
        কোম্পানির মালের কেনা দাম: MRP থেকে {rules.cost_steps.join('% → ')}% (MRP-র {(costF * 100).toFixed(2)}%)
        {Object.keys(rules.cut_months).length > 0 && `; ${Object.entries(rules.cut_months).map(([k, v]) => `${k}-এ বিলে আরও ${v}% কম`).join(', ')}`}।
        বাইরে থেকে কেনা লটের মাল ধরা হয় সেই লটের কেনা দামে। আসল লাভ-লস = কাগজের হিসাব + বছর শেষের অফার ({yeOffers.map(o => `${o.name} ${o.pct}%`).join(', ') || 'নেই'})।
      </p>

      {panel === 'rules' && <RulesBox rules={rules} year={year} onSaved={() => { setPanel(''); setReload(x => x + 1); }} />}
      {panel === 'lots' && <LotsBox onChanged={() => setReload(x => x + 1)} />}

      {loading ? <p className="p-10 text-center font-bold text-slate-400">হিসাব হচ্ছে…</p>
        : err ? <p className="p-6 rounded-2xl bg-rose-50 text-rose-700 font-bold">হিসাব আনা যায়নি: {err}</p>
        : months.length === 0 ? <p className="p-10 text-center font-bold text-slate-400">এই বছরে Cables-এর কোনো মেমো নেই</p>
        : <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
            <Card label="আসল লাভ-লস (বছর শেষের অফার সহ)" v={T.real} sub={`কাগজে ${T.paper < 0 ? 'লস' : 'লাভ'} ${tk(Math.abs(T.paper))} + অফার ${tk(T.reb)}`} />
            <Card label="কাগজে লাভ-লস (কেনা দাম বনাম বিক্রি)" v={T.paper} sub={`${T.memos}টা মেমো${T.lotMrp > 0 ? ` · লটের মালে ${T.lotPl < 0 ? 'লস' : 'লাভ'} ${tk(Math.abs(T.lotPl))}` : ''}`} />
            <div className="rounded-2xl p-4 border bg-slate-50">
              <div className="text-xs font-bold text-slate-500">দোকানকে গড় ছাড়</div>
              <div className={`text-2xl font-black ${disc > capPct ? 'text-rose-600' : 'text-slate-800'}`}>{disc.toFixed(1)}%</div>
              <div className="text-[11px] text-slate-500 mt-1">এখনকার সীমা {capPct}% · কোম্পানির মাল কেনা MRP থেকে {pctOff(costF)}% কম</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
            {offers.filter(o => o.cond === 'year' && o.paid !== 'bill').map((o, i) => (
              <Progress key={'y' + i} label={`${o.name} (${o.pct}%): বছরের টার্নওভার`} have={yearMrp} need={o.target}
                note={yearMrp >= o.target ? `পূরণ হয়েছে, ${o.pct}% ধরা হয়েছে` : `আরও ${lakh(o.target - yearMrp)} লাগবে। হিসাবে ধরা আছে, না হলে লস আরও বাড়বে।`} />
            ))}
            {cur && offers.filter(o => o.cond === 'month' && o.paid !== 'bill').map((o, i) => (
              <Progress key={'m' + i} label={`${o.name} (${o.pct}%): এই মাসে`} have={Number(cur.mrp_co) || 0} need={o.target}
                note={(Number(cur.mrp_co) || 0) >= o.target ? 'পূরণ হয়েছে' : `আরও ${lakh(o.target - (Number(cur.mrp_co) || 0))} বিক্রি (MRP দরে) লাগবে`} />
            ))}
          </div>
          <p className="text-[11px] text-slate-500 -mt-4 mb-6">টার্গেট আর টার্নওভার মাপা হয় কোম্পানির মালের বিক্রি (MRP দরে) দিয়ে, লটের মাল বাদ দিয়ে।</p>

          <h3 className="font-black text-lg mb-2">মাস অনুযায়ী</h3>
          <div className="overflow-x-auto mb-8">
            <table className="w-full text-sm border">
              <thead className="bg-slate-100 text-xs"><tr>
                <th className="p-2 text-left">মাস</th><th className="p-2 text-right">বিক্রি (MRP দরে)</th><th className="p-2 text-right">দোকান দিয়েছে</th>
                <th className="p-2 text-right">গড় ছাড়</th><th className="p-2 text-right">কাগজে</th>
                {yeOffers.map((o, i) => <th key={i} className="p-2 text-right">{o.name} {o.pct}%</th>)}
                <th className="p-2 text-right">আসল</th>
              </tr></thead>
              <tbody>
                {months.map(m => (
                  <tr key={m.ym} className="border-t">
                    <td className="p-2 font-bold">{MONTHS[Number(String(m.ym).slice(5, 7)) - 1]}{Number(m.mrp_lot) > 0 && <span className="block text-[10px] text-amber-700">লটের মাল {tk(m.mrp_lot)}</span>}</td>
                    <td className="p-2 text-right">{tk(m.mrp)}</td>
                    <td className="p-2 text-right">{tk(m.paid)}</td>
                    <td className={`p-2 text-right ${Number(m.disc) > capPct ? 'text-rose-600 font-bold' : ''}`}>{Number(m.disc).toFixed(1)}%</td>
                    <td className="p-2 text-right">{pl(m.paper)}</td>
                    {yeOffers.map((o, i) => {
                      const sl = m.slices?.[i];
                      if (!sl) return <td key={i} className="p-2 text-right">—</td>;
                      if (sl.cond === 'month') return <td key={i} className="p-2 text-right">{sl.met ? <span className="text-emerald-700 font-bold">✓ {tk(sl.amt)}</span>
                        : <span className="text-slate-400">{Number(m.mrp_co) >= o.target * 0.97 ? `অল্পের জন্য হয়নি (${tk(o.target - m.mrp_co)} কম)` : 'হয়নি'}</span>}</td>;
                      return <td key={i} className="p-2 text-right">{tk(sl.amt)}{!sl.met && <span className="text-amber-600"> *</span>}</td>;
                    })}
                    <td className="p-2 text-right">{pl(m.real)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 bg-slate-50 font-black">
                  <td className="p-2">মোট</td><td className="p-2 text-right">{tk(T.mrp)}</td><td className="p-2 text-right">{tk(T.paid)}</td>
                  <td className="p-2 text-right">{disc.toFixed(1)}%</td><td className="p-2 text-right">{pl(T.paper)}</td>
                  {yeOffers.map((_, i) => <td key={i} className="p-2 text-right">{tk(sliceTotal(i))}</td>)}
                  <td className="p-2 text-right">{pl(T.real)}</td>
                </tr>
              </tbody>
            </table>
            {months.some(m => (m.slices || []).some((s: any) => s.cond === 'year' && !s.met)) && <p className="text-[11px] text-amber-700 mt-1">* বছরের টার্নওভার এখনো পূরণ হয়নি, তবু হিসাবে ধরা আছে</p>}
          </div>

          <h3 className="font-black text-lg mb-1">SR অনুযায়ী</h3>
          <p className="text-[11px] text-slate-500 mb-2">মেমোতে SR লেখা থাকে না, তাই যে দোকান থেকে যিনি বেশিবার টাকা তুলেছেন, দোকানটা তাঁর নামে ধরা হয়েছে।</p>
          <div className="overflow-x-auto mb-8">
            <table className="w-full text-sm border">
              <thead className="bg-slate-100 text-xs"><tr>
                <th className="p-2 text-left">SR</th><th className="p-2 text-right">দোকান</th><th className="p-2 text-right">বিক্রি (MRP)</th>
                <th className="p-2 text-right">গড় ছাড়</th><th className="p-2 text-right">কাগজে</th><th className="p-2 text-right">আসল</th>
              </tr></thead>
              <tbody>{(d.srs || []).map((r: any) => (
                <tr key={r.sr} className="border-t">
                  <td className="p-2 font-bold">{r.sr}</td><td className="p-2 text-right">{r.shops}</td><td className="p-2 text-right">{tk(r.mrp)}</td>
                  <td className={`p-2 text-right ${Number(r.disc) > capPct ? 'text-rose-600 font-bold' : ''}`}>{Number(r.disc).toFixed(1)}%</td>
                  <td className="p-2 text-right">{pl(r.paper)}</td><td className="p-2 text-right">{pl(r.real)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>

          <h3 className="font-black text-lg mb-2">দোকান অনুযায়ী (সবচেয়ে বেশি লস আগে)</h3>
          <div className="overflow-x-auto mb-2">
            <table className="w-full text-sm border">
              <thead className="bg-slate-100 text-xs"><tr>
                <th className="p-2 text-left">দোকান</th><th className="p-2 text-left">SR</th><th className="p-2 text-right">মেমো</th>
                <th className="p-2 text-right">বিক্রি (MRP)</th><th className="p-2 text-right">গড় ছাড়</th><th className="p-2 text-right">আসল</th>
              </tr></thead>
              <tbody>{(allShops ? shops : shops.slice(0, 15)).map((r: any, i: number) => (
                <tr key={i} className="border-t">
                  <td className="p-2 font-bold">{r.shop}</td><td className="p-2 text-xs">{r.sr}</td><td className="p-2 text-right">{r.memos}</td>
                  <td className="p-2 text-right">{tk(r.mrp)}</td>
                  <td className={`p-2 text-right ${Number(r.disc) > capPct ? 'text-rose-600 font-bold' : ''}`}>{Number(r.disc).toFixed(1)}%</td>
                  <td className="p-2 text-right">{pl(r.real)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {shops.length > 15 && <button onClick={() => setAllShops(x => !x)} className="mb-8 border rounded-xl px-4 py-2 font-bold text-sm no-print">{allShops ? 'কম দেখান' : `সব ${shops.length}টা দোকান দেখান`}</button>}

          <h3 className="font-black text-lg mb-2 mt-4">সবচেয়ে বেশি লসের ১০টা মেমো</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border">
              <thead className="bg-slate-100 text-xs"><tr>
                <th className="p-2 text-left">তারিখ</th><th className="p-2 text-left">দোকান</th><th className="p-2 text-right">বিক্রি (MRP)</th>
                <th className="p-2 text-right">ছাড়</th><th className="p-2 text-right">আসল</th>
              </tr></thead>
              <tbody>{(d.worst || []).map((r: any, i: number) => (
                <tr key={i} className="border-t">
                  <td className="p-2">{r.date}</td><td className="p-2 font-bold">{r.shop}</td><td className="p-2 text-right">{tk(r.mrp)}</td>
                  <td className="p-2 text-right text-rose-600 font-bold">{Number(r.disc).toFixed(1)}%</td><td className="p-2 text-right">{pl(r.real)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>}
    </div>
  );
};

const Progress: React.FC<{ label: string; have: number; need: number; note: string }> = ({ label, have, need, note }) => {
  const p = need > 0 ? Math.min(100, (have / need) * 100) : 0;
  return (
    <div className="print-keep rounded-2xl p-4 border bg-white">
      <div className="text-xs font-bold text-slate-500 mb-1">{label}</div>
      <div className="font-black">{lakh(have)} / {lakh(need)}</div>
      <div className="h-2 rounded-full bg-slate-100 mt-2 overflow-hidden"><div className={`h-2 ${p >= 100 ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${p}%` }} /></div>
      <div className="text-[11px] text-slate-500 mt-1">{note}</div>
    </div>
  );
};

// ⚙️ অ্যাডমিন: কোম্পানির বিলের স্থির ছাড় (১০%, ৪%) আর বছর অনুযায়ী অফারের ভাগ — মেমোর সীমা আর রিপোর্ট দুটোই এখান থেকে চলে
type ORow = { name: string; pct: string; cond: string; target: string; paid: string; shop: string };
const toRow = (o: CableOffer): ORow => ({ name: o.name, pct: String(o.pct), cond: o.cond, target: String(o.target || ''), paid: o.paid, shop: o.shop });
const RulesBox: React.FC<{ rules: CableRules; year: number; onSaved: () => void }> = ({ rules, year, onSaved }) => {
  const [oy, setOy] = useState(String(year));
  const has = (y: string) => Array.isArray(rules.offers[y]);
  const start = (y: number) => { const o = has(String(y)) ? rules.offers[String(y)] : offersFor(rules, y); return (o.length ? o : DEFAULT_OFFERS).map(toRow); };
  const [rows, setRows] = useState<ORow[]>(() => start(year));
  const [cost, setCost] = useState(rules.cost_steps.join(', '));
  const [cut, setCut] = useState(Object.entries(rules.cut_months).map(([k, v]) => `${k}=${v}`).join(', '));
  const [bigMin, setBigMin] = useState(String(rules.big_min));
  const [saving, setSaving] = useState(false);
  const pickYear = (y: string) => { setOy(y); setRows(start(Number(y))); };
  const setRow = (i: number, k: keyof ORow, v: string) => setRows(rs => rs.map((r, j) => j === i ? { ...r, [k]: v } : r));
  const parseSteps = (s: string) => s.split(/[,\s→]+/).filter(Boolean).map(Number);
  const costSteps = parseSteps(cost);
  const prev = { base: [...costSteps, ...rows.filter(r => r.shop === 'always').map(r => Number(r.pct))], big: rows.filter(r => r.shop === 'big').map(r => Number(r.pct)) };
  const okNums = (a: number[]) => a.every(x => Number.isFinite(x) && x >= 0 && x < 60);
  const exBase = okNums(prev.base) ? stepPrices(100, prev.base) : [];
  const exBig = okNums([...prev.base, ...prev.big]) && prev.big.length ? stepPrices(100, [...prev.base, ...prev.big]) : [];

  const save = async () => {
    const cm: Record<string, number> = {};
    for (const part of cut.split(',').map(x => x.trim()).filter(Boolean)) {
      const m = part.match(/^(\d{4}-\d{2})\s*[=:]\s*([\d.]+)$/);
      if (!m) return alert(`"${part}" বুঝিনি। লিখুন যেমন 2026-12=4`);
      cm[m[1]] = Number(m[2]);
    }
    if (!costSteps.length || !okNums(costSteps)) return alert('কোম্পানির বিলের ছাড় ঠিক করে লিখুন (যেমন 10, 4)');
    const list: CableOffer[] = [];
    for (const r of rows) {
      const pct = Number(r.pct), target = Number(r.target || 0);
      if (!r.name.trim() || r.pct.trim() === '' || !Number.isFinite(pct) || pct < 0 || pct >= 60) return alert('প্রতিটা অফারের নাম আর % ঠিক করে লিখুন');
      if (r.cond !== 'none' && !(target > 0)) return alert(`"${r.name}": টার্গেট কত টাকা লিখুন`);
      list.push({ name: r.name.trim(), pct, cond: r.cond as any, target: r.cond === 'none' ? 0 : target, paid: r.paid as any, shop: r.shop as any });
    }
    const bm = Number(bigMin);
    if (!(bm >= 0)) return alert('বড় অর্ডারের টাকা ঠিক করে লিখুন');
    const next: CableRules = { cost_steps: costSteps, cut_months: cm, big_min: bm, offers: { ...rules.offers, [oy]: list } };
    if (!confirm(`${oy} সালের জন্য: দোকানকে সর্বোচ্চ ${pctOff(stepsFactor(prev.base))}%${prev.big.length ? `, বড় অর্ডারে ${pctOff(stepsFactor([...prev.base, ...prev.big]))}%` : ''}। সেভ করবেন?`)) return;
    setSaving(true);
    try { await saveCableRules(next); onSaved(); } catch (e: any) { alert('সেভ হয়নি: ' + e.message); } finally { setSaving(false); }
  };

  return (
    <div className="mb-6 p-4 rounded-2xl border-2 border-amber-200 bg-amber-50 space-y-3 no-print">
      <p className="font-black">কোম্পানি বিলে সবসময় যা দেয় (স্থির)</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="block"><span className="text-xs font-bold text-slate-600">MRP থেকে ধাপে ধাপে (%)</span>
          <input value={cost} onChange={e => setCost(e.target.value)} className="w-full border rounded-xl p-2 font-bold mt-1" /><span className="text-[10px] text-slate-400">যেমন 10, 4 — এটাই আপনার কেনা দাম</span></label>
        <label className="block"><span className="text-xs font-bold text-slate-600">যে মাসে বিলে আরও কম দিয়েছে</span>
          <input value={cut} onChange={e => setCut(e.target.value)} className="w-full border rounded-xl p-2 font-bold mt-1" /><span className="text-[10px] text-slate-400">যেমন 2026-12=4</span></label>
        <label className="block"><span className="text-xs font-bold text-slate-600">বড় অর্ডার ধরা হবে (মেমো কত টাকা হলে)</span>
          <input value={bigMin} onChange={e => setBigMin(e.target.value)} className="w-full border rounded-xl p-2 font-bold mt-1" /><span className="text-[10px] text-slate-400">সর্বোচ্চ সাধারণ ছাড়ে মেমোর দাম</span></label>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-2">
        <p className="font-black">অফারের ভাগ (১০% আর ৪%-এর পরে)</p>
        <select value={oy} onChange={e => pickYear(e.target.value)} className="border rounded-xl p-2 font-bold bg-white">
          {Array.from(new Set([...Object.keys(rules.offers), String(year - 1), String(year), String(year + 1)])).sort().map(y => <option key={y} value={y}>{y} সাল{has(y) ? '' : ' (নতুন)'}</option>)}
        </select>
        {!has(oy) && <span className="text-[11px] text-amber-700">এই সালের অফার এখনো বসানো হয়নি, আগের সালেরটা দেখাচ্ছে। বদলে সেভ করুন।</span>}
      </div>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-end bg-white p-2 rounded-xl border">
            <label className="col-span-2 block"><span className="text-[10px] font-bold text-slate-500">নাম</span><input value={r.name} onChange={e => setRow(i, 'name', e.target.value)} className="w-full border rounded-lg p-2 font-bold" /></label>
            <label className="block"><span className="text-[10px] font-bold text-slate-500">%</span><input value={r.pct} onChange={e => setRow(i, 'pct', e.target.value)} inputMode="decimal" className="w-full border rounded-lg p-2 font-bold" /></label>
            <label className="block"><span className="text-[10px] font-bold text-slate-500">শর্ত</span>
              <select value={r.cond} onChange={e => setRow(i, 'cond', e.target.value)} className="w-full border rounded-lg p-2 font-bold">{Object.entries(COND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="block"><span className="text-[10px] font-bold text-slate-500">টার্গেট (৳, MRP দরে)</span><input value={r.cond === 'none' ? '' : r.target} disabled={r.cond === 'none'} onChange={e => setRow(i, 'target', e.target.value)} inputMode="numeric" className="w-full border rounded-lg p-2 font-bold disabled:bg-slate-100" /></label>
            <label className="block"><span className="text-[10px] font-bold text-slate-500">কখন পান</span>
              <select value={r.paid} onChange={e => setRow(i, 'paid', e.target.value)} className="w-full border rounded-lg p-2 font-bold">{Object.entries(PAID).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="block"><span className="text-[10px] font-bold text-slate-500">দোকানকে</span>
              <div className="flex gap-1"><select value={r.shop} onChange={e => setRow(i, 'shop', e.target.value)} className="w-full border rounded-lg p-2 font-bold">{Object.entries(SHOP).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <button onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} className="px-2 rounded-lg border text-rose-600 font-black" title="এই ভাগ সরান">×</button></div></label>
          </div>
        ))}
        <button onClick={() => setRows(rs => [...rs, { name: `অফার ${rs.length + 1}`, pct: '', cond: 'none', target: '', paid: 'year_end', shop: 'never' }])} className="border-2 border-dashed border-amber-400 rounded-xl px-4 py-2 font-black text-sm bg-white">+ নতুন ভাগ যোগ করুন</button>
      </div>
      <div className="text-xs text-slate-700 bg-white rounded-xl p-3 border">
        <p>MRP ৳১০০ হলে দোকানকে সর্বনিম্ন: {exBase.map(e => `${e.pct}% কমে ৳${e.price.toFixed(2)}`).join(' → ')}</p>
        {exBig.length > 0 && <p>বড় অর্ডারে: ৳{exBig[exBig.length - 1].price.toFixed(2)} পর্যন্ত</p>}
      </div>
      <button disabled={saving} onClick={save} className="bg-slate-900 text-white px-6 py-3 rounded-xl font-black text-sm">{saving ? 'সেভ হচ্ছে…' : `${oy} সালের নিয়ম সেভ করুন`}</button>
    </div>
  );
};

// 📦 বাইরে থেকে কেনা মাল (লট): কেনার %, কোথা থেকে, কত পিস। মেমোতে এই লটের মাল বাছলে লটের কেনা দাম পর্যন্ত ছাড় দেওয়া যায়।
const LotsBox: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const [lots, setLots] = useState<CableLot[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [f, setF] = useState({ product: '', qty: '', pct: '', source: 'সেল সেন্টার', date: bdToday(), note: '', addStock: true });
  const [saving, setSaving] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const load = () => { supabase.rpc('ifza_cable_lots_list', { p_open_only: false }).then(({ data }) => setLots((data || []) as CableLot[])); };
  useEffect(() => {
    load();
    supabase.from('products').select('id, name, mrp').eq('company', 'SQ Cables').order('name').then(({ data }) => setProducts(data || []));
  }, []);
  const prod = products.find(p => p.id === f.product);
  const unit = prod && f.pct !== '' && Number(f.pct) >= 0 ? Math.round(Number(prod.mrp) * (1 - Number(f.pct) / 100) * 100) / 100 : 0;
  const add = async () => {
    const qty = Number(f.qty), pct = Number(f.pct);
    if (!prod) return alert('পণ্য বাছুন');
    if (!(qty > 0) || !Number.isInteger(qty)) return alert('কত পিস লিখুন');
    if (f.pct === '' || !(pct >= 0 && pct < 60)) return alert('কত % কমে কিনেছেন লিখুন (যেমন 22)');
    if (!confirm(`${prod.name}: ${qty} পিস, MRP থেকে ${pct}% কমে (প্রতিটা ৳${unit}), ${f.source || 'বাইরে'} থেকে।${f.addStock ? ' স্টকে যোগ হবে।' : ' স্টকে যোগ হবে না।'} ঠিক আছে?`)) return;
    setSaving(true);
    const { error } = await supabase.rpc('ifza_cable_lot_add', { p_product: prod.id, p_qty: qty, p_buy_pct: pct, p_source: f.source, p_date: f.date || null, p_note: f.note, p_add_stock: f.addStock });
    setSaving(false);
    if (error) return alert('যোগ হয়নি: ' + error.message);
    setF({ ...f, product: '', qty: '', note: '' });
    load(); onChanged();
  };
  const toggle = async (l: CableLot) => {
    if (!confirm(l.closed ? `লট #${l.id} আবার খুলবেন?` : `লট #${l.id} বন্ধ করবেন? মেমোতে আর দেখাবে না (কিছু মোছা হবে না)।`)) return;
    const { error } = await supabase.rpc('ifza_cable_lot_close', { p_id: l.id, p_closed: !l.closed });
    if (error) return alert(error.message);
    load();
  };
  const shown = lots.filter(l => showClosed || (!l.closed && l.remaining > 0));
  return (
    <div className="mb-6 p-4 rounded-2xl border-2 border-amber-200 bg-amber-50 space-y-3 no-print">
      <p className="font-black">📦 বাইরে থেকে কেনা মাল যোগ করুন</p>
      <p className="text-xs text-slate-600">কোম্পানির বিলের মাল এখানে লিখতে হবে না। শুধু যে মাল অন্য জায়গা থেকে কম দামে কেনেন (যেমন সেল সেন্টার ২০-২২%), সেটা লিখুন। মেমোতে এই মাল বাছলে সেই কেনা দাম পর্যন্ত ছাড় দেওয়া যাবে।</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="block sm:col-span-2"><span className="text-xs font-bold text-slate-600">পণ্য</span>
          <select value={f.product} onChange={e => setF({ ...f, product: e.target.value })} className="w-full border rounded-xl p-2 font-bold mt-1 bg-white">
            <option value="">বাছুন…</option>{products.map(p => <option key={p.id} value={p.id}>{p.name} (MRP ৳{p.mrp})</option>)}
          </select></label>
        <label className="block"><span className="text-xs font-bold text-slate-600">কত পিস/কয়েল</span><input value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} inputMode="numeric" className="w-full border rounded-xl p-2 font-bold mt-1" /></label>
        <label className="block"><span className="text-xs font-bold text-slate-600">MRP থেকে কত % কমে কিনেছেন</span><input value={f.pct} onChange={e => setF({ ...f, pct: e.target.value })} inputMode="decimal" className="w-full border rounded-xl p-2 font-bold mt-1" />
          {unit > 0 && <span className="text-[10px] text-slate-500">প্রতিটার কেনা দাম ৳{unit}</span>}</label>
        <label className="block"><span className="text-xs font-bold text-slate-600">কোথা থেকে</span><input value={f.source} onChange={e => setF({ ...f, source: e.target.value })} className="w-full border rounded-xl p-2 font-bold mt-1" /></label>
        <label className="block"><span className="text-xs font-bold text-slate-600">কেনার তারিখ</span><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} className="w-full border rounded-xl p-2 font-bold mt-1" /></label>
        <label className="block sm:col-span-2"><span className="text-xs font-bold text-slate-600">নোট (ইচ্ছা হলে)</span><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} className="w-full border rounded-xl p-2 font-bold mt-1" /></label>
        <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={f.addStock} onChange={e => setF({ ...f, addStock: e.target.checked })} /> স্টকে যোগ করুন</label>
      </div>
      {!f.addStock && <p className="text-[11px] text-amber-700">টিক তুলে দিলে স্টক বাড়বে না (মালটা আগেই স্টকে উঠে থাকলে তুলে দিন)।</p>}
      <button disabled={saving} onClick={add} className="bg-slate-900 text-white px-6 py-3 rounded-xl font-black text-sm">{saving ? 'যোগ হচ্ছে…' : 'লট যোগ করুন'}</button>

      <div className="flex items-center gap-3 pt-3">
        <p className="font-black">লটের তালিকা</p>
        <label className="text-xs font-bold flex items-center gap-1"><input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} /> শেষ/বন্ধগুলোও দেখান</label>
      </div>
      {shown.length === 0 ? <p className="text-sm text-slate-500">কোনো খোলা লট নেই</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border bg-white">
            <thead className="bg-slate-100 text-xs"><tr>
              <th className="p-2 text-left">লট</th><th className="p-2 text-left">পণ্য</th><th className="p-2 text-right">কেনা %</th><th className="p-2 text-right">কেনা দাম</th>
              <th className="p-2 text-right">এসেছে</th><th className="p-2 text-right">বিক্রি</th><th className="p-2 text-right">বাকি</th><th className="p-2"></th>
            </tr></thead>
            <tbody>{shown.map(l => (
              <tr key={l.id} className={`border-t ${l.closed ? 'text-slate-400' : ''}`}>
                <td className="p-2">#{l.id}<span className="block text-[10px] text-slate-500">{l.source} · {l.bought_on}</span></td>
                <td className="p-2 font-bold">{l.product_name}</td><td className="p-2 text-right">{l.buy_pct}%</td><td className="p-2 text-right">৳{l.unit_cost}</td>
                <td className="p-2 text-right">{l.qty}</td><td className="p-2 text-right">{l.sold}</td><td className="p-2 text-right font-black">{l.remaining}</td>
                <td className="p-2 text-right"><button onClick={() => toggle(l)} className="border rounded-lg px-2 py-1 text-xs font-bold">{l.closed ? 'খুলুন' : 'বন্ধ'}</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default CableProfitReport;
