import React, { useEffect, useMemo, useState } from 'react';
import { db } from '../lib/supabase';
import { DepositExtras as Extras, ExtraLine, extrasTotals } from '../lib/waiver';

// 🔁🎁↩️ জমার সাথে নগদ ছাড়া অংশ: দোকান ভাঙা রিপ্লেস মাল দিয়ে টাকা কেটেছে, গিফট বাবদ বাদ, বা ভালো মাল ফেরত দিয়েছে।
// এগুলো দিয়ে দোকানের বাকি কমে, কিন্তু "আদায়" হিসেবে ধরা হয় না — আদায় মানে শুধু হাতে আসা নগদ টাকা।

type Props = { company: string; value: Extras; onChange: (v: Extras) => void; small?: boolean; onSubmit?: () => void; submitting?: boolean; cash?: number };

const tk = (n: number) => '৳' + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('bn-BD');

const LinePicker: React.FC<{ products: any[]; onAdd: (l: ExtraLine) => void; color: string; btn: string }> = ({ products, onAdd, color, btn }) => {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<any>(null);
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');
  const list = useMemo(() => (q.trim() && !sel ? products.filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : []), [q, sel, products]);
  const add = () => {
    const n = Math.round(Number(qty)); const pr = Number(price);
    if (!sel) return alert('পণ্যটা বেছে নিন');
    if (!(n > 0)) return alert('কয় পিস, লিখুন');
    if (!(pr >= 0) || price.trim() === '') return alert('প্রতি পিস কত টাকা, লিখুন');
    onAdd({ id: sel.id, name: sel.name, qty: n, price: Math.round(pr * 100) / 100 });
    setQ(''); setSel(null); setQty(''); setPrice('');
  };
  return (
    <div className="space-y-2">
      <div className="relative">
        <input className={`w-full p-3 bg-white border rounded-xl text-xs font-bold outline-none ${color}`} placeholder="পণ্যের নাম লিখে খুঁজুন..."
          value={sel ? sel.name : q} onChange={e => { setSel(null); setQ(e.target.value); }} />
        {list.length > 0 && (
          <div className="absolute z-[700] left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-56 overflow-y-auto">
            {list.map(p => (
              <div key={p.id} onClick={() => { setSel(p); setPrice(String(Number(p.tp) > 0 ? p.tp : (p.mrp || ''))); }} className="p-3 text-xs font-bold hover:bg-slate-50 cursor-pointer flex justify-between">
                <span>{p.name}</span><span className="text-slate-400">TP ৳{p.tp ?? '-'}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <input type="number" min="1" className={`w-1/3 p-3 bg-white border rounded-xl text-xs font-black text-center outline-none ${color}`} placeholder="পিস" value={qty} onChange={e => setQty(e.target.value)} />
        <input type="number" min="0" className={`w-1/3 p-3 bg-white border rounded-xl text-xs font-black text-center outline-none ${color}`} placeholder="প্রতি পিস ৳" value={price} onChange={e => setPrice(e.target.value)} />
        <button type="button" onClick={add} className={`w-1/3 rounded-xl text-[11px] font-black text-white ${btn}`}>+ যোগ</button>
      </div>
    </div>
  );
};

const Lines: React.FC<{ lines: ExtraLine[]; onRemove: (i: number) => void }> = ({ lines, onRemove }) => (
  <div className="space-y-1">
    {lines.map((l, i) => (
      <div key={i} className="flex justify-between items-center text-[11px] font-bold bg-white rounded-lg px-3 py-2 border border-slate-100">
        <span className="truncate pr-2">{l.name} — {l.qty} পিস × {tk(l.price)}</span>
        <span className="flex items-center gap-2 shrink-0"><b>{tk(l.qty * l.price)}</b><button type="button" onClick={() => onRemove(i)} className="text-rose-500 font-black px-1">✕</button></span>
      </div>
    ))}
  </div>
);

const DepositExtras: React.FC<Props> = ({ company, value, onChange, small, onSubmit, submitting, cash }) => {
  const t = extrasTotals(value);
  const [open, setOpen] = useState<boolean>(t.total > 0);
  const [products, setProducts] = useState<any[]>([]);
  useEffect(() => { if (open && company) db.getProducts(company).then(setProducts).catch(() => setProducts([])); }, [open, company]);
  useEffect(() => { if (t.total > 0) setOpen(true); }, [t.total]);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`w-full ${small ? 'p-3 text-[10px]' : 'p-4 text-[11px]'} bg-indigo-50 border-2 border-dashed border-indigo-200 rounded-2xl font-black text-indigo-700 text-left`}>
        🔁🎁↩️ টাকার সাথে রিপ্লেস মাল, গিফট বা ফেরত মাল আছে? এখানে চাপুন
      </button>
    );
  }
  return (
    <div className={`bg-indigo-50 border-2 border-indigo-100 rounded-[1.5rem] ${small ? 'p-3' : 'p-5'} space-y-4 text-slate-800`}>
      <div className="flex justify-between items-start gap-2">
        <p className="text-[10px] font-bold text-indigo-700 leading-relaxed">উপরের ঘরে শুধু হাতে পাওয়া নগদ টাকা লিখুন। নিচের অংশগুলোতেও দোকানের বাকি কমবে, কিন্তু আদায়ে নগদ হিসেবে ধরা হবে না।</p>
        {t.total === 0 && <button type="button" onClick={() => setOpen(false)} className="text-slate-400 font-black text-sm">✕</button>}
      </div>

      <div className="space-y-2">
        <p className="text-[11px] font-black text-indigo-800">🔁 ভাঙা রিপ্লেস মাল নিয়ে টাকা কেটে দিয়েছি</p>
        <Lines lines={value.replace} onRemove={i => onChange({ ...value, replace: value.replace.filter((_, j) => j !== i) })} />
        <LinePicker products={products} color="border-indigo-200" btn="bg-indigo-600" onAdd={l => onChange({ ...value, replace: [...value.replace, l] })} />
        <p className="text-[9px] font-bold text-indigo-500">এই মাল রিপ্লেসের তালিকায় "হাতে আছে, কোম্পানিতে পাঠানো বাকি" হিসেবে উঠবে।</p>
      </div>

      <div className="space-y-2 border-t border-indigo-100 pt-3">
        <p className="text-[11px] font-black text-pink-700">🎁 গিফট বাবদ বাদ দিয়েছি</p>
        <div className="flex gap-2">
          <input type="number" min="0" className="w-1/3 p-3 bg-white border border-pink-200 rounded-xl text-xs font-black text-center outline-none" placeholder="৳ কত" value={value.gift ? String(value.gift) : ''} onChange={e => onChange({ ...value, gift: Math.max(0, Number(e.target.value) || 0) })} />
          <input className="flex-1 p-3 bg-white border border-pink-200 rounded-xl text-xs font-bold outline-none" placeholder="কীসের গিফট (না লিখলেও চলবে)" value={value.gift_note || ''} onChange={e => onChange({ ...value, gift_note: e.target.value })} />
        </div>
        <p className="text-[9px] font-bold text-pink-500">গিফট খরচের খাতায় দোকানের নামসহ উঠবে, লাভ থেকে বাদ যাবে।</p>
      </div>

      <div className="space-y-2 border-t border-indigo-100 pt-3">
        <p className="text-[11px] font-black text-teal-700">↩️ ভালো মাল ফেরত নিয়েছি (টাকা কেটে)</p>
        <Lines lines={value.ret} onRemove={i => onChange({ ...value, ret: value.ret.filter((_, j) => j !== i) })} />
        <LinePicker products={products} color="border-teal-200" btn="bg-teal-600" onAdd={l => onChange({ ...value, ret: [...value.ret, l] })} />
        <p className="text-[9px] font-bold text-teal-600">ফেরত মাল গুদামের স্টকে যোগ হবে, বিক্রি থেকে বাদ যাবে।</p>
      </div>

      {t.total > 0 && (
        <div className="bg-white rounded-xl p-3 text-[11px] font-black flex justify-between border border-indigo-100">
          <span>নগদ ছাড়া মোট</span><span className="text-indigo-700">{tk(t.total)}</span>
        </div>
      )}
      {t.total > 0 && onSubmit && (
        <div className="space-y-2">
          <p className="text-[11px] font-black text-amber-700">⚠️ "+ যোগ" চাপলে শুধু তালিকায় ওঠে, এখনো পাঠানো হয়নি। নিচের সবুজ বোতাম চাপুন, তাহলে অ্যাডমিনের "অপেক্ষমাণ রিকোয়েস্ট" তালিকায় APPROVE-এর জন্য যাবে।</p>
          <button type="button" disabled={submitting} onClick={onSubmit} className="w-full bg-emerald-600 text-white py-4 rounded-2xl font-black text-sm shadow-lg disabled:opacity-40 active:scale-95">
            {submitting ? 'পাঠানো হচ্ছে...' : `✅ অনুমোদনের জন্য পাঠান (নগদ ${tk(cash || 0)} + ${tk(t.total)})`}
          </button>
        </div>
      )}
    </div>
  );
};

export default DepositExtras;
