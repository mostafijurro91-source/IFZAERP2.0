import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';

// 📍 এরিয়া বাছাই (মালিকের কথা, ৩১ ডিসেম্বর): আগের সব এরিয়া তালিকায় থাকবে, রুটের ক্রমে (শনি → বৃহস্পতি),
// খুঁজে বাছা যাবে, আর তালিকায় না থাকলে নতুন নাম লেখাও যাবে।
const DN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহস্পতি', 'শুক্র', 'শনি'];
const norm = (x: string) => String(x || '').normalize('NFC').replace(/\s+/g, '').toLowerCase();

export const AreaPicker: React.FC<{ value: string; onChange: (v: string) => void; areas: string[]; required?: boolean; className?: string }> = ({ value, onChange, areas, required, className }) => {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<any>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { supabase.rpc('ifza_route_groups').then(({ data, error }) => { if (!error && data) setGroups(data); }); }, []);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, []);
  const list = useMemo(() => {
    const all = Array.from(new Set(areas.map(a => String(a || '').trim()).filter(Boolean)));
    const seen = new Set<string>(); const out: { area: string; head?: string }[] = [];
    const push = (l: string[], head: string) => { let first = true; l.forEach(a => { const hit = all.find(x => norm(x) === norm(a)); if (hit && !seen.has(hit)) { seen.add(hit); out.push({ area: hit, head: first ? head : undefined }); first = false; } }); };
    if (groups) { [6, 0, 1, 2, 3, 4, 5].forEach(d => push(groups.days?.[String(d)] || [], `${DN[d]}বারের রুট`)); push(groups.offroute || [], 'রুটের বাইরে'); }
    push(all.filter(a => !seen.has(a)).sort(), 'অন্য এরিয়া');
    return out;
  }, [areas, groups]);
  const q = norm(value);
  const shown = q ? list.filter(o => norm(o.area).includes(q)).map(o => ({ area: o.area })) : list;
  const exact = list.some(o => norm(o.area) === q);
  return (
    <div className="relative" ref={box}>
      <input required={required} className={className} value={value} placeholder="এরিয়া বাছুন বা নতুন নাম লিখুন"
        onFocus={() => setOpen(true)} onChange={e => { onChange(e.target.value); setOpen(true); }} autoComplete="off" />
      <button type="button" onClick={() => setOpen(!open)} className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 px-2">▼</button>
      {value.trim() && !exact && <p className="text-[11px] font-bold text-amber-700 mt-1 ml-2">নতুন এরিয়া হিসেবে যোগ হবে: "{value.trim()}"</p>}
      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-[4100] bg-white border rounded-2xl shadow-2xl max-h-64 overflow-y-auto">
          {shown.length === 0 && <div className="p-3 text-xs text-slate-500">তালিকায় নেই, যা লিখেছেন সেটাই নতুন এরিয়া হবে।</div>}
          {shown.map((o: any, i: number) => (
            <React.Fragment key={o.area}>
              {o.head && <div className="px-3 pt-2 pb-1 text-[10px] font-black text-cyan-700 bg-cyan-50/60 border-t">{o.head}</div>}
              <div onMouseDown={e => { e.preventDefault(); onChange(o.area); setOpen(false); }}
                className={`px-3 py-2 text-sm font-bold cursor-pointer hover:bg-cyan-50 ${norm(o.area) === q ? 'bg-cyan-100' : ''}`}>
                <span className="text-slate-400 mr-2 text-xs">{i + 1}.</span>{o.area}
              </div>
            </React.Fragment>))}
        </div>)}
    </div>
  );
};

export default AreaPicker;
