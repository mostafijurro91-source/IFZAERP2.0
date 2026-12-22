import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

// 📋 গুদাম গণনা: ছাপানো কাগজের নম্বর (L-১২, C-৩, T-৪০) মিলিয়ে গোনা সংখ্যা বসানো।
// অ্যাডমিন ও ডেলিভারি ম্যান সংখ্যা বসাতে পারেন; স্টকে বসানো শুধু অ্যাডমিন। কিছু মোছে না।
const COS = [
  { co: 'SQ Light', px: 'L', bn: 'এসকিউ লাইট' },
  { co: 'SQ Cables', px: 'C', bn: 'এসকিউ ক্যাবলস' },
  { co: 'Transtec', px: 'T', bn: 'ট্রান্সটেক' },
];
const CAT: Record<string, string> = { Light: 'লাইট', Switch: 'সুইচ', Cable: 'ক্যাবল', Fan: 'ফ্যান', Super: 'সুপার তার', Accessories: 'এক্সেসরিজ', Holder: 'হোল্ডার', Bat: 'ব্যাট' };
const bn = (v: any) => String(v ?? '').replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]);
const toEn = (s: string) => s.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
const numOrNull = (s: string) => { const t = toEn(String(s ?? '')).trim(); if (t === '') return null; const n = Math.round(Number(t)); return Number.isFinite(n) ? n : NaN; };
const dhakaLocal = (iso: string) => { const d = new Date(new Date(iso).getTime() + 6 * 3600000); return d.toISOString().slice(0, 16); };
const fromDhakaLocal = (v: string) => new Date(v + ':00+06:00').toISOString();
const fmtTime = (iso: string) => new Date(iso).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

type Line = { id: number; product_id: string | null; item_name: string | null; company: string; category: string | null; serial: number; good_qty: number | null; damaged_qty: number | null; note: string | null; counted_by: string | null; stock_at_cutoff: number | null; delta: number | null; zeroed?: boolean; rp_before?: number | null; rp_after?: number | null };
type Edit = { g: string; d: string; n: string };

const StockCount: React.FC<{ user: { name: string; role: string } }> = ({ user }) => {
  const isAdmin = user.role === 'ADMIN';
  const [count, setCount] = useState<any>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [co, setCo] = useState(COS[0].co);
  const [q, setQ] = useState('');
  const [view, setView] = useState<'all' | 'left' | 'done'>('all');
  const [edit, setEdit] = useState<Record<number, Edit>>({});
  const [state, setState] = useState<Record<number, 'saving' | 'ok' | 'err'>>({});
  const [noteOpen, setNoteOpen] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [extra, setExtra] = useState<Edit & { name: string }>({ name: '', g: '', d: '', n: '' });
  const [preview, setPreview] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [cut, setCut] = useState('');
  const [zero, setZero] = useState(true);

  const pendKey = (id: number) => `ifza_count_pending_${id}`;

  const load = async () => {
    setLoading(true);
    const { data: cs, error } = await supabase.from('ifza_stock_counts').select('*').order('id', { ascending: false }).limit(1);
    if (error) { alert('গণনার তথ্য পাওয়া যায়নি: ' + error.message); setLoading(false); return; }
    const c = cs?.[0] || null; setCount(c);
    if (!c) { setLoading(false); return; }
    setCut(dhakaLocal(c.cutoff_at));
    if (c.status === 'OPEN') await supabase.rpc('ifza_count_sync', { p_count: c.id });
    const [{ data: ls }, { data: ps }] = await Promise.all([
      supabase.from('ifza_stock_count_lines').select('id, product_id, item_name, company, category, serial, good_qty, damaged_qty, note, counted_by, stock_at_cutoff, delta, zeroed, rp_before, rp_after').eq('count_id', c.id).order('serial').limit(3000),
      supabase.from('products').select('id, name').limit(3000),
    ]);
    const nm: Record<string, string> = {}; (ps || []).forEach((p: any) => { nm[p.id] = p.name; });
    setNames(nm); setLines((ls as Line[]) || []);
    // আগে নেট না থাকায় যেগুলো যায়নি, সেগুলো ঘরে ফিরিয়ে আনা
    try {
      const pend = JSON.parse(localStorage.getItem(pendKey(c.id)) || '{}');
      if (Object.keys(pend).length) { setEdit(pend); const st: any = {}; Object.keys(pend).forEach(k => { st[k] = 'err'; }); setState(st); }
    } catch { }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const valueOf = (l: Line): Edit => edit[l.id] || { g: l.good_qty == null ? '' : String(l.good_qty), d: l.damaged_qty == null ? '' : String(l.damaged_qty), n: l.note || '' };

  const savePending = (id: number, e: Edit | null) => {
    if (!count) return;
    try {
      const pend = JSON.parse(localStorage.getItem(pendKey(count.id)) || '{}');
      if (e) pend[id] = e; else delete pend[id];
      localStorage.setItem(pendKey(count.id), JSON.stringify(pend));
    } catch { }
  };

  const save = async (l: Line) => {
    const e = edit[l.id]; if (!e || count?.status !== 'OPEN') return;
    const g = numOrNull(e.g), d = numOrNull(e.d);
    if (Number.isNaN(g) || Number.isNaN(d) || (g ?? 0) < 0 || (d ?? 0) < 0) { setState(s => ({ ...s, [l.id]: 'err' })); return alert('শুধু ০ বা তার বেশি সংখ্যা লিখুন।'); }
    if (g === l.good_qty && d === l.damaged_qty && (e.n.trim() || null) === (l.note || null)) { setEdit(x => { const y = { ...x }; delete y[l.id]; return y; }); return; }
    setState(s => ({ ...s, [l.id]: 'saving' })); savePending(l.id, e);
    const { error } = await supabase.rpc('ifza_count_set', { p_line: l.id, p_good: g, p_damaged: d, p_note: e.n, p_by: user.name });
    if (error) { setState(s => ({ ...s, [l.id]: 'err' })); return; }
    savePending(l.id, null);
    setLines(ls => ls.map(x => x.id === l.id ? { ...x, good_qty: g, damaged_qty: d, note: e.n.trim() || null, counted_by: user.name } : x));
    setEdit(x => { const y = { ...x }; delete y[l.id]; return y; });
    setState(s => ({ ...s, [l.id]: 'ok' }));
  };

  const failed = lines.filter(l => state[l.id] === 'err' && edit[l.id]);
  const retryAll = async () => { for (const l of failed) await save(l); };

  const px = COS.find(c => c.co === co)?.px || '';
  const coLines = useMemo(() => lines.filter(l => l.company === co), [lines, co]);
  const list = useMemo(() => {
    const t = toEn(q.trim().toLowerCase()).replace(/^[lct]-?/, '');
    return coLines.filter(l => {
      const name = (l.product_id ? names[l.product_id] : l.item_name) || '';
      if (t && !(name.toLowerCase().includes(q.trim().toLowerCase()) || String(l.serial) === t)) return false;
      if (view === 'left' && l.good_qty != null) return false;
      if (view === 'done' && l.good_qty == null) return false;
      return true;
    });
  }, [coLines, q, view, names]);

  const prog = (c: string) => { const ls = lines.filter(l => l.company === c && l.product_id); return { done: ls.filter(l => l.good_qty != null).length, all: ls.length }; };

  const addExtra = async () => {
    const g = numOrNull(extra.g), d = numOrNull(extra.d);
    if (!extra.name.trim()) return alert('মালের নাম লিখুন।');
    if (Number.isNaN(g) || Number.isNaN(d)) return alert('শুধু সংখ্যা লিখুন।');
    const { error } = await supabase.rpc('ifza_count_add_item', { p_count: count.id, p_company: co, p_name: extra.name, p_good: g, p_damaged: d, p_note: extra.n, p_by: user.name });
    if (error) return alert('যোগ হয়নি: ' + error.message);
    setExtra({ name: '', g: '', d: '', n: '' }); load();
  };

  const setCutoff = async (iso: string) => {
    const { error } = await supabase.rpc('ifza_count_set_cutoff', { p_count: count.id, p_cutoff: iso });
    if (error) return alert('বদলানো যায়নি: ' + error.message);
    setCount({ ...count, cutoff_at: iso }); setCut(dhakaLocal(iso)); setPreview(null);
  };

  const loadPreview = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc('ifza_count_preview', { p_count: count.id, p_zero: zero });
    setBusy(false);
    if (error) return alert('হিসাব পাওয়া যায়নি: ' + error.message);
    setPreview(data || []);
  };

  const apply = async () => {
    if (!preview) return;
    const ch = preview.filter(r => r.delta != null && r.delta !== 0).length;
    const zr = preview.filter(r => r.good_qty == null && r.target === 0).length;
    const blank = lines.filter(l => l.product_id && l.good_qty == null).length;
    const msg = zero
      ? `সাবধান: যে ${bn(zr)}টি পণ্য গোনা হয়নি, সেগুলোর ভালো মাল আর রিপ্লেসের মাল দুটোই শূন্য হয়ে যাবে। গোনা ${bn(preview.length - zr)}টি পণ্যে গোনা সংখ্যা বসবে। মোট ${bn(ch)}টি পণ্যের স্টক বদলাবে। পুরনো হিসাব মুছবে না, সব পার্থক্য "গুদামে গণনা" এন্ট্রি হয়ে থাকবে। এরপর এই গণনায় আর সংখ্যা বদলানো যাবে না।`
      : `${bn(ch)}টি পণ্যের স্টক গোনা সংখ্যায় বসানো হবে। খালি ${bn(blank)}টি পণ্যের স্টক যেমন আছে তেমন থাকবে। পুরনো হিসাব মুছবে না, পার্থক্য "গুদামে গণনা" এন্ট্রি হয়ে থাকবে। এরপর এই গণনায় আর সংখ্যা বদলানো যাবে না।`;
    if (!confirm(msg + '\n\nচালিয়ে যাবেন?')) return;
    if (zero && (prompt('নিশ্চিত হলে নিচে "শূন্য" লিখুন') || '').trim() !== 'শূন্য') return alert('বাতিল করা হলো, কিছু বদলায়নি।');
    setBusy(true);
    const { data, error } = await supabase.rpc('ifza_count_apply', { p_count: count.id, p_by: user.name, p_zero_uncounted: zero });
    setBusy(false);
    if (error) return alert('বসানো যায়নি: ' + error.message);
    alert(`স্টক বসানো হয়েছে ✅\nবদলেছে: ${bn(data.changed)}টি (মোট +${bn(data.plus)}, −${bn(data.minus)})\nআগের মতোই ছিল: ${bn(data.same)}টি\nগোনা হয়নি বলে শূন্য: ${bn(data.zeroed)}টি\nগোনা হয়নি, বদলায়নি: ${bn(data.blank)}টি\nরিপ্লেসের মাল: আগে খাতায় ${bn(data.rp_old)}, এখন ${bn(data.rp_new)} পিস`);
    setPreview(null); load();
  };

  if (loading) return <div className="p-10 text-center text-slate-400">লোড হচ্ছে…</div>;
  if (!count) return <div className="p-10 text-center text-slate-500">কোনো গণনা খোলা নেই।</div>;
  const open = count.status === 'OPEN';
  const damagedTotal = lines.reduce((a, l) => a + (l.damaged_qty || 0), 0);

  return (
    <div className="space-y-3 pb-40 text-slate-900 mt-2">
      <div className="bg-white p-4 rounded-2xl border border-slate-200">
        <h2 className="text-xl font-black">📋 গুদাম গণনা</h2>
        <p className="text-sm text-slate-600">{count.title} · {new Date(count.count_date + 'T00:00:00+06:00').toLocaleDateString('bn-BD', { timeZone: 'Asia/Dhaka', weekday: 'long', day: 'numeric', month: 'long' })}</p>
        {!open && <p className="mt-2 text-sm font-bold text-emerald-700">✅ {fmtTime(count.applied_at)}-এ স্টকে বসানো হয়েছে ({count.applied_by})। এখন শুধু দেখা যাবে।</p>}
        {open && <p className="mt-2 text-xs text-slate-500">কাগজের বাঁ পাশের নম্বর মিলিয়ে লিখুন। ঘর থেকে বের হলেই নিজে থেকে জমা হয় (✓)। মাল না থাকলে ০ লিখুন। নষ্ট / রিপ্লেসের মাল ভালো স্টকে যোগ হয় না, রিপ্লেসের “হাতে আছে” হিসাবে বসে।</p>}
        <div className="grid grid-cols-3 gap-2 mt-3">
          {COS.map(c => { const p = prog(c.co); return (
            <button key={c.co} onClick={() => { setCo(c.co); setQ(''); }} className={`p-2 rounded-xl border text-left ${co === c.co ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white'}`}>
              <div className="text-xs font-black">{c.bn}</div>
              <div className="text-[11px]">{bn(p.done)} / {bn(p.all)}</div>
              <div className="h-1.5 rounded bg-slate-200 mt-1"><div className="h-1.5 rounded bg-emerald-500" style={{ width: `${p.all ? Math.round(p.done * 100 / p.all) : 0}%` }} /></div>
            </button>); })}
        </div>
      </div>

      {failed.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 p-3 rounded-2xl flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-rose-700">{bn(failed.length)}টি সংখ্যা এখনো জমা হয়নি (নেট নেই?)। ফোনে রাখা আছে।</p>
          <button onClick={retryAll} className="px-3 py-2 rounded-xl bg-rose-600 text-white text-sm font-black">আবার পাঠান</button>
        </div>
      )}

      <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={`নম্বর (যেমন ${px}-১২) বা নাম খুঁজুন`} className="w-full p-3 rounded-xl border text-base" />
        <div className="flex gap-2 text-sm">
          {([['all', 'সব'], ['left', 'বাকি'], ['done', 'লেখা হয়েছে']] as const).map(([k, t]) => (
            <button key={k} onClick={() => setView(k)} className={`px-3 py-1.5 rounded-lg border font-bold ${view === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white'}`}>{t}</button>))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 divide-y">
        {list.length === 0 && <div className="p-6 text-center text-slate-400 text-sm">কিছু নেই</div>}
        {list.map((l, i) => {
          const v = valueOf(l); const st = state[l.id];
          const name = l.product_id ? names[l.product_id] || '(মোছা পণ্য)' : `🆕 ${l.item_name}`;
          const showCat = i === 0 || list[i - 1].category !== l.category || !list[i - 1].product_id !== !l.product_id;
          return (
            <div key={l.id}>
              {showCat && !q && <div className="px-3 py-1 bg-slate-100 text-xs font-black text-slate-600">{l.category ? CAT[l.category] || l.category : (l.product_id ? 'অন্যান্য' : 'তালিকায় নেই এমন মাল')}</div>}
              <div className="p-2.5">
                <div className="flex items-start gap-2">
                  <span className="text-sm font-black w-14 shrink-0">{px}-{bn(l.serial)}</span>
                  <span className="text-sm flex-1 leading-tight">{name}</span>
                  <span className="text-sm w-5 text-right">{st === 'saving' ? '⏳' : st === 'err' ? '⚠️' : (l.good_qty != null ? '✓' : '')}</span>
                </div>
                <div className="flex items-center gap-2 mt-1.5 pl-16">
                  <label className="flex-1"><span className="block text-[10px] text-slate-500">ভালো মাল</span>
                    <input disabled={!open} inputMode="numeric" value={v.g} onChange={e => setEdit(x => ({ ...x, [l.id]: { ...v, g: e.target.value } }))} onBlur={() => save(l)} className="w-full p-2 rounded-lg border text-base text-right font-bold" /></label>
                  <label className="flex-1"><span className="block text-[10px] text-slate-500">নষ্ট / রিপ্লেস</span>
                    <input disabled={!open} inputMode="numeric" value={v.d} onChange={e => setEdit(x => ({ ...x, [l.id]: { ...v, d: e.target.value } }))} onBlur={() => save(l)} className="w-full p-2 rounded-lg border text-base text-right" /></label>
                  <button onClick={() => setNoteOpen(noteOpen === l.id ? null : l.id)} className={`mt-3 px-2 py-2 rounded-lg border text-xs ${v.n ? 'bg-amber-50 border-amber-300' : ''}`}>নোট</button>
                </div>
                {noteOpen === l.id && <input disabled={!open} value={v.n} onChange={e => setEdit(x => ({ ...x, [l.id]: { ...v, n: e.target.value } }))} onBlur={() => save(l)} placeholder="যেমন: ২টা বাক্স ভেজা" className="mt-1.5 ml-16 w-[calc(100%-4rem)] p-2 rounded-lg border text-sm" />}
                {!open && l.delta != null && l.delta !== 0 && <div className={`pl-16 text-xs font-bold mt-1 ${l.delta < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>সফটওয়্যারে ছিল {bn(l.stock_at_cutoff)} → {l.zeroed ? 'গোনা হয়নি, শূন্য' : `গুনে ${bn(l.good_qty)}`} ({l.delta > 0 ? '+' : '−'}{bn(Math.abs(l.delta))})</div>}
                {!open && l.rp_before != null && l.rp_before !== l.rp_after && <div className="pl-16 text-xs text-slate-600 mt-0.5">রিপ্লেসের মাল: খাতায় ছিল {bn(l.rp_before)} → এখন {bn(l.rp_after)}</div>}
              </div>
            </div>);
        })}
      </div>

      {open && (
        <div className="bg-white p-3 rounded-2xl border border-slate-200 space-y-2">
          <p className="font-black text-sm">🆕 তালিকায় নেই এমন মাল ({COS.find(c => c.co === co)?.bn})</p>
          <p className="text-xs text-slate-500">এটা শুধু লিখে রাখা হয়, স্টক বদলায় না। পরে "স্টক ইনভেন্টরি"-তে নতুন পণ্য হিসেবে যোগ করবেন।</p>
          <input value={extra.name} onChange={e => setExtra({ ...extra, name: e.target.value })} placeholder="মালের নাম" className="w-full p-2 rounded-lg border" />
          <div className="flex gap-2">
            <input inputMode="numeric" value={extra.g} onChange={e => setExtra({ ...extra, g: e.target.value })} placeholder="ভালো" className="flex-1 p-2 rounded-lg border text-right" />
            <input inputMode="numeric" value={extra.d} onChange={e => setExtra({ ...extra, d: e.target.value })} placeholder="নষ্ট" className="flex-1 p-2 rounded-lg border text-right" />
          </div>
          <input value={extra.n} onChange={e => setExtra({ ...extra, n: e.target.value })} placeholder="নোট" className="w-full p-2 rounded-lg border" />
          <button onClick={addExtra} className="w-full p-2.5 rounded-xl bg-slate-900 text-white font-black">যোগ করুন</button>
        </div>
      )}

      {isAdmin && open && (
        <div className="bg-amber-50 p-4 rounded-2xl border border-amber-200 space-y-3">
          <p className="font-black">🔒 অ্যাডমিন: স্টকে বসানো</p>
          <div className="text-sm">
            <p><b>গোনা শুরুর সময়:</b> {fmtTime(count.cutoff_at)}</p>
            <p className="text-xs text-slate-600">এই সময়ের পরে যত মেমো, ফেরত বা কেনা হবে, সেগুলো গোনা সংখ্যার পরে হিসাবে ধরা হবে। গোনা শুরুর ঠিক আগে নিচের বোতাম চাপুন।</p>
            <div className="flex flex-wrap gap-2 mt-2">
              <button onClick={() => setCutoff(new Date().toISOString())} className="px-3 py-2 rounded-xl bg-amber-500 text-white font-black text-sm">এখন গোনা শুরু করছি</button>
              <input type="datetime-local" value={cut} onChange={e => setCut(e.target.value)} className="p-2 rounded-lg border text-sm" />
              <button onClick={() => cut && setCutoff(fromDhakaLocal(cut))} className="px-3 py-2 rounded-xl border bg-white text-sm font-bold">এই সময় রাখুন</button>
            </div>
          </div>
          <p className="text-sm">নষ্ট / রিপ্লেসের মাল মোট গোনা: <b>{bn(damagedTotal)}</b> পিস (স্টকে যোগ হবে না)</p>
          <label className={`flex items-start gap-2 p-3 rounded-xl border-2 ${zero ? 'border-rose-400 bg-rose-50' : 'border-slate-200 bg-white'}`}>
            <input type="checkbox" checked={zero} onChange={e => { setZero(e.target.checked); setPreview(null); }} className="mt-1 w-5 h-5" />
            <span className="text-sm"><b>যা গোনা হয়নি সব শূন্য করুন</b><br /><span className="text-xs text-slate-600">যে পণ্যের ঘর খালি, তার ভালো মাল আর রিপ্লেসের মাল দুটোই ০ হবে। একদম শূন্য থেকে নতুন হিসাব শুরু হবে। দোকানে থাকা রিপ্লেস (দোকান বলেছে, এখনো আনিনি) বদলাবে না।</span></span>
          </label>
          <button disabled={busy} onClick={loadPreview} className="w-full p-3 rounded-xl bg-white border-2 border-slate-900 font-black disabled:opacity-40">১. পার্থক্য দেখুন</button>
          {preview && (() => {
            const counted = preview.filter(r => r.good_qty != null);
            const zrows = preview.filter(r => r.good_qty == null && r.target === 0);
            const zLost = zrows.reduce((a, r) => a + r.stock_at_cutoff, 0);
            const rpOld = preview.filter(r => r.rp_target != null).reduce((a, r) => a + r.rp_before, 0);
            const rpNew = preview.filter(r => r.rp_target != null).reduce((a, r) => a + r.rp_target, 0);
            const ch = counted.filter(r => r.delta !== 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
            const plus = ch.filter(r => r.delta > 0).reduce((a, r) => a + r.delta, 0);
            const minus = ch.filter(r => r.delta < 0).reduce((a, r) => a - r.delta, 0);
            const pfx = (c: string) => COS.find(x => x.co === c)?.px || '';
            return (
              <div className="bg-white rounded-xl border p-3 space-y-2">
                <p className="text-sm">গোনা হয়েছে <b>{bn(counted.length)}</b>টি পণ্য · মিলেছে <b>{bn(counted.length - ch.length)}</b>টি · আলাদা <b>{bn(ch.length)}</b>টি (বেশি +{bn(plus)}, কম −{bn(minus)})</p>
                {zero && <p className="text-sm text-rose-700">গোনা হয়নি, শূন্য হবে: <b>{bn(zrows.length)}</b>টি পণ্য (সফটওয়্যারে এখন মোট {bn(zLost)} পিস দেখাচ্ছে)</p>}
                <p className="text-sm">রিপ্লেসের মাল হাতে: খাতায় {bn(rpOld)} পিস → নতুন গোনায় <b>{bn(rpNew)}</b> পিস</p>
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="text-slate-500"><tr><th className="p-1 text-left">নম্বর</th><th className="p-1 text-left">পণ্য</th><th className="p-1 text-right">সফটওয়্যারে</th><th className="p-1 text-right">গুনে</th><th className="p-1 text-right">পার্থক্য</th></tr></thead>
                    <tbody>{ch.map(r => (
                      <tr key={r.line_id} className="border-t"><td className="p-1 font-bold">{pfx(r.company)}-{bn(r.serial)}</td><td className="p-1">{r.name}</td><td className="p-1 text-right">{bn(r.stock_at_cutoff)}</td><td className="p-1 text-right">{bn(r.good_qty)}</td>
                        <td className={`p-1 text-right font-black ${r.delta < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{r.delta > 0 ? '+' : '−'}{bn(Math.abs(r.delta))}</td></tr>))}</tbody>
                  </table>
                </div>
                <button disabled={busy} onClick={apply} className="w-full p-3 rounded-xl bg-slate-900 text-white font-black disabled:opacity-40">২. গোনা সংখ্যা স্টকে বসান</button>
              </div>);
          })()}
        </div>
      )}
    </div>
  );
};
export default StockCount;
