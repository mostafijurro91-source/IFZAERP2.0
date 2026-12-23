import { notifyPush } from '../lib/push';
import React, { useState, useEffect, useMemo } from 'react';
import { supabase, mapToDbCompany, bdToday, bdDayStart, bdDayEnd } from '../lib/supabase';
import { Company, User, CompanyRecord } from '../types';
import { getWaiverMax, requestShort, emptyExtras, extrasTotals, hasExtras, extrasMeta, extrasSummary, requestExtras, nonCashKind, DepositExtras as Extras } from '../lib/waiver';
import DepositExtras from './DepositExtras';

interface DeliveryHubProps {
  company: Company;
  user: User;
  companies: CompanyRecord[];
}

const DeliveryHub: React.FC<DeliveryHubProps> = ({ company, user, companies }) => {
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [depositAmount, setDepositAmount] = useState<Record<string, string>>({});
  const [shortAmount, setShortAmount] = useState<Record<string, string>>({});   // দোকান কত টাকা কম দিল (মকুব)
  const [waiverMax, setWaiverMax] = useState<number>(20);
  const [extrasMap, setExtrasMap] = useState<Record<string, Extras>>({});   // রিপ্লেস মাল / গিফট / ফেরত মাল (নগদ নয়)
  const isAdmin = user.role === 'ADMIN';
  useEffect(() => { getWaiverMax().then(setWaiverMax); }, []);
  const [isSaving, setIsSaving] = useState(false);
  
  const [selectedDate, setSelectedDate] = useState(bdToday());
  const [selectedCompany, setSelectedCompany] = useState<string>('ALL');

  useEffect(() => {
    fetchReportStyleData();
  }, [company, selectedDate, selectedCompany]);

  const fetchReportStyleData = async () => {
    try {
      setLoading(true);
      
      const startOfDay = bdDayStart(selectedDate);
      const endOfDay = bdDayEnd(selectedDate);

      let query = supabase
        .from('transactions')
        .select(`
          *,
          customers!inner (id, name, phone, address, lat, lng)
        `)
        .eq('payment_type', 'DUE') 
        .gte('created_at', startOfDay)
        .lte('created_at', endOfDay)
        .order('created_at', { ascending: true });

      if (selectedCompany !== 'ALL') {
        query = query.eq('company', mapToDbCompany(selectedCompany));
      }

      const { data: rawData, error } = await query;
      if (error) throw error;
      // মেমো সংশোধনী আলাদা মেমো নয়: তালিকায় দেখাই না, আসল মেমোর টাকা সংশোধনের পরের টাকা ধরি
      const data = (rawData || [])
        .filter((m: any) => !(m.meta?.memo_edit === true || m.meta?.memo_edit === 'true'))
        .filter((m: any) => !(m.meta?.deposit_return === true || m.meta?.deposit_return === 'true'))   // জমার সাথে ফেরত মালের মেমো ডেলিভারির কাজ নয়
        .map((m: any) => (Number(m.meta?.edit_count) > 0 && m.meta?.current_amount !== undefined && m.meta?.current_amount !== null
          ? { ...m, amount: Number(m.meta.current_amount), original_amount: m.amount } : m));

      // আজকের ডেলিভারি টাস্ক এবং কালকেশন রিকোয়েস্ট ফিল্টার করে আনা
      const memoIds = data?.map(m => m.id) || [];
      // ক্রম মিলিয়ে নেওয়া: ১) delivery_tasks ২) অনুমোদিত আদায় ৩) অপেক্ষমাণ জমার অনুরোধ
      // (আগে ২ আর ৩ উল্টে যেত, তাই জমা দিলেও মেমো 'অনুমোদনের অপেক্ষায়' বা 'সম্পন্ন' দেখাত না)
      const [{ data: deliveryLog }, { data: approvedColl }, { data: collectionRequests }] = await Promise.all([
        supabase.from('delivery_tasks').select('*').in('order_id', memoIds),
        // অনুমোদিত আদায়: কালেকশন লেনদেনের meta.dh_memo_id দিয়ে মেমোর সাথে যুক্ত
        memoIds.length ? supabase.from('transactions').select('amount, meta').eq('payment_type', 'COLLECTION').in('meta->>dh_memo_id', memoIds.map(String)) : Promise.resolve({ data: [] as any[] }),
        supabase.from('collection_requests').select('*').eq('status', 'PENDING').in('customer_id', data?.map(m => m.customer_id) || [])
      ]);
      // এই মেমোগুলোর মকুব (অ্যাডমিন অনুমোদিত, meta.memo_ref দিয়ে যুক্ত)
      const { data: waivers } = memoIds.length
        ? await supabase.from('transactions').select('amount, meta').eq('payment_type', 'COLLECTION').in('meta->>memo_ref', memoIds.map(String))
        : { data: [] as any[] };

      const mergedData = data?.map(memo => {
        const memoIdStr = String(memo.id).toLowerCase();
        
        // Match delivery log using case-insensitive ID comparison
        const dLog = deliveryLog?.find(d => String(d.order_id).toLowerCase() === memoIdStr);
        
        // Match pending collection requests using tag search
        const pendingReq = collectionRequests?.find(r => 
          r.submitted_by?.toLowerCase().includes(`[dh-memo-${memoIdStr}]`)
        );
        
        const hasPending = !!pendingReq;
        const collectorName = pendingReq ? (pendingReq.submitted_by.includes(']') ? pendingReq.submitted_by.split(']').pop()?.trim() : pendingReq.submitted_by) : '';
        
        // If dLog says COMPLETED, then it's finished. Otherwise check if it's pending approval.
        const approvedAmt = (approvedColl || []).filter((t: any) => String(t.meta?.dh_memo_id || '').toLowerCase() === memoIdStr)
          .reduce((s: number, t: any) => s + Number(t.amount || 0), 0);
        const waivedAmt = (waivers || []).filter((t: any) => t.meta?.waiver && String(t.meta?.memo_ref || '').toLowerCase() === memoIdStr)
          .reduce((s: number, t: any) => s + Number(t.amount || 0), 0);
        // রিপ্লেস মাল নিয়ে টাকা কাটা / গিফট (নগদ নয়, কিন্তু মেমোর টাকা মিটেছে)
        const nonCashAmt = (waivers || []).filter((t: any) => nonCashKind({ payment_type: 'COLLECTION', meta: t.meta }) && String(t.meta?.memo_ref || '').toLowerCase() === memoIdStr)
          .reduce((s: number, t: any) => s + Number(t.amount || 0), 0);
        let status = 'PENDING';
        if (dLog?.status === 'COMPLETED' || approvedAmt > 0 || nonCashAmt > 0) status = 'COMPLETED';
        else if (hasPending) status = 'PENDING_APPROVAL';
        
        return {
          ...memo,
          status,
          collected: approvedAmt || dLog?.collected_amount || 0,
          pendingAmount: pendingReq?.amount || 0,
          pendingShort: requestShort(pendingReq),
          pendingExtras: pendingReq ? requestExtras(pendingReq) : null,
          waived: waivedAmt,
          nonCash: nonCashAmt,
          collectorName: collectorName
        };
      });

      setTasks(mergedData || []);
    } catch (err: any) {
      console.error("Data fetch failed:", err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeposit = async (memo: any) => {
    const amount = parseFloat(depositAmount[memo.id] || "0") || 0;
    const ex: Extras = extrasMap[memo.id] || emptyExtras();
    const exOn = hasExtras(ex);
    if (amount < 0 || (amount === 0 && !exOn)) { alert("সঠিক টাকা লিখুন"); return; }
    const shortRaw = (shortAmount[memo.id] || "").trim();
    const short = shortRaw ? parseFloat(shortRaw) : 0;
    if (isNaN(short) || short < 0) { alert("'কত টাকা কম দিল' ঘরে সঠিক অঙ্ক দিন, না হলে খালি রাখুন"); return; }
    if (short > 0 && !isAdmin && short > waiverMax) { alert(`এক বারে সর্বোচ্চ ৳${waiverMax} কম লেখা যায়। এর বেশি হলে কম অংশটা দোকানের বাকিতে থাকবে।`); return; }
    if (short > 0 && !confirm(`জমা ৳${amount} আর দোকান কম দিয়েছে ৳${short}।\nঅ্যাডমিন অনুমোদন করলে এই ৳${short} মকুব হিসেবে আলাদা লেখা থাকবে। ঠিক আছে?`)) return;
    if (exOn && !confirm(`হাতে পাওয়া নগদ: ৳${amount.toLocaleString()}\n${extrasSummary(ex).split(' • ').join('\n')}\n\nদোকানের বাকি কমবে মোট ৳${(amount + extrasTotals(ex).total + short).toLocaleString()}, কিন্তু আদায়ে উঠবে শুধু নগদ ৳${amount.toLocaleString()}। ঠিক আছে?`)) return;

    try {
      setIsSaving(true);
      const dbCo = mapToDbCompany(memo.company);

      // ১. কালেকশন রিকোয়েস্টে পাঠানো (DH-MEMO ট্যাগ সহ)
      const { data: crData, error } = await supabase.from('collection_requests').insert([{
        customer_id: memo.customer_id,
        amount: amount,
        company: dbCo,
        status: 'PENDING',
        submitted_by: `[DH-MEMO-${memo.id}] ${user.name || 'Unknown Staff'}`,
        meta: (short > 0 || exOn) ? { ...(short > 0 ? { short: Math.round(short * 100) / 100 } : {}), ...(exOn ? extrasMeta(ex) : {}) } : null,
      }]).select('id').single();

      if (error) throw error;
      if (crData?.id) notifyPush('collection', crData.id);

      alert(exOn
        ? `অনুমোদনের জন্য পাঠানো হয়েছে ✅\nএখনো দোকানের বাকি থেকে কিছুই কাটা হয়নি। অ্যাডমিন অনুমোদন দিলে তবেই ৳${(amount + extrasTotals(ex).total + short).toLocaleString()} কমবে।`
        : "কালেকশন রিকোয়েস্ট পাঠানো হয়েছে! অ্যাডমিন এটি আপলোড করলে সাকসেসফুল হবে। ✅");
      setDepositAmount(prev => ({ ...prev, [memo.id]: "" }));
      setShortAmount(prev => ({ ...prev, [memo.id]: "" }));
      setExtrasMap(prev => ({ ...prev, [memo.id]: emptyExtras() }));
      fetchReportStyleData();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const stats = useMemo(() => {
    const sortedTasks = [...tasks];
    const totalHandled = tasks.reduce((sum, t) => sum + Number(t.collected || 0) + Number(t.pendingAmount || 0), 0);
    
    // Dynamic company-based stats
    const coStats: Record<string, number> = {};
    tasks.forEach(t => {
      const coName = mapToDbCompany(t.company);
      coStats[coName] = (coStats[coName] || 0) + Number(t.collected || 0) + Number(t.pendingAmount || 0);
    });

    const doneCount = tasks.filter(t => t.status === 'COMPLETED' || t.status === 'PENDING_APPROVAL').length;
    const totalCount = tasks.length;
    const progress = totalCount > 0 ? (doneCount / totalCount) * 100 : 0;
    
    return { total: totalHandled, coStats, completed: doneCount, totalCount, progress };
  }, [tasks]);

  return (
    <div className="min-h-screen bg-white pb-20 font-sans text-black">
      {/* তারিখ ও কোম্পানি ফিল্টার বার */}
      <div className="bg-slate-900 p-6 border-b border-white/10 sticky top-0 z-20 flex justify-between items-center shadow-xl flex-wrap gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-blue-600 rounded-2xl flex items-center justify-center text-white font-black italic shadow-lg">DH</div>
          <div>
            <h2 className="text-xl font-black italic uppercase text-white tracking-tight">Delivery Hub</h2>
            <p className="text-[10px] font-bold text-blue-400 uppercase tracking-widest">{selectedCompany === 'ALL' ? 'Multi-Company Network' : selectedCompany}</p>
          </div>
        </div>
        
        <div className="flex gap-4 items-center flex-wrap">
          <select 
            className="p-3 bg-white/10 border border-white/20 rounded-xl font-black text-xs text-white outline-none focus:border-blue-500 transition-all cursor-pointer"
            value={selectedCompany}
            onChange={(e) => setSelectedCompany(e.target.value)}
          >
            <option value="ALL" className="text-black">সবগুলো কোম্পানি (All)</option>
            {companies.map(co => (
              <option key={co.id} value={co.name} className="text-black">{co.name}</option>
            ))}
          </select>
          
          <input 
            type="date" 
            className="p-3 bg-white/10 border border-white/20 rounded-xl font-black text-xs text-white outline-none focus:border-blue-500 transition-all cursor-pointer"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
          />
          <button 
            onClick={() => fetchReportStyleData()}
            className="p-3 bg-white text-black rounded-xl font-black text-[10px] uppercase hover:bg-blue-500 hover:text-white transition-all shadow-lg active:scale-95"
          >
            রিফ্রেশ (↻)
          </button>
        </div>
      </div>

      <div className="p-4 md:p-8 space-y-8">
        {/* 📊 COLLECTION SUMMARY CARD */}
        {!loading && tasks.length > 0 && (
          <div className="bg-slate-900 rounded-[3rem] p-8 text-white shadow-2xl relative overflow-hidden group">
            <div className="absolute top-0 right-0 w-64 h-64 bg-blue-600/10 rounded-full -mr-32 -mt-32 blur-3xl group-hover:bg-blue-600/20 transition-all duration-700"></div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 relative z-10">
              <div className="space-y-2 border-r border-white/10">
                <p className="text-[10px] font-black text-blue-400 uppercase tracking-widest italic">আজকের মোট কালেকশন</p>
                <p className="text-4xl font-black italic tracking-tighter">৳{stats.total.toLocaleString()}</p>
                <div className="flex items-center gap-2 mt-2">
                  <div className="flex-1 h-1.5 bg-white/10 rounded-full overflow-hidden">
                    <div className="h-full bg-blue-500 rounded-full transition-all duration-1000" style={{ width: `${stats.progress}%` }}></div>
                  </div>
                  <span className="text-[10px] font-black text-slate-400">{Math.round(stats.progress)}%</span>
                </div>
              </div>
              
               <div className="grid grid-cols-1 gap-4 lg:col-span-3">
                  <div className="flex flex-wrap gap-8 items-center bg-white/5 p-4 rounded-3xl border border-white/5">
                     {Object.entries(stats.coStats).map(([coName, total]) => (
                       <React.Fragment key={coName}>
                         <div className="space-y-1">
                           <p className="text-[9px] font-black text-slate-400 uppercase">{coName}</p>
                           <p className="text-lg font-black italic">৳{total.toLocaleString()}</p>
                         </div>
                         <div className="w-px h-10 bg-white/10 last:hidden"></div>
                       </React.Fragment>
                     ))}
                     
                     <div className="ml-auto flex items-center gap-4">
                       <div className="text-right">
                         <p className="text-[9px] font-black text-slate-400 uppercase">Delivery Progress</p>
                         <p className="text-base font-black italic text-emerald-400">{stats.completed}/{stats.totalCount} <span className="text-[10px] text-slate-500">Memos</span></p>
                       </div>
                       <div className="w-12 h-12 rounded-full border-4 border-emerald-500/20 flex items-center justify-center relative">
                         <svg className="w-full h-full transform -rotate-90">
                           <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="4" fill="transparent" className="text-white/5" />
                           <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="4" fill="transparent" className="text-emerald-500" strokeDasharray={126} strokeDashoffset={126 - (126 * stats.progress) / 100} />
                         </svg>
                         <span className="absolute text-[8px] font-black">✔</span>
                       </div>
                     </div>
                  </div>
               </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center py-32 space-y-4">
            <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
            <p className="font-black text-slate-400 uppercase italic tracking-[0.3em] text-[10px]">Synchronizing Delivery Hub Nodes...</p>
          </div>
        ) : (
          <div className="bg-white rounded-[2rem] shadow-2xl overflow-hidden border-2 border-slate-100 italic transition-all">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-slate-900 text-white text-[10px] font-black uppercase italic tracking-widest">
                    <th className="p-5 text-center w-16 border-r border-white/10">Sl</th>
                    <th className="p-5 text-left border-r border-white/10">দোকান ও ঠিকানা (Customer Details)</th>
                    <th className="p-5 text-center w-32 border-r border-white/10">কোম্পানি</th>
                    <th className="p-5 text-right w-40 border-r border-white/10">মেমো বিল</th>
                    <th className="p-5 text-center w-64">সংগ্রহ (Collection Status)</th>
                  </tr>
                </thead>
                <tbody className="text-[12px] font-bold italic">
                  {/* অনুমোদন হয়ে যাওয়া মেমোও তালিকায় থাকে, সবুজ "Complete" লেখা দেখায় */}
                  {tasks.length > 0 ? (
                    tasks.map((memo, idx) => (
                      <tr key={memo.id} className={`border-b border-slate-100 transition-all ${memo.status === 'COMPLETED' ? 'bg-emerald-50/60' : 'hover:bg-slate-50'}`}>
                        <td className="p-5 text-center font-black border-r border-slate-100">
                          {(idx + 1).toString().padStart(2, '0')}
                        </td>
                        <td className="p-5 border-r border-slate-100">
                          <div className="flex flex-col">
                            <span className={`text-base font-black uppercase italic ${memo.status === 'COMPLETED' ? 'text-slate-400' : 'text-slate-800'}`}>
                              {memo.customers?.name}
                            </span>
                            <span className="text-[10px] text-slate-400 font-bold mt-1 uppercase tracking-tight italic">
                              📍 {memo.customers?.address}
                            </span>
                          </div>
                        </td>
                        <td className="p-5 text-center border-r border-slate-100">
                           <span className={`px-4 py-1.5 rounded-full font-black text-[9px] uppercase italic tracking-tighter ${
                             mapToDbCompany(memo.company) === 'Transtec' ? 'bg-blue-50 text-blue-600 border border-blue-100' :
                             mapToDbCompany(memo.company) === 'SQ Light' ? 'bg-amber-50 text-amber-600 border border-amber-100' :
                             'bg-emerald-50 text-emerald-600 border border-emerald-100'
                           }`}>
                             {memo.company}
                           </span>
                        </td>
                        <td className="p-5 text-right border-r border-slate-100 font-black italic text-lg decoration-slate-400">
                          {memo.original_amount !== undefined && <span className="block text-[11px] text-slate-400 line-through">৳{Number(memo.original_amount).toLocaleString()}</span>}
                          ৳{Number(memo.amount).toLocaleString()}
                          {memo.original_amount !== undefined && <span className="block text-[9px] text-amber-700 not-italic">✏️ সংশোধিত</span>}
                        </td>
                        <td className="p-5">
                          {memo.status === 'PENDING' ? (
                            <div className="flex flex-col gap-2 bg-slate-100 p-2 rounded-2xl border-2 border-slate-200">
                              <input 
                                type="number" 
                                placeholder="টাকা লিখুন" 
                                className="w-full p-4 sm:p-3 bg-white border border-slate-300 rounded-xl font-black text-sm text-emerald-600 outline-none focus:border-emerald-500 shadow-inner"
                                value={depositAmount[memo.id] || ""}
                                onChange={(e) => setDepositAmount({...depositAmount, [memo.id]: e.target.value})}
                              />
                              <input
                                type="number"
                                min="0"
                                placeholder="🤝 কত টাকা কম দিল? (না দিলে খালি)"
                                className="w-full p-3 bg-amber-50 border border-amber-200 rounded-xl font-black text-xs text-amber-700 outline-none focus:border-amber-500"
                                value={shortAmount[memo.id] || ""}
                                onChange={(e) => setShortAmount({...shortAmount, [memo.id]: e.target.value})}
                              />
                              {(() => {
                                const paid = (parseFloat(depositAmount[memo.id] || "0") || 0) + extrasTotals(extrasMap[memo.id] || emptyExtras()).total;
                                const gap = Math.round((Number(memo.amount) - paid) * 100) / 100;
                                if (!(paid > 0) || gap <= 0 || shortAmount[memo.id]) return null;
                                if (!isAdmin && gap > waiverMax) return <span className="text-[9px] font-bold text-slate-500 px-1">মেমো থেকে ৳{gap} কম। এটা বাকিতে থাকবে।</span>;
                                return (
                                  <button type="button" onClick={() => setShortAmount({...shortAmount, [memo.id]: String(gap)})} className="text-[10px] font-black text-amber-700 bg-amber-100 rounded-lg px-3 py-2 text-left">
                                    মেমো থেকে ৳{gap} কম। এটা মকুব হিসেবে লিখতে চাপুন
                                  </button>
                                );
                              })()}
                              <DepositExtras small company={memo.company} value={extrasMap[memo.id] || emptyExtras()} onChange={v => setExtrasMap(prev => ({ ...prev, [memo.id]: v }))} />
                              <button 
                                onClick={() => handleDeposit(memo)}
                                disabled={isSaving}
                                title={hasExtras(extrasMap[memo.id] || emptyExtras()) ? 'অ্যাডমিন অনুমোদন দিলে তবেই বাকি কমবে' : undefined}
                                className="w-full sm:w-auto bg-slate-900 hover:bg-blue-600 text-white px-8 py-4 sm:py-0 rounded-xl font-black uppercase text-[11px] sm:text-[10px] italic shadow-lg active:scale-95 transition-all whitespace-nowrap min-h-[50px] sm:min-h-0"
                              >
                                {isSaving ? '...' : 'জমা দিন'}
                              </button>
                            </div>
                          ) : memo.status === 'PENDING_APPROVAL' ? (
                            <div className="flex items-center justify-between px-4 py-3 bg-amber-50 border border-amber-100 rounded-2xl">
                              <div className="flex flex-col">
                                <span className="text-[9px] font-black text-amber-600 uppercase tracking-widest italic animate-pulse">Pending Approval</span>
                                <span className="text-[8px] font-bold text-slate-400 mt-1 uppercase">Collector: {memo.collectorName || 'Staff'}</span>
                                {memo.pendingShort > 0 && <span className="text-[9px] font-black text-amber-600 mt-1">🤝 কম দিয়েছে ৳{memo.pendingShort}</span>}
                                {memo.pendingExtras && hasExtras(memo.pendingExtras) && <span className="text-[9px] font-black text-indigo-600 mt-1">{extrasSummary(memo.pendingExtras)}</span>}
                              </div>
                              <span className="w-8 h-8 rounded-full bg-amber-200 flex items-center justify-center text-amber-700 animate-spin-slow">⏳</span>
                            </div>
                          ) : memo.status === 'COMPLETED' ? (
                            <div className="flex items-center justify-between px-4 py-3 bg-emerald-100 border-2 border-emerald-400 rounded-2xl">
                              <div className="flex flex-col">
                                <span className="text-sm font-black text-emerald-700 uppercase tracking-widest">✅ Complete</span>
                                <span className="text-[10px] font-bold text-emerald-700 mt-1">নগদ আদায় ৳{Number(memo.collected || 0).toLocaleString()}{Number(memo.waived || 0) > 0 ? ` • মকুব ৳${Number(memo.waived).toLocaleString()}` : ''}{Number(memo.nonCash || 0) > 0 ? ` • রিপ্লেস/গিফট ৳${Number(memo.nonCash).toLocaleString()}` : ''}</span>
                              </div>
                              <span className="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center text-white font-black">✓</span>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="p-32 text-center">
                        <div className="flex flex-col items-center space-y-4">
                          <span className="text-6xl animate-bounce">✅</span>
                          <p className="text-xl font-black uppercase italic tracking-widest text-slate-800">Mission Accomplished</p>
                          <p className="text-[10px] font-bold text-slate-500 uppercase">সবগুলো কালেকশন সম্পন্ন হয়েছে অথবা কোনো ডাটা নেই</p>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      
      {/* Footer Info */}
      <div className="max-w-6xl mx-auto mt-12 px-8 flex justify-between items-center opacity-30 group hover:opacity-100 transition-all border-t border-slate-100 pt-8">
        <div className="text-[8px] font-black uppercase italic space-y-1">
          <p>Global Network: {selectedCompany}</p>
          <p>Last Data Sync: {new Date().toLocaleTimeString('bn-BD')}</p>
          <p>Operator: {user.name} ({user.role})</p>
        </div>
        <div className="text-right">
           <p className="text-[8px] font-black uppercase tracking-[0.5em] text-blue-600">IFZA ERP CORE ENGINE v5.0.0</p>
           <p className="text-[7px] font-bold text-slate-400 mt-1 uppercase tracking-widest">© 2026 IFZA ELECTRONICS GR • ALL RIGHTS RESERVED</p>
        </div>
      </div>
    </div>
  );
};

export default DeliveryHub;
