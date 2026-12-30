import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, bdMonth, bdToday } from '../lib/supabase';
import { shrinkImage } from '../lib/memoScan';
import {
  LIGHT_GROUPS, OfferRow, LightProduct, calcOffers, rowMatches, groupOfPattern, customPattern, patternLabel, quickCalc, scanOffer
} from '../lib/lightOffer';

// 💡 ট্রান্সটেক লাইটের মাসের অফার: কত পিসে কয়টা ফ্রি লিখলেই প্রতিটা লাইটের আসল দাম (ETP) নিজে হিসাব হয়।
// দোকানকে ফ্রি পিস না দিয়ে টাকা বাদ দেওয়া হয়, তাই মেমোতে এই আসল দামই বসে। আগের মেমোর দাম মেমোতেই রাখা, বদলায় না।

const COMPANY = 'Transtec';
const bn = (n: number, d = 2) => (Number.isFinite(n) ? n.toLocaleString('bn-BD', { maximumFractionDigits: d }) : '—');
const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${ym}-${String(d).padStart(2, '0')}`; };
const prevYm = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const ymLabel = (ym: string) => { try { return new Date(ym + '-01T00:00:00').toLocaleDateString('bn-BD', { month: 'long', year: 'numeric' }); } catch { return ym; } };
const numOrNull = (v: string) => (v.trim() === '' || isNaN(Number(v)) ? null : Number(v));

type Draft = OfferRow & { _key: string; _new?: boolean; _unsure?: boolean; _hint?: string };
let keySeq = 0;
const nk = () => `k${++keySeq}`;

const LightOffers: React.FC<{ userName?: string }> = ({ userName }) => {
  const [products, setProducts] = useState<LightProduct[]>([]);
  const [allRows, setAllRows] = useState<OfferRow[]>([]);
  const [ym, setYm] = useState(bdMonth());
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState('');
  const [loadErr, setLoadErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  // ক্যালকুলেটর
  const [q, setQ] = useState({ productId: '', tp: '', slab: '12', free: '1', freeId: '' });

  const load = async (keepYm?: string) => {
    const [p, o] = await Promise.all([
      supabase.from('products').select('id, name, tp, etp, db_price, stock').eq('company', COMPANY).ilike('category', 'light').order('name'),
      supabase.from('ifza_light_offers').select('*').eq('company', COMPANY).order('valid_from', { ascending: false }).order('sort').order('id')
    ]);
    if (p.error || o.error) { setLoadErr((p.error || o.error)!.message); return; }
    setLoadErr('');
    setProducts((p.data || []).map((x: any) => ({ id: x.id, name: x.name, tp: Number(x.tp) || 0, etp: Number(x.etp) || 0, db_price: Number(x.db_price) || 0, stock: Number(x.stock) || 0 })));
    const rows = (o.data || []).map((r: any) => ({ ...r, slab: Number(r.slab), free_qty: Number(r.free_qty), watt_min: r.watt_min == null ? null : Number(r.watt_min), watt_max: r.watt_max == null ? null : Number(r.watt_max) })) as OfferRow[];
    setAllRows(rows);
    pickMonth(keepYm || ym, rows);
  };
  useEffect(() => { load(); }, []);

  const pickMonth = (m: string, rows = allRows) => {
    setYm(m);
    const a = `${m}-01`, b = monthEnd(m);
    setDrafts(rows.filter(r => r.valid_from <= b && r.valid_to >= a).map(r => ({ ...r, _key: nk() })));
    setDirty(false); setScanNote('');
  };
  const changeMonth = (m: string) => {
    if (dirty && !confirm('এই মাসের বদল এখনো সেভ হয়নি। সেভ না করে অন্য মাসে যাবেন?')) return;
    pickMonth(m);
  };

  const today = bdToday();
  const previewDate = ym === bdMonth() ? today : `${ym}-01`;
  const lines = useMemo(() => calcOffers(drafts, products, previewDate), [drafts, products, previewDate]);
  const byPid = useMemo(() => new Map(lines.map(l => [l.product.id, l])), [lines]);
  // যে পণ্য আগে কোনো অফারে ছিল কিন্তু এই দিনে নেই → TP-তে ফিরবে
  const backToTp = useMemo(() => {
    if (ym !== bdMonth()) return [] as LightProduct[];
    const ever = [...allRows, ...drafts];
    return products.filter(p => !byPid.has(p.id) && ever.some(r => rowMatches(r, p)) && Math.abs(p.etp - p.tp) > 0.004);
  }, [allRows, drafts, products, byPid, ym]);
  const willChange = ym === bdMonth()
    ? lines.filter(l => Math.abs(l.product.etp - l.eff) > 0.004).length + backToTp.length
    : 0;

  const setRow = (key: string, patch: Partial<Draft>) => { setDrafts(ds => ds.map(d => d._key === key ? { ...d, ...patch, _unsure: false } : d)); setDirty(true); };
  const addRow = (base?: Partial<Draft>) => {
    setDrafts(ds => [...ds, {
      _key: nk(), _new: true, title: '', name_pattern: LIGHT_GROUPS[0].pattern, watt_min: null, watt_max: null, slab: 12, free_qty: 1,
      free_product_id: null, valid_from: `${ym}-01`, valid_to: monthEnd(ym), single_memo: true, active: true, sort: (ds.length + 1) * 10, ...base
    }]);
    setDirty(true);
  };
  const copyPrev = () => {
    const p = prevYm(ym); const a = `${p}-01`, b = monthEnd(p);
    const src = allRows.filter(r => r.active && r.valid_from <= b && r.valid_to >= a);
    if (!src.length) return alert(`${ymLabel(p)} মাসে কোনো অফার লেখা নেই`);
    if (drafts.length && !confirm(`এই মাসে আগে থেকে ${bn(drafts.length, 0)}টা সারি আছে। ${ymLabel(p)}-এর ${bn(src.length, 0)}টা সারি নিচে যোগ হবে, পরে আপনি সংখ্যা বদলাবেন। চলবে?`)) return;
    setDrafts(ds => [...ds, ...src.map((r, i) => ({ ...r, id: undefined, _key: nk(), _new: true, valid_from: `${ym}-01`, valid_to: monthEnd(ym), sort: (ds.length + i + 1) * 10 }))]);
    setDirty(true);
  };

  const onScanFile = async (f: File | undefined) => {
    if (!f) return;
    setScanning(true); setScanNote('');
    try {
      const img = await shrinkImage(f, 2200);
      const res = await scanOffer(img);
      if (!res.offers.length) { alert('ছবিতে অফারের কোনো সারি পড়া যায়নি। পরিষ্কার ছবি দিন।'); return; }
      const m = res.month && /^\d{4}-\d{2}$/.test(res.month) ? res.month : ym;
      const a = `${m}-01`, b = monthEnd(m);
      const existing = allRows.filter(r => r.valid_from <= b && r.valid_to >= a);
      const kept: Draft[] = existing.map(r => ({ ...r, _key: nk(), active: false }));
      const scanned: Draft[] = res.offers.map((o, i) => {
        const g = LIGHT_GROUPS.find(x => x.key === o.group_key);
        return {
          _key: nk(), _new: true, _unsure: !o.sure || !g || !o.slab || !o.free_qty, _hint: `${o.product_text} · ${o.slab ?? '?'} পিস → ${o.free_text}`,
          title: o.product_text, name_pattern: g ? g.pattern : '', watt_min: o.watt_min, watt_max: o.watt_max,
          slab: o.slab || 0, free_qty: o.free_qty || 0, free_product_id: o.free_same ? null : o.free_product_id,
          valid_from: o.valid_from || a, valid_to: o.valid_to || b, single_memo: o.single_memo, active: true, sort: (i + 1) * 10
        };
      });
      setYm(m);
      setDrafts([...scanned, ...kept]);
      setDirty(true);
      const unsure = scanned.filter(s => s._unsure).length;
      setScanNote(`ছবি থেকে ${bn(scanned.length, 0)}টা সারি পড়া হয়েছে${unsure ? `, এর মধ্যে ${bn(unsure, 0)}টা হলুদ, ওগুলো ভালো করে মিলিয়ে নিন` : ''}।${kept.length ? ` এই মাসের আগের ${bn(kept.length, 0)}টা সারি বন্ধ করে নিচে রাখা হলো, চাইলে আবার চালু করবেন।` : ''} সব মিলিয়ে তারপর সেভ চাপুন।${res.note ? ' AI-এর নোট: ' + res.note : ''}`);
    } catch (e: any) {
      alert(e?.message || 'ছবি পড়া যায়নি');
    } finally {
      setScanning(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    const bad = drafts.find(d => d.active && (!d.name_pattern || !(d.slab > 0) || !(d.free_qty > 0) || !d.valid_from || !d.valid_to || d.valid_to < d.valid_from));
    if (bad) return alert(`একটা সারি অসম্পূর্ণ: ${bad.title || patternLabel(bad.name_pattern)} — পণ্যের দল, কত পিস, কয়টা ফ্রি আর তারিখ দেখুন`);
    const zero = drafts.filter(d => d.active && !products.some(p => rowMatches(d, p)));
    if (zero.length && !confirm(`${bn(zero.length, 0)}টা সারিতে কোনো পণ্য মেলেনি (${zero.map(z => z.title || patternLabel(z.name_pattern)).join(', ')})। তবু সেভ করবেন?`)) return;
    if (!confirm(ym === bdMonth()
      ? `সেভ করলে আজ থেকে ${bn(willChange, 0)}টা লাইটের মেমোর দর বদলাবে। আগের মেমো বদলাবে না। সেভ করবেন?`
      : `${ymLabel(ym)}-এর অফার সেভ হবে। ওই মাস শুরু হলে মেমোর দর নিজে বদলাবে। সেভ করবেন?`)) return;
    setSaving(true);
    try {
      for (const d of drafts) {
        const rec: any = {
          company: COMPANY, title: d.title || patternLabel(d.name_pattern), name_pattern: d.name_pattern,
          watt_min: d.watt_min, watt_max: d.watt_max, slab: d.slab, free_qty: d.free_qty, free_product_id: d.free_product_id || null,
          valid_from: d.valid_from, valid_to: d.valid_to, single_memo: d.single_memo, active: d.active, sort: d.sort,
          note: d.note || '', updated_at: new Date().toISOString(), updated_by: userName || null
        };
        if (d.id) {
          const { error } = await supabase.from('ifza_light_offers').update(rec).eq('id', d.id);
          if (error) throw error;
        } else if (d.active) {
          const { error } = await supabase.from('ifza_light_offers').insert([{ ...rec, created_by: userName || null }]);
          if (error) throw error;
        }
      }
      const { data: n, error } = await supabase.rpc('ifza_light_offer_sync');
      if (error) throw error;
      alert(`সেভ হয়েছে ✅ ${Number(n) > 0 ? `${bn(Number(n), 0)}টা লাইটের দর বদলেছে।` : 'আজকের দরে কোনো বদল লাগেনি।'}`);
      await load(ym);
    } catch (e: any) {
      alert('সেভ হয়নি: ' + (e?.message || e));
    } finally { setSaving(false); }
  };

  // ক্যালকুলেটর
  const qp = products.find(p => p.id === q.productId);
  const qTp = qp ? qp.tp : Number(q.tp) || 0;
  const qf = q.freeId ? products.find(p => p.id === q.freeId) : null;
  const qFreePrice = q.freeId ? (byPid.get(q.freeId)?.eff ?? qf?.tp ?? 0) : null;
  const qr = quickCalc(qTp, Number(q.slab) || 0, Number(q.free) || 0, qFreePrice);

  const inp = 'p-2 rounded-xl border border-slate-200 bg-white text-sm w-full';
  const lightOpts = products.map(p => <option key={p.id} value={p.id}>{p.name} (TP {p.tp})</option>);

  return (
    <div className="space-y-5 pb-40 text-slate-900 mt-2">
      <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
        <h2 className="text-2xl font-black">💡 লাইটের অফার ও আসল দাম</h2>
        <p className="text-sm text-slate-600 mt-1">ট্রান্সটেকের মাসের ট্রেড অফার এখানে লিখুন বা ছবি দিন। দোকানকে ফ্রি পিস না দিয়ে টাকা বাদ দেওয়া হয়, তাই ERP প্রতিটা লাইটের <b>আসল দাম</b> বের করে মেমোতে বসায়। আগের মেমোর দাম বদলায় না। মাস শেষ হলে অফার নিজে বন্ধ হয়, নতুন অফার না লেখা পর্যন্ত দাম TP-তে থাকে।</p>
        <p className="text-xs text-slate-500 mt-2">হিসাব: আসল দাম = TP − (কয়টা ফ্রি × ফ্রি পণ্যের আসল দাম) ÷ কত পিস। একই পণ্য ফ্রি হলে = TP × কত পিস ÷ (কত পিস + ফ্রি)। কোম্পানির ETP-ও এভাবে হিসাব হয়।</p>
        <div className="flex flex-wrap gap-2 mt-4 items-center">
          <input type="month" className="p-3 rounded-xl border font-bold" value={ym} onChange={e => e.target.value && changeMonth(e.target.value)} />
          <button disabled={scanning} onClick={() => fileRef.current?.click()} className="px-4 py-3 rounded-xl bg-emerald-600 text-white font-black text-sm disabled:opacity-50">{scanning ? '⏳ ছবি পড়া হচ্ছে…' : '📷 ছবি থেকে অফার পড়ুন'}</button>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={e => onScanFile(e.target.files?.[0])} />
          <button onClick={() => addRow()} className="px-4 py-3 rounded-xl bg-white border font-black text-sm">➕ নতুন সারি</button>
          <button onClick={copyPrev} className="px-4 py-3 rounded-xl bg-white border font-black text-sm">📋 আগের মাসের অফার কপি</button>
          <button disabled={saving || !dirty} onClick={save} className="ml-auto px-5 py-3 rounded-xl bg-blue-600 text-white font-black text-sm disabled:opacity-40">{saving ? 'সেভ হচ্ছে…' : '💾 সেভ করে দাম বসান'}</button>
        </div>
        {loadErr && <p className="mt-3 text-sm font-bold text-rose-600">খাতা খোলা যায়নি: {loadErr}</p>}
        {scanNote && <p className="mt-3 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm font-bold text-emerald-800">{scanNote}</p>}
        {dirty && <p className="mt-3 text-xs font-black text-amber-700">⚠️ বদল এখনো সেভ হয়নি। নিচের দাম শুধু দেখানো হচ্ছে, মেমোতে বসেনি।</p>}
      </div>

      {/* 🧮 সোজা ক্যালকুলেটর */}
      <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
        <h3 className="font-black text-lg">🧮 ক্যালকুলেটর</h3>
        <p className="text-xs text-slate-500">যেকোনো লাইটের দাম দেখতে: পণ্য বা TP দিন, কত পিসে কয়টা ফ্রি লিখুন। এখানের হিসাব কোথাও সেভ হয় না।</p>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 mt-3 items-end">
          <label className="col-span-2 text-xs font-bold text-slate-500">পণ্য<select className={inp} value={q.productId} onChange={e => setQ({ ...q, productId: e.target.value })}><option value="">— TP নিজে লিখব —</option>{lightOpts}</select></label>
          <label className="text-xs font-bold text-slate-500">TP<input className={inp} type="number" step="any" value={qp ? String(qp.tp) : q.tp} disabled={!!qp} onChange={e => setQ({ ...q, tp: e.target.value })} /></label>
          <label className="text-xs font-bold text-slate-500">কত পিস<input className={inp} type="number" step="any" value={q.slab} onChange={e => setQ({ ...q, slab: e.target.value })} /></label>
          <label className="text-xs font-bold text-slate-500">কয়টা ফ্রি<input className={inp} type="number" step="any" value={q.free} onChange={e => setQ({ ...q, free: e.target.value })} /></label>
          <label className="text-xs font-bold text-slate-500">কী ফ্রি<select className={inp} value={q.freeId} onChange={e => setQ({ ...q, freeId: e.target.value })}><option value="">একই পণ্য</option>{lightOpts}</select></label>
        </div>
        <div className="mt-3 p-3 rounded-2xl bg-blue-50 border border-blue-100 text-sm font-bold text-blue-900">
          {qr ? <>প্রতি পিসের আসল দাম <span className="text-2xl font-black">৳{bn(qr.eff)}</span> · প্রতি পিসে কম ৳{bn(qr.off)} · {bn(Number(q.slab), 0)} পিসের মেমো ৳{bn(qr.memo)}{qf ? ` (ফ্রি ${qf.name}-এর দাম ধরা ৳${bn(qFreePrice || 0)})` : ''}</> : 'TP, কত পিস আর কয়টা ফ্রি লিখুন'}
        </div>
      </div>

      {/* অফারের সারি */}
      <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
        <h3 className="font-black text-lg">📝 {ymLabel(ym)}-এর অফার</h3>
        {!drafts.length && <p className="text-sm text-slate-500 mt-2">এই মাসে কোনো অফার লেখা নেই। ছবি দিন, নতুন সারি যোগ করুন, বা আগের মাসেরটা কপি করুন।</p>}
        <div className="space-y-3 mt-3">
          {drafts.map(d => {
            const g = groupOfPattern(d.name_pattern);
            const cnt = products.filter(p => rowMatches(d, p)).length;
            return (
              <div key={d._key} className={`p-3 rounded-2xl border ${!d.active ? 'bg-slate-50 border-slate-200 opacity-70' : d._unsure ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
                {d._hint && <p className="text-[11px] font-bold text-amber-800 mb-2">📷 ছবিতে লেখা: {d._hint}</p>}
                <div className="grid grid-cols-2 md:grid-cols-12 gap-2 items-end">
                  <label className="col-span-2 md:col-span-3 text-xs font-bold text-slate-500">পণ্যের দল
                    <select className={inp} value={g ? g.key : (d.name_pattern ? '_custom' : '')} onChange={e => {
                      const v = e.target.value; const gg = LIGHT_GROUPS.find(x => x.key === v);
                      setRow(d._key, { name_pattern: gg ? gg.pattern : (v === '_custom' ? customPattern(prompt('পণ্যের নামের শুরু লিখুন (যেমন "Tr. LED Spot")') || '') : ''), title: gg ? gg.label.replace(/ \(.*\)$/, '') : d.title });
                    }}>
                      <option value="">— বাছুন —</option>
                      {LIGHT_GROUPS.map(x => <option key={x.key} value={x.key}>{x.label}</option>)}
                      <option value="_custom">অন্য নাম…</option>
                    </select>
                  </label>
                  <label className="text-xs font-bold text-slate-500">ওয়াট থেকে<input className={inp} type="number" step="any" value={d.watt_min ?? ''} onChange={e => setRow(d._key, { watt_min: numOrNull(e.target.value) })} /></label>
                  <label className="text-xs font-bold text-slate-500">ওয়াট পর্যন্ত<input className={inp} type="number" step="any" value={d.watt_max ?? ''} onChange={e => setRow(d._key, { watt_max: numOrNull(e.target.value) })} /></label>
                  <label className="text-xs font-bold text-slate-500">কত পিস<input className={inp + ' font-black'} type="number" step="any" value={d.slab || ''} onChange={e => setRow(d._key, { slab: Number(e.target.value) || 0 })} /></label>
                  <label className="text-xs font-bold text-slate-500">কয়টা ফ্রি<input className={inp + ' font-black'} type="number" step="any" value={d.free_qty || ''} onChange={e => setRow(d._key, { free_qty: Number(e.target.value) || 0 })} /></label>
                  <label className="col-span-2 md:col-span-2 text-xs font-bold text-slate-500">কী ফ্রি
                    <select className={inp} value={d.free_product_id || ''} onChange={e => setRow(d._key, { free_product_id: e.target.value || null })}><option value="">একই পণ্য, একই ওয়াট</option>{lightOpts}</select>
                  </label>
                  <label className="text-xs font-bold text-slate-500">থেকে<input className={inp} type="date" value={d.valid_from} onChange={e => setRow(d._key, { valid_from: e.target.value })} /></label>
                  <label className="text-xs font-bold text-slate-500">পর্যন্ত<input className={inp} type="date" value={d.valid_to} onChange={e => setRow(d._key, { valid_to: e.target.value })} /></label>
                  <div className="col-span-2 md:col-span-1 flex md:flex-col gap-2 text-xs font-bold">
                    <button onClick={() => setRow(d._key, { active: !d.active })} className={`px-2 py-2 rounded-xl border ${d.active ? 'text-rose-600' : 'text-emerald-700'}`}>{d.active ? 'বন্ধ করুন' : 'চালু করুন'}</button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-3 mt-2 text-[11px] font-bold">
                  <span className={cnt ? 'text-emerald-700' : 'text-rose-600'}>{cnt ? `✓ ${bn(cnt, 0)}টা পণ্য মিলেছে` : '⚠️ কোনো পণ্য মেলেনি'}</span>
                  <label className="flex items-center gap-1 text-slate-500"><input type="checkbox" checked={d.single_memo} onChange={e => setRow(d._key, { single_memo: e.target.checked })} /> শুধু এক মেমোতে</label>
                  {!d.active && <span className="text-slate-500">বন্ধ — হিসাবে ধরা হচ্ছে না</span>}
                  {d._new && <span className="text-blue-600">নতুন, সেভ হয়নি</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* আসল দামের তালিকা */}
      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-x-auto">
        <div className="p-5 pb-2">
          <h3 className="font-black text-lg">💰 প্রতিটা লাইটের আসল দাম ({new Date(previewDate + 'T00:00:00').toLocaleDateString('bn-BD')} তারিখে)</h3>
          <p className="text-xs text-slate-500">"মেমোতে এখন" কলামের দাম আলাদা হলে হলুদ দেখাবে; সেভ করলে মিলে যাবে। আপনার কেনা দামেও কোম্পানি একই হারে ফ্রি দেয় ধরে আসল কেনা দাম দেখানো হলো।</p>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>
            <th className="p-2 text-left">পণ্য</th><th className="p-2 text-right">TP</th><th className="p-2 text-right">আসল দাম</th><th className="p-2 text-right">প্রতি পিসে কম</th>
            <th className="p-2 text-left">কী ফ্রি</th><th className="p-2 text-right">আসল কেনা</th><th className="p-2 text-right">লাভ/পিস</th><th className="p-2 text-right">মেমোতে এখন</th><th className="p-2 text-right">স্টক</th>
          </tr></thead>
          <tbody>
            {lines.map(l => {
              const diff = Math.abs(l.product.etp - l.eff) > 0.004;
              return (
                <tr key={l.product.id} className="border-t">
                  <td className="p-2 font-bold">{l.product.name}</td>
                  <td className="p-2 text-right">{bn(l.tp)}</td>
                  <td className="p-2 text-right font-black text-blue-700">{bn(l.eff)}</td>
                  <td className="p-2 text-right text-rose-600">{bn(l.off)}</td>
                  <td className="p-2 text-xs">{drafts[l.rowIndex] ? `${bn(drafts[l.rowIndex].slab, 0)} পিসে ${bn(drafts[l.rowIndex].free_qty, 0)}টা ` : ''}{l.freeName}</td>
                  <td className="p-2 text-right">{l.dpEff > 0 ? bn(l.dpEff) : '—'}</td>
                  <td className="p-2 text-right text-emerald-700">{l.dpEff > 0 ? bn(l.eff - l.dpEff) : '—'}</td>
                  <td className={`p-2 text-right ${diff ? 'bg-amber-100 font-black text-amber-800' : 'text-slate-500'}`}>{bn(l.product.etp)}</td>
                  <td className="p-2 text-right text-slate-500">{bn(l.product.stock, 0)}</td>
                </tr>
              );
            })}
            {!lines.length && <tr><td colSpan={9} className="p-4 text-center text-slate-500">এই তারিখে কোনো অফার চালু নেই।</td></tr>}
          </tbody>
        </table>
        {backToTp.length > 0 && <p className="p-4 text-xs font-bold text-amber-800">⚠️ {bn(backToTp.length, 0)}টা লাইট এই দিনে কোনো অফারে নেই, সেভ করলে এদের দাম TP-তে ফিরবে: {backToTp.slice(0, 8).map(p => p.name).join(', ')}{backToTp.length > 8 ? '…' : ''}</p>}
      </div>
    </div>
  );
};
export default LightOffers;
