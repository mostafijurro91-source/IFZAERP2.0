import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { orderAreas, useRouteGroups, areaRank } from '../lib/routeAreas';

// 📝 বছর শেষের হালনাগাদ ফর্ম: দোকানে গিয়ে নাম, ফোন আর বাকি মিলিয়ে নেওয়ার কাগজ।
// সব সময় এখনকার হিসাব থেকে নিজে তৈরি হয়। শুধু পড়ে, কিছু বদলায় না। শুধু অ্যাডমিন।

type Row = { customer_id: string; name: string; phone: string | null; proprietor_phone: string | null; address: string | null; company: string | null; due: number | null; last_at: string | null; last_coll: string | null; last_coll_amt?: number | null; last_coll_at?: string | null; last_memo_amt?: number | null; last_memo_at?: string | null };

const COS: [string, string][] = [['SQ Light', 'SQ Light'], ['SQ Cables', 'SQ Cables'], ['Transtec', 'Transtech']];
const BN_DIGITS: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
const norm = (p?: string | null) => (p || '').replace(/[০-৯]/g, d => BN_DIGITS[d]).replace(/[\s\-+().]/g, '');
const phoneIssue = (p?: string | null): string => {
  const raw = (p || '').trim(); const n = norm(p);
  if (!n) return 'নেই';
  if (/^(88)?01[3-9]\d{8}$/.test(n)) return /[০-৯]/.test(raw) ? 'বাংলা অঙ্কে লেখা' : '';
  if (!/^\d+$/.test(n)) return 'ভুল (অক্ষর আছে)';
  const core = n.startsWith('88') ? n.slice(2) : n;
  return core.length !== 11 ? `ভুল (${core.length} অঙ্ক)` : 'ভুল (01 দিয়ে শুরু নয়)';
};
const areaOf = (r: Row) => (r.address || '').trim() || 'ঠিকানা নেই';
const collector = (c?: string | null) => { const s = (c || '').trim(); return !s ? '—' : s === 'IFZA Super Admin' ? 'অফিস' : s; };
const bdDate = (iso?: string | null) => iso ? new Date(new Date(iso).getTime() + 6 * 3600 * 1000).toISOString().slice(0, 10).split('-').reverse().join('-') : '';
const money = (n: number) => Math.abs(n) < 0.5 ? '০ (মিলে গেছে)' : Math.abs(n) < 1 ? `৳${n.toFixed(2)}` : n < 0 ? `অগ্রিম ৳${Math.round(-n).toLocaleString('en-IN')}` : `৳${Math.round(n).toLocaleString('en-IN')}`;
const tkPlain = (n?: number | null) => n === null || n === undefined ? '' : `৳${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const todayBn = () => new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });

const YearEndForm: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [co, setCo] = useState<string>('ALL');
  const [withNone, setWithNone] = useState(false);   // লেনদেন নেই এমন দোকান চাইলে টিক দিয়ে যোগ করা যায়

  useEffect(() => {
    supabase.rpc('ifza_year_end_rows').then(({ data, error }) => {
      if (error) alert('হিসাব আনা যায়নি: ' + error.message);
      setRows((data as Row[]) || []); setLoading(false);
    });
  }, []);

  // একই নম্বর একাধিক দোকানে থাকলে চিহ্ন
  const dupPhones = useMemo(() => {
    const m: Record<string, Set<string>> = {};
    rows.forEach(r => { const n = norm(r.phone); if (n && /^(88)?01[3-9]\d{8}$/.test(n)) (m[n.slice(-11)] = m[n.slice(-11)] || new Set()).add(r.customer_id); });
    return m;
  }, [rows]);
  const issue = (r: Row) => { const f = phoneIssue(r.phone); if (f) return f; const n = norm(r.phone); return n && (dupPhones[n.slice(-11)]?.size || 0) > 1 ? 'অন্য দোকানেও একই নম্বর' : ''; };

  // মালিকের কথা (৩১ ডিসেম্বর): এরিয়া রুটের ক্রমে (শনি → বৃহস্পতি, তারপর রুটের বাইরে, তারপর অন্যগুলো)
  const routeGroups = useRouteGroups();
  const rank = useMemo(() => areaRank(orderAreas(rows.map(r => areaOf(r)), routeGroups)), [rows, routeGroups]);
  const byArea = (a: Row, b: Row) => (rank(areaOf(a)) - rank(areaOf(b))) || a.name.localeCompare(b.name, 'bn');
  const sections = useMemo(() => COS.filter(([k]) => co === 'ALL' || co === k).map(([k, label]) => {
    const list = rows.filter(r => r.company === k)
      .sort(byArea);
    const due = list.reduce((s, r) => s + Math.max(0, Number(r.due) || 0), 0);
    const adv = list.reduce((s, r) => s + Math.max(0, -(Number(r.due) || 0)), 0);
    return { key: k, label, list, due, adv, noPhone: list.filter(r => phoneIssue(r.phone) === 'নেই').length, bad: list.filter(r => { const f = issue(r); return f && f !== 'নেই'; }).length };
  }), [rows, co, dupPhones, rank]);
  const none = useMemo(() => rows.filter(r => !r.company).sort(byArea), [rows, rank]);

  const buildHtml = () => {
    // ছোট করে সাজানো: এক কোম্পানি এক টেবিলে, এলাকা মাঝে একটা রঙিন লাইন, প্রতি সারি ছোট কিন্তু লেখার জায়গা আছে
    const css = `@page { size: A4 landscape; margin: 7mm 7mm 8mm 7mm; }
      body { font-family: 'Hind Siliguri', 'Noto Sans Bengali', sans-serif; font-size: 9.5pt; line-height: 1.15; color: #000; margin: 0; }
      h1 { font-size: 13pt; margin: 0 0 1px 0; } .s { margin: 0 0 3px 0; font-size: 8.5pt; }
      table { border-collapse: collapse; width: 100%; table-layout: fixed; } thead { display: table-header-group; } tr { page-break-inside: avoid; }
      th, td { border: 0.6pt solid #777; padding: 1.5px 3px; vertical-align: top; overflow: hidden; }
      th { background: #eee; font-size: 8.5pt; text-align: left; font-weight: 600; }
      tbody td { height: 9.5mm; } td.n { text-align: right; white-space: nowrap; } td.w { background: #fffde7; }
      tr.area td { height: auto; background: #e8f0fe; font-weight: 700; font-size: 9pt; padding: 1px 4px; }
      .ph { font-size: 8.5pt; } .bad { color: #b00020; font-weight: 700; font-size: 8pt; } small { color: #444; font-size: 7.5pt; }
      .sum td, .sum th { height: auto; font-size: 8.5pt; } .page { page-break-before: always; }
      @media print { td.w, th, tr.area td { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }`;
    const d = (iso?: string | null) => { const x = bdDate(iso); return x ? x.slice(0, 6) + x.slice(8) : ''; };
    const flagTxt = (r: Row) => { const f = issue(r); return f ? ` <span class="bad">⚠ ${esc(f)}</span>` : ''; };
    const shopCell = (r: Row) => {
      let ph = esc((r.phone || '').trim()) || '—';
      if (r.proprietor_phone && norm(r.proprietor_phone) && norm(r.proprietor_phone) !== norm(r.phone)) ph += ` · মালিক ${esc(r.proprietor_phone)}`;
      return `${esc(r.name)}<br><span class="ph">${ph}</span>${flagTxt(r)}`;
    };
    const lastCell = (r: Row) => {
      const coll = r.last_coll_at ? `${esc(collector(r.last_coll))} <b>${tkPlain(r.last_coll_amt)}</b> · ${d(r.last_coll_at)}` : `<small>কোনো জমা নেই</small>`;
      const memo = r.last_memo_at ? `<br><small>মেমো ${tkPlain(r.last_memo_amt)} · ${d(r.last_memo_at)}</small>` : '';
      return coll + memo;
    };
    const cols = `<colgroup><col style="width:3%"><col style="width:20%"><col style="width:8%"><col style="width:15%"><col style="width:16%"><col style="width:12%"><col style="width:9%"><col style="width:17%"></colgroup>`;
    const head = `<thead><tr><th>ক্রম</th><th>দোকান ও ফোন (এখন)</th><th>ERP-তে বাকি</th><th>শেষ জমা / শেষ মেমো</th><th>সঠিক নাম / মালিকের নাম</th><th>সঠিক ফোন</th><th>দোকান যত বাকি মানে</th><th>দোকানদারের সই / মন্তব্য</th></tr></thead>`;
    const P: string[] = [`<html><head><meta charset="utf-8"><title>হালনাগাদ ফর্ম ${todayBn()}</title>
      <link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700&display=swap" rel="stylesheet"><style>${css}</style></head><body>`];
    // সারসংক্ষেপ প্রথম কোম্পানির পাতার উপরেই, আলাদা পাতা নয়
    const sum: string[] = [`<table class="sum" style="width:70%;margin-bottom:4px"><tr><th>কোম্পানি</th><th>দোকান</th><th>মোট বাকি</th><th>অগ্রিম</th><th>ফোন নেই</th><th>ফোন সন্দেহজনক</th></tr>`];
    sections.forEach(s => sum.push(`<tr><td>${s.label}</td><td class="n">${s.list.length}</td><td class="n">৳${Math.round(s.due).toLocaleString('en-IN')}</td><td class="n">৳${Math.round(s.adv).toLocaleString('en-IN')}</td><td class="n">${s.noPhone}</td><td class="n">${s.bad}</td></tr>`));
    if (withNone) sum.push(`<tr><td>লেনদেন নেই এমন দোকান</td><td class="n">${none.length}</td><td></td><td></td><td class="n">${none.filter(r => phoneIssue(r.phone) === 'নেই').length}</td><td class="n">${none.filter(r => { const f = issue(r); return f && f !== 'নেই'; }).length}</td></tr>`);
    sum.push(`</table><p class="s">⚠ = নম্বর নেই, অঙ্ক কম/বেশি, ০১ দিয়ে শুরু নয়, বাংলা অঙ্কে লেখা, বা অন্য দোকানেও একই নম্বর। হলুদ ঘর দোকানে গিয়ে পূরণ করুন; নাম ঠিক থাকলে ✓ দিন। বুকিং অগ্রিম বাকির মধ্যে নেই।</p>`);
    sections.forEach((s, si) => {
      P.push(`<div class="${si ? 'page' : ''}"><h1>বছর শেষের হালনাগাদ ফর্ম — ${s.label}</h1>`);
      P.push(`<p class="s">${todayBn()} পর্যন্ত · দোকান <b>${s.list.length}</b>টা · মোট বাকি <b>৳${Math.round(s.due).toLocaleString('en-IN')}</b> · অগ্রিম ৳${Math.round(s.adv).toLocaleString('en-IN')} · ফোন নেই <b>${s.noPhone}</b> · সন্দেহজনক <b>${s.bad}</b></p>`);
      if (si === 0) P.push(sum.join(''));
      P.push(`<table>${cols}${head}<tbody>`);
      let area = ''; let i = 0;
      s.list.forEach(r => {
        const a = areaOf(r);
        if (a !== area) { P.push(`<tr class="area"><td colspan="8">এলাকা: ${esc(a)} (${s.list.filter(x => areaOf(x) === a).length}টা দোকান)</td></tr>`); area = a; }
        i++;
        P.push(`<tr><td class="n">${i}</td><td>${shopCell(r)}</td><td class="n">${money(Number(r.due) || 0)}</td><td>${lastCell(r)}</td><td class="w"></td><td class="w"></td><td class="w"></td><td class="w"></td></tr>`);
      });
      P.push('</tbody></table></div>');
    });
    if (withNone && none.length) {
      P.push(`<div class="page"><h1>যেসব দোকানের কোনো লেনদেন নেই</h1><p class="s">${none.length}টা দোকান ERP-তে আছে, কিন্তু কোনো কোম্পানিতে মেমো বা জমা নেই।</p>`);
      P.push(`<table><colgroup><col style="width:3%"><col style="width:24%"><col style="width:12%"><col style="width:20%"><col style="width:15%"><col style="width:26%"></colgroup><thead><tr><th>ক্রম</th><th>দোকান ও ফোন (এখন)</th><th>এলাকা</th><th>সঠিক নাম / মালিকের নাম</th><th>সঠিক ফোন</th><th>মন্তব্য (দোকান আছে / বন্ধ)</th></tr></thead><tbody>`);
      none.forEach((r, i) => P.push(`<tr><td class="n">${i + 1}</td><td>${shopCell(r)}</td><td>${esc((r.address || '').trim())}</td><td class="w"></td><td class="w"></td><td class="w"></td></tr>`));
      P.push('</tbody></table></div>');
    }
    P.push('</body></html>');
    return P.join('');
  };

  const printPdf = () => {
    const w = window.open('', '_blank');
    if (!w) { alert('নতুন পাতা খোলা যায়নি। ব্রাউজারে পপ-আপ চালু করে আবার চাপুন।'); return; }
    w.document.open(); w.document.write(buildHtml()); w.document.close();
    const go = () => { try { w.focus(); w.print(); } catch { /* ব্যবহারকারী নিজে প্রিন্ট চাপতে পারবেন */ } };
    const fonts: any = (w.document as any).fonts;
    if (fonts?.ready) fonts.ready.then(() => setTimeout(go, 300)); else setTimeout(go, 1500);
  };

  const downloadExcel = async () => {
    const XLSX: any = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const hdr = ['ক্রম', 'এলাকা', 'দোকানের নাম (এখন)', 'ফোন (এখন)', 'মালিকের ফোন (এখন)', 'ফোনে সমস্যা', 'ERP-তে বাকি (৳, মাইনাস = অগ্রিম)', 'শেষ জমা নিয়েছেন', 'শেষ জমার টাকা (৳)', 'শেষ জমার তারিখ', 'শেষ মেমোর টাকা (৳)', 'শেষ মেমোর তারিখ', 'সঠিক নাম / মালিকের নাম', 'সঠিক ফোন', 'দোকান যত বাকি মানে (৳)', 'মন্তব্য', 'দোকানের আইডি (বদলাবেন না)'];
    const sum = [['কোম্পানি', 'দোকান', 'মোট বাকি (৳)', 'অগ্রিম (৳)', 'ফোন নেই', 'ফোন সন্দেহজনক'],
      ...sections.map(s => [s.label, s.list.length, Math.round(s.due), Math.round(s.adv), s.noPhone, s.bad])];
    if (withNone) sum.push(['লেনদেন নেই এমন দোকান', none.length, '', '', none.filter(r => phoneIssue(r.phone) === 'নেই').length, none.filter(r => { const f = issue(r); return f && f !== 'নেই'; }).length]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[`বছর শেষের হালনাগাদ — ${todayBn()}`], [], ...sum]), 'সারসংক্ষেপ');
    const sheet = (list: Row[], withDue: boolean) => {
      const ws = XLSX.utils.aoa_to_sheet([hdr, ...list.map((r, i) => [i + 1, (r.address || '').trim(), r.name, (r.phone || '').trim(), (r.proprietor_phone || '').trim(), issue(r),
        withDue ? Number(r.due) || 0 : '', withDue ? collector(r.last_coll) : '', withDue && r.last_coll_amt != null ? Number(r.last_coll_amt) : '', withDue ? bdDate(r.last_coll_at) : '', withDue && r.last_memo_amt != null ? Number(r.last_memo_amt) : '', withDue ? bdDate(r.last_memo_at) : '', '', '', '', '', r.customer_id])]);
      ws['!cols'] = [6, 14, 26, 15, 15, 18, 16, 14, 13, 12, 13, 12, 26, 16, 14, 20, 38].map(wch => ({ wch }));
      return ws;
    };
    sections.forEach(s => XLSX.utils.book_append_sheet(wb, sheet(s.list, true), s.label));
    if (withNone) XLSX.utils.book_append_sheet(wb, sheet(none, false), 'লেনদেন নেই');
    XLSX.writeFile(wb, `IFZA-হালনাগাদ-ফর্ম-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="bg-white p-4 md:p-8 rounded-[2rem] shadow-xl border min-h-[70vh] space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button onClick={onBack} className="bg-slate-900 text-white px-6 py-4 rounded-2xl font-black text-xs">← ফিরে যান</button>
        <div className="flex flex-wrap items-center gap-2">
          <select value={co} onChange={e => setCo(e.target.value)} className="p-3 border rounded-xl text-sm font-black bg-white">
            <option value="ALL">তিন কোম্পানি একসাথে</option>
            {COS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <label className="flex items-center gap-2 text-xs font-bold text-slate-600 px-2">
            <input type="checkbox" checked={withNone} onChange={e => setWithNone(e.target.checked)} /> লেনদেন নেই এমন দোকানও
          </label>
          <button disabled={loading} onClick={printPdf} className="bg-emerald-600 text-white px-5 py-3 rounded-xl font-black text-xs disabled:opacity-50">🖨️ PDF / প্রিন্ট</button>
          <button disabled={loading} onClick={downloadExcel} className="bg-indigo-600 text-white px-5 py-3 rounded-xl font-black text-xs disabled:opacity-50">📊 Excel</button>
        </div>
      </div>

      <div>
        <h2 className="text-2xl font-black text-slate-900">📝 বছর শেষের হালনাগাদ ফর্ম</h2>
        <p className="text-sm font-bold text-slate-500">দোকানে গিয়ে নাম, ফোন নম্বর আর বাকি মিলিয়ে নেওয়ার কাগজ। সব সময় এখনকার হিসাব থেকে তৈরি হয়।</p>
        <p className="text-xs font-bold text-emerald-700 mt-1">PDF পেতে: "PDF / প্রিন্ট" চাপুন, প্রিন্টের পাতায় প্রিন্টার হিসেবে "Save as PDF" বেছে সেভ করুন।</p>
      </div>

      {loading ? <p className="p-10 text-center font-black text-slate-400">হিসাব আনা হচ্ছে…</p> : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {sections.map(s => (
              <div key={s.key} className="rounded-2xl border p-4 bg-slate-50">
                <p className="font-black text-slate-800">{s.label}</p>
                <p className="text-xl font-black text-rose-600">৳{Math.round(s.due).toLocaleString('en-IN')}</p>
                <p className="text-xs font-bold text-slate-500">{s.list.length}টা দোকান · ফোন নেই {s.noPhone} · সন্দেহজনক {s.bad}</p>
              </div>
            ))}
          </div>
          {withNone && <p className="text-xs font-bold text-slate-500">লেনদেন নেই এমন দোকান: {none.length}টা (ফোন নেই {none.filter(r => phoneIssue(r.phone) === 'নেই').length})</p>}
          {sections.map(s => (
            <div key={s.key} className="border rounded-2xl overflow-hidden">
              <p className="p-3 bg-slate-900 text-white font-black text-sm">{s.label}</p>
              <div className="max-h-[420px] overflow-y-auto divide-y">
                {s.list.map(r => {
                  const f = issue(r);
                  return (
                    <div key={r.customer_id} className="p-2 flex items-center gap-3 text-[13px]">
                      <span className="w-24 shrink-0 text-[11px] font-bold text-slate-400 truncate">{areaOf(r)}</span>
                      <span className="flex-1 min-w-0 font-black text-slate-800 truncate">{r.name}</span>
                      <span className={`w-36 shrink-0 text-[12px] ${f ? 'text-rose-600 font-black' : 'text-slate-600'}`}>{(r.phone || '').trim() || '—'}{f ? ` ⚠ ${f}` : ''}</span>
                      <span className="w-28 shrink-0 text-right font-black">{money(Number(r.due) || 0)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
};

export default YearEndForm;
