
import React, { useState, useEffect, useMemo } from 'react';
import { Company, UserRole, Product, User } from '../types';
import { supabase, mapToDbCompany, db } from '../lib/supabase';

interface ReplacementsProps {
  company: Company;
  role: UserRole;
  user: User;
}

const Replacements: React.FC<ReplacementsProps> = ({ company, role, user }) => {
  const [replacements, setReplacements] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [selectedRp, setSelectedRp] = useState<any>(null);
  const [actualQty, setActualQty] = useState<number>(0);
  const [isSaving, setIsSaving] = useState(false);

  // Claim Form State
  const [claimStep, setClaimStep] = useState(1);
  const [selectedCust, setSelectedCust] = useState<any>(null);
  const [custSearch, setCustSearch] = useState("");
  const [prodSearch, setProdSearch] = useState("");
  const [claimQty, setClaimQty] = useState<number>(1);

  // Date and Summary Filter State
  const [dateFilterType, setDateFilterType] = useState<'TODAY' | 'YESTERDAY' | 'CUSTOM' | 'ALL'>('TODAY');
  const [selectedSummaryDate, setSelectedSummaryDate] = useState<string>(() => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  });
  const [summarySearch, setSummarySearch] = useState("");
  const [selectedSummaryProduct, setSelectedSummaryProduct] = useState<string | null>(null);

  // Partial Send to Company State
  const [showSendModal, setShowSendModal] = useState(false);
  const [selectedRpForSend, setSelectedRpForSend] = useState<any>(null);
  const [sendToCompanyQty, setSendToCompanyQty] = useState<number>(1);
  const [challan, setChallan] = useState<string>('');
  // কোম্পানি থেকে ফেরত
  const [backRp, setBackRp] = useState<any>(null);
  const [backQty, setBackQty] = useState<number>(1);
  const [backMode, setBackMode] = useState<'STOCK' | 'CREDIT' | 'REJECT'>('STOCK');
  const [backAmount, setBackAmount] = useState<string>('');
  const [backNote, setBackNote] = useState<string>('');
  // নতুন ক্লেমে দোকানদারকে এখনই ভালো মাল দেওয়া হলো কিনা (দিলে স্টক কমবে)
  const [goodGiven, setGoodGiven] = useState<boolean>(true);
  const STATUS_BN: Record<string, string> = {
    PENDING: 'দোকান বলেছে', RECEIVED: 'হাতে পেয়েছি', SENT_TO_COMPANY: 'কোম্পানিতে পাঠানো',
    RETURNED_STOCK: 'ভালো মাল ফেরত (স্টকে)', RETURNED_CREDIT: 'টাকা/ক্রেডিট পেয়েছি', REJECTED: 'কোম্পানি বাতিল করেছে', CANCELLED: 'বাতিল', COUNT_RESET: 'গুদাম গণনায় নতুন করে গোনা'
  };

  useEffect(() => { 
    fetchData(); 
    const channel = supabase
      .channel('replacements-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'replacements' }, () => fetchData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => fetchData())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [company]);

  const fetchData = async () => {
    try {
      setLoading(true);
      const dbCo = mapToDbCompany(company);
      const [replRes, custRes, prodRes] = await Promise.all([
        supabase.from('replacements').select('*, customers(name, address)').eq('company', dbCo).order('created_at', { ascending: false }),
        db.getCustomers(),
        supabase.from('products').select('*').eq('company', dbCo).order('name')
      ]);
      
      setReplacements(replRes.data || []);
      setCustomers(custRes || []);
      setProducts(prodRes.data || []);
    } finally { setLoading(false); }
  };

  // Timezone-aware local date formatter
  const getLocalDateString = (isoString: string) => {
    if (!isoString) return '';
    const d = new Date(isoString);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  // Filter replacements by selected date criteria
  const filteredByDate = useMemo(() => {
    const todayStr = getLocalDateString(new Date().toISOString());
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = getLocalDateString(yesterday.toISOString());

    return replacements.filter(rp => {
      const rpDateStr = getLocalDateString(rp.created_at);
      if (dateFilterType === 'TODAY') {
        return rpDateStr === todayStr;
      } else if (dateFilterType === 'YESTERDAY') {
        return rpDateStr === yesterdayStr;
      } else if (dateFilterType === 'CUSTOM') {
        return rpDateStr === selectedSummaryDate;
      }
      return true; // 'ALL'
    });
  }, [replacements, dateFilterType, selectedSummaryDate]);

  // Group and sum quantities by product model
  const productSummary = useMemo(() => {
    const summaryMap: Record<string, {
      product_name: string;
      product_id: string;
      totalQty: number;
      pendingQty: number;
      receivedQty: number;
      sentQty: number;
      customers: Set<string>;
    }> = {};

    filteredByDate.forEach(rp => {
      const key = rp.product_name || 'Unknown Product';
      if (!summaryMap[key]) {
        summaryMap[key] = {
          product_name: key,
          product_id: rp.product_id,
          totalQty: 0,
          pendingQty: 0,
          receivedQty: 0,
          sentQty: 0,
          customers: new Set()
        };
      }
      
      summaryMap[key].totalQty += Number(rp.qty || 0);
      if (rp.status === 'PENDING') summaryMap[key].pendingQty += Number(rp.qty || 0);
      else if (rp.status === 'RECEIVED') summaryMap[key].receivedQty += Number(rp.qty || 0);
      else if (rp.status === 'SENT_TO_COMPANY') summaryMap[key].sentQty += Number(rp.qty || 0);
      else if (rp.status === 'CANCELLED') summaryMap[key].totalQty -= Number(rp.qty || 0);

      if (rp.customers?.name) {
        summaryMap[key].customers.add(rp.customers.name);
      }
    });

    return Object.values(summaryMap)
      .filter(item => item.product_name.toLowerCase().includes(summarySearch.toLowerCase()))
      .sort((a, b) => b.totalQty - a.totalQty);
  }, [filteredByDate, summarySearch]);

  const handleAddClaim = async (product: Product) => {
    if (!selectedCust || isSaving) return;
    setIsSaving(true);
    try {
      const dbCo = mapToDbCompany(company);
      // ক্লেম আর (দিলে) ভালো মাল স্টক থেকে কমানো — একসাথে, স্টকের খাতায় লেখাসহ
      const { error } = await supabase.rpc('ifza_rp_new_claim', {
        p_customer: selectedCust.id, p_company: dbCo, p_product: product.id, p_name: product.name,
        p_qty: claimQty, p_good_given: goodGiven, p_by: user?.name || null
      });

      if (error) throw error;
      alert("রিপ্লেসমেন্ট ক্লেম সফলভাবে যোগ করা হয়েছে!");
      setShowAddModal(false);
      setClaimStep(1);
      setSelectedCust(null);
      setClaimQty(1);
      fetchData();
    } catch (err: any) {
      alert("ত্রুটি: " + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleVerifyReceipt = async () => {
    if (!selectedRp || isSaving) return;
    setIsSaving(true);
    try {
      // কম এলে বাকিটা "দোকান বলেছে" তালিকায় থেকে যায়, মুছে যায় না
      const { error } = await supabase.rpc('ifza_rp_receive', { p_id: selectedRp.id, p_qty: actualQty, p_by: user?.name || null });

      if (error) throw error;
      alert("ভেরিফিকেশন সফল হয়েছে!");
      setShowVerifyModal(false);
      fetchData();
    } catch (err: any) {
      alert("ত্রুটি: " + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSendToCompany = async () => {
    if (!selectedRpForSend || isSaving) return;
    const sendQty = Number(sendToCompanyQty);
    const availableQty = Number(selectedRpForSend.qty);

    if (isNaN(sendQty) || sendQty <= 0) {
      alert("দয়া করে সঠিক পরিমাণ লিখুন!");
      return;
    }
    if (sendQty > availableQty) {
      alert(`ভুল পরিমাণ! সর্বোচ্চ ${availableQty} পিস পাঠানো যাবে।`);
      return;
    }

    setIsSaving(true);
    try {
      // পুরো বা আংশিক — ডেটাবেসে একসাথে ভাগ হয়, চালান নম্বরসহ
      const { error } = await supabase.rpc('ifza_rp_send', { p_id: selectedRpForSend.id, p_qty: sendQty, p_challan: challan, p_by: user?.name || null });
      if (error) throw error;
      setChallan('');

      alert("কোম্পানিতে পণ্য প্রেরণ সফল হয়েছে! ✅");
      setShowSendModal(false);
      setSelectedRpForSend(null);
      fetchData();
    } catch (err: any) {
      alert("ত্রুটি: " + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleReturnToInventory = (rp: any) => {
    setBackRp(rp); setBackQty(Number(rp.qty)); setBackMode('STOCK'); setBackAmount(''); setBackNote('');
  };
  const handleCompanyBack = async () => {
    if (!backRp || isSaving) return;
    if (backQty <= 0 || backQty > Number(backRp.qty)) return alert(`সর্বোচ্চ ${backRp.qty} পিস`);
    if (backMode === 'CREDIT' && !(Number(backAmount) > 0)) return alert('কত টাকা/ক্রেডিট পেলেন লিখুন');
    setIsSaving(true);
    try {
      const { error } = await supabase.rpc('ifza_rp_company_back', {
        p_id: backRp.id, p_qty: backQty, p_mode: backMode, p_amount: backMode === 'CREDIT' ? Number(backAmount) : null, p_note: backNote, p_by: user?.name || null
      });
      if (error) throw error;
      alert(backMode === 'STOCK' ? `${backQty} পিস ভালো মাল স্টকে যোগ হয়েছে ✅` : 'সংরক্ষণ হয়েছে ✅');
      setBackRp(null); fetchData();
    } catch (err: any) { alert("ত্রুটি: " + err.message); } finally { setIsSaving(false); }
  };
  const handleCancelClaim = async (rp: any) => {
    const why = prompt(`এই রিপ্লেস (${rp.product_name}, ${rp.qty} পিস) বাতিল করবেন? কারণ লিখুন:`);
    if (why === null) return;
    // ভালো মাল স্টক থেকে কাটা হয়ে থাকলে জিজ্ঞেস: সেটা কি গুদামে ফেরত আছে?
    let restock = false;
    if (rp.good_given) {
      restock = confirm(`এই রিপ্লেসের জন্য ${rp.qty} পিস ভালো মাল স্টক থেকে কাটা হয়েছিল।\n\nসেই ভালো মাল কি গুদামে ফেরত আছে (দোকানকে দেওয়া হয়নি / ফেরত এনেছেন)?\n\nOK = হ্যাঁ, ${rp.qty} পিস স্টকে আবার যোগ হবে\nCancel = না, মাল দোকানেই আছে — স্টক যেমন আছে থাকবে`);
    }
    const { error } = await supabase.rpc('ifza_rp_cancel', { p_id: rp.id, p_note: why, p_by: user?.name || null, p_restock: restock });
    if (error) return alert(error.message);
    fetchData();
  };

  const filteredCustomers = customers.filter(c => c.name.toLowerCase().includes(custSearch.toLowerCase()) || c.phone.includes(custSearch));
  const filteredProducts = products.filter(p => p.name.toLowerCase().includes(prodSearch.toLowerCase()));
  
  // বাকি থাকা রিপ্লেস তারিখ যা-ই হোক সবসময় দেখাবে, যেন কোনোটা ভুলে না যান
  const pendingClaims = replacements.filter(r => {
    const matchesStatus = r.status === 'PENDING' || r.status === 'RECEIVED';
    const matchesProduct = selectedSummaryProduct ? r.product_name === selectedSummaryProduct : true;
    return matchesStatus && matchesProduct;
  });

  const sentClaims = replacements.filter(r => {
    const matchesStatus = r.status === 'SENT_TO_COMPANY';
    const matchesProduct = selectedSummaryProduct ? r.product_name === selectedSummaryProduct : true;
    return matchesStatus && matchesProduct;
  });

  const closedClaims = replacements
    .filter(r => ['RETURNED_STOCK', 'RETURNED_CREDIT', 'REJECTED', 'CANCELLED', 'COUNT_RESET'].includes(r.status))
    .filter(r => selectedSummaryProduct ? r.product_name === selectedSummaryProduct : true)
    .sort((a, b) => String(b.done_at || b.created_at).localeCompare(String(a.done_at || a.created_at)))
    .slice(0, 60);
  const sumQty = (st: string[]) => replacements.filter(r => st.includes(r.status)).reduce((a, r) => a + Number(r.qty || 0), 0);
  const daysSince = (d?: string) => d ? Math.floor((Date.now() - new Date(d).getTime()) / 864e5) : 0;

  return (
    <div className="space-y-4 animate-reveal pb-20 text-slate-900 px-1">
      
      {/* 🚀 Compact Header */}
      <div className="bg-white p-4 rounded-3xl shadow-sm border border-slate-100 flex justify-between items-center gap-4">
        <div className="flex items-center gap-3">
           <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center text-white text-lg font-black italic shadow-lg">R</div>
           <div>
              <h3 className="text-base font-black uppercase italic tracking-tighter leading-none">Replacement Hub</h3>
              <p className="text-[7px] text-slate-400 font-bold uppercase mt-1">Manage Returns</p>
           </div>
        </div>
        <div className="flex items-center gap-2">
           <button onClick={() => setShowAddModal(true)} className="bg-indigo-600 text-white px-4 py-2.5 rounded-xl font-black uppercase text-[9px] tracking-widest shadow-md active:scale-95 transition-all">+ নিউ ক্লেম</button>
           <button onClick={fetchData} className="w-9 h-9 bg-slate-50 border rounded-lg flex items-center justify-center hover:bg-white transition-all shadow-sm">🔄</button>
        </div>
      </div>

      {/* 📌 এই মুহূর্তে কোথায় কত পিস (সব তারিখ মিলিয়ে) */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          ['দোকান বলেছে (এখনো আনিনি)', sumQty(['PENDING']), 'text-amber-600'],
          ['হাতে আছে (পাঠানো বাকি)', sumQty(['RECEIVED']), 'text-indigo-600'],
          ['কোম্পানির কাছে', sumQty(['SENT_TO_COMPANY']), 'text-rose-600'],
          ['ভালো মাল ফেরত পেয়েছি', sumQty(['RETURNED_STOCK']), 'text-emerald-600'],
          ['টাকা/ক্রেডিট পেয়েছি', '৳' + replacements.filter(r => r.status === 'RETURNED_CREDIT').reduce((a, r) => a + Number(r.credit_amount || 0), 0).toLocaleString('bn-BD'), 'text-emerald-600']
        ].map(([l, v, c]: any) => (
          <div key={l} className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm">
            <p className="text-[9px] font-bold text-slate-400">{l}</p>
            <p className={`text-xl font-black ${c}`}>{typeof v === 'number' ? `${v.toLocaleString('bn-BD')} পিস` : v}</p>
          </div>
        ))}
      </div>

      {/* 💵 যে রিপ্লেসের জন্য দোকানকে জমা থেকে টাকা কেটে দেওয়া হয়েছে: কোম্পানি নতুন মাল দিলে স্টকে উঠবে */}
      {(() => {
        const cut = replacements.filter(r => r.reason === 'জমায় টাকা কাটা' && ['RECEIVED', 'SENT_TO_COMPANY'].includes(r.status));
        if (!cut.length) return null;
        const val = cut.reduce((a, r) => a + Number(r.qty || 0) * Number(r.unit_price || 0), 0);
        const pcs = cut.reduce((a, r) => a + Number(r.qty || 0), 0);
        return (
          <div className="bg-indigo-50 border border-indigo-100 p-4 rounded-2xl">
            <p className="text-[10px] font-black text-indigo-700">💵 দোকানকে টাকা কেটে দেওয়া রিপ্লেস: কোম্পানির কাছ থেকে মাল পাওনা</p>
            <p className="text-xl font-black text-indigo-800">{pcs.toLocaleString('bn-BD')} পিস • ৳{Math.round(val).toLocaleString('bn-BD')}</p>
            <p className="text-[9px] font-bold text-indigo-500">কোম্পানিতে পাঠিয়ে নতুন মাল এলে "ভালো মাল ফেরত (স্টকে)" চাপুন, তালিকা থেকে মিটে যাবে আর স্টকে যোগ হবে।</p>
          </div>
        );
      })()}

      {/* 📊 তারিখভিত্তিক প্রোডাক্ট সারসংক্ষেপ (Date-wise Product Summary Panel) */}
      <div className="bg-white p-6 rounded-[2.5rem] shadow-sm border border-slate-100 space-y-6">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div>
            <h4 className="text-[12px] font-black uppercase italic tracking-wider text-slate-800 flex items-center gap-2">
              📅 তারিখভিত্তিক প্রোডাক্ট সারসংক্ষেপ 
              {selectedSummaryProduct && (
                <span className="text-[9px] bg-indigo-100 text-indigo-700 px-3 py-1 rounded-full font-black normal-case not-italic">
                  ফাইল ফিল্টারড: {selectedSummaryProduct}
                </span>
              )}
            </h4>
            <p className="text-[8px] text-slate-400 font-bold uppercase mt-1">পণ্যসমূহের মোট হিসাব এবং ফিল্টার সিস্টেম</p>
          </div>

          {/* Date controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button 
              onClick={() => { setDateFilterType('TODAY'); setSelectedSummaryProduct(null); }} 
              className={`px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all ${
                dateFilterType === 'TODAY' ? 'bg-indigo-600 text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
              }`}
            >
              আজকে
            </button>
            <button 
              onClick={() => { setDateFilterType('YESTERDAY'); setSelectedSummaryProduct(null); }} 
              className={`px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all ${
                dateFilterType === 'YESTERDAY' ? 'bg-indigo-600 text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
              }`}
            >
              গতকাল
            </button>
            <button 
              onClick={() => { setDateFilterType('ALL'); setSelectedSummaryProduct(null); }} 
              className={`px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all ${
                dateFilterType === 'ALL' ? 'bg-indigo-600 text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
              }`}
            >
              সব সময়
            </button>

            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-100 rounded-xl p-1.5">
              <button 
                onClick={() => { setDateFilterType('CUSTOM'); setSelectedSummaryProduct(null); }} 
                className={`px-2.5 py-1 rounded-lg text-[8px] font-black uppercase tracking-wider transition-all ${
                  dateFilterType === 'CUSTOM' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-400'
                }`}
              >
                তারিখ সিলেক্ট
              </button>
              <input 
                type="date" 
                value={selectedSummaryDate} 
                onChange={(e) => { 
                  setSelectedSummaryDate(e.target.value); 
                  setDateFilterType('CUSTOM'); 
                  setSelectedSummaryProduct(null);
                }} 
                className="bg-transparent text-[10px] font-black outline-none border-none pr-1 cursor-pointer text-slate-700"
              />
            </div>
          </div>
        </div>

        {/* Product Search & Grouped List */}
        <div className="space-y-4">
          <input 
            type="text" 
            placeholder="প্রোডাক্ট মডেল সার্চ..." 
            value={summarySearch} 
            onChange={(e) => setSummarySearch(e.target.value)} 
            className="w-full p-4 bg-slate-50 border border-slate-100 rounded-2xl font-black text-[10px] uppercase outline-none focus:border-indigo-500 focus:bg-white transition-all shadow-inner"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 max-h-[200px] overflow-y-auto custom-scroll pr-1">
            {productSummary.map((sum) => {
              const isSelected = selectedSummaryProduct === sum.product_name;
              return (
                <div 
                  key={sum.product_name} 
                  onClick={() => setSelectedSummaryProduct(isSelected ? null : sum.product_name)}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer select-none relative overflow-hidden group ${
                    isSelected 
                      ? 'bg-indigo-900 border-indigo-950 text-white shadow-lg scale-[0.98]' 
                      : 'bg-white border-slate-100 hover:border-indigo-400 hover:shadow-md'
                  }`}
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <h5 className={`text-[10px] font-black uppercase italic truncate ${isSelected ? 'text-white' : 'text-slate-800'}`}>
                        {sum.product_name}
                      </h5>
                      <p className={`text-[7px] font-bold mt-1.5 truncate ${isSelected ? 'text-white/60' : 'text-slate-400'}`}>
                        দোকান: {Array.from(sum.customers).join(', ') || 'N/A'}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`text-base font-black italic ${isSelected ? 'text-indigo-300' : 'text-slate-900'}`}>
                        {sum.totalQty} <span className="text-[7px] font-bold uppercase">Pcs</span>
                      </p>
                    </div>
                  </div>

                  {/* Status Breakdown Mini Indicator */}
                  <div className="mt-3 flex gap-2 text-[7px] font-bold uppercase">
                    {(sum.pendingQty > 0 || sum.receivedQty > 0) && (
                      <span className={`px-2 py-0.5 rounded ${isSelected ? 'bg-white/10 text-white' : 'bg-slate-100 text-slate-600'}`}>
                        সংগৃহীত: {sum.pendingQty + sum.receivedQty}
                      </span>
                    )}
                    {sum.sentQty > 0 && (
                      <span className={`px-2 py-0.5 rounded ${isSelected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-emerald-50 text-emerald-600'}`}>
                        কোম্পানি: {sum.sentQty}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {productSummary.length === 0 && (
              <div className="col-span-full py-8 text-center opacity-40 font-black uppercase text-[9px] italic text-slate-400 bg-slate-50 rounded-2xl border border-dashed">
                এই তারিখে কোনো রিপ্লেসমেন্ট ক্লেম নেই
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        
        {/* AREA 1: From Shops */}
        <div className="space-y-3">
           <div className="flex items-center justify-between px-2">
              <h4 className="text-[9px] font-black uppercase tracking-widest text-slate-400 italic">১. কাস্টমার থেকে সংগ্রহ ({pendingClaims.length})</h4>
              <div className="w-1 h-1 bg-indigo-500 rounded-full animate-ping"></div>
           </div>
           <div className="grid grid-cols-1 gap-3 ifza-scrollbox pr-1" style={{ maxHeight: 620 }}>
              {pendingClaims.map(rp => (
                <div key={rp.id} className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 hover:shadow-md transition-all group relative overflow-hidden">
                   <div className="relative z-10">
                      <div className="flex justify-between items-start mb-3">
                         <div className="min-w-0 pr-3">
                            <h4 className="text-[11px] font-black uppercase italic text-slate-800 leading-tight truncate">{rp.product_name}</h4>
                            <p className="text-[8px] font-bold text-slate-400 mt-0.5 uppercase">📍 {rp.customers?.name || (rp.reason === 'গুদাম গণনা' ? 'গুদাম গণনা' : '')}</p>
                            <p className="text-[8px] font-bold mt-0.5 text-slate-500">{STATUS_BN[rp.status]} · {daysSince(rp.received_at || rp.created_at)} দিন{rp.claimed_qty && Number(rp.claimed_qty) !== Number(rp.qty) ? ` · দোকান বলেছিল ${rp.claimed_qty}` : ''}{rp.good_given ? ' · ভালো মাল দেওয়া হয়েছে' : ''}{rp.reason === 'জমায় টাকা কাটা' ? ` · 💵 দোকানকে ৳${Math.round(Number(rp.qty || 0) * Number(rp.unit_price || 0)).toLocaleString('bn-BD')} কেটে দেওয়া` : ''}</p>
                         </div>
                         <div className="text-right">
                            <p className="text-lg font-black italic text-slate-900">{rp.qty} <span className="text-[7px] font-bold text-slate-400 uppercase ml-0.5">Pcs</span></p>
                         </div>
                      </div>
                      
                      <div className="flex gap-2 pt-3 border-t border-slate-50">
                         {rp.status === 'RECEIVED' ? (
                           <button 
                             onClick={() => {
                               setSelectedRpForSend(rp);
                               setSendToCompanyQty(rp.qty);
                               setShowSendModal(true);
                             }} 
                             className="flex-1 bg-emerald-600 text-white py-2 rounded-lg font-black text-[8px] uppercase shadow-md active:scale-95 transition-all"
                           >
                             কোম্পানিতে পাঠান ➔
                           </button>
                         ) : (
                           <button onClick={() => { setSelectedRp(rp); setActualQty(rp.qty); setShowVerifyModal(true); }} className="flex-1 bg-indigo-600 text-white py-2 rounded-lg font-black text-[8px] uppercase shadow-md active:scale-95 transition-all">বুঝে পেলাম ✅</button>
                         )}
                         {rp.reason !== 'জমায় টাকা কাটা' && <button onClick={() => handleCancelClaim(rp)} title="বাতিল (মুছে যাবে না, ইতিহাসে থাকবে)" className="bg-rose-50 text-rose-500 px-3 rounded-lg font-black text-[10px] hover:bg-rose-500 hover:text-white transition-all">বাতিল</button>}
                      </div>
                   </div>
                </div>
              ))}
              {pendingClaims.length === 0 && <div className="py-8 text-center opacity-10 font-black uppercase text-[9px] italic bg-white rounded-2xl border border-dashed">No Pending Claims</div>}
           </div>
        </div>

        {/* AREA 2: With Company */}
        <div className="space-y-3">
           <div className="flex items-center justify-between px-2">
              <h4 className="text-[9px] font-black uppercase tracking-widest text-slate-400 italic">২. কোম্পানির নিকট প্রেরিত ({sentClaims.length})</h4>
              <div className="w-1 h-1 bg-emerald-500 rounded-full"></div>
           </div>
           <div className="grid grid-cols-1 gap-3 ifza-scrollbox pr-1" style={{ maxHeight: 620 }}>
              {sentClaims.map(rp => (
                <div key={rp.id} className="bg-slate-900 p-4 rounded-2xl shadow-md text-white relative overflow-hidden group">
                   <div className="relative z-10">
                      <div className="flex justify-between items-start mb-3">
                         <div className="min-w-0 pr-3">
                            <span className="px-2 py-0.5 bg-emerald-500 text-white text-[7px] font-black rounded-md uppercase italic">With Company</span>
                            <h4 className="text-[11px] font-black uppercase italic mt-2 leading-tight truncate">{rp.product_name}</h4>
                            <p className="text-[7px] text-slate-500 font-bold uppercase mt-0.5">Shop: {rp.customers?.name || (rp.reason === 'গুদাম গণনা' ? 'গুদাম গণনা' : '')}</p>
                            <p className="text-[8px] text-slate-400 font-bold mt-0.5">{rp.challan ? `চালান ${rp.challan} · ` : ''}{daysSince(rp.sent_at || rp.created_at)} দিন ধরে কোম্পানির কাছে</p>
                         </div>
                         <p className="text-lg font-black italic text-emerald-400">{rp.qty}</p>
                      </div>
                      <div className="flex gap-2 mt-3 pt-3 border-t border-white/5">
                         <button 
                           disabled={isSaving}
                           onClick={() => handleReturnToInventory(rp)} 
                           className="flex-1 bg-white text-slate-900 py-2 rounded-lg font-black text-[8px] uppercase shadow-md active:scale-95 transition-all"
                         >
                            কোম্পানি থেকে ফেরত পেলাম ➔
                         </button>
                      </div>
                   </div>
                </div>
              ))}
              {sentClaims.length === 0 && <div className="py-8 text-center opacity-10 font-black uppercase text-[9px] italic bg-white rounded-2xl border border-dashed">No Assets With Company</div>}
           </div>
        </div>
      </div>

      {/* 📜 ৩. শেষ হওয়া রিপ্লেস (ইতিহাস) */}
      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-4">
        <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-400 italic mb-3">৩. শেষ হওয়া রিপ্লেস — সর্বশেষ {closedClaims.length}টি</h4>
        <div className="overflow-x-auto ifza-scrollbox" style={{ maxHeight: 440 }}>
          <table className="w-full text-[11px]">
            <thead className="text-slate-400 sticky top-0 bg-white"><tr><th className="p-2 text-left">তারিখ</th><th className="p-2 text-left">পণ্য</th><th className="p-2 text-left">দোকান</th><th className="p-2 text-right">পিস</th><th className="p-2 text-left">ফলাফল</th><th className="p-2 text-left">নোট</th></tr></thead>
            <tbody>
              {closedClaims.map(rp => (
                <tr key={rp.id} className="border-t">
                  <td className="p-2">{new Date(rp.done_at || rp.created_at).toLocaleDateString('bn-BD')}</td>
                  <td className="p-2 font-bold">{rp.product_name}</td><td className="p-2">{rp.customers?.name}</td>
                  <td className="p-2 text-right font-black">{rp.qty}</td>
                  <td className="p-2">{STATUS_BN[rp.status] || rp.status}{rp.status === 'RETURNED_CREDIT' && rp.credit_amount ? ` ৳${Number(rp.credit_amount).toLocaleString('bn-BD')}` : ''}{rp.challan ? ` · চালান ${rp.challan}` : ''}</td>
                  <td className="p-2 text-slate-500">{[rp.rp_note, rp.by_name].filter(Boolean).join(' · ')}</td>
                </tr>))}
              {closedClaims.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-300">এখনো কিছু নেই</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* ↩️ কোম্পানি থেকে ফেরত Modal */}
      {backRp && (
        <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-xl z-[4000] flex items-center justify-center p-3">
          <div className="bg-white p-6 rounded-3xl w-full max-w-sm shadow-2xl text-black space-y-4">
            <div className="flex justify-between items-center border-b pb-3"><h3 className="text-sm font-black">কোম্পানি থেকে ফেরত</h3><button onClick={() => setBackRp(null)} className="text-xl text-slate-300">✕</button></div>
            <p className="text-[11px] font-black">{backRp.product_name} <span className="text-slate-400">· {backRp.customers?.name} · কোম্পানির কাছে {backRp.qty} পিস</span></p>
            <div className="grid grid-cols-3 gap-2">
              {([['STOCK', 'ভালো মাল (স্টকে)'], ['CREDIT', 'টাকা/ক্রেডিট'], ['REJECT', 'বাতিল করেছে']] as const).map(([m, l]) => (
                <button key={m} onClick={() => setBackMode(m)} className={`py-2 rounded-xl text-[10px] font-black border ${backMode === m ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white'}`}>{l}</button>))}
            </div>
            <label className="block text-[10px] font-bold text-slate-500">কয় পিস
              <input type="number" min={1} max={backRp.qty} className="w-full p-3 mt-1 rounded-xl border text-lg font-black" value={backQty} onChange={e => setBackQty(Number(e.target.value))} /></label>
            {backMode === 'CREDIT' && <label className="block text-[10px] font-bold text-slate-500">কত টাকা
              <input type="number" className="w-full p-3 mt-1 rounded-xl border text-lg font-black" value={backAmount} onChange={e => setBackAmount(e.target.value)} /></label>}
            <label className="block text-[10px] font-bold text-slate-500">নোট (ঐচ্ছিক)
              <input className="w-full p-3 mt-1 rounded-xl border" value={backNote} onChange={e => setBackNote(e.target.value)} /></label>
            <p className="text-[10px] text-slate-500">{backQty < Number(backRp.qty) ? `বাকি ${Number(backRp.qty) - backQty} পিস কোম্পানির কাছেই থাকবে।` : ''}{backMode === 'STOCK' ? ' এই পিসগুলো স্টকে যোগ হবে।' : backMode === 'REJECT' ? ' স্টকে কিছু যোগ হবে না।' : ''}</p>
            <button disabled={isSaving} onClick={handleCompanyBack} className="w-full bg-emerald-600 text-white py-3.5 rounded-xl font-black text-[11px]">{isSaving ? 'সংরক্ষণ হচ্ছে...' : 'নিশ্চিত করুন'}</button>
          </div>
        </div>
      )}

      {/* ➕ Add New Claim Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-slate-950/95 backdrop-blur-xl z-[4000] flex items-center justify-center p-3">
           <div className="bg-white rounded-3xl w-full max-w-lg h-[70vh] flex flex-col shadow-2xl animate-reveal overflow-hidden">
              <div className="p-4 bg-indigo-600 text-white flex justify-between items-center shrink-0">
                 <h3 className="text-sm font-black uppercase italic">Add Claim</h3>
                 <button onClick={() => { setShowAddModal(false); setClaimStep(1); }} className="text-xl text-white/50 hover:text-white font-black">✕</button>
              </div>

              {claimStep === 1 ? (
                <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
                   <div className="p-4 space-y-3">
                      <p className="text-[9px] font-black text-slate-400 uppercase italic tracking-widest ml-1">Step 1: Select Shop</p>
                      <input 
                        className="w-full p-3 bg-white border border-slate-200 rounded-xl font-black text-[11px] uppercase outline-none focus:border-indigo-500 transition-all"
                        placeholder="সার্চ দোকান..."
                        value={custSearch}
                        onChange={e => setCustSearch(e.target.value)}
                      />
                   </div>
                   <div className="flex-1 overflow-y-auto custom-scroll px-4 pb-4 space-y-2">
                      {filteredCustomers.map(c => (
                        <div key={c.id} onClick={() => { setSelectedCust(c); setClaimStep(2); }} className="p-3 bg-white rounded-xl border border-slate-100 hover:border-indigo-500 transition-all cursor-pointer flex justify-between items-center group">
                           <div>
                              <h4 className="font-black text-slate-800 uppercase italic text-[11px]">{c.name}</h4>
                              <p className="text-[7px] font-bold text-slate-400 uppercase">📍 {c.address}</p>
                           </div>
                           <div className="text-indigo-600 text-base">➔</div>
                        </div>
                      ))}
                   </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
                   <div className="w-full md:w-1/2 p-4 border-r flex flex-col gap-3 bg-slate-50">
                      <div className="flex justify-between items-center">
                        <p className="text-[9px] font-black text-slate-400 uppercase italic">Step 2: Select Item</p>
                        <button onClick={() => setClaimStep(1)} className="text-[7px] font-black text-indigo-600 uppercase underline">Change Shop</button>
                      </div>
                      <input 
                        className="w-full p-3 bg-white border border-slate-200 rounded-xl font-black text-[11px] outline-none"
                        placeholder="মডেল সার্চ..."
                        value={prodSearch}
                        onChange={e => setProdSearch(e.target.value)}
                      />
                      <div className="flex-1 overflow-y-auto custom-scroll space-y-2">
                         {filteredProducts.map(p => (
                           <div key={p.id} onClick={() => handleAddClaim(p)} className="p-3 bg-white rounded-xl border border-slate-100 hover:border-indigo-400 cursor-pointer flex justify-between items-center">
                              <p className="text-[9px] font-black uppercase italic text-slate-800 truncate pr-3">{p.name}</p>
                              <div className="text-indigo-600 font-black">+</div>
                           </div>
                         ))}
                      </div>
                   </div>
                   <div className="w-full md:w-1/2 p-6 bg-white flex flex-col justify-center items-center text-center">
                      <h4 className="text-[11px] font-black uppercase italic text-slate-900 mb-4">Quantity</h4>
                      <div className="flex items-center gap-4 bg-slate-50 p-3 rounded-2xl border border-slate-100 mb-6">
                         <button onClick={() => setClaimQty(Math.max(1, claimQty - 1))} className="w-8 h-8 rounded-full bg-white shadow text-lg font-black text-slate-300">-</button>
                         <input type="number" className="w-12 text-center bg-transparent text-2xl font-black italic outline-none" value={claimQty} onChange={e => setClaimQty(Math.max(1, Number(e.target.value)))} />
                         <button onClick={() => setClaimQty(claimQty + 1)} className="w-8 h-8 rounded-full bg-white shadow text-lg font-black text-slate-300">+</button>
                      </div>
                      <label className="w-full flex items-start gap-2 p-3 mb-3 bg-amber-50 rounded-xl text-left text-[10px] font-bold text-slate-700 cursor-pointer">
                         <input type="checkbox" className="mt-0.5" checked={goodGiven} onChange={e => setGoodGiven(e.target.checked)} />
                         <span>দোকানদারকে এখনই ভালো মাল দিয়েছি<br /><span className="font-normal text-slate-500">টিক থাকলে স্টক থেকে এই পরিমাণ কমবে</span></span>
                      </label>
                      <div className="w-full p-4 bg-indigo-50 rounded-xl text-left">
                         <p className="text-[7px] font-black text-indigo-400 uppercase italic mb-0.5">Customer:</p>
                         <p className="font-black text-slate-800 uppercase italic text-[10px] truncate">{selectedCust?.name}</p>
                      </div>
                   </div>
                </div>
              )}
           </div>
        </div>
      )}

      {/* 🛠️ Verify Modal - Made more compact */}
      {showVerifyModal && selectedRp && (
        <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-xl z-[4000] flex items-center justify-center p-3">
           <div className="bg-white p-6 rounded-3xl w-full max-w-xs shadow-2xl animate-reveal text-black border border-white/20">
              <div className="flex justify-between items-center mb-4 border-b pb-3">
                 <h3 className="text-sm font-black uppercase italic">মাল যাচাইকরণ</h3>
                 <button onClick={() => setShowVerifyModal(false)} className="text-xl text-slate-300">✕</button>
              </div>
              
              <div className="space-y-4">
                 <div className="text-center p-4 bg-slate-50 rounded-2xl">
                    <p className="text-[8px] font-black uppercase text-slate-400 mb-1">Product Name</p>
                    <p className="text-[12px] font-black uppercase italic leading-tight">{selectedRp.product_name}</p>
                 </div>

                 <div className="space-y-2">
                    <label className="text-[8px] font-black uppercase text-slate-400 ml-1 italic text-center block">প্রাপ্ত পরিমাণ (Qty Received)</label>
                    <div className="flex items-center gap-4 justify-center bg-indigo-50 p-2 rounded-2xl border border-indigo-100">
                       <button onClick={() => setActualQty(Math.max(0, actualQty - 1))} className="w-8 h-8 bg-white rounded-full shadow font-black text-lg text-slate-300">-</button>
                       <input type="number" className="w-12 text-center bg-transparent text-2xl font-black italic text-indigo-600 outline-none" value={actualQty} onChange={e => setActualQty(Number(e.target.value))} />
                       <button onClick={() => setActualQty(actualQty + 1)} className="w-8 h-8 bg-white rounded-full shadow font-black text-lg text-slate-300">+</button>
                    </div>
                 </div>

                 <button 
                   disabled={isSaving}
                   onClick={handleVerifyReceipt}
                   className="w-full bg-indigo-600 text-white py-3.5 rounded-xl font-black uppercase text-[10px] shadow-lg active:scale-95 transition-all mt-4"
                 >
                    {isSaving ? "সংরক্ষণ হচ্ছে..." : "কনফার্ম প্রাপ্তি ✅"}
                 </button>
              </div>
           </div>
        </div>
      )}

      {/* 📦 Send to Company Modal - Allows partial dispatches */}
      {showSendModal && selectedRpForSend && (
        <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-xl z-[4000] flex items-center justify-center p-3">
          <div className="bg-white p-6 rounded-3xl w-full max-w-xs shadow-2xl animate-reveal text-black border border-white/20">
            <div className="flex justify-between items-center mb-4 border-b pb-3">
              <h3 className="text-sm font-black uppercase italic text-slate-800">কোম্পানিতে প্রেরণ</h3>
              <button 
                onClick={() => { setShowSendModal(false); setSelectedRpForSend(null); }} 
                className="text-xl text-slate-300"
              >
                ✕
              </button>
            </div>
            
            <div className="space-y-4">
              <div className="p-4 bg-slate-50 rounded-2xl space-y-2">
                <div>
                  <p className="text-[7px] font-black uppercase text-slate-400">Product Name</p>
                  <p className="text-[11px] font-black uppercase italic leading-tight text-slate-800 truncate">{selectedRpForSend.product_name}</p>
                </div>
                <div>
                  <p className="text-[7px] font-black uppercase text-slate-400">Customer</p>
                  <p className="text-[9px] font-black uppercase text-slate-500 truncate">{selectedRpForSend.customers?.name}</p>
                </div>
                <div>
                  <p className="text-[7px] font-black uppercase text-slate-400">রিসিভ করা মোট পরিমাণ</p>
                  <p className="text-[11px] font-black text-indigo-600">{selectedRpForSend.qty} পিস</p>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[8px] font-black uppercase text-slate-400 ml-1 italic text-center block">প্রেরণ করতে চান (Qty to Send)</label>
                <div className="flex items-center gap-4 justify-center bg-emerald-50 p-2 rounded-2xl border border-emerald-100">
                  <button 
                    onClick={() => setSendToCompanyQty(Math.max(1, sendToCompanyQty - 1))} 
                    className="w-8 h-8 bg-white rounded-full shadow font-black text-lg text-slate-300"
                  >
                    -
                  </button>
                  <input 
                    type="number" 
                    className="w-12 text-center bg-transparent text-2xl font-black italic text-emerald-600 outline-none" 
                    value={sendToCompanyQty} 
                    onChange={e => setSendToCompanyQty(Math.max(1, Math.min(Number(selectedRpForSend.qty), Number(e.target.value))))} 
                  />
                  <button 
                    onClick={() => setSendToCompanyQty(Math.min(Number(selectedRpForSend.qty), sendToCompanyQty + 1))} 
                    className="w-8 h-8 bg-white rounded-full shadow font-black text-lg text-slate-300"
                  >
                    +
                  </button>
                </div>
              </div>

              <input className="w-full p-3 rounded-xl border text-[11px] font-bold" placeholder="চালান/রেফারেন্স নম্বর (ঐচ্ছিক)" value={challan} onChange={e => setChallan(e.target.value)} />
              <button 
                disabled={isSaving}
                onClick={handleSendToCompany}
                className="w-full bg-emerald-600 text-white py-3.5 rounded-xl font-black uppercase text-[10px] shadow-lg active:scale-95 transition-all mt-4"
              >
                {isSaving ? "প্রেরণ হচ্ছে..." : "কোম্পানিতে প্রেরণ কনফার্ম ➔"}
              </button>
            </div>
          </div>
        </div>
      )}

      {loading && <div className="fixed inset-0 bg-white/30 backdrop-blur-sm z-[9999] flex items-center justify-center font-black uppercase italic text-blue-600 animate-pulse text-[10px] tracking-widest">Updating Returns...</div>}
    </div>
  );
};

export default Replacements;
