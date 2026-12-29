import React, { useEffect, useState } from 'react';
import { supabase, bdToday } from '../lib/supabase';

// 🎁 দোকানের বাড়তি লাভ আর গিফটের হিসাব
// বাড়তি লাভ = মেমোর দর − ETP (SQ Light, Transtec)। একই দোকানে কোনো মাল ETP-র নিচে দিলে সেটা বাদ যায়।
// গিফট = খরচের খাতার GIFT (কালেকশন পাতা, জমার সাথে গিফট, মেমোর গোপন গিফট, আর এখান থেকে দেওয়া গিফট)।
// বাকি = বাড়তি লাভ − অনুমোদিত গিফট। মাইনাস হলে গিফট বাড়তি লাভের চেয়ে বেশি গেছে, মানে ওটা আপনার লস।
// সব অঙ্ক ডাটাবেসের ifza_extra_gift / ifza_extra_gift_shops থেকে; কোনো পুরনো হিসাব বদলায় না।

const tk = (n: any) => (Number(n) < 0 ? '−৳' : '৳') + Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-IN');
const bnDate = (d: string) => new Date(d).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short', year: 'numeric' });

async function addGift(opts: { customerId: string; company: string; amount: number; note: string; userName: string; isAdmin: boolean }) {
  const now = new Date().toISOString();
  const { error } = await supabase.from('ifza_expenses').insert([{
    kind: 'GIFT', amount: opts.amount, customer_id: opts.customerId, company: opts.company,
    note: opts.note.trim() || 'বাড়তি লাভের ঘর থেকে গিফট', submitted_by: opts.userName, exp_date: bdToday(),
    status: opts.isAdmin ? 'APPROVED' : 'PENDING', approved_by: opts.isAdmin ? opts.userName : null, approved_at: opts.isAdmin ? now : null,
  }]);
  if (error) throw error;
}

/** দোকানের লেজারের ভেতরে: এই দোকানের এই কোম্পানির বাড়তি লাভ, গিফট আর বাকি */
export const ExtraGiftBox: React.FC<{ customerId: string; company: string; role: string; userName: string }> = ({ customerId, company, role, userName }) => {
  const isAdmin = String(role).toUpperCase() === 'ADMIN';
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  const [showGift, setShowGift] = useState(false);
  const [amt, setAmt] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setErr('');
    const { data, error } = await supabase.rpc('ifza_extra_gift', { p_customer: customerId, p_company: company });
    if (error) { setErr(error.message); setD(null); return; }
    setD(data);
  };
  useEffect(() => { setD(null); load(); }, [customerId, company]);

  const save = async () => {
    const n = Number(amt);
    if (!(n > 0)) return alert('গিফটের টাকা লিখুন');
    if (d && n > Math.max(0, Number(d.balance)) && !confirm(`এই দোকানের বাড়তি লাভের বাকি ${tk(d.balance)}। ${tk(n)} গিফট দিলে ${tk(Number(d.balance) - n)} হবে, মানে বাড়তির চেয়ে বেশি যাবে। তবু লিখবেন?`)) return;
    setSaving(true);
    try {
      await addGift({ customerId, company, amount: n, note, userName, isAdmin });
      setAmt(''); setNote(''); setShowGift(false);
      alert(isAdmin ? 'গিফট লেখা হয়েছে, বাকি থেকে বাদ গেছে ✅' : 'গিফট জমা হয়েছে। অ্যাডমিন অনুমোদন দিলে বাকি থেকে বাদ যাবে ✅');
      load();
    } catch (e: any) { alert('সেভ হয়নি: ' + e.message); }
    setSaving(false);
  };

  if (err) return null;   // অনুমতি না থাকলে (যেমন অন্য কোম্পানি) ঘরটা দেখায় না
  if (!d) return <div className="mb-8 p-5 rounded-[2rem] border border-pink-100 bg-pink-50/40 text-center text-xs text-slate-400" data-html2canvas-ignore="true">🎁 বাড়তি লাভ আর গিফটের হিসাব লোড হচ্ছে…</div>;

  const bal = Number(d.balance);
  return (
    <div className="mb-8 p-5 md:p-6 rounded-[2rem] border-2 border-pink-200 bg-pink-50/50 no-print" data-html2canvas-ignore="true">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <div>
          <p className="font-black text-pink-700">🎁 বাড়তি লাভ ও গিফটের হিসাব</p>
          <p className="text-[11px] text-slate-500 mt-0.5">{bnDate(d.start)} থেকে · শুধু অফিসের জন্য, দোকানের স্টেটমেন্টে ছাপা হয় না</p>
        </div>
        <button onClick={() => setShowGift(v => !v)} className="px-4 py-2 rounded-xl bg-pink-600 text-white text-xs font-black">🎁 গিফট দিলাম</button>
      </div>

      {!d.etp_company && <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-xl p-2 mb-3">এই কোম্পানির মালে ETP নেই, তাই বাড়তি লাভ গোনা হয় না। এখানে শুধু গিফট দেখায়, গিফটের পুরো টাকাই আপনার খরচ।</p>}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-3 rounded-2xl bg-white border"><p className="text-[10px] font-bold text-slate-500">বাড়তি লাভ জমা</p><p className="text-lg font-black text-emerald-700">{tk(d.extra)}</p></div>
        <div className="p-3 rounded-2xl bg-white border"><p className="text-[10px] font-bold text-slate-500">গিফট দেওয়া হয়েছে</p><p className="text-lg font-black text-pink-600">{tk(d.gift)}</p></div>
        <div className={`p-3 rounded-2xl border ${bal < 0 ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'}`}><p className="text-[10px] font-bold opacity-80">{bal < 0 ? 'গিফট বেশি গেছে (লস)' : 'বাকি আছে'}</p><p className="text-lg font-black">{tk(bal)}</p></div>
        <div className="p-3 rounded-2xl bg-white border"><p className="text-[10px] font-bold text-slate-500">অনুমোদনের অপেক্ষায় গিফট</p><p className="text-lg font-black text-amber-600">{tk(d.pending)}</p></div>
      </div>
      {d.etp_company && Number(d.below) > 0 && <p className="text-[11px] text-slate-500 mt-2">ETP-র উপরে পাওয়া {tk(d.above)}, আর এই দোকানেই ETP-র নিচে দেওয়া {tk(d.below)} বাদ দিয়ে বাড়তি লাভ {tk(d.extra)}।</p>}

      {showGift && (
        <div className="mt-4 p-4 rounded-2xl bg-white border-2 border-pink-200 space-y-2">
          <p className="text-xs font-black text-slate-700">এই দোকানকে কত টাকার গিফট দেওয়া হলো?</p>
          <input type="number" inputMode="numeric" className="w-full p-3 rounded-xl border text-sm" placeholder="টাকা" value={amt} onChange={e => setAmt(e.target.value)} />
          <input className="w-full p-3 rounded-xl border text-sm" placeholder="কী গিফট (যেমন ফ্যান, ঘড়ি) — ইচ্ছা হলে" value={note} onChange={e => setNote(e.target.value)} />
          <p className="text-[11px] text-slate-500">এটা শুধু গিফটের খরচ লেখে, দোকানের বাকি কমায় না। দোকানের জমা থেকে গিফট কাটলে কালেকশন পাতার “গিফট” ঘরে লিখুন, সেটাও এখানে নিজে থেকে আসবে।{!isAdmin && ' আপনার লেখা গিফট অ্যাডমিন অনুমোদন দিলে বাকি থেকে বাদ যাবে।'}</p>
          <button disabled={saving} onClick={save} className="w-full py-3 rounded-xl bg-pink-600 text-white font-black text-sm disabled:opacity-50">{saving ? 'সেভ হচ্ছে…' : '✅ গিফট লিখুন'}</button>
        </div>
      )}

      <button onClick={() => setOpen(v => !v)} className="mt-3 text-[11px] font-black text-indigo-600">{open ? 'বিস্তারিত বন্ধ ▲' : `বিস্তারিত দেখুন (${d.memos.length}টা মেমো, ${d.gifts.length}টা গিফট) ▼`}</button>
      {open && (
        <div className="mt-3 grid md:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-[11px] font-black text-slate-500 mb-1">কোন মেমোতে কত বাড়তি</p>
            {d.memos.length === 0 ? <p className="text-xs text-slate-400">কোনো মেমো নেই</p> :
              <table className="w-full"><tbody>{d.memos.map((m: any) => (
                <tr key={m.tx_id} className="border-t"><td className="py-1 text-xs">{bnDate(m.at)} <span className="text-slate-400">#{String(m.tx_id).slice(-6).toUpperCase()}</span></td>
                  <td className="py-1 text-right text-xs text-emerald-700">{Number(m.above) ? '+' + tk(m.above) : ''}</td>
                  <td className="py-1 text-right text-xs text-rose-600">{Number(m.below) ? '−' + tk(m.below).replace('−', '') : ''}</td></tr>))}</tbody></table>}
          </div>
          <div>
            <p className="text-[11px] font-black text-slate-500 mb-1">গিফট</p>
            {d.gifts.length === 0 ? <p className="text-xs text-slate-400">কোনো গিফট নেই</p> :
              <table className="w-full"><tbody>{d.gifts.map((g: any) => (
                <tr key={g.id} className="border-t"><td className="py-1 text-xs">{bnDate(g.date)} · {g.by || '—'}{g.note ? <span className="text-slate-400"> · {g.note}</span> : null}
                  {g.status === 'PENDING' && <span className="ml-1 text-[10px] font-black text-amber-600">(অপেক্ষায়)</span>}</td>
                  <td className="py-1 text-right text-xs font-bold text-pink-600">{tk(g.amount)}</td></tr>))}</tbody></table>}
          </div>
        </div>
      )}
    </div>
  );
};

const COS = ['SQ Light', 'Transtec', 'SQ Cables'];

/** অ্যাডমিনের পাতা: সব দোকানের বাড়তি লাভ, গিফট আর বাকি */
export const ExtraGiftPage: React.FC = () => {
  const [co, setCo] = useState('SQ Light');
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  const [start, setStart] = useState('');
  const [startIn, setStartIn] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => { supabase.rpc('ifza_extra_start').then(({ data }) => { if (data) { setStart(String(data)); setStartIn(String(data)); } }); }, []);
  const load = async () => {
    setRows(null); setErr('');
    const { data, error } = await supabase.rpc('ifza_extra_gift_shops', { p_company: co });
    if (error) { setErr(error.message); setRows([]); return; }
    setRows(data || []);
  };
  useEffect(() => { load(); }, [co, start]);

  const saveStart = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startIn)) return alert('তারিখ বেছে নিন');
    const { error } = await supabase.rpc('ifza_set_setting', { p_key: 'extra_start', p_value: startIn });
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setStart(startIn); alert('হিসাব শুরুর তারিখ বদলানো হয়েছে ✅');
  };

  const list = (rows || []).filter(r => !q || String(r.name || '').toLowerCase().includes(q.toLowerCase()));
  const sum = (k: string) => list.reduce((s, r) => s + Number(r[k] || 0), 0);
  const lossShops = list.filter(r => Number(r.balance) < 0 && Number(r.gift) > 0).length;

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto">
      <h2 className="text-2xl font-black">🎁 বাড়তি লাভ ও গিফট</h2>
      <p className="text-xs text-slate-500 mt-1 mb-4">বাড়তি লাভ = মেমোর দর − ETP। একই দোকানে ETP-র নিচে দেওয়া টাকা বাদ যায়। গিফট আসে কালেকশন পাতা, জমার সাথে গিফট, মেমোর গোপন গিফট আর দোকানের লেজার থেকে। বাকি মাইনাস মানে ওই দোকানে বাড়তির চেয়ে বেশি গিফট গেছে।</p>

      <div className="flex flex-wrap gap-2 mb-4">
        {COS.map(c => <button key={c} onClick={() => setCo(c)} className={`px-4 py-2 rounded-xl text-sm font-black ${co === c ? 'bg-slate-900 text-white' : 'bg-white border'}`}>{c}</button>)}
      </div>

      <div className="flex flex-wrap items-end gap-2 mb-5 p-3 rounded-2xl bg-slate-50 border">
        <label className="text-xs font-bold text-slate-600">হিসাব শুরুর তারিখ<br />
          <input type="date" className="mt-1 p-2 rounded-xl border text-sm" value={startIn} onChange={e => setStartIn(e.target.value)} /></label>
        <button onClick={saveStart} className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black">সেভ</button>
        <p className="text-[11px] text-slate-500 basis-full">এই তারিখ থেকে বাড়তি লাভ আর গিফট গোনা হয়। ERP-তে গিফট লেখা শুরু হয়েছে ১ ডিসেম্বর ২০২৬ থেকে, তাই তার আগের তারিখ দিলে বাড়তি লাভ বেশি দেখাবে কিন্তু পুরনো গিফট ধরা পড়বে না।</p>
      </div>

      {co === 'SQ Cables' && <p className="text-[12px] text-amber-700 bg-amber-50 border border-amber-100 rounded-xl p-3 mb-4">ক্যাবলের মালে ETP নেই, তাই এখানে বাড়তি লাভ গোনা হয় না। শুধু কোন দোকানে কত গিফট গেছে তা দেখায়।</p>}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-100"><p className="text-[11px] font-bold text-emerald-700">মোট বাড়তি লাভ</p><p className="text-xl font-black text-emerald-700">{tk(sum('extra'))}</p></div>
        <div className="p-4 rounded-2xl bg-pink-50 border border-pink-100"><p className="text-[11px] font-bold text-pink-600">মোট গিফট</p><p className="text-xl font-black text-pink-600">{tk(sum('gift'))}</p></div>
        <div className={`p-4 rounded-2xl ${sum('balance') < 0 ? 'bg-rose-600' : 'bg-emerald-600'} text-white`}><p className="text-[11px] font-bold opacity-80">মোট বাকি</p><p className="text-xl font-black">{tk(sum('balance'))}</p></div>
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-100"><p className="text-[11px] font-bold text-rose-600">বাড়তির চেয়ে বেশি গিফট</p><p className="text-xl font-black text-rose-600">{lossShops}টা দোকান</p></div>
      </div>

      <input className="w-full p-3 rounded-xl border text-sm mb-3" placeholder="দোকানের নাম খুঁজুন" value={q} onChange={e => setQ(e.target.value)} />
      {err && <p className="text-rose-600 text-sm mb-3">{err}</p>}
      <div className="overflow-x-auto rounded-2xl border bg-white">
        <table className="w-full text-sm min-w-[560px]">
          <thead className="bg-slate-50 text-[11px] text-slate-500"><tr>
            <th className="p-3 text-left">দোকান</th><th className="p-3 text-right">বাড়তি লাভ</th><th className="p-3 text-right">গিফট</th><th className="p-3 text-right">বাকি</th><th className="p-3 text-right">অপেক্ষায়</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={5} className="p-6 text-center text-slate-400">লোড হচ্ছে…</td></tr> :
              list.length === 0 ? <tr><td colSpan={5} className="p-6 text-center text-slate-400">এই সময়ে কোনো হিসাব নেই</td></tr> :
              list.map(r => (
                <tr key={r.customer_id} className="border-t">
                  <td className="p-3"><b>{r.name}</b>{r.address ? <span className="text-[11px] text-slate-400"> · {r.address}</span> : null}</td>
                  <td className={`p-3 text-right ${Number(r.extra) < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{tk(r.extra)}</td>
                  <td className="p-3 text-right text-pink-600">{Number(r.gift) ? tk(r.gift) : ''}</td>
                  <td className={`p-3 text-right font-black ${Number(r.balance) < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{tk(r.balance)}</td>
                  <td className="p-3 text-right text-amber-600">{Number(r.pending) ? tk(r.pending) : ''}</td>
                </tr>))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-slate-500 mt-3">বাকি মাইনাস দোকানগুলো ওপরে থাকে। কোনো দোকানে গিফট লিখতে “👥 কাস্টমার ডাটা” থেকে সেই দোকানের লেজার খুলুন।</p>
    </div>
  );
};
