import React, { useEffect, useState } from 'react';
import { supabase, bdToday } from '../lib/supabase';

// 💰 আমার পুঁজি ও লাভ-লস: মাল + দোকানের বাকি + আপনার লেখা ঘর (নগদ, ব্যাংক, কোম্পানির দেনা, নিজের পুঁজি) মিলিয়ে
// ব্যবসায় এখন আসলে কত আছে, পুঁজির তুলনায় কত লস, আর কত আয় করলে লস পূরণ হবে।
// মাল ধরা হয় কেনা দামে (DP; DP না থাকলে ERP-র কেনা দামের নিয়ম)। কিছুই মোছা হয় না: ঘর "বাদ দিন" করলে খাতায় থেকে যায়।

const tk = (n: number) => (n < 0 ? '−৳' : '৳') + Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-IN');
const lakh = (n: number) => { const a = Math.abs(Number(n) || 0); return a >= 100000 ? (a / 100000).toFixed(2).replace(/\.?0+$/, '') + ' লাখ' : tk(a).replace('৳', '') ; };
const COS = ['SQ Light', 'SQ Cables', 'Transtec'];
const SIDE_NAME: Record<string, string> = { ASSET: 'আমার আছে / পাব', DEBT: 'আমাকে দিতে হবে', CAPITAL: 'আমার নিজের পুঁজি' };
const fdate = (s?: string | null) => { if (!s) return ''; const d = new Date(s); return isNaN(+d) ? '' : d.toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }); };
const daysAgo = (s?: string | null) => (s ? Math.floor((Date.now() - new Date(s).getTime()) / 86400000) : 9999);

type Entry = { id: number; label: string; side: string; amount: number; note?: string; updated_at?: string; updated_by?: string };

// গত ৬টা পুরো মাসের গড় আসল লাভ (লাভ-লোকসান পাতার একই নিয়ম: মালের লাভ + কমিশন − ডেলিভারি − গিফট − অন্যান্য)
async function monthlyProfit(): Promise<{ avg: number; months: number; thisMonth: number; rebate: Record<string, number> }> {
  const today = bdToday(); const y = Number(today.slice(0, 4)); const ym = today.slice(0, 7);
  const [a, b] = await Promise.all([supabase.rpc('ifza_profit_loss', { p_year: y }), supabase.rpc('ifza_profit_loss', { p_year: y - 1 })]);
  const by: Record<string, number> = {}; const rebate: Record<string, number> = {};
  [...(a.data || []), ...(b.data || [])].forEach((d: any) => {
    rebate[d.ym] = (rebate[d.ym] || 0) + (+d.rebate || 0);
    const n = (+d.trade_profit || 0) + (+d.rebate || 0) - (+d.van || 0) - (+d.gift || 0) - (+d.memo_gift || 0) - (+d.other || 0);
    by[d.ym] = (by[d.ym] || 0) + n;
  });
  const past: string[] = []; let yy = y, mm = Number(today.slice(5, 7));
  for (let i = 0; i < 6; i++) { mm -= 1; if (mm < 1) { mm = 12; yy -= 1; } past.push(`${yy}-${String(mm).padStart(2, '0')}`); }
  const have = past.filter(k => by[k] !== undefined);
  const avg = have.length ? have.reduce((s, k) => s + by[k], 0) / have.length : 0;
  return { avg, months: have.length, thisMonth: by[ym] || 0, rebate };
}


// 💵 নগদ খাতা: শেষবার "এখন হাতে আছে" লেখার পর থেকে চলতি হিসাব।
// + দোকানের নগদ কালেকশন (নিজে থেকে) + নিজে যোগ করা টাকা − কোম্পানিকে নগদে দেওয়া − কালেকশন পাতার খরচ (ভ্যান, গিফট, অন্যান্য) − ব্যাংকে জমা − নিজে বিয়োগ
const CASH_KIND: Record<string, string> = { OPENING: 'এখন হাতে আছে (ঠিক করা)', IN: 'টাকা এলো', OUT: 'খরচ / বের হলো', BANK: 'ব্যাংকে জমা দিলাম' };
const EXP_NAME: Record<string, string> = { VAN: 'ডেলিভারি / ভ্যান খরচ', GIFT: 'গিফট', OTHER: 'অন্যান্য খরচ' };
const CashBook: React.FC<{ onChange: () => void }> = ({ onChange }) => {
  const [c, setC] = useState<any>(null);
  const [mv, setMv] = useState<{ kind: string; amount: string; date: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const load = async () => { const { data, error } = await supabase.rpc('ifza_money_cash_book'); if (error) return alert('নগদ খাতা আনা যায়নি: ' + error.message); setC(data); };
  useEffect(() => { load(); }, []);
  const save = async () => {
    if (!mv) return; const a = Number(String(mv.amount).replace(/[,\s৳]/g, ''));
    if (!Number.isFinite(a) || a < 0 || (mv.kind !== 'OPENING' && a === 0)) return alert('ঠিক টাকার অঙ্ক লিখুন (শুধু সংখ্যা)');
    if (mv.kind === 'OUT' && !mv.note.trim()) return alert('কোন খাতে খরচ হলো লিখুন (যেমন: দোকান ভাড়া, বেতন, বাসার খরচ)');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_money_cash_add', { p_kind: mv.kind, p_amount: a, p_date: mv.date || null, p_note: mv.note || null });
    setBusy(false); if (error) return alert('সেভ হয়নি: ' + error.message);
    setMv(null); await load(); onChange();
  };
  const cancel = async (l: any) => {
    const why = window.prompt(`${CASH_KIND[l.kind]} ${tk(l.amount)} বাতিল করবেন? মোছা হবে না, দাগ কাটা থাকবে। কেন বাতিল (ঐচ্ছিক):`, '');
    if (why === null) return;
    const { error } = await supabase.rpc('ifza_money_cash_cancel', { p_move: l.id, p_note: why || null });
    if (error) return alert('হয়নি: ' + error.message);
    await load(); onChange();
  };
  if (!c) return <div id="money-cash" className="rounded-2xl border-2 border-emerald-200 p-4 mt-4 text-sm text-slate-400 scroll-mt-24">নগদ খাতা আনছি…</div>;
  const lines: any[] = c.lines || [];
  const shown = all ? lines : lines.slice(0, 15);
  const exp = c.expenses || {};
  const lineText = (l: any) => l.src === 'coll' ? { t: `কালেকশন${l.note ? ' · ' + l.note : ''}`, plus: true }
    : l.src === 'company' ? { t: `কোম্পানিকে নগদে দিলাম · ${l.note}`, plus: false }
    : l.src === 'exp' ? { t: `${EXP_NAME[l.kind] || 'খরচ'}${l.note ? ' · ' + l.note : ''}`, plus: false }
    : { t: `${CASH_KIND[l.kind]}${l.note ? ' · ' + l.note : ''}`, plus: l.kind === 'IN' };
  return (
    <div id="money-cash" className="rounded-2xl border-2 border-emerald-300 p-4 mt-4 scroll-mt-24">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-black text-emerald-700">💵 হাতের নগদ (চলতি হিসাব)</h3>
        <span className="ml-auto text-2xl font-black text-emerald-700">{tk(c.balance)}</span>
      </div>
      {!c.started ? <p className="text-sm text-amber-700 font-bold mt-1">এখনো শুরু হয়নি। "এখন হাতে আছে" চেপে আজ হাতে কত নগদ আছে লিখুন।</p> : (
        <div className="text-xs text-slate-600 mt-2 space-y-0.5">
          <div>শুরু: {new Date(c.start_at).toLocaleString('bn-BD')} এ হাতে ছিল <b>{tk(c.opening)}</b></div>
          <div className="text-emerald-700">+ দোকানের নগদ কালেকশন <b>{tk(c.collections)}</b>{Number(c.cash_in) > 0 && <> · + নিজে যোগ <b>{tk(c.cash_in)}</b></>}</div>
          {Number(c.company_paid) > 0 && <div className="text-rose-600">− কোম্পানিকে নগদে দিলাম <b>{tk(c.company_paid)}</b></div>}
          {Number(c.expenses_total) > 0 && <div className="text-rose-600">− খরচ <b>{tk(c.expenses_total)}</b> ({Object.keys(exp).map(k => `${EXP_NAME[k] || k} ${tk(exp[k])}`).join(', ')})</div>}
          {Number(c.cash_out) > 0 && <div className="text-rose-600">− অন্য খরচ / বের হলো <b>{tk(c.cash_out)}</b></div>}
          {Number(c.bank) > 0 && <div className="text-rose-600">− ব্যাংকে জমা <b>{tk(c.bank)}</b></div>}
          <div className="font-black text-slate-800">= এখন হাতে {tk(c.balance)}</div>
        </div>
      )}
      <div className="flex flex-wrap gap-1 mt-3 no-print">
        {['IN', 'OUT', 'BANK', 'OPENING'].map(k => (
          <button key={k} onClick={() => setMv({ kind: k, amount: '', date: bdToday(), note: '' })}
            className={`px-3 py-2 rounded-xl text-xs font-black ${k === 'IN' ? 'bg-emerald-600 text-white' : k === 'OUT' ? 'bg-rose-600 text-white' : k === 'OPENING' && !c.started ? 'bg-slate-900 text-white' : 'border'}`}>{CASH_KIND[k]}</button>))}
      </div>
      {mv && (
        <div className="flex flex-wrap gap-2 items-center mt-2 no-print">
          <span className="text-sm font-bold">{CASH_KIND[mv.kind]}:</span>
          <input autoFocus inputMode="numeric" value={mv.amount} onChange={x => setMv({ ...mv, amount: x.target.value })} className="border-2 border-slate-800 rounded-xl p-2 w-32 font-black text-right" placeholder="টাকা" />
          <input type="date" value={mv.date} onChange={x => setMv({ ...mv, date: x.target.value })} className="border rounded-xl p-2 text-sm" />
          <input value={mv.note} onChange={x => setMv({ ...mv, note: x.target.value })} className="border rounded-xl p-2 w-48 text-sm" placeholder={mv.kind === 'OUT' ? 'কোন খাতে (যেমন: বেতন, দোকান ভাড়া)' : mv.kind === 'IN' ? 'কোথা থেকে এলো (ঐচ্ছিক)' : 'নোট (ঐচ্ছিক)'} />
          <button disabled={busy} onClick={save} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black text-sm">সেভ</button>
          <button onClick={() => setMv(null)} className="border px-3 py-2 rounded-xl text-sm">না</button>
          {mv.kind === 'OPENING' && <div className="w-full text-[11px] text-slate-500">গুনে দেখে এখন হাতে যত নগদ আছে লিখুন। এখান থেকে নতুন করে হিসাব শুরু হবে, আগের লেনদেন খাতায় থেকে যাবে।</div>}
          {mv.kind === 'IN' && <div className="w-full text-[11px] text-slate-500">দোকানের কালেকশন নিজে থেকে যোগ হয়, ওটা এখানে লিখবেন না। শুধু অন্য জায়গা থেকে আসা টাকা লিখুন।</div>}
          {mv.kind === 'OUT' && <div className="w-full text-[11px] text-slate-500">কালেকশন পাতায় লেখা ডেলিভারি, গিফট আর অন্যান্য খরচ নিজে থেকে বাদ যায়, ওগুলো এখানে আবার লিখবেন না।</div>}
          {mv.kind === 'BANK' && <div className="w-full text-[11px] text-slate-500">নগদ থেকে ব্যাংকে জমা দিলে লিখুন। উপরের "ব্যাংকে টাকা" ঘরের অঙ্কও বাড়িয়ে দেবেন।</div>}
        </div>
      )}
      {lines.length > 0 && (
        <div className="mt-3 text-xs space-y-1">
          {shown.map((l: any, i: number) => { const x = lineText(l); return (
            <div key={i} className={`flex flex-wrap gap-2 items-center border-b py-1 ${l.cancelled ? 'line-through text-slate-400' : ''}`}>
              <span className="text-slate-500">{new Date(l.at).toLocaleString('bn-BD', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
              <b className={l.cancelled ? '' : l.src === 'cash' && l.kind === 'OPENING' ? 'text-slate-800' : x.plus ? 'text-emerald-700' : 'text-rose-600'}>{l.src === 'cash' && l.kind === 'OPENING' ? '' : x.plus ? '+' : '−'}{tk(l.amount)}</b>
              <span>{x.t}</span>{l.by && <span className="text-slate-400">· {l.by}</span>}
              {l.src === 'cash' && !l.cancelled && <button onClick={() => cancel(l)} className="no-print border px-2 py-0.5 rounded text-[10px]">ভুল হলে বাতিল</button>}
            </div>); })}
          {lines.length > 15 && <button onClick={() => setAll(!all)} className="no-print underline font-bold">{all ? 'কম দেখান' : `সব দেখান (${lines.length.toLocaleString('bn-BD')})`}</button>}
        </div>
      )}
    </div>
  );
};

// 🏭 কোম্পানির খাতা: প্রতি মাসের ক্রেডিট (অগ্রিম মাল), টাকা দেওয়া, কমিশন কাটা, মাল ফেরত — তারিখসহ। চলতি বাকি = শুরুর বাকি + ক্রেডিট − দেওয়া − কমিশন − ফেরত।
const KIND_NAME: Record<string, string> = { OPENING: 'শুরুর বাকি', CREDIT: 'ক্রেডিট নিলাম', PAY: 'টাকা দিলাম', COMMISSION: 'কমিশন কেটে দিল', RETURN: 'মাল ফেরত দিলাম' };
const KIND_PLUS: Record<string, boolean> = { OPENING: true, CREDIT: true, PAY: false, COMMISSION: false, RETURN: false };
const MONTHS_BN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const CompanyBook: React.FC<{ onChange: () => void }> = ({ onChange }) => {
  const [list, setList] = useState<any[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [mv, setMv] = useState<{ company: string; kind: string; amount: string; date: string; note: string; cash?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { const { data, error } = await supabase.rpc('ifza_money_company_list'); if (error) return alert('কোম্পানির খাতা আনা যায়নি: ' + error.message); setList(data || []); };
  useEffect(() => { load(); }, []);
  const save = async () => {
    if (!mv) return; const a = Number(String(mv.amount).replace(/[,\s৳]/g, ''));
    if (!Number.isFinite(a) || a <= 0) return alert('ঠিক টাকার অঙ্ক লিখুন (শুধু সংখ্যা)');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_money_company_add', { p_company: mv.company, p_kind: mv.kind, p_amount: a, p_date: mv.date || null, p_note: mv.note || null, p_from_cash: mv.kind === 'PAY' && mv.cash !== false });
    setBusy(false); if (error) return alert('সেভ হয়নি: ' + error.message);
    setMv(null); await load(); onChange();
  };
  const cancel = async (m: any) => {
    const why = window.prompt(`${KIND_NAME[m.kind]} ${tk(m.amount)} বাতিল করবেন? মোছা হবে না, দাগ কাটা থাকবে। কেন বাতিল (ঐচ্ছিক):`, '');
    if (why === null) return;
    const { error } = await supabase.rpc('ifza_money_company_cancel', { p_move: m.id, p_note: why || null });
    if (error) return alert('হয়নি: ' + error.message);
    await load(); onChange();
  };
  return (
    <div id="money-company" className="rounded-2xl border-2 border-indigo-200 p-4 mt-4 scroll-mt-24">
      <h3 className="font-black text-indigo-700 mb-1">🏭 কোম্পানির খাতা (কোম্পানি কত পাবে)</h3>
      <p className="text-[11px] text-slate-500 mb-2">কোম্পানি যে মাসে যত ক্রেডিট দেয় (৫ লাখ, ৩ লাখ, ১০ লাখ), সেটা "ক্রেডিট নিলাম" দিয়ে তারিখসহ লিখুন। টাকা দিলে, কমিশন কেটে দিলে বা মাল ফেরত দিলে সেটাও লিখুন। চলতি বাকি নিজে থেকে হিসাব হয়।</p>
      {list === null && <div className="text-sm text-slate-400">আনছি…</div>}
      {(list || []).map(c => {
        const bal = Number(c.balance) || 0; const moves: any[] = c.moves || []; const live = moves.filter(m => !m.cancelled);
        // মাসভিত্তিক যোগফল
        const byM: Record<string, { cr: number; pay: number }> = {};
        live.forEach(m => { const k = String(m.on).slice(0, 7); const r = (byM[k] = byM[k] || { cr: 0, pay: 0 }); if (KIND_PLUS[m.kind]) r.cr += Number(m.amount); else r.pay += Number(m.amount); });
        const mKeys = Object.keys(byM).sort().reverse();
        return (
          <div key={c.company} className="border-b last:border-0 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[140px] font-black">{c.company}</div>
              <b className={bal > 0 ? 'text-rose-600 text-lg' : bal < 0 ? 'text-emerald-700 text-lg' : 'text-slate-500'}>
                {moves.length === 0 ? 'এখনো লেখা হয়নি' : bal > 0 ? `কোম্পানি পাবে ${tk(bal)}` : bal < 0 ? `কোম্পানি আমাকে দেবে ${tk(-bal)}` : 'কোনো বাকি নেই'}
              </b>
            </div>
            <div className="flex flex-wrap gap-1 mt-2 no-print">
              {(moves.length === 0 ? ['OPENING', 'CREDIT', 'PAY'] : ['CREDIT', 'PAY', 'COMMISSION', 'RETURN', 'OPENING']).map(k => (
                <button key={k} onClick={() => setMv({ company: c.company, kind: k, amount: '', date: bdToday(), note: '', cash: true })}
                  className={`px-3 py-2 rounded-xl text-xs font-black ${k === 'CREDIT' ? 'bg-rose-600 text-white' : k === 'PAY' ? 'bg-emerald-600 text-white' : k === 'OPENING' && moves.length === 0 ? 'bg-slate-900 text-white' : 'border'}`}>{KIND_NAME[k]}</button>))}
              {moves.length > 0 && <button onClick={() => setOpen(open === c.company ? null : c.company)} className="border px-3 py-2 rounded-xl text-xs">{open === c.company ? 'বন্ধ' : 'খাতা'}</button>}
            </div>
            {mv && mv.company === c.company && (
              <div className="flex flex-wrap gap-2 items-center mt-2 no-print">
                <span className="text-sm font-bold">{KIND_NAME[mv.kind]}:</span>
                <input autoFocus inputMode="numeric" value={mv.amount} onChange={x => setMv({ ...mv, amount: x.target.value })} className="border-2 border-slate-800 rounded-xl p-2 w-32 font-black text-right" placeholder="টাকা" />
                <input type="date" value={mv.date} onChange={x => setMv({ ...mv, date: x.target.value })} className="border rounded-xl p-2 text-sm" />
                <input value={mv.note} onChange={x => setMv({ ...mv, note: x.target.value })} className="border rounded-xl p-2 w-44 text-sm" placeholder={mv.kind === 'OPENING' ? 'যেমন: ৩০ নভেম্বর পর্যন্ত বাকি' : 'নোট (ঐচ্ছিক)'} />
                <button disabled={busy} onClick={save} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black text-sm">সেভ</button>
                <button onClick={() => setMv(null)} className="border px-3 py-2 rounded-xl text-sm">না</button>
                {mv.kind === 'PAY' && <div className="w-full flex gap-3 text-sm font-bold">
                  <label className="flex items-center gap-1"><input type="radio" checked={mv.cash !== false} onChange={() => setMv({ ...mv, cash: true })} /> নগদ থেকে দিলাম (হাতের নগদ নিজে কমবে)</label>
                  <label className="flex items-center gap-1"><input type="radio" checked={mv.cash === false} onChange={() => setMv({ ...mv, cash: false })} /> ব্যাংক থেকে দিলাম</label>
                </div>}
                {mv.kind === 'OPENING' && <div className="w-full text-[11px] text-slate-500">আজ পর্যন্ত কোম্পানি আপনার কাছে মোট কত পায় সেটা একবার লিখুন। এরপর থেকে শুধু নতুন ক্রেডিট আর টাকা দেওয়া লিখবেন।</div>}
                {mv.kind === 'COMMISSION' && <div className="w-full text-[11px] text-slate-500">কোম্পানি কমিশন দিয়ে দিলে উপরের "কোম্পানির কাছে পাওনা কমিশন" ঘরের অঙ্কও কমিয়ে দেবেন, যাতে দুবার না ধরা হয়।</div>}
              </div>
            )}
            {open === c.company && (
              <div className="mt-2 text-xs">
                {mKeys.length > 0 && <div className="flex flex-wrap gap-2 mb-2">{mKeys.map(k => (
                  <span key={k} className="rounded-lg bg-slate-50 border px-2 py-1">{MONTHS_BN[Number(k.slice(5, 7)) - 1]} {k.slice(0, 4)}: নিলাম {tk(byM[k].cr)} · দিলাম {tk(byM[k].pay)}</span>))}</div>}
                <div className="space-y-1">{moves.map((m: any) => (
                  <div key={m.id} className={`flex flex-wrap gap-2 items-center ${m.cancelled ? 'line-through text-slate-400' : ''}`}>
                    <span>{fdate(m.on)}</span><b className={m.cancelled ? '' : KIND_PLUS[m.kind] ? 'text-rose-600' : 'text-emerald-700'}>{KIND_NAME[m.kind]} {tk(m.amount)}</b>
                    {m.note && <span>({m.note})</span>}{m.by && <span className="text-slate-500">· {m.by}</span>}
                    {m.cancelled ? <span>বাতিল{m.cancel_note ? `: ${m.cancel_note}` : ''}</span> : <button onClick={() => cancel(m)} className="no-print border px-2 py-0.5 rounded text-[10px]">ভুল হলে বাতিল</button>}
                  </div>))}</div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

// 📅 ফ্যান বুকিং থেকে নেওয়া টাকা (মালিকের কথা, ২৯ ডিসেম্বর): বুকিংয়ে যত উঠেছে তার যে অংশ কোম্পানিকে দেওয়া হয়নি আর হাতে/ব্যাংকেও নেই,
// সেটা ব্যবসার কাজে লেগেছে, তাই দেনা। বুকিংয়ের টাকা কোম্পানিকে জমা দিলে এটা কমে।
const SRC_NAME: Record<string, string> = { business_cash: 'ব্যবসার নগদ থেকে (নগদ খাতা কমবে)', booking_cash: 'বুকিংয়ের জমানো হাতের টাকা থেকে', booking_bank: 'বুকিংয়ের ব্যাংকের টাকা থেকে', other: 'অন্য জায়গা থেকে (ব্যাংক বা পকেট)' };
const BookingGap: React.FC<{ d: any; onChange: () => void }> = ({ d, onChange }) => {
  const [f, setF] = useState<any>(null);
  const [mv, setMv] = useState<{ amount: string; source: string; date: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const loadF = async () => { const { data } = await supabase.rpc('ifza_loss_recovery'); if (data) setF(data.figures || {}); };
  useEffect(() => { loadF(); }, [d?.booking_gap]);
  const gap = Number(d.booking_gap) || 0; const bk = d.booking || {};
  const save = async () => {
    if (!mv) return; const a = Number(String(mv.amount).replace(/[,\s৳]/g, ''));
    if (!Number.isFinite(a) || a <= 0) return alert('ঠিক টাকার অঙ্ক লিখুন (শুধু সংখ্যা)');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_booking_deposit', { p_amount: a, p_source: mv.source, p_date: mv.date || null, p_note: mv.note || null });
    setBusy(false); if (error) return alert('সেভ হয়নি: ' + error.message);
    setMv(null); await loadF(); onChange();
  };
  const fig = (k: string) => Number(f?.[k]?.amount) || 0;
  return (
    <div className="border-b py-2">
      <div className="flex justify-between gap-2"><span className="font-bold">ফ্যান বুকিং থেকে নেওয়া (ধার)</span><b className="text-rose-600">{tk(gap)}</b></div>
      <div className="text-[11px] text-slate-500">বুকিংয়ে উঠেছে {tk(bk.paid || 0)}{f ? ` − কোম্পানিকে দিয়েছি ${tk(fig('booking_company_paid'))} − হাতে আছে ${tk(fig('booking_cash'))} − ব্যাংকে ${tk(fig('booking_bank'))}` : ''} = ব্যবসার কাজে লেগেছে {tk(gap)}। বুকিংয়ের টাকা কোম্পানিকে জমা দিলে এটা কমবে।</div>
      <div className="no-print mt-1">
        {!mv ? <button onClick={() => setMv({ amount: '', source: 'business_cash', date: bdToday(), note: '' })} className="bg-emerald-600 text-white px-3 py-1.5 rounded-xl text-xs font-black">বুকিংয়ের টাকা কোম্পানিকে জমা দিলাম</button> : (
          <div className="flex flex-wrap gap-2 items-center mt-1">
            <input autoFocus inputMode="numeric" value={mv.amount} onChange={x => setMv({ ...mv, amount: x.target.value })} className="border-2 border-slate-800 rounded-xl p-2 w-32 font-black text-right" placeholder="টাকা" />
            <input type="date" value={mv.date} onChange={x => setMv({ ...mv, date: x.target.value })} className="border rounded-xl p-2 text-sm" />
            <select value={mv.source} onChange={x => setMv({ ...mv, source: x.target.value })} className="border rounded-xl p-2 text-sm">
              {Object.keys(SRC_NAME).map(k => <option key={k} value={k}>{SRC_NAME[k]}</option>)}
            </select>
            <input value={mv.note} onChange={x => setMv({ ...mv, note: x.target.value })} className="border rounded-xl p-2 w-36 text-sm" placeholder="নোট (ঐচ্ছিক)" />
            <button disabled={busy} onClick={save} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black text-sm">সেভ</button>
            <button onClick={() => setMv(null)} className="border px-3 py-2 rounded-xl text-sm">না</button>
            <div className="w-full text-[11px] text-slate-500">বুকিংয়ের জমানো হাতের বা ব্যাংকের টাকা থেকে দিলে ধার কমবে না, কারণ সেটা আগেই হিসাবে আছে। ব্যবসার নগদ বা অন্য জায়গা থেকে দিলে ধার কমবে।</div>
          </div>
        )}
      </div>
    </div>
  );
};

// 🤝 মানুষের কাছ থেকে নেওয়া ধার: কার কাছ থেকে কত নিয়েছি, কত শোধ করেছি। কিছু মোছা হয় না, ভুল লেনদেন "বাতিল" করলে দাগ কাটা থাকে।
const LoansPanel: React.FC<{ onChange: () => void }> = ({ onChange }) => {
  const [list, setList] = useState<any[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [add, setAdd] = useState<{ lender: string; amount: string; date: string; phone: string; note: string } | null>(null);
  const [mv, setMv] = useState<{ id: number; kind: string; amount: string; date: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { const { data, error } = await supabase.rpc('ifza_money_loans_list'); if (error) return alert('ধারের তালিকা আনা যায়নি: ' + error.message); setList(data || []); };
  useEffect(() => { load(); }, []);
  const num = (v: string) => Number(String(v).replace(/[,\s৳]/g, ''));
  const doAdd = async () => {
    if (!add) return; const a = num(add.amount);
    if (!add.lender.trim()) return alert('যার কাছ থেকে নিয়েছেন তার নাম লিখুন');
    if (!Number.isFinite(a) || a <= 0) return alert('ঠিক টাকার অঙ্ক লিখুন (শুধু সংখ্যা)');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_money_loan_add', { p_lender: add.lender, p_amount: a, p_date: add.date || null, p_phone: add.phone || null, p_note: add.note || null });
    setBusy(false); if (error) return alert('সেভ হয়নি: ' + error.message);
    setAdd(null); await load(); onChange();
  };
  const doMove = async () => {
    if (!mv) return; const a = num(mv.amount);
    if (!Number.isFinite(a) || a <= 0) return alert('ঠিক টাকার অঙ্ক লিখুন (শুধু সংখ্যা)');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_money_loan_move', { p_loan: mv.id, p_kind: mv.kind, p_amount: a, p_date: mv.date || null, p_note: mv.note || null });
    setBusy(false); if (error) return alert('সেভ হয়নি: ' + error.message);
    setMv(null); await load(); onChange();
  };
  const cancelMove = async (m: any) => {
    const why = window.prompt(`${m.kind === 'TAKE' ? 'নেওয়া' : 'শোধ'} ${tk(m.amount)} বাতিল করবেন? মোছা হবে না, দাগ কাটা থাকবে। কেন বাতিল (ঐচ্ছিক):`, '');
    if (why === null) return;
    const { error } = await supabase.rpc('ifza_money_loan_move_cancel', { p_move: m.id, p_note: why || null });
    if (error) return alert('হয়নি: ' + error.message);
    await load(); onChange();
  };
  const total = (list || []).reduce((s, l) => s + Math.max(Number(l.left) || 0, 0), 0);
  return (
    <div id="money-loans" className="rounded-2xl border-2 border-rose-200 p-4 mt-4 scroll-mt-24">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <h3 className="font-black text-rose-600">🤝 মানুষের কাছ থেকে নেওয়া ধার</h3>
        <span className="ml-auto font-black">মোট শোধ বাকি {tk(total)}</span>
      </div>
      {list === null ? <div className="text-sm text-slate-400">আনছি…</div> : list.length === 0 && !add ? <p className="text-sm text-slate-500">এখনো কোনো ধার লেখা হয়নি।</p> : null}
      {(list || []).map(l => {
        const left = Number(l.left) || 0;
        return (
          <div key={l.id} className="border-b last:border-0 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[160px]">
                <div className="font-bold">{l.lender}{l.phone ? <span className="text-xs text-slate-500"> · {l.phone}</span> : null}</div>
                <div className="text-[11px] text-slate-500">নিয়েছি {tk(l.taken)} · শোধ করেছি {tk(l.repaid)}{l.note ? ` · ${l.note}` : ''}</div>
              </div>
              <b className={left > 0 ? 'text-rose-600 text-lg' : 'text-emerald-700'}>{left > 0 ? `বাকি ${tk(left)}` : 'পুরো শোধ ✅'}</b>
              <div className="flex gap-1 no-print">
                <button onClick={() => setMv({ id: l.id, kind: 'REPAY', amount: '', date: bdToday(), note: '' })} className="bg-emerald-600 text-white px-3 py-2 rounded-xl text-xs font-black">শোধ দিলাম</button>
                <button onClick={() => setMv({ id: l.id, kind: 'TAKE', amount: '', date: bdToday(), note: '' })} className="border px-3 py-2 rounded-xl text-xs font-bold">আরও নিলাম</button>
                <button onClick={() => setOpen(open === l.id ? null : l.id)} className="border px-3 py-2 rounded-xl text-xs">{open === l.id ? 'বন্ধ' : 'খাতা'}</button>
              </div>
            </div>
            {mv && mv.id === l.id && (
              <div className="flex flex-wrap gap-2 items-center mt-2 no-print">
                <span className="text-sm font-bold">{mv.kind === 'REPAY' ? 'কত শোধ দিলেন:' : 'আরও কত নিলেন:'}</span>
                <input autoFocus inputMode="numeric" value={mv.amount} onChange={x => setMv({ ...mv, amount: x.target.value })} className="border-2 border-slate-800 rounded-xl p-2 w-32 font-black text-right" placeholder="টাকা" />
                <input type="date" value={mv.date} onChange={x => setMv({ ...mv, date: x.target.value })} className="border rounded-xl p-2 text-sm" />
                <input value={mv.note} onChange={x => setMv({ ...mv, note: x.target.value })} className="border rounded-xl p-2 w-40 text-sm" placeholder="নোট (ঐচ্ছিক)" />
                <button disabled={busy} onClick={doMove} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black text-sm">সেভ</button>
                <button onClick={() => setMv(null)} className="border px-3 py-2 rounded-xl text-sm">না</button>
              </div>
            )}
            {open === l.id && (
              <div className="mt-2 text-xs space-y-1">{(l.moves || []).map((m: any) => (
                <div key={m.id} className={`flex flex-wrap gap-2 items-center ${m.cancelled ? 'line-through text-slate-400' : ''}`}>
                  <span>{fdate(m.on)}</span><b>{m.kind === 'TAKE' ? 'নিলাম' : 'শোধ দিলাম'} {tk(m.amount)}</b>
                  {m.note && <span>({m.note})</span>}{m.by && <span className="text-slate-500">· {m.by}</span>}
                  {m.cancelled ? <span className="no-underline">বাতিল{m.cancel_note ? `: ${m.cancel_note}` : ''}</span> : <button onClick={() => cancelMove(m)} className="no-print border px-2 py-0.5 rounded text-[10px]">ভুল হলে বাতিল</button>}
                </div>))}</div>
            )}
          </div>
        );
      })}
      <div className="mt-3 no-print">
        {add ? (
          <div className="rounded-xl border-2 border-dashed p-3 flex flex-wrap gap-2 items-center">
            <input autoFocus value={add.lender} onChange={x => setAdd({ ...add, lender: x.target.value })} className="border rounded-xl p-2 flex-1 min-w-[150px]" placeholder="যার কাছ থেকে নিয়েছি (নাম)" />
            <input inputMode="numeric" value={add.amount} onChange={x => setAdd({ ...add, amount: x.target.value })} className="border-2 border-slate-800 rounded-xl p-2 w-32 font-black text-right" placeholder="কত টাকা" />
            <input type="date" value={add.date} onChange={x => setAdd({ ...add, date: x.target.value })} className="border rounded-xl p-2 text-sm" />
            <input inputMode="tel" value={add.phone} onChange={x => setAdd({ ...add, phone: x.target.value })} className="border rounded-xl p-2 w-36 text-sm" placeholder="ফোন (ঐচ্ছিক)" />
            <input value={add.note} onChange={x => setAdd({ ...add, note: x.target.value })} className="border rounded-xl p-2 w-40 text-sm" placeholder="নোট (ঐচ্ছিক)" />
            <button disabled={busy} onClick={doAdd} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black">সেভ</button>
            <button onClick={() => setAdd(null)} className="border px-3 py-2 rounded-xl">না</button>
          </div>
        ) : (
          <button onClick={() => setAdd({ lender: '', amount: '', date: bdToday(), phone: '', note: '' })} className="border-2 border-dashed border-rose-300 px-5 py-3 rounded-2xl font-bold">+ নতুন ধার লিখুন</button>
        )}
      </div>
    </div>
  );
};

const MoneySummary: React.FC<{ compact?: boolean; onOpen?: () => void; onRecovery?: () => void }> = ({ compact, onOpen, onRecovery }) => {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [mp, setMp] = useState<{ avg: number; months: number; thisMonth: number; rebate: Record<string, number> } | null>(null);
  const [edit, setEdit] = useState<Record<number, { amount: string; note: string }>>({});
  const [adding, setAdding] = useState<{ label: string; side: string; amount: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<any[] | null>(null);
  const [hidden, setHidden] = useState<Entry[] | null>(null);

  const load = async () => {
    const { data, error } = await supabase.rpc('ifza_money_summary', { p_save: true });
    if (error) { setErr(error.message); return; }
    setErr(''); setD(data);
  };
  useEffect(() => { load(); monthlyProfit().then(setMp).catch(() => setMp(null)); }, []);

  if (err) return compact ? null : <div className="p-6 bg-rose-50 border border-rose-200 rounded-2xl font-bold text-rose-700">হিসাব আনা যায়নি: {err}</div>;
  if (!d) return compact ? null : <div className="p-10 text-center font-bold text-slate-400">হিসাব হচ্ছে…</div>;

  const entries: Entry[] = d.entries || [];
  const capital = Number(d.capital) || 0;
  const loss = Number(d.loss) || 0;
  const net = Number(d.net_worth) || 0;
  const missing = [...entries.filter(e => !e.updated_at), ...((d.company || []).length === 0 ? [{ id: -1, label: 'কোম্পানির খাতা (কোম্পানি কত পাবে)', side: 'DEBT', amount: 0 } as Entry] : [])];
  const capMissing = capital <= 0;
  const months = mp && mp.avg > 0 && loss > 0 ? Math.ceil(loss / mp.avg) : null;
  const hist: any[] = d.history || [];
  const prev = hist.find((h: any) => h.day !== d.day);
  const first = hist.length ? hist[hist.length - 1] : null;

  // পুঁজি না লিখলেও লস দেখাই: পুঁজি ০ ধরলে লস = দিতে হবে − আছে। পুঁজি লিখলে লস সেই পরিমাণ বাড়ে।
  const headline = loss > 0
    ? { cls: 'bg-rose-50 border-rose-300', title: capMissing ? 'লস হয়ে আছে (নিজের পুঁজি এখনো ধরা হয়নি)' : 'পুঁজির তুলনায় লস হয়ে আছে', big: tk(loss), color: 'text-rose-600' }
    : capMissing
      ? { cls: 'bg-amber-50 border-amber-300', title: 'পুঁজির ঘরে টাকা লিখলে লস বা লাভ দেখাবে', big: `ব্যবসায় এখন আছে ${tk(net)}`, color: 'text-amber-700' }
      : { cls: 'bg-emerald-50 border-emerald-300', title: 'পুঁজির চেয়ে বেশি আছে (লাভে আছেন)', big: tk(-loss), color: 'text-emerald-700' };

  // ===== ড্যাশবোর্ডের ছোট কার্ড =====
  if (compact) {
    return (
      <button onClick={onOpen} className={`w-full text-left rounded-[2rem] border-2 p-5 mb-6 ${headline.cls}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-black text-slate-500">💰 আমার পুঁজি ও লাভ-লস</div>
            <div className="text-sm font-bold text-slate-700 mt-1">{headline.title}</div>
            <div className={`text-3xl font-black ${headline.color}`}>{headline.big}</div>
          </div>
          <div className="text-xs text-slate-600 font-bold space-y-1 text-right">
            {loss > 0 && <div>আর আয় করতে হবে: <b>{tk(loss)}</b></div>}
            {Number(d.company_owe) > 0 && <div>কোম্পানি পাবে: <b>{tk(d.company_owe)}</b></div>}
            {Number(d.loans_total) > 0 && <div>মানুষের ধার শোধ বাকি: <b>{tk(d.loans_total)}</b></div>}
            {Number(d.booking_gap) > 0 && <div>ফ্যান বুকিং থেকে নেওয়া: <b>{tk(d.booking_gap)}</b></div>}
            {months && <div>এই গতিতে প্রায় {months.toLocaleString('bn-BD')} মাস</div>}
            {prev && <div>{fdate(prev.day)} থেকে লস {Number(prev.loss) > loss ? `${tk(Number(prev.loss) - loss)} কমেছে ✅` : Number(prev.loss) < loss ? `${tk(loss - Number(prev.loss))} বেড়েছে` : 'একই আছে'}</div>}
            {missing.length > 0 && <div className="text-amber-700">⚠ {missing.length.toLocaleString('bn-BD')}টা ঘর এখনো লেখা হয়নি</div>}
            <div className="underline">পুরো হিসাব দেখুন ➔</div>
          </div>
        </div>
      </button>
    );
  }

  const saveEntry = async (e: Entry) => {
    const v = edit[e.id]; if (!v) return;
    const amt = Number(String(v.amount).replace(/[,\s৳]/g, ''));
    if (!Number.isFinite(amt) || amt < 0) return alert('ঠিক টাকার অঙ্ক লিখুন (শুধু সংখ্যা)');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_money_entry_save', { p_id: e.id, p_label: e.label, p_side: e.side, p_amount: amt, p_note: v.note || null });
    setBusy(false);
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setEdit(x => { const y = { ...x }; delete y[e.id]; return y; }); load(); setLog(null);
  };
  const addEntry = async () => {
    if (!adding) return;
    const amt = Number(String(adding.amount).replace(/[,\s৳]/g, ''));
    if (!adding.label.trim()) return alert('ঘরের নাম লিখুন');
    if (!Number.isFinite(amt) || amt < 0) return alert('ঠিক টাকার অঙ্ক লিখুন (শুধু সংখ্যা)');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_money_entry_save', { p_id: null, p_label: adding.label, p_side: adding.side, p_amount: amt, p_note: adding.note || null });
    setBusy(false);
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setAdding(null); load(); setLog(null);
  };
  const setActive = async (e: Entry, active: boolean) => {
    if (!active && !window.confirm(`"${e.label}" হিসাব থেকে বাদ দেবেন? মোছা হবে না, নিচে "বাদ দেওয়া ঘর" অংশে থেকে যাবে।`)) return;
    const { error } = await supabase.rpc('ifza_money_entry_active', { p_id: e.id, p_active: active });
    if (error) return alert('হয়নি: ' + error.message);
    load(); setLog(null); setHidden(null);
  };
  const openLog = async () => {
    const { data, error } = await supabase.rpc('ifza_money_entry_log', { p_id: null });
    if (error) return alert(error.message);
    setLog(data || []);
    // বাদ দেওয়া ঘরগুলো: লগের শেষ অবস্থা থেকে
    const last: Record<number, any> = {};
    (data || []).forEach((h: any) => { if (!last[h.entry_id]) last[h.entry_id] = h; });
    const shownIds = new Set(entries.map(e => e.id));
    setHidden(Object.values(last).filter((h: any) => h.active === false && !shownIds.has(h.entry_id)).map((h: any) => ({ id: h.entry_id, label: h.label, side: h.side, amount: Number(h.new_amount) || 0 })));
  };

  // কমিশন মাসে মাসে বদলায়: কোম্পানি সাধারণত ১–২ মাস পরে দেয়, তাই ERP-র হিসাবে গত মাস আর এই মাসের কমিশন দেখাই
  const ymNow = bdToday().slice(0, 7);
  const ymPrev = (() => { let y = Number(ymNow.slice(0, 4)), m = Number(ymNow.slice(5, 7)) - 1; if (m < 1) { m = 12; y -= 1; } return `${y}-${String(m).padStart(2, '0')}`; })();
  const MN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  const mName = (ym: string) => MN[Number(ym.slice(5, 7)) - 1];
  const commEst = mp ? Math.round((mp.rebate[ymPrev] || 0) + (mp.rebate[ymNow] || 0)) : 0;
  const isMonthly = (e: Entry) => e.side === 'ASSET' && e.label.includes('কমিশন');
  const bdYm = (iso?: string) => (iso ? new Date(new Date(iso).getTime() + 6 * 3600 * 1000).toISOString().slice(0, 7) : '');

  const EntryRow = ({ e }: { e: Entry }) => {
    const ed = edit[e.id]; const old = daysAgo(e.updated_at);
    const monthly = isMonthly(e); const staleMonth = monthly && e.updated_at && bdYm(e.updated_at) !== ymNow;
    return (
      <div className={`flex flex-wrap items-center gap-2 py-3 border-b last:border-0 ${!e.updated_at ? 'bg-amber-50 -mx-3 px-3 rounded-xl' : ''}`}>
        <div className="flex-1 min-w-[180px]">
          <div className="font-bold text-sm">{e.label}</div>
          <div className="text-[11px] text-slate-500">
            {!e.updated_at ? <span className="text-amber-700 font-bold">⚠ এখনো লেখা হয়নি</span>
              : <>শেষ বদল {fdate(e.updated_at)}{e.updated_by ? ` · ${e.updated_by}` : ''}{staleMonth ? <span className="text-amber-700 font-bold"> · {mName(ymNow)} মাসে এখনো বদলানো হয়নি</span> : !monthly && old > 7 && <span className="text-amber-700 font-bold"> · {old.toLocaleString('bn-BD')} দিন আগের, ঠিক আছে কিনা দেখুন</span>}</>}
            {e.note && <div>{e.note}</div>}
            {monthly && <div className="text-sky-700">প্রতি মাসে বদলায়। কোম্পানি কমিশন দিলে বা নতুন মাসের কমিশন যোগ হলে নতুন অঙ্ক লিখুন, আগের অঙ্ক খাতায় থেকে যায়।{commEst > 0 && <> ERP-র হিসাবে {mName(ymPrev)} আর {mName(ymNow)} মাসের কমিশন মোট {tk(commEst)} (SQ Light ও Transtec; ক্যাবলের % আলাদা যোগ করবেন)।</>}</div>}
          </div>
        </div>
        {ed ? (
          <div className="flex flex-wrap gap-2 items-center no-print">
            <input autoFocus inputMode="numeric" value={ed.amount} onChange={x => setEdit(s => ({ ...s, [e.id]: { ...ed, amount: x.target.value } }))} className="border-2 border-slate-800 rounded-xl p-2 w-36 font-black text-right" placeholder="টাকা" />
            <input value={ed.note} onChange={x => setEdit(s => ({ ...s, [e.id]: { ...ed, note: x.target.value } }))} className="border rounded-xl p-2 w-44 text-sm" placeholder="নোট (ঐচ্ছিক)" />
            <button disabled={busy} onClick={() => saveEntry(e)} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black text-sm">সেভ</button>
            <button onClick={() => setEdit(s => { const y = { ...s }; delete y[e.id]; return y; })} className="border px-3 py-2 rounded-xl text-sm">না</button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <b className="text-lg">{tk(e.amount)}</b>
            <button onClick={() => setEdit(s => ({ ...s, [e.id]: { amount: e.amount ? String(e.amount) : '', note: e.note || '' } }))} className="no-print bg-slate-900 text-white px-3 py-2 rounded-xl text-xs font-black">✏️ লিখুন</button>
            {monthly && commEst > 0 && <button onClick={() => setEdit(s => ({ ...s, [e.id]: { amount: String(commEst), note: `ERP-র হিসাবে ${mName(ymPrev)}+${mName(ymNow)} মাসের কমিশন` } }))} className="no-print border border-sky-400 text-sky-700 px-2 py-2 rounded-xl text-[11px] font-bold">ERP-র অঙ্ক বসান</button>}
            <button onClick={() => setActive(e, false)} className="no-print border px-2 py-2 rounded-xl text-[11px] text-slate-500">বাদ দিন</button>
          </div>
        )}
      </div>
    );
  };

  const Line = ({ label, v, sub, minus }: { label: string; v: number; sub?: string; minus?: boolean }) => (
    <div className="flex justify-between gap-3 py-2 border-b last:border-0">
      <div><div className="text-sm font-bold">{label}</div>{sub && <div className="text-[11px] text-slate-500">{sub}</div>}</div>
      <b className={minus ? 'text-rose-600' : ''}>{minus ? '− ' : ''}{tk(v)}</b>
    </div>
  );

  const stock = (d.stock || []) as any[]; const dues = (d.dues || []) as any[]; const bk = d.booking || {};
  const assetEntries = entries.filter(e => e.side === 'ASSET');
  const debtEntries = entries.filter(e => e.side === 'DEBT');
  const capEntries = entries.filter(e => e.side === 'CAPITAL');
  const totalAssets = Number(d.stock_total) + (Number(d.replace_total) || 0) + Number(d.dues_total) + Number(d.other_assets) + (Number(d.company_due_me) || 0) + (Number(d.cash_total) || 0);
  const totalDebts = Number(d.shop_advance) + Number(d.booking_liability) + Number(d.debts) + (Number(d.loans_total) || 0) + (Number(d.company_owe) || 0) + (Number(d.booking_gap) || 0);

  return (
    <div className="print-report bg-white p-4 md:p-8 rounded-[2.5rem] shadow-xl border text-slate-900 pb-32">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h2 className="text-2xl font-black">💰 আমার পুঁজি ও লাভ-লস</h2>
        <span className="text-xs text-slate-500">{fdate(d.day)} পর্যন্ত, প্রতিবার খুললে নতুন করে হিসাব হয়</span>
        <button onClick={() => window.print()} className="ml-auto border px-5 py-3 rounded-xl font-bold no-print">🖨 প্রিন্ট</button>
      </div>

      {/* ১. মূল ফল: পাতার একদম উপরে */}
      <div className={`rounded-[2rem] border-2 p-5 mb-4 ${headline.cls}`}>
        <div className="text-xs font-black text-slate-500 mb-1">📌 হিসাবের ফল</div>
        <div className="text-sm font-bold text-slate-600">{headline.title}</div>
        <div className={`text-4xl font-black ${headline.color}`}>{headline.big}</div>
        {loss > 0 && <div className="text-base font-black text-slate-800 mt-1">লস পূরণে আর আয় করতে হবে: {tk(loss)}</div>}
        <div className="text-xs text-slate-600 mt-2">আমার আছে / পাব {tk(totalAssets)} − আমাকে দিতে হবে {tk(totalDebts)} = ব্যবসায় এখন আছে {tk(net)}</div>
        {!capMissing && <div className="text-xs text-slate-600">আমার নিজের পুঁজি {tk(capital)} − ব্যবসায় এখন আছে {tk(net)} = {loss > 0 ? 'লস' : 'লাভ'} {tk(Math.abs(loss))}</div>}
        {capMissing && <div className="text-xs text-amber-700 font-bold mt-1">"আমার নিজের পুঁজি" ঘরে ব্যবসায় নিজের যত টাকা দিয়েছেন লিখলে লস সেই পরিমাণ বাড়বে। হাতের নগদ আর ব্যাংকের টাকা লিখলে লস কমবে।</div>}
        {onRecovery && loss > 0 && <button onClick={onRecovery} className="no-print mt-3 bg-slate-900 text-white px-4 py-2 rounded-xl text-sm font-black">🩺 লস কোথা থেকে আর ফেরত আনার উপায় দেখুন ➔</button>}
      </div>

      {/* দ্রুত যাওয়ার বোতাম: ফোনে নিচের অংশ খুঁজতে না হয় */}
      <div className="no-print grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        {[
          ['money-cash', '💵 হাতের নগদ খাতা'],
          ['money-company', '🏭 কোম্পানিকে টাকা দিলাম / ক্রেডিট'],
          ['money-loans', '🤝 মানুষের ধার'],
          ['money-capital', '🏦 নিজের পুঁজি'],
        ].map(([id, label]) => (
          <button key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="rounded-2xl border-2 border-slate-300 bg-white px-3 py-3 text-sm font-black text-left">{label} ➔</button>
        ))}
      </div>

      {/* ২. কত আয় করতে হবে (রিমেনিং) */}
      {loss > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
          <div className="rounded-2xl border-2 border-slate-800 p-4">
            <div className="text-xs font-bold text-slate-500">লস পূরণে আর আয় করতে হবে</div>
            <div className="text-2xl font-black">{tk(loss)}</div>
            <div className="text-[11px] text-slate-500">খরচ বাদ দিয়ে আসল লাভ ({lakh(loss)})</div>
          </div>
          <div className="rounded-2xl border p-4">
            <div className="text-xs font-bold text-slate-500">গড় মাসিক আসল লাভ</div>
            <div className="text-2xl font-black">{mp ? tk(mp.avg) : '…'}</div>
            <div className="text-[11px] text-slate-500">{mp ? `গত ${mp.months.toLocaleString('bn-BD')} মাসের গড়, লাভ-লোকসান পাতা থেকে` : ''}{months ? ` · এই গতিতে প্রায় ${months.toLocaleString('bn-BD')} মাস লাগবে` : mp && mp.avg <= 0 ? ' · এখন গড়ে লাভ হচ্ছে না' : ''}</div>
          </div>
          <div className="rounded-2xl border p-4">
            <div className="text-xs font-bold text-slate-500">লস কমছে নাকি বাড়ছে</div>
            {prev ? <>
              <div className={`text-2xl font-black ${Number(prev.loss) >= loss ? 'text-emerald-700' : 'text-rose-600'}`}>{Number(prev.loss) > loss ? `${tk(Number(prev.loss) - loss)} কমেছে` : Number(prev.loss) < loss ? `${tk(loss - Number(prev.loss))} বেড়েছে` : 'একই আছে'}</div>
              <div className="text-[11px] text-slate-500">{fdate(prev.day)}-এর তুলনায়{first && first.day !== prev.day ? ` · ${fdate(first.day)} থেকে মোট ${Number(first.loss) >= loss ? 'কমেছে' : 'বেড়েছে'} ${tk(Math.abs(Number(first.loss) - loss))}` : ''}</div>
            </> : <div className="text-sm text-slate-500 mt-1">কাল থেকে দেখাবে। প্রতিদিনের হিসাব জমা থাকছে।</div>}
          </div>
        </div>
      )}

      {missing.length > 0 && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 mb-4 text-sm">
          <b>⚠ {missing.length.toLocaleString('bn-BD')}টা ঘর এখনো লেখা হয়নি:</b> {missing.map(m => m.label).join(', ')}। এগুলো না লিখলে হিসাব পুরো ঠিক হবে না। কোম্পানির দেনা আর হাতের টাকা বদলালে এখানে নতুন অঙ্ক লিখে দেবেন।
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* ৩. আমার আছে / পাব */}
        <div id="money-have" className="rounded-2xl border p-4 scroll-mt-24">
          <h3 className="font-black text-emerald-700 mb-2">➕ আমার আছে / আমি পাব</h3>
          <Line label="গুদামের মাল (কেনা দামে)" v={Number(d.stock_total)} sub={stock.map(s => `${s.company} ${lakh(s.value)}`).join(' · ')} />
          <Line label="রিপ্লেসের মাল (কেনা দামে, কোম্পানি ভালো মাল ফেরত দেবে)" v={Number(d.replace_total) || 0} sub={((d.replace || []) as any[]).map((r: any) => `${r.company}: হাতে ${Number(r.hand_pcs).toLocaleString('bn-BD')} পিস ${lakh(r.hand_value)}, কোম্পানির কাছে ${Number(r.co_pcs).toLocaleString('bn-BD')} পিস ${lakh(r.co_value)}`).join(' · ') || 'স্টক মিলানো পাতায় "রিপ্লেস হাতে" আর "কোম্পানির কাছে পাওনা" বসালে এখানে দেখাবে'} />
          <Line label="দোকানের বাকি (দোকান আমাকে দেবে)" v={Number(d.dues_total)} sub={dues.map(x => `${x.company} ${lakh(x.due)} (${Number(x.shops).toLocaleString('bn-BD')} দোকান)`).join(' · ')} />
          {Number(d.old_dues) > 0 && <div className="text-[11px] text-amber-700 font-bold -mt-1 mb-1">এর মধ্যে {tk(d.old_dues)} এমন দোকানের, যারা ৬ মাসের বেশি এক টাকাও দেয়নি। এগুলো ওঠা কঠিন হতে পারে।</div>}
          {Line({ label: 'হাতের নগদ (নগদ খাতা থেকে)', v: Number(d.cash_total) || 0, sub: 'কালেকশন নিজে যোগ, কোম্পানিকে নগদে দেওয়া আর খরচ নিজে বিয়োগ হয়। নিচে "💵 হাতের নগদ" খাতায় বিস্তারিত।' })}
          {Number(d.company_due_me) > 0 && Line({ label: 'কোম্পানি আমাকে দেবে (বেশি টাকা দেওয়া আছে)', v: Number(d.company_due_me) })}
          {assetEntries.map(e => <React.Fragment key={e.id}>{EntryRow({ e })}</React.Fragment>)}
          <div className="flex justify-between pt-3 font-black"><span>মোট</span><span>{tk(totalAssets)}</span></div>
        </div>

        {/* ৪. আমাকে দিতে হবে */}
        <div className="rounded-2xl border p-4">
          <h3 className="font-black text-rose-600 mb-2">➖ আমাকে দিতে হবে</h3>
          {debtEntries.map(e => <React.Fragment key={e.id}>{EntryRow({ e })}</React.Fragment>)}
          {d.booking_excluded ? null : (
            <Line label="বুকিংয়ের অগ্রিম (দোকানকে ফ্যান দিতে হবে)" v={Number(d.booking_liability)} sub={`${Number(bk.shops || 0).toLocaleString('bn-BD')} দোকান ${tk(bk.paid || 0)} দিয়েছে, ফ্যান দেওয়া হয়েছে ${Number(bk.given_pcs || 0).toLocaleString('bn-BD')} পিস (${tk(bk.given_value || 0)})।`} />
          )}
          {Line({ label: 'কোম্পানি পাবে', v: Number(d.company_owe) || 0, sub: (d.company || []).length ? (d.company || []).map((x: any) => `${x.company} ${Number(x.balance) >= 0 ? tk(x.balance) : 'আমাকে দেবে ' + tk(-x.balance)}`).join(' · ') : 'নিচের "কোম্পানির খাতা"-য় লিখুন' })}
          {Line({ label: 'মানুষের কাছ থেকে নেওয়া ধার', v: Number(d.loans_total) || 0, sub: Number(d.loans_count) > 0 ? `${Number(d.loans_count).toLocaleString('bn-BD')} জনের কাছে শোধ বাকি, নিচের তালিকায় নাম ধরে` : 'নিচের "ধার" তালিকায় লিখুন' })}
          <BookingGap d={d} onChange={load} />
          {Number(d.shop_advance) > 0 && <Line label="দোকানের জমা অগ্রিম (বাকির চেয়ে বেশি দিয়েছে)" v={Number(d.shop_advance)} sub={dues.filter(x => Number(x.advance) > 0).map(x => `${x.company} ${tk(x.advance)}`).join(' · ')} />}
          <div className="flex justify-between pt-3 font-black"><span>মোট</span><span>{tk(totalDebts)}</span></div>
        </div>
      </div>

      <CashBook onChange={load} />
      <CompanyBook onChange={load} />
      <LoansPanel onChange={load} />

      {/* ৫. নিজের পুঁজি */}
      <div id="money-capital" className="rounded-2xl border-2 border-slate-800 p-4 mt-4 scroll-mt-24">
        <h3 className="font-black mb-2">🏦 আমার নিজের পুঁজি</h3>
        {capEntries.map(e => <React.Fragment key={e.id}>{EntryRow({ e })}</React.Fragment>)}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm mt-3">
          <div className="rounded-xl bg-slate-50 p-3">আমার আছে / পাব<br /><b>{tk(totalAssets)}</b></div>
          <div className="rounded-xl bg-slate-50 p-3">− আমাকে দিতে হবে<br /><b>{tk(totalDebts)}</b></div>
          <div className="rounded-xl bg-slate-50 p-3">= ব্যবসায় এখন আসলে আছে<br /><b className={net < 0 ? 'text-rose-600' : ''}>{tk(net)}</b></div>
        </div>
      </div>

      {/* ৬. নতুন ঘর */}
      <div className="mt-4 no-print">
        {adding ? (
          <div className="rounded-2xl border-2 border-dashed p-4 flex flex-wrap gap-2 items-center">
            <input value={adding.label} onChange={x => setAdding({ ...adding, label: x.target.value })} className="border rounded-xl p-2 flex-1 min-w-[180px]" placeholder="ঘরের নাম, যেমন: অমুকের কাছে ধার" />
            <select value={adding.side} onChange={x => setAdding({ ...adding, side: x.target.value })} className="border rounded-xl p-2 font-bold">
              <option value="ASSET">{SIDE_NAME.ASSET}</option><option value="DEBT">{SIDE_NAME.DEBT}</option><option value="CAPITAL">{SIDE_NAME.CAPITAL}</option>
            </select>
            <input inputMode="numeric" value={adding.amount} onChange={x => setAdding({ ...adding, amount: x.target.value })} className="border-2 border-slate-800 rounded-xl p-2 w-36 font-black text-right" placeholder="টাকা" />
            <input value={adding.note} onChange={x => setAdding({ ...adding, note: x.target.value })} className="border rounded-xl p-2 w-44 text-sm" placeholder="নোট (ঐচ্ছিক)" />
            <button disabled={busy} onClick={addEntry} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black">সেভ</button>
            <button onClick={() => setAdding(null)} className="border px-3 py-2 rounded-xl">না</button>
          </div>
        ) : (
          <button onClick={() => setAdding({ label: '', side: 'DEBT', amount: '', note: '' })} className="border-2 border-dashed px-5 py-3 rounded-2xl font-bold">+ নতুন ঘর যোগ করুন</button>
        )}
      </div>

      {/* ৭. প্রতিদিনের লস / বদলের খাতা */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-6">
        <div className="rounded-2xl border p-4">
          <h3 className="font-black mb-2">📅 প্রতিদিনের হিসাব</h3>
          {hist.length === 0 ? <p className="text-sm text-slate-500">পুঁজির ঘর লেখার পর থেকে প্রতিদিনের লস এখানে জমা হবে।</p> : (
            <table className="w-full text-sm"><thead><tr className="text-left text-slate-500"><th className="py-1">তারিখ</th><th className="text-right">ব্যবসায় আছে</th><th className="text-right">লস / লাভ</th></tr></thead>
              <tbody>{hist.slice(0, 30).map((h: any) => (
                <tr key={h.day} className="border-t"><td className="py-1">{fdate(h.day)}</td><td className="text-right">{tk(h.net_worth)}</td>
                  <td className={`text-right font-bold ${Number(h.loss) > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{Number(h.loss) > 0 ? 'লস ' : 'লাভ '}{tk(Math.abs(Number(h.loss)))}</td></tr>))}</tbody></table>
          )}
        </div>
        <div className="rounded-2xl border p-4 no-print">
          <h3 className="font-black mb-2">📜 কে কবে কোন ঘর বদলেছে</h3>
          {log === null ? <button onClick={openLog} className="border px-4 py-2 rounded-xl font-bold text-sm">খাতা দেখুন</button> : log.length === 0 ? <p className="text-sm text-slate-500">এখনো কিছু বদলানো হয়নি।</p> : (
            <div className="max-h-80 overflow-auto text-xs space-y-1">{log.map((h: any, i: number) => (
              <div key={i} className="border-b py-1"><b>{h.label}</b>: {h.old_amount == null ? 'নতুন ' : `${tk(h.old_amount)} → `}{tk(h.new_amount)}{h.note ? ` (${h.note})` : ''}<div className="text-slate-500">{new Date(h.changed_at).toLocaleString('bn-BD')}{h.changed_by ? ` · ${h.changed_by}` : ''}</div></div>))}</div>
          )}
          {hidden && hidden.length > 0 && <div className="mt-3"><div className="font-bold text-sm">বাদ দেওয়া ঘর</div>{hidden.map(h => (
            <div key={h.id} className="flex justify-between items-center text-sm py-1"><span className="line-through text-slate-500">{h.label} {tk(h.amount)}</span><button onClick={() => setActive(h, true)} className="border px-2 py-1 rounded-lg text-xs">আবার হিসাবে ধরুন</button></div>))}</div>}
        </div>
      </div>

      <div className="text-[11px] text-slate-500 mt-6 space-y-1">
        <div>• মাল: গুদামের স্টক × কেনা দাম। পণ্যে DP লেখা থাকলে DP, না থাকলে ERP-র কেনা দামের নিয়ম (লাইট TP-র ৭.৪% কম, ট্রান্সটেক TP-র ৭% কম, ক্যাবল MRP-র ১৩.৬% কম)। বিক্রির দামে ধরলে পুঁজি বেশি দেখাত, তাই কেনা দাম।</div>
        <div>• দোকানের বাকি: সব মেমো − সব জমা (বুকিং বাদ)। কোনো দোকান বাকির চেয়ে বেশি দিলে সেটা "দোকানের জমা অগ্রিম" হিসেবে দেনায় ধরা।</div>
                <div>• মানুষের ধার: নেওয়া টাকা − শোধ করা টাকা। ভুল লেনদেন "বাতিল" করলে হিসাবে ধরা হয় না, কিন্তু দাগ কাটা থাকে।</div>
        <div>• কোম্পানি পাবে: কোম্পানির খাতার শুরুর বাকি + সব ক্রেডিট − টাকা দেওয়া − কমিশন কাটা − মাল ফেরত। কোনো মাসের হিসাব বদলায় না, শুধু নতুন লেনদেন যোগ হয়।</div>
        <div>• কোম্পানির খাতা, হাতের নগদ, ব্যাংক আর নিজের পুঁজি ERP জানে না, তাই আপনি লেখেন। প্রতিটা বদল তারিখসহ খাতায় থাকে।</div>
        <div>• গড় মাসিক লাভ "মাসের লাভ-ক্ষতি" পাতার একই নিয়মে, খরচ বাদ দিয়ে। কোম্পানির পাওনা কমিশনও ধরা।</div>
      </div>
    </div>
  );
};

export default MoneySummary;
