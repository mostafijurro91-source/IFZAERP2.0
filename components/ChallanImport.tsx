import React, { useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { parseText, matchProduct, groupPdfItems, normName, toEnDigits, ParsedLine } from '../lib/challanParse';

// 📄 চালান থেকে মাল: PDF বা ছবি → লাইন পড়া → খাতার পণ্যের সাথে মেলানো → মিলিয়ে দেখে কার্টে
type Row = ParsedLine & { productId: string; score: number; via: string; include: boolean };
type Props = {
  company: string;
  products: any[];
  existingNotes: string[];
  onClose: () => void;
  onApply: (items: { id: string; name: string; qty: number; tp: number }[], info: { challanNo: string; date: string }) => void;
};

const loadScript = (src: string) => new Promise<void>((res, rej) => {
  if (document.querySelector(`script[src="${src}"]`)) return res();
  const s = document.createElement('script'); s.src = src; s.onload = () => res(); s.onerror = () => rej(new Error('লাইব্রেরি লোড হয়নি, ইন্টারনেট দেখুন')); document.head.appendChild(s);
});
const MON: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
const toIsoDate = (t: string) => {
  if (!t) return '';
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return t;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2}|[A-Za-z]{3})[-/.](\d{2,4})$/);
  if (!m) return '';
  const mm = /\d/.test(m[2]) ? m[2].padStart(2, '0') : MON[m[2].toLowerCase()]; if (!mm) return '';
  const yy = m[3].length === 2 ? '20' + m[3] : m[3];
  return `${yy}-${mm}-${m[1].padStart(2, '0')}`;
};
const tk = (n: number) => '৳' + (Math.round((n || 0) * 100) / 100).toLocaleString('en-IN');

const ChallanImport: React.FC<Props> = ({ company, products, existingNotes, onClose, onApply }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [info, setInfo] = useState({ challanNo: '', date: '', total: 0 });
  const [rawText, setRawText] = useState('');
  const [showRaw, setShowRaw] = useState(false);
  const [busy, setBusy] = useState(false);
  const sorted = useMemo(() => [...products].sort((a, b) => a.name.localeCompare(b.name)), [products]);

  const readPdf = async (file: File) => {
    const lib = (window as any).pdfjsLib;
    if (!lib) throw new Error('PDF পড়ার লাইব্রেরি লোড হয়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।');
    lib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    let lines: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      setStatus(`PDF পড়া হচ্ছে… পাতা ${i}/${pdf.numPages}`);
      const tc = await (await pdf.getPage(i)).getTextContent();
      lines = lines.concat(groupPdfItems(tc.items));
    }
    return lines;
  };
  const readImage = async (file: File) => {
    setStatus('ছবি পড়ার ব্যবস্থা লোড হচ্ছে… (প্রথমবার একটু সময় লাগে)');
    await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
    const T = (window as any).Tesseract;
    const worker = await T.createWorker('eng', 1, { logger: (m: any) => { if (m.status === 'recognizing text') setStatus(`ছবি থেকে লেখা পড়া হচ্ছে… ${Math.round(m.progress * 100)}%`); } });
    const { data } = await worker.recognize(file);
    await worker.terminate();
    return String(data.text || '').split('\n');
  };

  const handleFile = async (file: File) => {
    setBusy(true); setRows([]); setRawText('');
    try {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const lines = isPdf ? await readPdf(file) : await readImage(file);
      setRawText(lines.join('\n'));
      setStatus('পণ্য মেলানো হচ্ছে…');
      const { data: al } = await supabase.from('ifza_challan_alias').select('raw_key, product_id').eq('company', company);
      const aliases: Record<string, string> = {}; (al || []).forEach((a: any) => { aliases[a.raw_key] = a.product_id; });
      const parsed = parseText(lines);
      const r: Row[] = parsed.lines.map(l => {
        const m = matchProduct(l.name, products, aliases);
        return { ...l, productId: m.productId || '', score: m.score, via: m.via, include: !!m.productId };
      });
      setRows(r);
      setInfo({ challanNo: parsed.challanNo, date: toIsoDate(parsed.dateText), total: parsed.total });
      setStatus(r.length ? '' : 'এই ফাইল থেকে কোনো পণ্যের লাইন পাওয়া যায়নি। নিচে "পড়া লেখা দেখুন" চাপলে বুঝবেন কী পড়েছে। ছবি হলে আরও সোজা ও পরিষ্কার করে তুলুন।');
    } catch (e: any) { setStatus('সমস্যা: ' + e.message); }
    setBusy(false);
  };

  const upd = (i: number, patch: Partial<Row>) => setRows(rs => rs.map((r, k) => k === i ? { ...r, ...patch } : r));
  const chosen = rows.filter(r => r.include && r.productId && r.qty > 0);
  const sum = chosen.reduce((s, r) => s + r.qty * r.rate, 0);
  const pending = rows.filter(r => r.include && !r.productId).length;
  const dup = info.challanNo && existingNotes.some(n => String(n || '').includes(info.challanNo));

  const apply = async () => {
    if (!chosen.length) return alert('কোনো লাইন বাছাই করা নেই');
    if (pending) return alert(`${pending}টি লাইনে পণ্য বাছাই করা হয়নি। পণ্য বাছুন অথবা টিক তুলে দিন।`);
    if (dup && !confirm(`এই চালান নং (${info.challanNo}) আগেই খাতায় উঠেছে মনে হচ্ছে। তবুও আবার তুলবেন?`)) return;
    // একই পণ্য একাধিক লাইনে থাকলে যোগ করে এক লাইন
    const merged: Record<string, { id: string; name: string; qty: number; tp: number }> = {};
    chosen.forEach(r => {
      const p = products.find(x => x.id === r.productId);
      if (!merged[r.productId]) merged[r.productId] = { id: r.productId, name: p?.name || r.name, qty: 0, tp: r.rate };
      const m = merged[r.productId]; const tot = m.qty * m.tp + r.qty * r.rate; m.qty += r.qty; m.tp = m.qty ? Math.round((tot / m.qty) * 100) / 100 : r.rate;
    });
    // মিলানো নাম মনে রাখা
    const al = chosen.map(r => ({ company, raw_key: normName(r.name), product_id: r.productId, updated_at: new Date().toISOString() }))
      .filter((a, i, arr) => a.raw_key && arr.findIndex(b => b.raw_key === a.raw_key) === i);
    if (al.length) await supabase.from('ifza_challan_alias').upsert(al, { onConflict: 'company,raw_key' });
    onApply(Object.values(merged), { challanNo: info.challanNo, date: info.date });
  };

  return (
    <div className="fixed inset-0 bg-slate-950/90 z-[3500] flex items-center justify-center p-2 md:p-4">
      <div className="bg-white rounded-3xl w-full max-w-6xl max-h-[95vh] flex flex-col overflow-hidden text-slate-900">
        <div className="p-5 bg-slate-900 text-white flex flex-wrap gap-3 items-center justify-between">
          <div>
            <h3 className="text-xl font-black">📄 চালান থেকে মাল তুলুন — {company}</h3>
            <p className="text-xs text-slate-300 mt-1">PDF বা চালানের ছবি দিন। সফটওয়্যার পড়ে তালিকা বানাবে, আপনি মিলিয়ে নিশ্চিত করবেন।</p>
          </div>
          <div className="flex gap-2">
            <input ref={fileRef} type="file" accept="application/pdf,.pdf,image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ''; }} />
            <button disabled={busy} onClick={() => fileRef.current?.click()} className="bg-emerald-600 px-5 py-3 rounded-xl font-black text-sm">{busy ? 'পড়া হচ্ছে…' : '📎 PDF / ছবি বাছুন'}</button>
            <button onClick={onClose} className="bg-white/10 px-4 py-3 rounded-xl font-black">✕</button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
          {status && <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm font-bold text-amber-800">{status}</div>}
          {!rows.length && !busy && !status && (
            <div className="text-center p-10 border-2 border-dashed rounded-3xl text-slate-400">
              <div className="text-5xl mb-3">🧾</div>
              <p className="font-bold">উপরের সবুজ বোতাম চেপে চালানের PDF বা ছবি দিন</p>
              <p className="text-xs mt-2">ছবি তুললে: পুরো পাতা ফ্রেমে, সোজা করে, ভালো আলোয়।</p>
            </div>
          )}

          {rows.length > 0 && <>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
              <label className="border rounded-xl p-3"><span className="text-xs text-slate-500">চালান নং</span>
                <input className="block w-full font-black outline-none" value={info.challanNo} onChange={e => setInfo({ ...info, challanNo: e.target.value })} placeholder="—" /></label>
              <label className="border rounded-xl p-3"><span className="text-xs text-slate-500">চালানের তারিখ</span>
                <input type="date" className="block w-full font-black outline-none" value={info.date} onChange={e => setInfo({ ...info, date: e.target.value })} /></label>
              <div className="border rounded-xl p-3"><span className="text-xs text-slate-500">চালানে লেখা মোট</span><div className="font-black">{info.total ? tk(info.total) : 'পাওয়া যায়নি'}</div></div>
              <div className={`border rounded-xl p-3 ${info.total && Math.abs(info.total - sum) > Math.max(2, info.total * 0.005) ? 'bg-rose-50 border-rose-300' : 'bg-emerald-50 border-emerald-300'}`}>
                <span className="text-xs text-slate-500">বাছাই করা লাইনের মোট</span><div className="font-black">{tk(sum)}</div>
                {info.total > 0 && Math.abs(info.total - sum) > Math.max(2, info.total * 0.005) && <div className="text-[11px] text-rose-700 font-bold">চালানের মোটের সাথে মিলছে না (পার্থক্য {tk(info.total - sum)}) — লাইনগুলো দেখুন, ভ্যাট/ছাড় থাকলে সেটার কারণেও হতে পারে</div>}
              </div>
            </div>
            {dup && <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-sm font-bold text-rose-700">⚠ এই চালান নং ({info.challanNo}) আগেই কোম্পানি লেজারে উঠেছে মনে হচ্ছে। দুবার তুললে স্টক দুবার বাড়বে।</div>}
            <div className="flex flex-wrap gap-3 text-[11px] font-bold">
              <span className="px-2 py-1 rounded bg-emerald-100 text-emerald-800">সবুজ = নিশ্চিত মিলেছে</span>
              <span className="px-2 py-1 rounded bg-amber-100 text-amber-800">হলুদ = সম্ভবত, দেখে নিন</span>
              <span className="px-2 py-1 rounded bg-rose-100 text-rose-800">লাল = মেলেনি, পণ্য বাছুন</span>
            </div>

            <div className="overflow-x-auto border rounded-2xl">
              <table className="w-full text-sm min-w-[860px]">
                <thead className="bg-slate-50 text-xs text-slate-500"><tr>
                  <th className="p-2">নেব</th><th className="p-2 text-left">চালানে লেখা</th><th className="p-2 text-left">খাতার পণ্য</th>
                  <th className="p-2">পরিমাণ</th><th className="p-2">দর</th><th className="p-2 text-right">টাকা</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => {
                    const color = !r.productId ? 'bg-rose-50' : (r.via === 'alias' || r.score >= 0.8) && r.sure ? 'bg-emerald-50' : 'bg-amber-50';
                    return (
                      <tr key={i} className={`border-t ${r.include ? color : 'opacity-40'}`}>
                        <td className="p-2 text-center"><input type="checkbox" className="w-5 h-5" checked={r.include} onChange={e => upd(i, { include: e.target.checked })} /></td>
                        <td className="p-2"><div className="font-bold">{r.name}</div><div className="text-[10px] text-slate-400 truncate max-w-[260px]">{r.raw}</div></td>
                        <td className="p-2">
                          <select className="w-full border rounded-lg p-2 text-xs font-bold bg-white" value={r.productId} onChange={e => upd(i, { productId: e.target.value, score: 1, via: 'alias', include: true, sure: true })}>
                            <option value="">— পণ্য বাছুন —</option>
                            {sorted.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        </td>
                        <td className="p-2"><input type="number" className="w-20 border rounded-lg p-2 text-center font-bold" value={r.qty} onChange={e => upd(i, { qty: Number(toEnDigits(e.target.value)) || 0, sure: true })} /></td>
                        <td className="p-2"><input type="number" step="0.01" className="w-28 border rounded-lg p-2 text-center font-bold" value={r.rate} onChange={e => upd(i, { rate: Number(toEnDigits(e.target.value)) || 0, sure: true })} /></td>
                        <td className="p-2 text-right font-bold">{tk(r.qty * r.rate)}</td>
                      </tr>);
                  })}
                </tbody>
              </table>
            </div>
          </>}

          {rawText && <div>
            <button onClick={() => setShowRaw(!showRaw)} className="text-xs font-bold text-slate-500 underline">{showRaw ? 'পড়া লেখা লুকান' : 'পড়া লেখা দেখুন (কী পড়েছে)'}</button>
            {showRaw && <pre className="mt-2 p-3 bg-slate-50 border rounded-xl text-[11px] whitespace-pre-wrap max-h-64 overflow-y-auto">{rawText}</pre>}
          </div>}
        </div>

        {rows.length > 0 && (
          <div className="p-4 border-t flex flex-wrap gap-3 items-center justify-between bg-slate-50">
            <div className="text-sm font-bold">{chosen.length}টি লাইন · মোট {tk(sum)}{pending ? <span className="text-rose-600"> · {pending}টিতে পণ্য বাছাই বাকি</span> : null}</div>
            <button onClick={apply} className="bg-blue-600 text-white px-6 py-4 rounded-2xl font-black">✔ মিলিয়ে দেখেছি — কেনার তালিকায় দিন</button>
          </div>
        )}
      </div>
    </div>
  );
};

export default ChallanImport;
