
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Company, UserRole, User, Product, formatCurrency } from '../types';
import { supabase, db, mapToDbCompany, bdToday, bdDayStart, bdDayEnd } from '../lib/supabase';
import { parseAmount } from '../lib/utils';
import { jsPDF } from 'jspdf';
import { sendSMS } from '../lib/sms';
import * as html2canvasModule from 'html2canvas';

const html2canvas = (html2canvasModule as any).default || html2canvasModule;

type ItemAction = 'SALE' | 'RETURN' | 'REPLACE';

interface CartItem extends Product {
  qty: number;
  sellingPrice: number;
  discountPercent: number;
  action: ItemAction;
}

interface SalesProps {
  company: Company;
  role: string; // Changed from UserRole to string
  user: User;
}

const Sales: React.FC<SalesProps> = ({ company, role, user }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);

  const [selectedCust, setSelectedCust] = useState<any>(null);
  const [custSearch, setCustSearch] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [prodSearch, setProdSearch] = useState("");
  const [showCustDropdown, setShowCustDropdown] = useState(false);
  const [areaSearch, setAreaSearch] = useState("");
  const [showAreaDropdown, setShowAreaDropdown] = useState(false);

  const [globalCommission, setGlobalCommission] = useState<number>(0);
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [prevDue, setPrevDue] = useState<number>(0);
  const [lastPaymentFromDb, setLastPaymentFromDb] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [showInvoicePreview, setShowInvoicePreview] = useState(false);

  // New state for History tracking
  const [recentMemos, setRecentMemos] = useState<any[]>([]);
  const [historyDate, setHistoryDate] = useState(bdToday());

  // New states for Commission & Deadline
  const [deadlineDate, setDeadlineDate] = useState<string>(""); 
  const [giftAmount, setGiftAmount] = useState<number>(0); 
  const [showGift, setShowGift] = useState(false); 
  const [viewingArchiveMemo, setViewingArchiveMemo] = useState<any>(null);
  const [activeProcessingOrderId, setActiveProcessingOrderId] = useState<string | null>(null);
  const [showNotificationModal, setShowNotificationModal] = useState(false);
  const [pendingNotification, setPendingNotification] = useState<{phone: string, msg: string} | null>(null);

  const [nextMemoSerial, setNextMemoSerial] = useState<number | null>(null);
  const invoiceRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const dbCo = mapToDbCompany(company);
  // 📅 মাসের অফার (ifza_offers) — এই মাস বা তার আগের সবচেয়ে নতুনটা
  const [offer, setOffer] = useState<any>(null);
  const isCable = /cable/i.test(dbCo);
  useEffect(() => {
    const ym = new Date().toISOString().slice(0, 7);
    supabase.from('ifza_offers').select('*').eq('company', dbCo).lte('ym', ym).order('ym', { ascending: false }).limit(1)
      .then(({ data }) => setOffer(data && data[0] ? data[0] : null));
  }, [dbCo]);
  // ক্যাবল: এই দোকানকে আগের মেমোতে কত % দেওয়া হয়েছিল (১৮%, ১৯%…)
  const [shopCablePct, setShopCablePct] = useState<number | null>(null);
  useEffect(() => {
    setShopCablePct(null);
    if (!selectedCust || !isCable) return;
    supabase.from('transactions').select('items').eq('customer_id', selectedCust.id).eq('company', dbCo).eq('payment_type', 'DUE')
      .order('created_at', { ascending: false }).limit(5).then(({ data }) => {
        const it = (data || []).flatMap((t: any) => Array.isArray(t.items) ? t.items : []).find((i: any) => i.action === 'SALE' && Number(i.discount) > 0);
        if (it) setShopCablePct(Number(it.discount));
      });
  }, [selectedCust, dbCo]);
  // প্রতিটা পণ্যের শুরুর দর: ক্যাবল MRP থেকে, অন্যগুলো TP থেকে
  const lineDefaults = (p: any) => {
    const base = isCable ? (Number(p.mrp) || Number(p.tp) || 0) : (Number(p.tp) || 0);
    let pct = Number(p.commission_percent) || 0;
    if (isCable) pct = shopCablePct ?? (offer ? Number(offer.pct) || 0 : pct);
    else if (offer && Number(offer.pct) > 0) pct = Number(offer.pct);
    else if (Number(p.etp) > 0 && Number(p.tp) > 0) pct = Math.round(((Number(p.tp) - Number(p.etp)) / Number(p.tp)) * 10000) / 100;
    const price = Math.round(base * (1 - pct / 100) * 100) / 100;
    return { tp: base, sellingPrice: price, discountPercent: pct };
  };

  useEffect(() => { loadData(); }, [company]);
  useEffect(() => { fetchRecentMemos(); }, [company, historyDate]);

  useEffect(() => {
    const channel = supabase
      .channel('sales-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => {
        loadData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => {
        fetchRecentMemos();
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [company, historyDate]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (areaRef.current && !areaRef.current.contains(event.target as Node)) {
        setShowAreaDropdown(false);
      }
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowCustDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (selectedCust) {
      fetchCustomerStats(selectedCust.id);
    } else {
      setPrevDue(0);
      setLastPaymentFromDb(0);
    }
  }, [selectedCust, company]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [pRes, cRes] = await Promise.all([
        supabase.from('products').select('*').eq('company', dbCo).order('name'),
        supabase.from('customers').select('*').order('name')
      ]);
      setProducts(pRes.data || []);
      setCustomers(cRes.data || []);
    } finally { setLoading(false); }
  };

  useEffect(() => {
    if (!loading && products.length > 0 && customers.length > 0) {
      const pendingData = localStorage.getItem('ifza_pending_market_order');
      if (pendingData) {
        try {
          const order = JSON.parse(pendingData);
          const cust = customers.find(c => c.id === order.customerId);
          if (cust) {
            setSelectedCust(cust);
            
            const newCart: CartItem[] = [];
            order.items.forEach((it: any) => {
              const p = products.find(prod => prod.id === it.id);
              if (p) {
                newCart.push({
                  ...p,
                  qty: it.qty,
                  ...lineDefaults(p),
                  action: it.action || 'SALE'
                });
              }
            });
            
            if (newCart.length > 0) {
              setCart(newCart);
              setActiveProcessingOrderId(order.orderId);
              // Clean up to prevent re-processing on refresh
              localStorage.removeItem('ifza_pending_market_order');
              alert("মার্কেট অর্ডার থেকে ডেটা লোড করা হয়েছে! ✅");
            }
          }
        } catch (e) {
          console.error("Order Ingestion Error:", e);
        }
      }
    }
  }, [loading, products, customers]);

  const fetchRecentMemos = async () => {
    try {
      // Fetch full day range inclusive of local timezone
      const start = bdDayStart(historyDate);
      const end = bdDayEnd(historyDate);
      
      const { data, error } = await supabase
        .from('transactions')
        .select('*, customers(name, address, phone)')
        .eq('company', dbCo)
        .eq('payment_type', 'DUE')
        .gte('created_at', start)
        .lte('created_at', end)
        .order('created_at', { ascending: false });

      if (error) {
        console.error("Fetch Error:", error);
      }
      setRecentMemos(data || []);
    } catch (err) { 
      console.error("Catch Error:", err);
    }
  };

  const handleViewArchiveMemo = (memo: any) => {
    // We recreate the state for the preview modal but marked as archive
    setViewingArchiveMemo(memo);
    setShowInvoicePreview(true);
  };

  const fetchCustomerStats = async (customerId: string) => {
    try {
      const { data } = await supabase
        .from('transactions')
        .select('amount, payment_type, created_at, meta, items')
        .eq('customer_id', customerId)
        .eq('company', dbCo)
        .order('created_at', { ascending: false });

      let due = 0;
      let lastColl = 0;
      let foundLastColl = false;

      data?.forEach(tx => {
        const amt = parseAmount(tx.amount);

        if (tx.payment_type === 'COLLECTION') {
          due -= amt;
          if (!foundLastColl) {
            lastColl = amt;
            foundLastColl = true;
          }
        } else {
          due += amt;
        }
      });
      setPrevDue(due);
      setLastPaymentFromDb(lastColl);
    } catch (err) { }
  };

  const getStaffContacts = (co: Company) => {
    switch (co) {
      case 'Transtec': return "01701551690";
      case 'SQ Light': return "+8801774105970";
      case 'SQ Cables': return "+8801709643451";
      default: return "";
    }
  };

  const getMemoNo = (id: string, date?: string, meta?: any) => {
    const d = date ? new Date(date) : new Date();
    const yr = String(d.getFullYear()).slice(-2);
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const serial = meta?.daily_serial ? String(meta.daily_serial).padStart(4, '0') : String(id).slice(-4).toUpperCase();
    return `INV-${yr}${mo}${day}-${serial}`;
  };

  const addToCart = (p: Product) => {
    const existing = cart.find(i => i.id === p.id && i.action === 'SALE');
    if (existing) {
      setCart(cart.map(i => (i.id === p.id && i.action === 'SALE') ? { ...i, qty: i.qty + 1 } : i));
    } else {
      setCart([...cart, { ...p, qty: 1, ...lineDefaults(p), action: 'SALE' }]);
    }
  };

  const updateCartItem = (idx: number, updates: Partial<CartItem>) => {
    setCart(prev => {
      const next = [...prev];
      const item = { ...next[idx], ...updates };

      if (updates.sellingPrice !== undefined) {
        item.discountPercent = item.tp > 0 ? ((item.tp - updates.sellingPrice) / item.tp) * 100 : 0;
      } else if (updates.discountPercent !== undefined) {
        item.sellingPrice = item.tp - (item.tp * updates.discountPercent / 100);
      }

      next[idx] = item;
      return next.filter(i => i.qty > 0 || (i.qty === 0 && updates.qty === undefined));
    });
  };

  const removeItem = (idx: number) => {
    setCart((prev: CartItem[]) => prev.filter((_, i) => i !== idx));
  };

  const openPreview = async () => {
    if (!selectedCust || cart.length === 0) return alert("দোকান এবং পণ্য নির্বাচন করুন!");
    
    try {
      const { count } = await supabase
        .from('transactions')
        .select('*', { count: 'exact', head: true })
        .eq('company', dbCo)
        .eq('payment_type', 'DUE');
      setNextMemoSerial((count || 0) + 1);
      setShowInvoicePreview(true);
    } catch (err) {
      setNextMemoSerial(null);
      setShowInvoicePreview(true);
    }
  };

  const totals = useMemo(() => {
    const subtotalBeforeCommission = cart.reduce((sum: number, i: CartItem) => {
      if (i.action === 'REPLACE') return sum;
      const itemPrice = Number(i.tp); // Full TP value
      const lineTotal = itemPrice * i.qty;
      return sum + (i.action === 'RETURN' ? -lineTotal : lineTotal);
    }, 0);

    const itemCommissionTotal = cart.reduce((sum: number, i: CartItem) => {
      if (i.action === 'REPLACE') return sum;
      const tpPrice = Number(i.tp);
      const sellPrice = Number(i.sellingPrice);
      const commissionPerUnit = tpPrice - sellPrice;
      const lineCommission = commissionPerUnit * i.qty;
      return sum + (i.action === 'RETURN' ? -lineCommission : lineCommission);
    }, 0);

    const globalCommissionAmount = (subtotalBeforeCommission > 0) ? (subtotalBeforeCommission * globalCommission) / 100 : 0;

    const totalCommission = itemCommissionTotal + globalCommissionAmount;
    const netTotal = subtotalBeforeCommission - totalCommission;
    const finalTotalBalance = prevDue + netTotal - cashReceived;

    return { subtotal: subtotalBeforeCommission, totalCommission, netTotal, finalTotalBalance };
  }, [cart, globalCommission, cashReceived, prevDue]);

  const handleFinalSave = async () => {
    if (!selectedCust || cart.length === 0) return alert("দোকান এবং পণ্য নির্বাচন করুন!");
    if (!confirm("আপনি কি নিশ্চিতভাবে এই মেমোটি সেভ করতে চান?")) return;

    setIsSaving(true);
    try {
      // 📊 Calculate Global Continuous Serial Number (No more daily reset)
      const { count } = await supabase
        .from('transactions')
        .select('*', { count: 'exact', head: true })
        .eq('company', dbCo)
        .eq('payment_type', 'DUE');

      const nextSerial = (count || 0) + 1;

      const itemsToSave = cart.map((i: CartItem) => {
        const isReplace = i.action === 'REPLACE';
        const price = isReplace ? 0 : Number(i.sellingPrice);
        const tpRate = isReplace ? 0 : Number(i.tp);
        const itemTotal = isReplace ? 0 : (i.action === 'RETURN' ? -1 : 1) * price * i.qty;

        // SQ লাইটের মতো কোম্পানি মাসের ছাড় পরে ফেরত দিলে সেটা ক্লেইম (লাভের হিসাবে যোগ হবে)
        const claim = (!isReplace && offer?.reimbursed && i.action === 'SALE')
          ? Math.max(0, Math.min(tpRate - price, tpRate * (Number(offer.pct) || 0) / 100)) : 0;
        return {
          id: i.id, name: i.name, qty: i.qty, price, mrp: i.mrp, tp: tpRate,
          discount: i.discountPercent, action: i.action, total: itemTotal,
          ...(claim > 0 ? { claim: Math.round(claim * 100) / 100 } : {})
        };
      });

      const expiryDate = deadlineDate ? new Date(deadlineDate).toISOString() : null;

      const { data: txData, error: txError } = await supabase.from('transactions').insert([{
        customer_id: selectedCust.id,
        company: dbCo,
        amount: totals.netTotal,
        payment_type: 'DUE',
        items: itemsToSave,
        submitted_by: user.name,
        meta: {
          total_commission: totals.totalCommission,
          total_gift: giftAmount,
          commission_percent_global: globalCommission,
          commission_percent_item: cart.map(it => it.discountPercent),
          commission_type: deadlineDate ? 'CONDITIONAL' : 'IMMEDIATE',
          expiry_date: expiryDate,
          commission_status: deadlineDate ? 'PENDING' : 'COMPLETED',
          previous_due: prevDue,
          last_collection: lastPaymentFromDb,
          cash_received: cashReceived,
          final_balance: totals.finalTotalBalance,
          daily_serial: nextSerial,
          stock_v: 2
        }
      }]).select().single();

      if (txError) throw txError;

      // 🔄 If this was a Market Order, mark it as COMPLETED
      if (activeProcessingOrderId) {
        await supabase
          .from('market_orders')
          .update({ status: 'COMPLETED' })
          .eq('id', activeProcessingOrderId);
        setActiveProcessingOrderId(null);
      }

      const memoNo = getMemoNo(txData.id, txData.created_at, txData.meta);

      if (cashReceived > 0) {
        await supabase.from('transactions').insert([{
          customer_id: selectedCust.id, company: dbCo, amount: cashReceived, payment_type: 'COLLECTION',
          items: [{ note: `নগদ গ্রহণ (মেমো ${memoNo})` }],
          submitted_by: user.name,
          meta: { memo_tx_id: txData.id }
        }]);
      }

      // স্টক এখন ডেটাবেস নিজে মেমোর সাথেই কমায়/বাড়ায় (stock_v: 2) — এখানে আর আলাদা করে নয়
      const replaceRows = cart.filter(item => item.action === 'REPLACE').map(item => ({
        customer_id: selectedCust.id, company: dbCo, product_name: item.name, product_id: item.id,
        qty: item.qty, status: 'PENDING', memo_tx_id: txData.id
      }));
      if (replaceRows.length) {
        const { error: rpErr } = await supabase.from('replacements').insert(replaceRows);
        if (rpErr) alert('মেমো সেভ হয়েছে, কিন্তু রিপ্লেসের তালিকায় যোগ হয়নি: ' + rpErr.message);
      }

      alert("মেমো সফলভাবে সেভ হয়েছে!");
      
      // Clear secondary states and close preview
      setShowInvoicePreview(false);
      setCart([]);
      setSelectedCust(null);
      setGlobalCommission(0);
      setCashReceived(0);
      loadData();
      fetchRecentMemos();
    } catch (e: any) { alert("ত্রুটি: " + e.message); } finally { setIsSaving(false); }
  };

  const handleDeleteMemo = async (memo: any) => {
    if (!user.role.includes('ADMIN') && !user.role.includes('STAFF')) return;
    const memoNo = getMemoNo(memo.id, memo.created_at, memo.meta);
    const confirmMsg = `আপনি কি নিশ্চিত এই মেমোটি (${memoNo}) ডিলিট করতে চান? এটি ডিলিট করলে মাল স্টকে ফেরত যাবে এবং নোটিফিকেশন মুছে যাবে।`;
    if (!confirm(confirmMsg)) return;

    setLoading(true);
    try {
      // 2. 🔔 Delete associated notifications from customer inbox
      await supabase
        .from('notifications')
        .delete()
        .eq('customer_id', memo.customer_id)
        .ilike('message', `%${memoNo}%`);

      // 3. মেমো মুছুন — ডেটাবেস নিজেই স্টক, মেমোর নগদ জমা আর রিপ্লেস ফেরত নেয়
      const { error } = await supabase.rpc('ifza_delete_transaction', { p_id: memo.id, p_by: user.name });
      if (error) throw error;

      alert("মেমো এবং নোটিফিকেশন সফলভাবে মুছে ফেলা হয়েছে!");
      fetchRecentMemos();
      loadData();
    } catch (err: any) {
      alert("ডিলিট করা যায়নি: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const downloadPDF = async () => {
    if (!invoiceRef.current || isDownloading) return;
    setIsDownloading(true);
    try {
      const canvas = await html2canvas(invoiceRef.current, { scale: 3, useCORS: true, backgroundColor: '#ffffff' });
      const imgData = canvas.toDataURL('image/jpeg', 0.95);
      const pdf = new jsPDF('p', 'mm', 'a5');
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();
      const imgHeight = (canvas.height * pdfWidth) / canvas.width;
      
      let heightLeft = imgHeight;
      let position = 0;

      // Add first page
      pdf.addImage(imgData, 'JPEG', 0, position, pdfWidth, imgHeight);
      heightLeft -= pdfHeight;

      // Add subsequent pages if needed
      while (heightLeft > 0) {
        position = heightLeft - imgHeight;
        pdf.addPage();
        pdf.addImage(imgData, 'JPEG', 0, position, pdfWidth, imgHeight);
        heightLeft -= pdfHeight;
      }

      pdf.save(`IFZA_Memo_${selectedCust?.name}_${new Date().toLocaleDateString('bn-BD')}.pdf`);
    } catch (e) { 
      alert("PDF তৈরি করা যায়নি।"); 
    } finally { 
      setIsDownloading(false); 
    }
  };

  const filteredCustomers = useMemo(() => {
    return customers.filter((c: any) => {
      const q = (custSearch || "").toLowerCase().trim();
      const name = (c.name || "").toLowerCase();
      const phone = (c.phone || "");
      const portalId = (c.portal_username || "").toLowerCase();
      return (name.includes(q) || phone.includes(q) || portalId.includes(q)) && (!areaFilter || c.address === areaFilter);
    });
  }, [customers, custSearch, areaFilter]);

  const filteredProducts = useMemo(() => products.filter(p => (p.name || "").toLowerCase().includes((prodSearch || "").toLowerCase())), [products, prodSearch]);

  return (
    <div className="flex flex-col gap-6 pb-32 animate-reveal text-black font-sans">

      <div className="flex flex-col lg:flex-row gap-6">
        {/* LEFT: Product Selection */}
        <div className="flex-1 space-y-6 no-print">
          <div className="bg-white p-6 rounded-[2rem] border shadow-sm" ref={dropdownRef}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="relative" ref={areaRef}>
                <button
                  onClick={() => setShowAreaDropdown(!showAreaDropdown)}
                  className="w-full p-4 bg-slate-50 border rounded-2xl outline-none font-bold text-xs flex justify-between items-center transition-all focus:border-cyan-500"
                >
                  <span className="uppercase">{areaFilter || "সকল এরিয়া"}</span>
                  <span className="text-[8px] opacity-40">▼</span>
                </button>

                {showAreaDropdown && (
                  <div className="absolute top-full mt-2 left-0 w-full bg-white border border-slate-200 rounded-2xl shadow-2xl z-[1000] overflow-hidden animate-reveal">
                    <input
                      type="text"
                      placeholder="এরিয়া খুঁজুন..."
                      className="w-full p-4 border-b border-slate-100 text-[11px] font-bold outline-none bg-slate-50"
                      value={areaSearch}
                      onChange={e => setAreaSearch(e.target.value)}
                      autoFocus
                    />
                    <div className="max-h-60 overflow-y-auto custom-scroll">
                      <div
                        className="p-4 hover:bg-slate-50 cursor-pointer text-[10px] font-black uppercase text-slate-400"
                        onClick={() => { setAreaFilter(""); setShowAreaDropdown(false); setShowCustDropdown(true); }}
                      >
                        সকল এরিয়া
                      </div>
                      {Array.from(new Set(customers.map(c => String(c.address || "").trim()).filter(Boolean))).sort().filter(a => a.toLowerCase().includes((areaSearch || "").toLowerCase())).map(area => (
                        <div
                          key={area}
                          className="p-4 hover:bg-cyan-50 cursor-pointer text-[10px] font-black uppercase text-slate-700 border-t border-slate-50"
                          onClick={() => { setAreaFilter(area); setShowAreaDropdown(false); setShowCustDropdown(true); setAreaSearch(""); }}
                        >
                          {area}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <button onClick={() => setShowCustDropdown(!showCustDropdown)} className={`w-full p-4 rounded-2xl border flex items-center justify-between text-left ${selectedCust ? 'bg-cyan-50 border-cyan-200' : 'bg-slate-50'}`}>
                {selectedCust ? <span className="font-black text-cyan-700 text-xs uppercase">{selectedCust.name}</span> : <span className="text-xs font-bold text-slate-400 uppercase">দোকান বাছাই করুন...</span>}
                <span>▼</span>
              </button>
              {showCustDropdown && (
                <div className="absolute top-[280px] left-8 right-8 md:w-[400px] z-[500] bg-white border rounded-2xl shadow-2xl overflow-hidden animate-reveal">
                  <input className="w-full p-4 border-b font-bold text-xs" placeholder="খুঁজুন..." value={custSearch} onChange={e => setCustSearch(e.target.value)} />
                  <div className="max-h-60 overflow-y-auto">
                    {filteredCustomers.map(c => <div key={c.id} onClick={() => { setSelectedCust(c); setShowCustDropdown(false); }} className="p-4 hover:bg-cyan-50 border-b cursor-pointer font-bold text-xs uppercase">{c.name} - {c.address}</div>)}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white p-6 rounded-[2rem] border shadow-sm">
            <div className="relative mb-4">
              <input 
                className="w-full p-4 bg-slate-50 border rounded-2xl font-bold text-xs uppercase" 
                placeholder="মডেল সার্চ করুন..." 
                value={prodSearch} 
                onChange={e => setProdSearch(e.target.value)} 
              />
              {prodSearch && (
                <button 
                  onClick={() => setProdSearch("")}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-500 font-bold text-lg"
                  title="Clear Search"
                >
                  ×
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[500px] overflow-y-auto custom-scroll pr-2">
              {filteredProducts.map(p => (
                <div key={p.id} onClick={() => addToCart(p)} className="p-4 border rounded-2xl flex justify-between items-center hover:bg-cyan-50 cursor-pointer active:scale-95 transition-all">
                  <div className="min-w-0 pr-4">
                    <p className="text-[11px] font-black uppercase italic truncate">{p.name}</p>
                    <p className="text-[9px] font-bold text-cyan-600 uppercase">Stock: {p.stock} | MRP: ৳{p.mrp}</p>
                  </div>
                  <p className="text-xs font-black italic">৳{p.tp}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT: POS Cart */}
        <div className="w-full lg:w-[480px] space-y-6 no-print">
          <div className="bg-slate-900 text-white rounded-[2.5rem] shadow-xl flex flex-col h-[700px] sticky top-6 overflow-hidden">
            <div className="p-8 border-b border-white/5 flex justify-between items-center">
              <div className="flex items-center gap-4">
                <h3 className="font-black uppercase italic text-sm">মেমো কার্ট (POS)</h3>
                <button 
                  onClick={() => setShowGift(!showGift)} 
                  className={`px-3 py-1.5 rounded-lg font-black text-[8px] uppercase transition-all ${showGift ? 'bg-rose-600 text-white shadow-lg' : 'bg-white/10 text-rose-400 border border-white/10'}`}
                >
                  {showGift ? '🎁 গিফট চালু' : '🎁 গিফট'}
                </button>
              </div>
              <button onClick={() => { setCart([]); setGlobalCommission(0); setCashReceived(0); setShowGift(false); }} className="text-[9px] font-black uppercase text-rose-400">রিসেট</button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2 custom-scroll">
              {cart.map((item, idx) => (
                <div key={`${item.id}-${idx}`} className={`p-2 rounded-xl border transition-all ${item.action === 'SALE' ? 'bg-white/5 border-white/5' : item.action === 'RETURN' ? 'bg-red-500/10 border-red-500/20' : 'bg-cyan-500/10 border-cyan-500/20'}`}>
                  <div className="flex justify-between items-center mb-1.5 px-1">
                    <div className="min-w-0 flex-1 flex items-center gap-2">
                      <p className="text-[9px] font-black uppercase italic text-slate-100 truncate">{item.name}</p>
                      <span className="text-[7px] font-bold text-slate-500 uppercase whitespace-nowrap">M: ৳{item.mrp}</span>
                    </div>
                    <button onClick={() => removeItem(idx)} className="text-slate-500 hover:text-red-500 text-lg ml-2 leading-none">×</button>
                  </div>

                  <div className="grid grid-cols-5 gap-1 items-center">
                    <div>
                      <input type="number" className="w-full bg-black/40 p-1.5 rounded-lg text-center text-[9px] font-bold text-white outline-none" title="পিস (Qty)" value={item.qty} onChange={e => updateCartItem(idx, { qty: Number(e.target.value) })} />
                    </div>
                    <div>
                      <input
                        type="number"
                        disabled
                        title={isCable ? "MRP (ক্যাবল)" : "টিপি (TP)"}
                        className="w-full p-1.5 rounded-lg text-center text-[9px] font-bold text-slate-500 outline-none bg-white/5"
                        value={item.tp}
                      />
                    </div>
                    <div>
                      <input
                        type="number"
                        disabled={item.action === 'REPLACE'}
                        title="বিক্রয় রেট"
                        className={`w-full p-1.5 rounded-lg text-center text-[9px] font-bold text-white outline-none ${item.action === 'REPLACE' ? 'bg-white/5 text-slate-500' : 'bg-black/40 border border-cyan-500/30'}`}
                        value={item.sellingPrice}
                        onChange={e => updateCartItem(idx, { sellingPrice: Number(e.target.value) })}
                      />
                    </div>
                    <div>
                      <input
                        type="number"
                        disabled={item.action === 'REPLACE'}
                        title="কমিশন %"
                        className={`w-full p-1.5 rounded-lg text-center text-[9px] font-black text-emerald-500 outline-none ${item.action === 'REPLACE' ? 'bg-white/5 opacity-20' : 'bg-black/40 border border-emerald-500/20'}`}
                        placeholder="0%"
                        value={parseAmount(item.discountPercent || 0)}
                        onChange={e => updateCartItem(idx, { discountPercent: Number(e.target.value) })}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <button onClick={() => updateCartItem(idx, { action: 'SALE', sellingPrice: item.tp })} title="Sell" className={`py-1 rounded text-[8px] font-black border transition-all ${item.action === 'SALE' ? 'bg-cyan-600 border-cyan-600 text-white shadow-lg' : 'bg-white/5 border-white/5 text-slate-500'}`}>S</button>
                      <button onClick={() => updateCartItem(idx, { action: 'RETURN', sellingPrice: item.tp })} title="Return" className={`py-1 rounded text-[8px] font-black border transition-all ${item.action === 'RETURN' ? 'bg-red-600 border-red-600 text-white shadow-lg' : 'bg-white/5 border-white/5 text-slate-500'}`}>R</button>
                      <button onClick={() => updateCartItem(idx, { action: 'REPLACE', sellingPrice: 0, discountPercent: 0 })} title="Replace" className={`py-1 rounded text-[8px] font-black border transition-all ${item.action === 'REPLACE' ? 'bg-cyan-600 border-cyan-600 text-white shadow-lg' : 'bg-white/5 border-white/5 text-slate-500'}`}>Rp</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 bg-black/40 border-t border-white/10 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-0.5">
                  <label className="text-[7px] font-black text-slate-500 uppercase ml-2 italic">গ্লোবাল কমিশন %</label>
                  <input type="number" placeholder="0" className="w-full bg-white/5 p-2 rounded-xl text-center font-black text-white text-base" value={globalCommission || ""} onChange={e => setGlobalCommission(Number(e.target.value))} />
                </div>
                <div className="space-y-0.5 relative">
                  <label className="text-[7px] font-black text-cyan-500 uppercase ml-2 italic">পেমেন্ট ডেডলাইন (শর্ত)</label>
                  <input 
                    type="date"
                    className="w-full bg-white/5 p-2 rounded-xl text-center font-black text-white text-[10px] outline-none border border-white/5 focus:border-cyan-500" 
                    value={deadlineDate} 
                    onChange={e => setDeadlineDate(e.target.value)}
                  />
                  {!deadlineDate && <p className="absolute -bottom-2 right-2 text-[6px] text-slate-500 uppercase font-bold">নগদ (Instant)</p>}
                </div>
                {showGift && (
                  <div className="space-y-0.5">
                    <label className="text-[7px] font-black text-rose-400 uppercase ml-2 italic">গোপন গিফট ভ্যালু (Gift)</label>
                    <input type="number" placeholder="0" className="w-full bg-white/5 p-2 rounded-xl text-center font-black text-rose-400 text-base shadow-inner" value={giftAmount || ""} onChange={e => setGiftAmount(Number(e.target.value))} />
                  </div>
                )}
                <div className="space-y-0.5">
                  <label className="text-[7px] font-black text-emerald-500 uppercase ml-2 italic">আজকের জমা (নগদ)</label>
                  <input type="number" placeholder="0" className="w-full bg-white/5 p-2 rounded-xl text-center font-black text-emerald-400 text-base shadow-inner" value={cashReceived || ""} onChange={e => setCashReceived(Number(e.target.value))} />
                </div>
              </div>

              <div className="flex justify-between items-center pt-2 border-t border-white/5">
                <div>
                  <p className="text-[8px] font-black text-slate-500 uppercase italic leading-none mb-1">Grand Total</p>
                  <p className="text-2xl font-black italic tracking-tighter text-white">{formatCurrency(totals.netTotal)}</p>
                </div>
                <button disabled={cart.length === 0 || !selectedCust} onClick={openPreview} className="bg-cyan-600 text-white px-6 py-4 rounded-2xl font-black uppercase text-[10px] shadow-2xl active:scale-95 transition-all">মেমো প্রিভিউ ➔</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 📜 BOTTOM HISTORY SECTION */}
      <div className="mt-12 bg-white rounded-[3.5rem] border shadow-sm overflow-hidden no-print">
        <div className="p-8 md:p-10 border-b flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-slate-900 rounded-2xl flex items-center justify-center text-2xl text-white italic font-black shadow-lg">H</div>
            <div>
              <h3 className="text-xl font-black uppercase italic tracking-tighter">মেমো হিস্টোরি ও কারেকশন</h3>
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">ভুল মেমো ডিলিট করলে মাল স্টকে ফেরত যাবে</p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <label className="text-[10px] font-black text-slate-400 uppercase italic">তারিখ নির্বাচন:</label>
            <input
              type="date"
              className="p-4 bg-slate-50 border rounded-2xl font-black text-[11px] outline-none focus:border-cyan-600 transition-all"
              value={historyDate}
              onChange={e => setHistoryDate(e.target.value)}
            />
          </div>
        </div>

        <div className="overflow-x-auto custom-scroll max-h-[500px]">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-slate-50 text-[9px] font-black text-slate-400 uppercase tracking-[0.2em] border-b">
                <th className="px-8 py-6">সময়</th>
                <th className="px-8 py-6">মেমো নাম্বার</th>
                <th className="px-8 py-6">দোকানের নাম ও ঠিকানা</th>
                <th className="px-8 py-6 text-center">আইটেম</th>
                <th className="px-8 py-6 text-right">মেমো বিল</th>
                <th className="px-8 py-6 text-right">মোট বাকি</th>
                <th className="px-8 py-6 text-center">অ্যাকশন</th>
              </tr>
            </thead>
            <tbody className="divide-y text-[12px] font-bold">
              {recentMemos.length === 0 ? (
                <tr><td colSpan={6} className="p-20 text-center opacity-20 font-black uppercase italic italic text-sm">এই তারিখে কোনো মেমো পাওয়া যায়নি</td></tr>
              ) : recentMemos.map((memo, idx) => (
                <tr key={memo.id} className="hover:bg-cyan-50/50 transition-colors animate-reveal" style={{ animationDelay: `${idx * 0.05}s` }}>
                  <td className="px-8 py-6 text-slate-400 font-black italic">
                    {new Date(memo.created_at).toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' })}
                  </td>
                  <td className="px-8 py-6">
                    <span className="px-2 py-1 bg-cyan-50 text-cyan-600 rounded-lg text-[9px] font-black uppercase border border-cyan-100 italic">
                      {getMemoNo(memo.id, memo.created_at, memo.meta)}
                    </span>
                  </td>
                  <td className="px-8 py-6">
                    <p className="uppercase font-black text-slate-900 leading-none mb-1">{memo.customers?.name}</p>
                    <p className="text-[9px] text-slate-400 italic">📍 {memo.customers?.address}</p>
                  </td>
                  <td className="px-8 py-6 text-center">
                    <span className="px-3 py-1 bg-slate-100 rounded-lg text-[10px] font-black uppercase italic">
                      {memo.items?.length || 0} Products
                    </span>
                  </td>
                  <td className="px-8 py-6 text-right font-black italic text-base text-slate-900 tracking-tighter">
                    {formatCurrency(memo.amount)}
                  </td>
                  <td className="px-8 py-6 text-right font-black italic text-base text-red-600 bg-slate-50 shadow-inner">
                    {memo.meta?.final_balance ? formatCurrency(memo.meta.final_balance) : '--'}
                  </td>
                  <td className="px-8 py-6 text-center">
                    <div className="flex justify-center items-center gap-2">
                      <button
                        onClick={() => handleViewArchiveMemo(memo)}
                        className="w-10 h-10 bg-cyan-50 text-cyan-600 rounded-xl hover:bg-cyan-600 hover:text-white transition-all shadow-sm flex items-center justify-center text-sm active:scale-90"
                        title="View & Re-print Memo"
                      >
                        👁️
                      </button>
                      <button
                        onClick={() => handleDeleteMemo(memo)}
                        className="w-10 h-10 bg-red-50 text-red-600 rounded-xl hover:bg-red-600 hover:text-white transition-all shadow-sm flex items-center justify-center text-sm active:scale-90"
                        title="Delete Memo & Revert Stock"
                      >
                        🗑️
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 🧾 MINIMALIST INVOICE PREVIEW MODAL */}
      {showInvoicePreview && (viewingArchiveMemo || (selectedCust && cart.length > 0)) && (
        <div className="fixed inset-0 bg-black/98 backdrop-blur-3xl z-[5000] flex flex-col items-center p-4 overflow-y-auto no-print">
          <div className="w-full max-w-[148mm] flex justify-between items-center mb-8 sticky top-0 z-[5001] bg-slate-900/90 p-6 rounded-[2.5rem] border border-white/10">
            <button onClick={() => { setShowInvoicePreview(false); setViewingArchiveMemo(null); }} className="text-white font-black uppercase text-[10px] px-6 transition-colors hover:text-cyan-400">← ফিরে যান</button>
            <div className="flex gap-3">
              <button disabled={isDownloading} onClick={downloadPDF} className="bg-white text-slate-900 px-8 py-4 rounded-xl font-black text-[10px] uppercase shadow-xl active:scale-95">PDF ডাউনলোড ⎙</button>
              {!viewingArchiveMemo && (
                <button disabled={isSaving} onClick={handleFinalSave} className="bg-emerald-600 text-white px-10 py-4 rounded-xl font-black text-[10px] uppercase shadow-xl transition-all hover:bg-emerald-700">কনফার্ম সেভ ✓</button>
              )}
            </div>
          </div>

          {(() => {
            const isArchive = !!viewingArchiveMemo;
            const targetCust = isArchive ? viewingArchiveMemo.customers : selectedCust;
            const targetItems = isArchive ? viewingArchiveMemo.items : cart;
            const targetMeta = isArchive ? viewingArchiveMemo.meta : {};
            
            // Reconstruct totals for archive if needed, or use stored totals
            const archiveSubtotal = isArchive ? (targetItems.reduce((s: any, i: any) => s + (Number(i.tp || 0) * i.qty * (i.action === 'REPLACE' ? 0 : (i.action === 'RETURN' ? -1 : 1))), 0)) : totals.subtotal;
            const archiveCommission = isArchive ? viewingArchiveMemo.meta?.total_commission : totals.totalCommission;
            const archiveNetTotal = isArchive ? (archiveSubtotal - archiveCommission) : totals.netTotal;
            const archiveGift = isArchive ? viewingArchiveMemo.meta?.total_gift : giftAmount;
            const archiveDeadline = isArchive ? viewingArchiveMemo.meta?.expiry_date : deadlineDate;
            const archivePrevDue = isArchive ? (viewingArchiveMemo.meta?.previous_due ?? null) : prevDue;
            
            // For archive, we might not have prevDue/finalTotal stored in meta? 
            // Let's check if they are there. If not, we use current or 0.
            const archiveFinalTotal = isArchive ? (viewingArchiveMemo.meta?.final_balance ?? null) : totals.finalTotalBalance;
            const archiveLastColl = isArchive ? (viewingArchiveMemo.meta?.last_collection ?? 0) : lastPaymentFromDb;
            const archiveCashReceived = isArchive ? (viewingArchiveMemo.meta?.cash_received ?? 0) : cashReceived;

            const previewMemoNo = () => {
              if (isArchive) return getMemoNo(viewingArchiveMemo.id, viewingArchiveMemo.created_at, viewingArchiveMemo.meta);
              if (nextMemoSerial) return getMemoNo("", new Date().toISOString(), { daily_serial: nextMemoSerial });
              return `INV-${new Date().getFullYear().toString().slice(-2)}${(new Date().getMonth()+1).toString().padStart(2,'0')}${new Date().getDate().toString().padStart(2,'0')}-...`;
            };

            return (
              <div ref={invoiceRef} className="bg-white w-[148mm] min-h-fit flex flex-col text-[#1f2937] relative overflow-hidden" style={{ fontFamily: "'Hind Siliguri', 'Plus Jakarta Sans', sans-serif" }}>
                {(() => {
                  const sign = (it: any) => (it.action === 'REPLACE' ? 0 : it.action === 'RETURN' ? -1 : 1);
                  const unit = (it: any) => Number(it.price || it.sellingPrice || 0);
                  const lineSum = targetItems.reduce((s: number, it: any) => s + unit(it) * Number(it.qty || 0) * sign(it), 0);
                  const extraOff = Math.round(lineSum - parseAmount(archiveNetTotal));
                  const money = (n: any) => `৳${Math.round(parseAmount(n)).toLocaleString()}`;
                  const memoDate = isArchive ? new Date(viewingArchiveMemo.created_at).toLocaleDateString('bn-BD') : new Date().toLocaleDateString('bn-BD');
                  const small = targetItems.length > 30;
                  return (
                    <>
                      {/* শিরোনাম */}
                      <div className="px-8 pt-5 pb-4 border-b-[3px] border-[#0f2a4a]">
                        <p className="text-center text-[10px] font-semibold text-slate-500 mb-3">বিসমিল্লাহির রাহমানির রাহিম</p>
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3">
                            <div className="w-11 h-11 rounded-lg bg-[#0f2a4a] text-white flex items-center justify-center text-[20px] font-bold leading-none">I</div>
                            <div>
                              <h1 className="text-[22px] font-bold tracking-wide leading-none text-[#0f2a4a]">IFZA ELECTRONICS</h1>
                              <p className="text-[9px] font-semibold text-slate-500 mt-1 uppercase tracking-[0.18em]">{company} Division</p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="text-[15px] font-bold text-[#0f2a4a] uppercase tracking-[0.2em] leading-none">ক্যাশ মেমো</p>
                            <p className="text-[9px] text-slate-500 mt-1.5">যোগাযোগ: {getStaffContacts(company)}</p>
                          </div>
                        </div>
                      </div>

                      {/* ক্রেতা ও মেমোর তথ্য */}
                      <div className="px-8 pt-4 grid grid-cols-[1fr_auto] gap-4">
                        <div className="rounded-lg border border-slate-200 p-3">
                          <p className="text-[8px] font-semibold uppercase tracking-widest text-slate-400">ক্রেতা</p>
                          <p className="text-[16px] font-bold leading-tight text-[#0f2a4a] mt-0.5">{targetCust?.name}</p>
                          <p className="text-[10px] text-slate-600 mt-1">ঠিকানা: {targetCust?.address || '—'}</p>
                          <p className="text-[10px] text-slate-600">মোবাইল: {targetCust?.phone || '—'}</p>
                          <div className="flex gap-5 mt-2 pt-2 border-t border-dashed border-slate-200">
                            <div>
                              <p className="text-[8px] text-slate-400">সর্বশেষ জমা</p>
                              <p className="text-[12px] font-bold">৳{Math.round(archiveLastColl).toLocaleString()}</p>
                            </div>
                            {archiveCashReceived > 0 && (
                              <div>
                                <p className="text-[8px] text-emerald-600">আজকের জমা</p>
                                <p className="text-[12px] font-bold text-emerald-700">৳{Math.round(archiveCashReceived).toLocaleString()}</p>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="w-[52mm] rounded-lg bg-slate-50 border border-slate-200 p-3 text-[10px] space-y-1">
                          <p className="flex justify-between gap-2"><span className="text-slate-500">মেমো নং</span><span className="font-bold text-[#0f2a4a]">{previewMemoNo()}</span></p>
                          <p className="flex justify-between gap-2"><span className="text-slate-500">তারিখ</span><span className="font-semibold">{memoDate}</span></p>
                          {archiveDeadline && (
                            <p className="flex justify-between gap-2"><span className="text-slate-500">পেমেন্টের শেষ তারিখ</span><span className="font-semibold text-rose-700">{new Date(archiveDeadline).toLocaleDateString('bn-BD')}</span></p>
                          )}
                        </div>
                      </div>

                      {/* পণ্যের তালিকা */}
                      <div className="px-8 pt-4 flex-1">
                        <table className="w-full border-collapse">
                          <thead>
                            <tr className="bg-[#0f2a4a] text-white text-[9px] font-semibold">
                              <th className="py-2 px-2 text-left w-7 rounded-l-md">ক্রম</th>
                              <th className="py-2 px-2 text-left">পণ্যের বিবরণ</th>
                              <th className="py-2 px-2 text-right w-16">দর</th>
                              <th className="py-2 px-2 text-center w-10">পরিমাণ</th>
                              <th className="py-2 px-2 text-right w-20 rounded-r-md">টাকা</th>
                            </tr>
                          </thead>
                          <tbody className={small ? 'text-[8.5px]' : 'text-[10px]'}>
                            {targetItems.map((it: any, idx: number) => (
                              <tr key={idx} className={`border-b border-slate-200 ${idx % 2 ? 'bg-slate-50' : ''} ${it.action === 'RETURN' ? 'text-rose-700' : it.action === 'REPLACE' ? 'text-sky-700' : ''}`}>
                                <td className={`${small ? 'py-1' : 'py-1.5'} px-2 text-slate-500`}>{idx + 1}</td>
                                <td className={`${small ? 'py-1' : 'py-1.5'} px-2`}>
                                  <span className="font-semibold">{it.name}</span>
                                  <span className="ml-2 text-[8px] text-slate-400">MRP ৳{it.mrp}</span>
                                  {it.action === 'RETURN' && <span className="ml-2 text-[7.5px] font-bold border border-rose-300 bg-rose-50 px-1 rounded">ফেরত</span>}
                                  {it.action === 'REPLACE' && <span className="ml-2 text-[7.5px] font-bold border border-sky-300 bg-sky-50 px-1 rounded">রিপ্লেস</span>}
                                </td>
                                <td className="px-2 text-right tabular-nums">৳{it.action === 'REPLACE' ? '0' : unit(it).toLocaleString()}</td>
                                <td className="px-2 text-center tabular-nums">{it.qty}</td>
                                <td className="px-2 text-right font-semibold tabular-nums">{it.action === 'RETURN' ? '−' : ''}৳{Math.abs(parseAmount(unit(it) * it.qty * (it.action === 'REPLACE' ? 0 : 1))).toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* হিসাব */}
                      <div className="px-8 pt-4 flex justify-between items-start gap-4">
                        <div className="flex-1 text-[9px] text-slate-500 pt-1">
                          {archiveGift > 0 && <p className="font-semibold text-rose-700 mb-1">** এই পণ্যের সাথে গিফট ধার্য করা হয়েছে।</p>}
                          <p>মাল বুঝে নিয়ে স্বাক্ষর করুন। বিক্রিত মাল ফেরতের ক্ষেত্রে মেমো সঙ্গে আনুন।</p>
                        </div>
                        <div className="w-[62mm] text-[10px] tabular-nums">
                          <p className="flex justify-between py-1"><span className="text-slate-500">পণ্যের মোট</span><span className="font-semibold">{money(lineSum)}</span></p>
                          {extraOff > 0 && <p className="flex justify-between py-1"><span className="text-slate-500">অতিরিক্ত ছাড়</span><span className="font-semibold">−৳{extraOff.toLocaleString()}</span></p>}
                          <p className="flex justify-between py-1.5 px-2 bg-[#0f2a4a] text-white rounded-md text-[12px] font-bold"><span>আজকের বিল</span><span>{money(archiveNetTotal)}</span></p>
                          <p className="flex justify-between py-1 mt-1"><span className="text-slate-500">পূর্বের বাকি</span><span className="font-semibold">{archivePrevDue !== null ? money(archivePrevDue) : 'N/A'}</span></p>
                          {archiveCashReceived > 0 && <p className="flex justify-between py-1"><span className="text-slate-500">আজকের জমা</span><span className="font-semibold text-emerald-700">−৳{Math.round(archiveCashReceived).toLocaleString()}</span></p>}
                          <p className="flex justify-between py-1.5 px-2 border-2 border-[#0f2a4a] rounded-md text-[13px] font-bold mt-1"><span>মোট বাকি</span><span className="text-rose-700">{archiveFinalTotal !== null ? money(archiveFinalTotal) : 'N/A'}</span></p>
                        </div>
                      </div>

                      {/* স্বাক্ষর */}
                      <div className="px-8 mt-14 mb-4 flex justify-between items-end">
                        <div className="w-40 border-t border-slate-400 pt-1.5 text-center text-[9px] font-semibold text-slate-600">ক্রেতার স্বাক্ষর</div>
                        <div className="text-center">
                          <p className="text-[11px] font-bold text-[#0f2a4a] leading-none">এস এম মোস্তাফিজুর রহমান</p>
                          <p className="text-[8.5px] text-slate-500 mt-1 mb-1">ইফজা ইলেকট্রনিক্স</p>
                          <div className="w-48 border-t border-slate-400 pt-1.5 text-[9px] font-semibold text-slate-600">কর্তৃপক্ষের স্বাক্ষর</div>
                        </div>
                      </div>

                      <div className="mt-auto bg-[#0f2a4a] text-center py-1.5">
                        <p className="text-[7px] font-semibold tracking-[0.25em] text-white/80">ধন্যবাদ · POWERED BY IFZAERP.COM</p>
                      </div>
                    </>
                  );
                })()}
              </div>
            );
          })()}
        </div>
      )}

      {loading && <div className="fixed inset-0 bg-white/50 backdrop-blur-sm z-[9999] flex items-center justify-center font-black uppercase italic text-cyan-600 animate-pulse tracking-[0.3em]">Syncing POS Terminal...</div>}

      {/* MANUAL NOTIFICATION TRIGGER MODAL */}
      {showNotificationModal && pendingNotification && (
        <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-md z-[6000] flex items-center justify-center p-6 text-black">
          <div className="bg-white rounded-[3.5rem] w-full max-w-lg p-10 space-y-8 animate-reveal border-4 border-cyan-600 shadow-[0_30px_90px_rgba(37,99,235,0.4)]">
            <div className="flex justify-between items-start">
              <div>
                <h3 className="text-2xl font-black uppercase italic tracking-tighter text-slate-900">মেসেজ কনফার্মেশন</h3>
                <p className="text-[10px] text-cyan-600 font-bold uppercase mt-2 tracking-widest italic">Manual Sales Dispatch</p>
              </div>
              <button onClick={() => setShowNotificationModal(false)} className="text-3xl text-slate-300 hover:text-rose-500 font-black">✕</button>
            </div>

            <div className="space-y-6">
              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 ml-4 italic tracking-widest">Recipient</label>
                <div className="p-5 bg-slate-50 border-2 border-slate-100 rounded-2xl font-black text-cyan-700 text-sm italic">
                  {pendingNotification.phone}
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 ml-4 italic tracking-widest">Message Content</label>
                <div className="p-6 bg-slate-50 border-2 border-slate-100 rounded-3xl font-bold text-slate-700 text-[13px] leading-relaxed italic">
                  {pendingNotification.msg}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 pt-4">
              <button 
                onClick={() => {
                  const cleanPhone = pendingNotification.phone.replace(/\D/g, '');
                  const waPhone = cleanPhone.length === 11 && cleanPhone.startsWith('01') ? '88' + cleanPhone : cleanPhone;
                  window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(pendingNotification.msg)}`, '_blank');
                }}
                className="w-full bg-[#25D366] text-white py-5 rounded-2xl font-black uppercase text-[11px] tracking-widest shadow-xl flex items-center justify-center gap-3 active:scale-95 transition-all"
              >
                WhatsApp এ পাঠান
              </button>
              <button 
                onClick={() => {
                  navigator.clipboard.writeText(pendingNotification.msg);
                  const panelUrl = localStorage.getItem('sms_panel_url') || 'https://bill.ummahhostbd.com/panel.php';
                  alert('Message copied to clipboard! Opening SMS panel...');
                  window.open(panelUrl, '_blank');
                }}
                className="w-full bg-slate-900 text-white py-5 rounded-2xl font-black uppercase text-[11px] tracking-widest shadow-xl flex items-center justify-center gap-3 active:scale-95 transition-all"
              >
                Ummah Host (Copy & Open)
              </button>
              <button onClick={() => setShowNotificationModal(false)} className="w-full py-4 text-slate-400 font-black uppercase text-[10px] tracking-widest">এখন নয় (Close)</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Sales;
