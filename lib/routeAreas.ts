import { useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';

// 🗺️ সব পাতায় এরিয়া একই ক্রমে (মালিকের কথা, ৩১ ডিসেম্বর: "সকল এরিয়ার যে ফাংশনগুলো রয়েছে সেগুলো একই রকম করো, রুট অনুযায়ী মিলিয়ে রাখো"):
// শনিবারের রুট → রবি → … → বৃহস্পতি (যাওয়ার সিরিয়াল ধরে), তারপর রুটের বাইরে, তারপর অন্য এরিয়া (বর্ণানুক্রমে)।
export const DAY_BN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহস্পতি', 'শুক্র', 'শনি'];
export const normArea = (x: string) => String(x || '').normalize('NFC').replace(/\s+/g, '').toLowerCase();

let cache: Promise<any> | null = null;
export const loadRouteGroups = () => {
  if (!cache) cache = Promise.resolve(supabase.rpc('ifza_route_groups')).then(({ data, error }: any) => (error ? null : data)).catch(() => null);
  return cache;
};

export const useRouteGroups = () => {
  const [g, setG] = useState<any>(null);
  useEffect(() => { let on = true; loadRouteGroups().then(d => { if (on) setG(d); }); return () => { on = false; }; }, []);
  return g;
};

export type AreaEntry = { area: string; head?: string; n: number; day?: number };

export const orderAreas = (areas: string[], groups: any): AreaEntry[] => {
  const all = Array.from(new Set(areas.map(a => String(a || '').trim()).filter(Boolean)));
  const seen = new Set<string>(); const out: AreaEntry[] = [];
  const push = (list: string[], head: string, day?: number) => {
    let first = true;
    list.forEach(a => { const hit = all.find(x => normArea(x) === normArea(a)); if (hit && !seen.has(hit)) { seen.add(hit); out.push({ area: hit, head: first ? head : undefined, n: 0, day }); first = false; } });
  };
  if (groups) { [6, 0, 1, 2, 3, 4, 5].forEach(d => push(groups.days?.[String(d)] || [], `${DAY_BN[d]}বারের রুট`, d)); push(groups.offroute || [], 'রুটের বাইরে'); }
  push(all.filter(a => !seen.has(a)).sort((a, b) => a.localeCompare(b, 'bn')), 'অন্য এরিয়া');
  return out.map((o, i) => ({ ...o, n: i + 1 }));
};

/** এরিয়ার তালিকা রুটের ক্রমে; খোঁজা হলে শিরোনাম ছাড়া মিলে যাওয়াগুলো */
export const useRouteAreaOrder = (areas: string[], search = '') => {
  const g = useRouteGroups();
  const ordered = useMemo(() => orderAreas(areas, g), [areas, g]);
  const q = normArea(search);
  return useMemo(() => (q ? ordered.filter(o => normArea(o.area).includes(q)).map(o => ({ ...o, head: undefined })) : ordered), [ordered, q]);
};

/** সাজানোর জন্য: এরিয়ার রুট-ক্রমের নম্বর (না থাকলে শেষে) */
export const areaRank = (ordered: AreaEntry[]) => {
  const m = new Map(ordered.map(o => [normArea(o.area), o.n]));
  return (a: string) => m.get(normArea(a)) ?? 99999;
};
