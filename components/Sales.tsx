
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Company, UserRole, User, Product, formatCurrency } from '../types';
import { supabase, CUSTOMER_COLS, db, mapToDbCompany, bdToday, bdMonth, bdDayStart, bdDayEnd } from '../lib/supabase';
import { parseAmount } from '../lib/utils';
import { jsPDF } from 'jspdf';
import SmsSendButton from './SmsSendButton';
import PhotoMemoImport, { PhotoMemoPayload } from './PhotoMemoImport';
import MemoEditModal, { canEditMemo, isMemoEditTx, editOfLabel } from './MemoEditModal';
import { getWaiverMax, recordWaiver } from '../lib/waiver';
import { notifyPush } from '../lib/push';
import { getCableRules, CableRules, CableLot, cableCap, stepPrices, stepsFactor, pctOff, r2, shopSteps, getOpenLots } from '../lib/cableRules';
import * as html2canvasModule from 'html2canvas';

const html2canvas = (html2canvasModule as any).default || html2canvasModule;

type ItemAction = 'SALE' | 'RETURN' | 'REPLACE';

interface CartItem extends Product {
  qty: number;
  sellingPrice: number;
  discountPercent: number;
  action: ItemAction;
  lotId?: number | null;     // ক্যাবল: বাইরে থেকে কেনা কোন লটের মাল (না থাকলে কোম্পানির বিলের মাল)
  lotAuto?: boolean;         // লটটা নিজে থেকে বসেছে (হাতে বদলালে false)
}

interface SalesProps {
  company: Company;
  role: string; // Changed from UserRole to string
  user: User;
  onGo?: (tab: string) => void;
}

const Sales: React.FC<SalesProps> = ({ company, role, user, onGo }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);

  const [selectedCust, setSelectedCust] = useState<any>(null);
  // ⏳ এই দোকানের খোলা অগ্রিম রিপ্লেস (দোকান আগে খারাপ মাল দিয়েছে, ভালো মাল দেওয়া বাকি)
  const [advOpen, setAdvOpen] = useState<any[]>([]);
  const [custSearch, setCustSearch] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  // 🗺️ রুট ধরে এক চাপে এরিয়া (মালিকের কথা, ৩০ ডিসেম্বর): SR যেদিন যে রুটে, ডেলিভারি পরের দিন
  const [routeGroups, setRouteGroups] = useState<{ today_dow: number; days: Record<string, string[]>; offroute: string[] } | null>(null);
  const [routePick, setRoutePick] = useState<{ label: string; areas: string[] } | null>(null);
  useEffect(() => { supabase.rpc('ifza_route_groups').then(({ data, error }) => { if (!error && data) setRouteGroups(data as any); }); }, []);
  const [prodSearch, setProdSearch] = useState("");
  const [showCustDropdown, setShowCustDropdown] = useState(false);
  const [areaSearch, setAreaSearch] = useState("");
  const [showAreaDropdown, setShowAreaDropdown] = useState(false);

  const [globalCommission, setGlobalCommission] = useState<number>(0);
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [memoShort, setMemoShort] = useState<number>(0);   // দোকান কত টাকা কম দিল (মকুব) — শুধু অ্যাডমিন
  const [waiverMax, setWaiverMax] = useState<number>(20);
  useEffect(() => { getWaiverMax().then(setWaiverMax); }, []);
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
  const [editingMemo, setEditingMemo] = useState<any>(null);
  const [archiveOriginal, setArchiveOriginal] = useState<any>(null); // সংশোধিত মেমোর "এখনকার হিসাব" দেখার সময় আসল মেমো
  const [showNotificationModal, setShowNotificationModal] = useState(false);
  const [pendingNotification, setPendingNotification] = useState<{phone: string, msg: string} | null>(null);
  // চ্যাটের অর্ডার থেকে মেমো বানানো হলে সেই অর্ডারের নম্বর (মেমো সেভ হলে অর্ডার "মেমো হয়েছে" হয়)
  const [chatOrderId, setChatOrderId] = useState<number | null>(null);

  const [nextMemoSerial, setNextMemoSerial] = useState<number | null>(null);
  // 📷 ছবি থেকে মেমো (জানালা বন্ধ করলেও পড়া তালিকা থেকে যায়)
  const [showPhotoMemo, setShowPhotoMemo] = useState(false);
  const [photoMemoUsed, setPhotoMemoUsed] = useState(false);
  const invoiceRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const dbCo = mapToDbCompany(company);
  useEffect(() => {
    setAdvOpen([]);
    if (!selectedCust) return;
    supabase.from('ifza_advance_rp').select('id, product_id, product_name, qty, given_qty, created_at')
      .eq('customer_id', selectedCust.id).eq('company', dbCo).eq('status', 'OPEN').order('created_at')
      .then(r => setAdvOpen(r.data || []));
  }, [selectedCust, dbCo]);
  // 📅 মাসের অফার (ifza_offers) — এই মাস বা তার আগের সবচেয়ে নতুনটা
  const [offer, setOffer] = useState<any>(null);
  const isCable = /cable/i.test(dbCo);
  const isTranstec = /trans/i.test(dbCo);
  // ট্রান্সটেক: কোন দরে বিক্রি — TP (পুরো দাম) নাকি ETP (ছাড়ের দাম); শেষ বাছাই মনে রাখে
  const [rateMode, setRateMode] = useState<'TP' | 'ETP'>(() => { try { return (localStorage.getItem('ifza_rate_mode') as any) === 'TP' ? 'TP' : 'ETP'; } catch { return 'ETP'; } });
  const loadOffer = async () => {
    const { data } = await supabase.from('ifza_offers').select('*').eq('company', dbCo).lte('ym', bdMonth()).order('ym', { ascending: false }).limit(1);
    const o = data && data[0] ? data[0] : null;
    setOffer(o);
    return o;
  };
  useEffect(() => { loadOffer(); }, [dbCo]);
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
  // 🧮 ক্যাবলের ছাড়ের সীমা (MRP থেকে ১০% → ৪% → ৪%, বড় অর্ডারে আরও ২%) — সেটিং থেকে
  const [cableRules, setCableRules] = useState<CableRules | null>(null);
  const [cableLots, setCableLots] = useState<CableLot[]>([]);
  const cableYear = Number(bdToday().slice(0, 4));
  useEffect(() => { if (isCable) { getCableRules().then(setCableRules); getOpenLots().then(setCableLots); } }, [isCable]);
  // প্রতিটা পণ্যের শুরুর দর: ক্যাবল MRP থেকে, অন্যগুলো TP থেকে
  const lineDefaults = (p: any, o: any = offer) => {
    const base = isCable ? (Number(p.mrp) || Number(p.tp) || 0) : (Number(p.tp) || 0);
    let pct = Number(p.commission_percent) || 0;
    if (isTranstec && rateMode === 'TP') pct = 0;
    else if (isCable) pct = shopCablePct ?? (o ? Number(o.pct) || 0 : pct);
    else if (o && Number(o.pct) > 0) pct = Number(o.pct);
    else if (Number(p.etp) > 0 && Number(p.tp) > 0) pct = Math.round(((Number(p.tp) - Number(p.etp)) / Number(p.tp)) * 10000) / 100;
    let price = Math.round(base * (1 - pct / 100) * 100) / 100;
    // ক্যাবল: শুরুর দর কখনো সীমার নিচে বসে না (আগের দোকানের % বেশি হলেও)
    if (isCable && cableRules) {
      const bf = stepsFactor(shopSteps(cableRules, cableYear).base);
      if (price < r2(base * bf)) { price = r2(base * bf); pct = pctOff(bf); }
    }
    return { tp: base, sellingPrice: price, discountPercent: pct };
  };

  useEffect(() => { loadData(); }, [company]);
  // ক্যাবলের সীমা: কার্ট দেখে এখনকার সর্বোচ্চ ছাড়, কোন লাইন সীমার নিচে
  const lotCostOf = (i: CartItem) => i.lotId ? (cableLots.find(l => l.id === i.lotId)?.unit_cost ?? null) : null;
  const cap = useMemo(() => (isCable && cableRules)
    ? cableCap(cart.map(i => ({ ...i, lotCost: lotCostOf(i) })), cableRules, cableYear, Number(globalCommission) || 0) : null,
    [isCable, cableRules, cart, globalCommission, cableLots]);
  // লট নিজে থেকে: কোম্পানির সীমার নিচে দাম দিলে, সেই দামে লস হয় না এমন সবচেয়ে সস্তা খোলা লট বসে (বাকি মাল থাকলে); দাম সীমায় উঠলে আবার কোম্পানির মাল
  useEffect(() => {
    if (!cap || !cableLots.length) return;
    let changed = false;
    const next = cart.map(i => {
      if (i.action !== 'SALE' || i.lotAuto === false) return i;
      const m = Number(i.mrp) || Number(i.tp) || 0;
      const coFloor = r2(m * cap.f);
      const price = Number(i.sellingPrice) || 0;
      if (price < coFloor - 0.5) {
        const cur = i.lotId ? cableLots.find(l => l.id === i.lotId) : null;
        if (cur && cur.unit_cost <= price + 0.5) return i;
        const pick = cableLots.filter(l => l.product_id === i.id && l.unit_cost <= price + 0.5 && l.remaining >= i.qty).sort((a, b) => a.unit_cost - b.unit_cost)[0];
        if (pick && pick.id !== i.lotId) { changed = true; return { ...i, lotId: pick.id, lotAuto: true }; }
        return i;
      }
      if (i.lotId && i.lotAuto) { changed = true; return { ...i, lotId: null, lotAuto: true }; }
      return i;
    });
    if (changed) setCart(next);
  }, [cart, cap, cableLots]);
  // সীমার নিচের লাইনগুলো সর্বনিম্ন দরে তোলা (বড় অর্ডারে বাড়তি % সহ); তবু মোট কম হলে গ্লোবাল কমিশন ০
  const fitCableCap = (mode: boolean | 'fix' | 'base' | 'big') => {
    if (!cableRules || !cap) return;
    const md = mode === true ? 'big' : mode === false ? 'fix' : mode;
    setCart(prev => prev.map(i => {
      if (i.action !== 'SALE') return i;
      const m = Number(i.mrp) || Number(i.tp) || 0;
      const lc = lotCostOf(i);
      const f = md === 'big' && cap.big ? cap.bigF : md === 'base' ? cap.baseF : cap.f;
      const floor = md === 'fix' ? cap.floorOf({ ...i, lotCost: lc }) : (lc ? Math.min(r2(m * f), lc) : r2(m * f));
      if (md === 'fix' && Number(i.sellingPrice) >= floor - 0.5) return i;
      return { ...i, sellingPrice: floor, discountPercent: Number(i.tp) > 0 ? r2(((Number(i.tp) - floor) / Number(i.tp)) * 100) : 0 };
    }));
    if (Number(globalCommission) > 0) setGlobalCommission(0);
  };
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

  // 💡 ট্রান্সটেক লাইটের মাসের অফার: আজ কোনটা চালু (মাস বদলালে দাম নিজে বদলায়)
  const [lightOffer, setLightOffer] = useState<{ n: number; to: string } | null>(null);
  const loadData = async () => {
    setLoading(true);
    try {
      if (/trans/i.test(dbCo)) {
        // আজকের অফার ধরে লাইটের ETP মেলানো (বদল না লাগলে কিছুই লেখে না)
        try { await supabase.rpc('ifza_light_offer_sync'); } catch { /* অফার খাতা না থাকলেও মেমো চলবে */ }
        const t = bdToday();
        const { data: lo } = await supabase.from('ifza_light_offers').select('id, valid_to').eq('company', 'Transtec').eq('active', true).lte('valid_from', t).gte('valid_to', t);
        setLightOffer(lo && lo.length ? { n: lo.length, to: lo.map((x: any) => x.valid_to).sort()[0] } : null);
      } else setLightOffer(null);
      const [pRes, cRes] = await Promise.all([
        supabase.from('products').select('*').eq('company', dbCo).order('name'),
        supabase.from('customers').select(CUSTOMER_COLS).order('name')
      ]);
      setProducts(pRes.data || []);
      setCustomers(cRes.data || []);
    } finally { setLoading(false); }
  };

  // 🧾 চ্যাটের অর্ডার → মেমো: দোকান আর পণ্য (অর্ডারের সংখ্যা আর দামসহ) কার্টে বসে যায়; সেভ করার আগে সব বদলানো যায়
  useEffect(() => {
    if (loading || products.length === 0 || customers.length === 0) return;
    const raw = localStorage.getItem('ifza_pending_chat_order');
    if (!raw) return;
    try {
      const order = JSON.parse(raw);
      if (String(order.company || '') !== dbCo) return; // ঠিক কোম্পানির পাতা খোলা হলে তবেই
      localStorage.removeItem('ifza_pending_chat_order');
      const cust = customers.find((c: any) => c.id === order.customerId);
      if (!cust) { alert('অর্ডারের দোকানটা তালিকায় পাওয়া যায়নি'); return; }
      setSelectedCust(cust);
      const newCart: CartItem[] = [];
      let missingCount = 0;
      (order.items || []).forEach((it: any) => {
        const p: any = products.find((prod: any) => prod.id === it.id);
        if (!p) { missingCount++; return; }
        const d = lineDefaults(p);
        const price = Number(it.price);
        const useOrderPrice = Number.isFinite(price) && price >= 0;
        if (it.action === 'REPLACE') {
          // চ্যাটের অর্ডারে "রিপ্লেস" চিহ্ন দেওয়া লাইন: দাম ০, মেমো সেভ হলে রিপ্লেসের তালিকায় ওঠে
          newCart.push({ ...p, qty: Number(it.qty) || 1, ...d, sellingPrice: 0, discountPercent: 0, action: 'REPLACE' } as CartItem);
          return;
        }
        newCart.push({
          ...p, qty: Number(it.qty) || 1, ...d,
          ...(useOrderPrice ? { sellingPrice: price, discountPercent: d.tp > 0 ? ((d.tp - price) / d.tp) * 100 : 0 } : {}),
          action: 'SALE'
        } as CartItem);
      });
      if (newCart.length > 0) {
        setCart(newCart);
        setChatOrderId(Number(order.msgId) || null);
        alert(`চ্যাটের অর্ডার থেকে ${newCart.length}টা পণ্য বসানো হয়েছে ✅${missingCount ? `\n${missingCount}টা পণ্য তালিকায় পাওয়া যায়নি।` : ''}\nদেখে নিয়ে মেমো সেভ করুন।`);
      }
    } catch (e) {
      console.error('Chat order load error:', e);
    }
  }, [loading, products, customers, dbCo]);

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

  // সংশোধিত মেমোর এখনকার লাইন দিয়ে মেমো দেখানো/প্রিন্ট (আসল মেমো ডেটাবেসে যেমন আছে তেমনই থাকে)
  const showCurrentMemo = async () => {
    const m = viewingArchiveMemo;
    if (!m) return;
    const { data, error } = await supabase.rpc('ifza_memo_state', { p_memo: m.id });
    if (error || !data?.ok) { alert('সংশোধিত হিসাব আনা যায়নি: ' + (error?.message || data?.error || '')); return; }
    const items = (Array.isArray(data.state?.items) ? data.state.items : []).filter((it: any) => Number(it.qty) > 0);
    const cur = Number(data.state?.amount) || 0;
    const tpSub = items.reduce((s: number, i: any) => s + (Number(i.tp || 0) * Number(i.qty || 0) * (i.action === 'REPLACE' ? 0 : (i.action === 'RETURN' ? -1 : 1))), 0);
    const diff = cur - (Number(m.amount) || 0);
    setArchiveOriginal(m);
    setViewingArchiveMemo({
      ...m, items, amount: cur, _corrected: true,
      meta: { ...(m.meta || {}), total_commission: tpSub - cur,
        final_balance: m.meta?.final_balance !== undefined && m.meta?.final_balance !== null ? Number(m.meta.final_balance) + diff : null },
    });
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

  const changeRateMode = (m: 'TP' | 'ETP') => {
    setRateMode(m);
    try { localStorage.setItem('ifza_rate_mode', m); } catch { /* ignore */ }
    const fresh = (p: any) => {
      const base = Number(p.tp) || 0;
      const pct = m === 'TP' ? 0 : (Number(p.etp) > 0 && base > 0 ? Math.round(((base - Number(p.etp)) / base) * 10000) / 100 : 0);
      return { tp: base, sellingPrice: Math.round(base * (1 - pct / 100) * 100) / 100, discountPercent: pct };
    };
    setCart(prev => prev.map((i: any) => i.action === 'REPLACE' ? i : { ...i, ...fresh(products.find((x: any) => x.id === i.id) || i) }));
  };

  const addToCart = (p: Product) => {
    const existing = cart.find(i => i.id === p.id && i.action === 'SALE');
    if (existing) {
      setCart(cart.map(i => (i.id === p.id && i.action === 'SALE') ? { ...i, qty: i.qty + 1 } : i));
    } else {
      setCart([...cart, { ...p, qty: 1, ...lineDefaults(p), action: 'SALE' }]);
    }
  };

  // 📅 অফার অনুযায়ী কার্টের বিক্রির লাইনগুলোর দর আবার বসানো (হাতে বদলানো দরও নতুন করে বসে)
  const repriceCart = (off: any = offer) => {
    setCart(prev => prev.map(i => {
      if (i.action !== 'SALE') return i;
      const p = products.find(x => x.id === i.id) || i;
      return { ...i, ...lineDefaults(p, off) };
    }));
  };
  // অ্যাডমিন মেমোর পাতা থেকেই এই মাসের % বসাতে পারেন
  const setMonthOffer = async () => {
    const cur = offer ? String(offer.pct) : '';
    const what = isCable ? 'MRP থেকে' : 'TP থেকে';
    const v = window.prompt(`${dbCo}: এই মাসে (${bdMonth()}) ${what} কত % ছাড়?${isCable ? '\nধাপে ধাপে লিখতে পারেন, যেমন: 10, 4, 4, 2' : ''}`, cur);
    if (v === null) return;
    // কয়েকটা সংখ্যা দিলে ধাপে ধাপে কমে (১০, ৪, ৪, ২ → মোট ১৮.৭১%)
    const parts = String(v).replace(/%/g, '').split(/[,+\s→]+/).filter(Boolean).map(Number);
    const pct = parts.length > 1 ? pctOff(stepsFactor(parts)) : Number(parts[0]);
    if (!Number.isFinite(pct) || pct < 0 || pct > 60) return alert('০ থেকে ৬০-এর মধ্যে একটা সংখ্যা লিখুন');
    const { error } = await supabase.from('ifza_offers').upsert([{ company: dbCo, ym: bdMonth(), pct, reimbursed: offer ? !!offer.reimbursed : !isTranstec, note: offer?.note || null, updated_at: new Date().toISOString() }], { onConflict: 'company,ym' });
    if (error) return alert('সেভ হয়নি: ' + error.message);
    const o = await loadOffer();
    if (cart.some(i => i.action === 'SALE')) repriceCart(o);
  };

  // ছবি থেকে পড়া মেমো কার্টে বসানো — সেভ হয় না, আগের মতো দেখে "সেভ" চাপতে হয়
  const loadFromPhoto = (pm: PhotoMemoPayload) => {
    if (cart.length > 0 && !confirm('কার্টে আগের পণ্য আছে। সেগুলো সরিয়ে ছবির মেমো বসাবেন?')) return;
    const next: CartItem[] = [];
    pm.lines.forEach(l => {
      const p: any = products.find((x: any) => x.id === l.productId);
      if (!p) return;
      const d = lineDefaults(p);
      let item: CartItem = { ...p, qty: l.qty, ...d, action: l.action };
      if (l.action === 'REPLACE') item = { ...item, sellingPrice: 0, discountPercent: 0 };
      else if (pm.useWrittenRate && l.rate != null && l.rate > 0) {
        item = { ...item, sellingPrice: l.rate, discountPercent: d.tp > 0 ? Math.round(((d.tp - l.rate) / d.tp) * 10000) / 100 : 0 };
      }
      next.push(item);
    });
    setSelectedCust(pm.customer);
    setCart(next);
    setGlobalCommission(0);
    setCashReceived(pm.cashReceived || 0);
    setShowGift(false); setGiftAmount(0);
    setPhotoMemoUsed(true);
    setShowPhotoMemo(false);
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
    const finalTotalBalance = prevDue + netTotal - cashReceived - (memoShort || 0);

    return { subtotal: subtotalBeforeCommission, totalCommission, netTotal, finalTotalBalance };
  }, [cart, globalCommission, cashReceived, prevDue, memoShort]);

  const handleFinalSave = async () => {
    if (!selectedCust || cart.length === 0) return alert("দোকান এবং পণ্য নির্বাচন করুন!");

    // 🔍 সেভের আগে ভুল ধরা: ETP-র নিচে দাম, শূন্য দাম, একই দিনে একই দোকানে একই টাকার মেমো
    const warnings: string[] = [];
    cart.forEach((i: CartItem) => {
      if (i.action !== 'SALE') return;
      const price = Number(i.sellingPrice) || 0;
      const etp = Number(i.etp) || 0;
      if (price <= 0) warnings.push(`• ${i.name}: দর শূন্য`);
      else if (etp > 0 && dbCo !== 'SQ Cables' && price < etp - 0.5) warnings.push(`• ${i.name}: দর ৳${price} — ETP ৳${etp}-এর নিচে`);
    });
    try {
      const { data: sameDay } = await supabase.from('transactions').select('id, amount')
        .eq('customer_id', selectedCust.id).eq('company', dbCo).eq('payment_type', 'DUE')
        .gte('created_at', bdDayStart(bdToday())).lte('created_at', bdDayEnd(bdToday()));
      if ((sameDay || []).some((t: any) => Math.abs(parseAmount(t.amount) - Number(totals.netTotal)) < 1)) {
        warnings.push(`• আজ এই দোকানে ঠিক এই টাকার (৳${Math.round(Number(totals.netTotal))}) একটা মেমো আগেই সেভ হয়েছে — দুবার হচ্ছে না তো?`);
      }
    } catch { /* চেক না হলেও মেমো সেভ করা যাবে */ }
    if (cap && cap.over) {
      const msg = `ক্যাবলের ছাড় সীমার বেশি: সর্বোচ্চ ${cap.maxPct}% (MRP থেকে ${cap.st.base.join('% → ')}%${cap.big ? ` → বড় অর্ডারে ${cap.st.big.join('% → ')}%` : ''}; লটের মাল লটের কেনা দাম পর্যন্ত)। এই মেমো সর্বনিম্ন ৳${Math.round(cap.minNet)} হওয়ার কথা, হচ্ছে ৳${Math.round(Number(totals.netTotal))}।`;
      if (role !== 'ADMIN') { alert(`⛔ ${msg}\n\n"সীমার ভেতরে আনুন" চাপুন, অথবা অ্যাডমিনকে দিয়ে সেভ করান।`); return; }
      warnings.unshift(`• ⛔ ${msg} এতে আপনার লস হবে।`);
    }
    if (memoShort > 0) warnings.push(memoShort > waiverMax ? `• দোকান কম দিয়েছে ৳${memoShort}, যা মকুবের সীমা ৳${waiverMax}-এর বেশি` : `• দোকান কম দিয়েছে ৳${memoShort} — মকুব হিসেবে আলাদা লেখা হবে`);
    const askMsg = warnings.length
      ? `⚠️ একটু দেখে নিন:\n${warnings.slice(0, 8).join('\n')}${warnings.length > 8 ? `\n…আরও ${warnings.length - 8}টা` : ''}\n\nতবুও কি মেমোটি সেভ করবেন?`
      : "আপনি কি নিশ্চিতভাবে এই মেমোটি সেভ করতে চান?";
    if (!confirm(askMsg)) return;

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
          ...(isCable && i.lotId && i.action !== 'REPLACE' ? { lot_id: i.lotId } : {}),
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
          total_gift: showGift ? (Number(giftAmount) || 0) : 0,
          commission_percent_global: globalCommission,
          commission_percent_item: cart.map(it => it.discountPercent),
          commission_type: deadlineDate ? 'CONDITIONAL' : 'IMMEDIATE',
          expiry_date: expiryDate,
          commission_status: deadlineDate ? 'PENDING' : 'COMPLETED',
          previous_due: prevDue,
          last_collection: lastPaymentFromDb,
          cash_received: cashReceived,
          ...(memoShort > 0 ? { waiver_amount: memoShort } : {}),
          final_balance: totals.finalTotalBalance,
          daily_serial: nextSerial,
          stock_v: 2
        }
      }]).select().single();

      if (txError) throw txError;

      // 🧾 চ্যাটের অর্ডার থেকে বানানো মেমো হলে অর্ডারটা "মেমো হয়েছে" করে দিই আর পাঠানো SR-কে জানাই
      if (chatOrderId) {
        const oid = chatOrderId;
        setChatOrderId(null);
        supabase.rpc('ifza_order_set_status', { p_id: oid, p_status: 'DONE', p_memo_tx: String(txData.id) })
          .then(({ error }) => { if (!error) notifyPush('order_status', oid); });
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

      // দোকান কম দিলে সেই অংশ "মকুব" হিসেবে আলাদা রেকর্ড (বাকিতে জমে না, লাভ থেকে বাদ যায়)
      if (memoShort > 0 && user.role === 'ADMIN') {
        try {
          await recordWaiver({ customerId: selectedCust.id, company: dbCo, amount: memoShort, note: `মেমো ${memoNo}-এ কম দিয়েছে`, memo: String(txData.id), requestedBy: user.name });
        } catch (wErr: any) {
          alert(`মেমো সেভ হয়েছে, কিন্তু ৳${memoShort} মকুব লেখা যায়নি: ${wErr.message}`);
        }
      }

      // মেমোর গিফট নিজে থেকে কালেকশন পাতার "গিফট" খরচে ওঠে (দোকানের নামসহ); মেমো মুছলে এটাও মোছে
      const giftVal = showGift ? (Number(giftAmount) || 0) : 0;
      if (giftVal > 0) {
        const adm = user.role === 'ADMIN';
        const { error: gErr } = await supabase.from('ifza_expenses').insert([{
          kind: 'GIFT', amount: giftVal, customer_id: selectedCust.id, company: dbCo, submitted_by: user.name,
          note: `মেমো ${memoNo}-এর গিফট`, memo_tx_id: txData.id,
          status: adm ? 'APPROVED' : 'PENDING', approved_by: adm ? user.name : null, approved_at: adm ? new Date().toISOString() : null
        }]);
        if (gErr) alert('মেমো সেভ হয়েছে, কিন্তু গিফট খরচের তালিকায় ওঠেনি: ' + gErr.message);
      }

      // স্টক এখন ডেটাবেস নিজে মেমোর সাথেই কমায়/বাড়ায় (stock_v: 2) — এখানে আর আলাদা করে নয়
      const replaceRows = cart.filter(item => item.action === 'REPLACE').map(item => ({
        customer_id: selectedCust.id, company: dbCo, product_name: item.name, product_id: item.id,
        qty: item.qty, status: 'PENDING', memo_tx_id: txData.id, good_given: true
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
      setMemoShort(0);
      setGiftAmount(0);
      setShowGift(false);
      loadData();
      fetchRecentMemos();
      if (isCable) getOpenLots().then(setCableLots);
    } catch (e: any) { alert("ত্রুটি: " + e.message); } finally { setIsSaving(false); }
  };

  const handleDeleteMemo = async (memo: any) => {
    if (!user.role.includes('ADMIN') && !user.role.includes('STAFF')) return;
    const memoNo = getMemoNo(memo.id, memo.created_at, memo.meta);
    const confirmMsg = `আপনি কি নিশ্চিত এই মেমোটি (${memoNo}) ডিলিট করতে চান? এটি ডিলিট করলে মাল স্টকে ফেরত যাবে।`;
    if (!confirm(confirmMsg)) return;

    setLoading(true);
    try {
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
      // A5 পাতা (১৪৮×২১০ মিমি), চারপাশে ৫ মিমি ফাঁকা — প্রিন্টারে কিনারা কাটে না
      const canvas = await html2canvas(invoiceRef.current, { scale: 3, useCORS: true, backgroundColor: '#ffffff' });
      const imgData = canvas.toDataURL('image/jpeg', 0.95);
      const pdf = new jsPDF('p', 'mm', 'a5');
      const M = 5, pageW = pdf.internal.pageSize.getWidth(), pageH = pdf.internal.pageSize.getHeight();
      let w = pageW - 2 * M;
      let h = (canvas.height * w) / canvas.width;
      const usableH = pageH - 2 * M;
      // একটু লম্বা হলে (২৫% পর্যন্ত) ছোট করে এক পাতাতেই বসাই
      if (h > usableH && h <= usableH * 1.25) { const k = usableH / h; w *= k; h = usableH; }
      if (h <= usableH) {
        pdf.addImage(imgData, 'JPEG', (pageW - w) / 2, M, w, h);
      } else {
        // খুব লম্বা হলে কয়েক পাতায় ভাগ
        let shown = 0;
        while (shown < h) {
          if (shown > 0) pdf.addPage();
          pdf.addImage(imgData, 'JPEG', M, M - shown, w, h);
          pdf.setFillColor(255, 255, 255);
          pdf.rect(0, 0, pageW, M, 'F'); pdf.rect(0, pageH - M, pageW, M, 'F');
          shown += usableH;
        }
      }

      pdf.save(`IFZA_Memo_${selectedCust?.name}_${new Date().toLocaleDateString('bn-BD')}.pdf`);
    } catch (e) { 
      alert("PDF তৈরি করা যায়নি।"); 
    } finally { 
      setIsDownloading(false); 
    }
  };

  // সরাসরি A5 প্রিন্ট: ছবি না বানিয়ে ব্রাউজারের নিজের লেখা দিয়ে ছাপে, তাই বাংলা অক্ষর কাটে না
  // কাগজ A5 (১৪৮×২১০ মিমি), চারপাশে ৫ মিমি ফাঁকা রেখে পুরো চওড়ায় বসে
  const printA3 = async () => {
    const el = invoiceRef.current;
    if (!el) return;
    const css = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).map((n) => (n as HTMLElement).outerHTML).join('\n');
    const html =
      `<!doctype html><html><head><meta charset="utf-8"><title>IFZA Memo</title>${css}` +
      `<style>@page{size:148mm 210mm;margin:5mm}html,body{margin:0;padding:0;background:#fff}` +
      `body{-webkit-print-color-adjust:exact;print-color-adjust:exact}` +
      `#memo-a3{width:148mm;zoom:0.932}</style></head>` +
      `<body><div id="memo-a3">${el.outerHTML}</div></body></html>`;

    // আলাদা ছোট জানালায় খুলে ছাপি (কাগজের মাপ ঠিকমতো ধরে); জানালা আটকালে লুকানো ফ্রেমে
    let win: Window | null = window.open('', '_blank', 'width=900,height=700');
    let frame: HTMLIFrameElement | null = null;
    if (!win) {
      frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      document.body.appendChild(frame);
      win = frame.contentWindow;
    }
    const doc = win && (frame ? frame.contentDocument : win.document);
    if (!win || !doc) { if (frame) document.body.removeChild(frame); return; }
    doc.open();
    doc.write(html);
    doc.close();
    try { await (doc as any).fonts?.ready; } catch (e) { /* ignore */ }
    setTimeout(() => {
      win!.focus();
      win!.print();
      if (frame) {
        setTimeout(() => { if (frame && frame.parentNode) frame.parentNode.removeChild(frame); }, 60000);
      } else {
        win!.onafterprint = () => win!.close();
      }
    }, 700);
  };

  const filteredCustomers = useMemo(() => {
    return customers.filter((c: any) => {
      const q = (custSearch || "").toLowerCase().trim();
      const name = (c.name || "").toLowerCase();
      const phone = (c.phone || "");
      const portalId = (c.portal_username || "").toLowerCase();
      return (name.includes(q) || phone.includes(q) || portalId.includes(q)) && (!areaFilter || c.address === areaFilter) && (!routePick || routePick.areas.includes(String(c.address || '').trim()));
    });
  }, [customers, custSearch, areaFilter, routePick]);

  const filteredProducts = useMemo(() => products.filter(p => (p.name || "").toLowerCase().includes((prodSearch || "").toLowerCase())), [products, prodSearch]);

  return (
    <div className="flex flex-col gap-6 pb-32 animate-reveal text-black font-sans">

      <div className="flex flex-col lg:flex-row gap-6">
        {/* LEFT: Product Selection */}
        <div className="flex-1 min-w-0 space-y-6 no-print">
          <div className="flex flex-wrap gap-2 items-center">
            <button onClick={() => setShowPhotoMemo(true)} className="bg-emerald-600 text-white px-5 py-3 rounded-2xl font-black text-sm shadow">📷 ছবি থেকে মেমো</button>
            <span className="text-[11px] font-bold text-slate-500">{photoMemoUsed ? 'সেভ করার পর আবার "ছবি থেকে মেমো" চাপলে পরের মেমো পাবেন' : 'হাতে লেখা মেমোর ছবি দিন, দোকান আর মাল নিজে বসবে। আপনি দেখে সেভ করবেন।'}</span>
          </div>
          {(() => {
            const thisM = bdMonth();
            const pct = offer ? Number(offer.pct) || 0 : 0;
            const fresh = !!offer && offer.ym === thisM;
            let text = '';
            if (isTranstec && rateMode === 'TP') text = 'TP দরে (পুরো দাম) বসছে';
            else if (isCable && shopCablePct !== null) text = cableRules && shopCablePct > pctOff(stepsFactor(shopSteps(cableRules, cableYear).base)) + 0.01
              ? `এই দোকানে আগে MRP থেকে ${r2(shopCablePct)}% ছাড় গেছে, এখন সীমা ${pctOff(stepsFactor(shopSteps(cableRules, cableYear).base))}% পর্যন্ত বসছে`
              : `এই দোকানে আগের মতো MRP থেকে ${shopCablePct}% ছাড়`;
            else if (offer && (isCable || pct > 0)) text = `${isCable ? 'MRP' : 'TP'} থেকে ${pct}% ছাড়`;
            else text = isCable ? 'পণ্যের নিজের % বসছে' : 'প্রতিটা পণ্যের ETP দরে বসছে';
            const needSet = role === 'ADMIN' && !isTranstec && !fresh;
            return (
              <div className={`px-4 py-3 rounded-2xl border text-xs font-bold flex flex-wrap items-center gap-2 ${needSet ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-cyan-50 border-cyan-100 text-cyan-800'}`}>
                <span>📅 দর: {text}{offer && !fresh && !(isCable && shopCablePct !== null) && !(isTranstec && rateMode === 'TP') ? ` (${offer.ym} থেকে চলছে)` : ''}</span>
                {needSet && <span>· এ মাসের % এখনো বসানো হয়নি</span>}
                {role === 'ADMIN' && <button onClick={setMonthOffer} className="ml-auto px-3 py-1.5 rounded-xl bg-white border font-black">{fresh ? '% বদলান' : 'এ মাসের % বসান'}</button>}
                {cart.some(i => i.action === 'SALE') && <button onClick={() => repriceCart()} className="px-3 py-1.5 rounded-xl bg-white border font-black">কার্টের দর আবার বসান</button>}
                {role === 'ADMIN' && onGo && <button onClick={() => onGo('monthly_offers')} className="px-3 py-1.5 rounded-xl bg-white border font-black">সব মাসের তালিকা</button>}
                {isTranstec && (
                  <span className="basis-full flex flex-wrap items-center gap-2">
                    💡 লাইট: {lightOffer ? `এ মাসের ${lightOffer.n}টা ফ্রি-পিস অফার চলছে (${new Date(lightOffer.to + 'T00:00:00').toLocaleDateString('bn-BD')} পর্যন্ত), ফ্রি পিসের টাকা বাদ দিয়ে আসল দামে বসছে` : 'এখন কোনো লাইট অফার চালু নেই, লাইট TP-তে বসছে'}
                    {role === 'ADMIN' && onGo && <button onClick={() => onGo('light_offers')} className="px-3 py-1.5 rounded-xl bg-white border font-black">{lightOffer ? 'লাইটের অফার' : 'নতুন অফার লিখুন'}</button>}
                  </span>
                )}
              </div>
            );
          })()}
          {isCable && cableRules && (() => {
            // 🧮 ক্যাবলের দাম ধাপে ধাপে: ১০% আর ৪% কোম্পানির, তারপর এ বছরের অফারের ভাগগুলো (⚙️ অফার ও সীমা থেকে)
            const st = shopSteps(cableRules, cableYear);
            const baseP = pctOff(stepsFactor(st.base)), bigP = pctOff(stepsFactor([...st.base, ...st.big]));
            const hasSale = cart.some(i => i.action === 'SALE');
            const need = cap ? Math.max(0, cableRules.big_min - cap.baseValue) : cableRules.big_min;
            return (
              <div className="px-4 py-3 rounded-2xl border border-emerald-200 bg-emerald-50 text-xs font-bold text-emerald-900 space-y-2">
                <p>🧮 ক্যাবলের ছাড়: MRP থেকে {st.base.join('% → ')}% = সর্বোচ্চ <span className="font-black">{baseP}%</span></p>
                {st.big.length > 0 && <p>🏷️ বড় অর্ডারে (মেমো ৳{cableRules.big_min.toLocaleString('en-IN')} বা বেশি) তার উপর আরও {st.big.join('% → ')}% = সর্বোচ্চ <span className="font-black">{bigP}%</span></p>}
                {hasSale && (
                  <div className="flex flex-wrap gap-2 items-center">
                    <button onClick={() => fitCableCap('base')} className="px-3 py-2 rounded-xl bg-white border font-black">সব লাইনে {baseP}% বসান</button>
                    {st.big.length > 0 && (cap?.big
                      ? <button onClick={() => fitCableCap('big')} className="px-3 py-2 rounded-xl bg-emerald-600 text-white font-black">বড় অর্ডার: সব লাইনে {bigP}% বসান</button>
                      : <span className="text-[11px] text-slate-500">বড় অর্ডারের বাড়তি {st.big.join('% + ')}% পেতে মেমো আরও ৳{Math.ceil(need).toLocaleString('en-IN')} বাড়াতে হবে</span>)}
                  </div>
                )}
              </div>
            );
          })()}
          <div className="bg-white p-6 rounded-[2rem] border shadow-sm" ref={dropdownRef}>
            {routeGroups && Object.keys(routeGroups.days || {}).length > 0 && (() => {
              const DN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহস্পতি', 'শুক্র', 'শনি'];
              const order = [6, 0, 1, 2, 3, 4, 5];
              const delivDow = routeGroups.today_dow;            // আজ ডেলিভারি যায় গতকালের SR রুটে
              const srDowForDelivery = (delivDow + 6) % 7;
              const chip = (label: string, areas: string[], hot = false) => {
                const on = routePick?.label === label;
                return <button key={label} title={areas.join(', ')} onClick={() => { setRoutePick(on ? null : { label, areas }); setAreaFilter(''); setShowCustDropdown(!on); }}
                  className={`px-2 py-1 rounded-lg text-[11px] font-black border ${on ? 'bg-cyan-600 text-white border-cyan-600' : hot ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-slate-50 text-slate-600'}`}>{label}</button>;
              };
              return (
                <div className="mb-3">
                  {/* মালিকের কথা (৩১ ডিসেম্বর): রুট দুবার দেখাত আর অনেক জায়গা নিত → প্রতিটা দিন একবার, ছোট বোতাম; আজকের ডেলিভারির দিন হলুদ 🚚। এক লাইনে না-ভাঙা সারি মালের অংশ চেপে দিত, তাই ভাঙতে দেওয়া হলো */}
                  <div className="flex flex-wrap gap-1">
                    {order.filter(d => (routeGroups.days[String(d)] || []).length > 0).map(d => chip(`${d === srDowForDelivery ? '🚚 ' : ''}${DN[d]}: ${routeGroups.days[String(d)][0]}`, routeGroups.days[String(d)], d === srDowForDelivery))}
                    {routeGroups.offroute.length > 0 && chip('রুটের বাইরে', routeGroups.offroute)}
                  </div>
                  {routePick && <p className="text-[10px] font-bold text-cyan-700 mt-1">{routePick.areas.join(' → ')}</p>}
                </div>
              );
            })()}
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
                        onClick={() => { setAreaFilter(""); setRoutePick(null); setShowAreaDropdown(false); setShowCustDropdown(true); }}
                      >
                        সকল এরিয়া
                      </div>
                      {(() => {
                        // মালিকের কথা (৩১ ডিসেম্বর): সব এরিয়া রুটের ক্রমে (শনি → বৃহস্পতি, যাওয়ার সিরিয়াল ধরে), তারপর রুটের বাইরে, তারপর বাকিগুলো
                        const all = Array.from(new Set(customers.map(c => String(c.address || "").trim()).filter(Boolean)));
                        const DN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহস্পতি', 'শুক্র', 'শনি'];
                        const norm = (x: string) => x.normalize('NFC').replace(/\s+/g, '');
                        const seen = new Set<string>(); const out: { area: string; head?: string }[] = [];
                        const push = (list: string[], head: string) => { let first = true; list.forEach(a => { const hit = all.find(x => norm(x) === norm(a)); if (hit && !seen.has(hit)) { seen.add(hit); out.push({ area: hit, head: first ? head : undefined }); first = false; } }); };
                        if (routeGroups) { [6, 0, 1, 2, 3, 4, 5].forEach(d => push(routeGroups.days[String(d)] || [], `${DN[d]}বারের রুট`)); push(routeGroups.offroute || [], 'রুটের বাইরে'); }
                        push(all.filter(a => !seen.has(a)).sort(), 'অন্য এরিয়া');
                        const q = (areaSearch || "").toLowerCase();
                        return out.filter(o => o.area.toLowerCase().includes(q)).map((o, i) => ({ ...o, head: q ? undefined : o.head, n: i + 1 }));
                      })().map(({ area, head, n }) => (
                        <React.Fragment key={area}>
                        {head && <div className="px-4 pt-3 pb-1 text-[10px] font-black text-cyan-700 bg-cyan-50/60 border-t">{head}</div>}
                        <div
                          key={area}
                          className="p-4 hover:bg-cyan-50 cursor-pointer text-[10px] font-black uppercase text-slate-700 border-t border-slate-50"
                          onClick={() => { setAreaFilter(area); setRoutePick(null); setShowAreaDropdown(false); setShowCustDropdown(true); setAreaSearch(""); }}
                        >
                          <span className="text-slate-400 mr-2">{n}.</span>{area}
                        </div>
                        </React.Fragment>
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
              {selectedCust && advOpen.length > 0 && (
                <div className="mt-3 p-3 rounded-2xl border-2 border-amber-300 bg-amber-50">
                  <p className="text-[11px] font-black text-amber-800">⏳ এই দোকান আগে খারাপ মাল দিয়েছে, ভালো মাল দেওয়া বাকি:</p>
                  {advOpen.map(a => {
                    const left = Number(a.qty) - Number(a.given_qty || 0);
                    const inCart = cart.filter((i: any) => i.id === a.product_id && i.action === 'REPLACE').reduce((t: number, i: any) => t + Number(i.qty || 0), 0);
                    const p: any = products.find((x: any) => x.id === a.product_id);
                    return (
                      <div key={a.id} className="flex items-center justify-between gap-2 mt-2 bg-white rounded-xl p-2 border border-amber-200">
                        <span className="text-[11px] font-bold text-slate-800">{a.product_name} × {left} <span className="text-slate-400">({new Date(a.created_at).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short' })})</span></span>
                        {inCart >= left ? <span className="text-[10px] font-black text-emerald-600">মেমোতে আছে ✓</span> : p ? (
                          <button onClick={() => {
                            const need = left - inCart;
                            const ex = cart.find((i: any) => i.id === p.id && i.action === 'REPLACE');
                            if (ex) setCart(cart.map((i: any) => (i.id === p.id && i.action === 'REPLACE') ? { ...i, qty: Number(i.qty) + need } : i));
                            else setCart([...cart, { ...p, qty: need, ...lineDefaults(p), sellingPrice: 0, discountPercent: 0, action: 'REPLACE' } as CartItem]);
                          }} className="px-2 py-1 rounded-lg bg-amber-500 text-white text-[10px] font-black shrink-0">রিপ্লেস হিসেবে যোগ</button>
                        ) : null}
                      </div>
                    );
                  })}
                  <p className="text-[10px] font-bold text-amber-700 mt-2">মেমোতে এই মাল "রিপ্লেস" লাইন হয়ে সেভ হলে তালিকা থেকে নিজে থেকেই মিটে যাবে।</p>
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
              <button onClick={() => { setCart([]); setGlobalCommission(0); setCashReceived(0); setMemoShort(0); setShowGift(false); setGiftAmount(0); }} className="text-[9px] font-black uppercase text-rose-400">রিসেট</button>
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
                  {item.action !== 'RETURN' && (() => {
                    // 🧮 স্টক সতর্কতা: এই পণ্যের বিক্রি + রিপ্লেস মিলিয়ে স্টকের বেশি হলে জানানো (মেমো আটকায় না)
                    const st = Number(products.find(p => p.id === item.id)?.stock ?? item.stock ?? 0);
                    const out = cart.filter(c => c.id === item.id && c.action !== 'RETURN').reduce((a, c) => a + (Number(c.qty) || 0), 0);
                    return out > st ? <p className="px-1 mb-1 text-[9px] font-bold text-amber-400">⚠️ স্টকে আছে {st} পিস, দেওয়া হচ্ছে {out}। মাল এসে থাকলে কোম্পানি লেজারে "বাল্ক পারচেজ" লিখুন।</p> : null;
                  })()}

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
                  {cap && item.action === 'SALE' && (() => {
                    const floor = cap.floorOf({ ...item, lotCost: lotCostOf(item) });
                    const low = cap.badLines.includes(idx);
                    const lots = cableLots.filter(l => l.product_id === item.id);
                    return (
                      <div className="px-1 mt-1 space-y-1">
                        {lots.length > 0 && (
                          <select value={item.lotId ? String(item.lotId) : ''} onChange={e => { const v = e.target.value; setCart(prev => prev.map((c, k) => k === idx ? { ...c, lotId: v ? Number(v) : null, lotAuto: false } : c)); }}
                            className="w-full bg-black/40 border border-amber-500/30 rounded-lg p-1 text-[9px] font-bold text-amber-200 outline-none">
                            <option value="">কোম্পানির বিলের মাল</option>
                            {lots.map(l => <option key={l.id} value={l.id}>লট #{l.id}: {l.source} {l.buy_pct}% কমে কেনা (দাম ৳{l.unit_cost}, বাকি {l.remaining})</option>)}
                          </select>
                        )}
                        <p className={`text-[9px] font-bold ${low ? 'text-rose-400' : 'text-slate-400'}`}>{low ? '⛔ ' : ''}সর্বনিম্ন দর ৳{floor}{item.lotId ? ' (লটের কেনা দাম)' : ''}{item.lotId && item.lotAuto ? ' · লট নিজে বসেছে' : ''}{low ? ` — এখন ৳${r2(Number(item.sellingPrice))}, সীমার নিচে` : ''}</p>
                      </div>
                    );
                  })()}
                </div>
              ))}
            </div>

            <div className="p-4 bg-black/40 border-t border-white/10 space-y-3">
              {cap && cableRules && cart.some(i => i.action === 'SALE') && (() => {
                // 🧮 ক্যাবলের দাম ধাপে ধাপে: MRP ১০০ টাকা হলে কত পর্যন্ত নামা যায়
                const ex = stepPrices(100, cap.big ? [...cap.st.base, ...cap.st.big] : cap.st.base);
                const bigLabel = cap.st.big.join('% + ') + '%';
                const needBig = Math.max(0, cableRules.big_min - cap.baseValue);
                return (
                  <div className={`p-3 rounded-xl border text-[10px] font-bold space-y-1 ${cap.over ? 'bg-rose-500/15 border-rose-500/40 text-rose-200' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'}`}>
                    <p className="font-black">{cap.over ? '⛔ ছাড় সীমার বেশি হয়ে গেছে' : '✅ ছাড় সীমার ভেতরে'} · সর্বোচ্চ {cap.maxPct}%</p>
                    <p>MRP ৳১০০ → {ex.map(e => `${e.pct}% কমে ৳${e.price.toFixed(2)}`).join(' → ')}</p>
                    <p>এই মেমো সর্বনিম্ন ৳{Math.round(cap.minNet).toLocaleString('en-IN')}, এখন ৳{Math.round(cap.net).toLocaleString('en-IN')}</p>
                    {cap.big
                      ? <p>🏷️ বড় অর্ডার: আরও {bigLabel} দেওয়া যাবে (এতে আপনার লাভ থাকে না)</p>
                      : cap.st.big.length > 0 ? <p className="text-slate-400">মেমো (সর্বোচ্চ সাধারণ ছাড়ে) আরও ৳{Math.ceil(needBig).toLocaleString('en-IN')} বাড়লে বড় অর্ডারের বাড়তি {bigLabel} দেওয়া যাবে (বড় অর্ডার: ৳{cableRules.big_min.toLocaleString('en-IN')} বা বেশি)</p> : null}
                    {cart.some(i => i.action === 'SALE' && i.lotId) && <p className="text-amber-200">📦 লটের মাল লটের কেনা দাম পর্যন্ত দেওয়া যায়</p>}
                    <div className="flex flex-wrap gap-2 pt-1">
                      {cap.over && <button onClick={() => fitCableCap(false)} className="px-3 py-1.5 rounded-lg bg-white text-slate-900 font-black">সীমার ভেতরে আনুন</button>}
                      {cap.big && <button onClick={() => fitCableCap(true)} className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/20 font-black">বাড়তি {bigLabel} সহ সব লাইন বসান</button>}
                    </div>
                    {cap.over && role !== 'ADMIN' && <p className="text-rose-300">এভাবে সেভ হবে না। অ্যাডমিন সেভ করতে পারবেন।</p>}
                  </div>
                );
              })()}
              {(() => {
                // ETP-র নিচে দিলে সেই টাকা আপনার কমিশন (SQ লাইট ৮%, ট্রান্সটেক ৭%) থেকে যায়; উপরে দিলে বাড়তি লাভ
                if (!/sq light|trans/i.test(dbCo)) return null;
                let below = 0, above = 0, etpVal = 0;
                cart.forEach((i: any) => {
                  if (i.action === 'REPLACE' || !(Number(i.etp) > 0)) return;
                  const sg = i.action === 'RETURN' ? -1 : 1;
                  const eff = Number(i.sellingPrice) - Number(i.tp) * (Number(globalCommission) || 0) / 100; // গ্লোবাল ছাড় সহ আসল দাম
                  const d = (eff - Number(i.etp)) * i.qty * sg;
                  etpVal += Number(i.etp) * i.qty * sg;
                  if (d < 0) below += -d; else above += d;
                });
                if (below < 0.5 && above < 0.5) return null;
                const pct = etpVal > 0 ? (below / etpVal) * 100 : 0;
                const netv = above - below;
                return (
                  <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-[11px] font-bold space-y-1">
                    {below >= 0.5 && <div className="text-rose-300">⚠ ETP-র নিচে: ৳{Math.round(below).toLocaleString()} কম যাচ্ছে{pct >= 0.1 ? ` (${pct.toFixed(1)}%)` : ''} — আপনার কমিশন থেকে যাবে</div>}
                    {above >= 0.5 && <div className="text-emerald-300">▲ ETP-র উপরে: ৳{Math.round(above).toLocaleString()} বেশি পাচ্ছেন</div>}
                    {below >= 0.5 && above >= 0.5 && <div className={`pt-1 border-t border-white/10 ${netv < 0 ? 'text-rose-200' : 'text-emerald-200'}`}>এই মেমোতে নিট: {netv < 0 ? `৳${Math.round(-netv).toLocaleString()} কম` : `৳${Math.round(netv).toLocaleString()} বেশি`}</div>}
                  </div>
                );
              })()}
              {isTranstec && (
                <div className="space-y-1">
                  <label className="text-[8px] font-black text-amber-400 uppercase ml-2">কোন দরে বিক্রি?</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['TP', 'ETP'] as const).map(m => (
                      <button key={m} type="button" onClick={() => changeRateMode(m)}
                        className={`py-2.5 rounded-xl font-black text-sm border ${rateMode === m ? 'bg-amber-400 text-black border-amber-400' : 'bg-white/5 text-white border-white/10'}`}>
                        {m === 'TP' ? 'TP দরে' : 'ETP দরে'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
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
                {user.role === 'ADMIN' && (
                  <div className="space-y-0.5">
                    <label className="text-[7px] font-black text-amber-400 uppercase ml-2 italic">🤝 কত টাকা কম দিল (মকুব)</label>
                    <input type="number" min="0" placeholder="0" className="w-full bg-white/5 p-2 rounded-xl text-center font-black text-amber-400 text-base shadow-inner" value={memoShort || ""} onChange={e => setMemoShort(Math.max(0, Number(e.target.value) || 0))} />
                  </div>
                )}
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
                    {isMemoEditTx(memo) && <p className="mt-1 text-[9px] font-black text-amber-700">✏️ {editOfLabel(memo)}</p>}
                    {Number(memo.meta?.edit_count) > 0 && <p className="mt-1 text-[9px] font-black text-amber-700">✏️ {memo.meta.edit_count} বার সংশোধিত</p>}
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
                    {Number(memo.meta?.edit_count) > 0 && memo.meta?.current_amount !== undefined ? (
                      <>
                        <span className="block text-[11px] text-slate-400 line-through">{formatCurrency(memo.amount)}</span>
                        {formatCurrency(memo.meta.current_amount)}
                      </>
                    ) : formatCurrency(memo.amount)}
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
                      {role === 'ADMIN' && canEditMemo(memo) && (
                        <button
                          onClick={() => setEditingMemo(memo)}
                          className="w-10 h-10 bg-amber-50 text-amber-600 rounded-xl hover:bg-amber-500 hover:text-white transition-all shadow-sm flex items-center justify-center text-sm active:scale-90"
                          title="মেমো সংশোধন: ফেরত, পিস বা দাম বদল"
                        >
                          ✏️
                        </button>
                      )}
                      {!isMemoEditTx(memo) && Number(memo.meta?.edit_count || 0) === 0 && <button
                        onClick={() => handleDeleteMemo(memo)}
                        className="w-10 h-10 bg-red-50 text-red-600 rounded-xl hover:bg-red-600 hover:text-white transition-all shadow-sm flex items-center justify-center text-sm active:scale-90"
                        title="Delete Memo & Revert Stock"
                      >
                        🗑️
                      </button>}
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
            <button onClick={() => { setShowInvoicePreview(false); setViewingArchiveMemo(null); setArchiveOriginal(null); }} className="text-white font-black uppercase text-[10px] px-6 transition-colors hover:text-cyan-400">← ফিরে যান</button>
            <div className="flex gap-3">
              <button onClick={printA3} className="bg-cyan-600 text-white px-8 py-4 rounded-xl font-black text-[10px] uppercase shadow-xl active:scale-95">প্রিন্ট A5 🖨</button>
              <button disabled={isDownloading} onClick={downloadPDF} className="bg-white text-slate-900 px-8 py-4 rounded-xl font-black text-[10px] uppercase shadow-xl active:scale-95">PDF ডাউনলোড ⎙</button>
              {viewingArchiveMemo && (archiveOriginal || Number(viewingArchiveMemo.meta?.edit_count) > 0) && (
                <button onClick={archiveOriginal ? () => { setViewingArchiveMemo(archiveOriginal); setArchiveOriginal(null); } : showCurrentMemo}
                  className="bg-amber-500 text-white px-6 py-4 rounded-xl font-black text-[10px] uppercase shadow-xl active:scale-95">
                  {archiveOriginal ? 'আসল মেমো দেখুন' : `✏️ সংশোধিত হিসাব (${viewingArchiveMemo.meta.edit_count} বার)`}
                </button>
              )}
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
            const archiveGift = isArchive ? viewingArchiveMemo.meta?.total_gift : (showGift ? giftAmount : 0);
            const archiveDeadline = isArchive ? viewingArchiveMemo.meta?.expiry_date : deadlineDate;
            const archivePrevDue = isArchive ? (viewingArchiveMemo.meta?.previous_due ?? null) : prevDue;
            
            // For archive, we might not have prevDue/finalTotal stored in meta? 
            // Let's check if they are there. If not, we use current or 0.
            const archiveFinalTotal = isArchive ? (viewingArchiveMemo.meta?.final_balance ?? null) : totals.finalTotalBalance;
            const archiveLastColl = isArchive ? (viewingArchiveMemo.meta?.last_collection ?? 0) : lastPaymentFromDb;
            const archiveCashReceived = isArchive ? (viewingArchiveMemo.meta?.cash_received ?? 0) : cashReceived;
            const archiveWaiver = isArchive ? Number(viewingArchiveMemo.meta?.waiver_amount ?? 0) : (memoShort || 0);

            const previewMemoNo = () => {
              if (isArchive) return getMemoNo(viewingArchiveMemo.id, viewingArchiveMemo.created_at, viewingArchiveMemo.meta) + (viewingArchiveMemo._corrected ? ' (সংশোধিত)' : '');
              if (nextMemoSerial) return getMemoNo("", new Date().toISOString(), { daily_serial: nextMemoSerial });
              return `INV-${new Date().getFullYear().toString().slice(-2)}${(new Date().getMonth()+1).toString().padStart(2,'0')}${new Date().getDate().toString().padStart(2,'0')}-...`;
            };

            return (
              <div ref={invoiceRef} className="bg-white w-[148mm] min-h-fit flex flex-col text-black relative overflow-hidden px-6 py-4" style={{ fontFamily: "'Hind Siliguri', 'Plus Jakarta Sans', sans-serif" }}>
                {(() => {
                  const sign = (it: any) => (it.action === 'REPLACE' ? 0 : it.action === 'RETURN' ? -1 : 1);
                  const unit = (it: any) => Number(it.price || it.sellingPrice || 0);
                  const lineSum = targetItems.reduce((s: number, it: any) => s + unit(it) * Number(it.qty || 0) * sign(it), 0);
                  const extraOff = Math.round(lineSum - parseAmount(archiveNetTotal));
                  const money = (n: any) => `৳${Math.round(parseAmount(n)).toLocaleString()}`;
                  const memoDate = isArchive ? new Date(viewingArchiveMemo.created_at).toLocaleDateString('bn-BD') : new Date().toLocaleDateString('bn-BD');
                  // অনেক পণ্য হলে দুই কলামে ভাগ — এক পাতায় বেশি পণ্য আটে
                  const twoCol = targetItems.length > 18;
                  const half = Math.ceil(targetItems.length / 2);
                  const parts = twoCol ? [targetItems.slice(0, half), targetItems.slice(half)] : [targetItems];
                  const fs = twoCol ? 'text-[10px]' : targetItems.length > 14 ? 'text-[12px]' : 'text-[13px]';
                  const renderTable = (rows: any[], offset: number) => (
                    <table className={`w-full border-collapse ${fs} leading-tight`}>
                      <thead>
                        <tr className="border-y border-slate-800 text-[10.5px] font-bold text-slate-800">
                          <th className="py-[4px] pl-1 pr-1 text-left w-5">#</th>
                          <th className="py-[3px] text-left">পণ্য</th>
                          <th className="py-[3px] px-1 text-right">দর</th>
                          <th className="py-[3px] px-1 text-center">পিস</th>
                          <th className="py-[3px] pr-1 text-right">টাকা</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((it: any, i: number) => (
                          <tr key={i} className="align-top border-b border-dotted border-slate-300">
                            <td className={`${twoCol ? 'py-[1.5px]' : 'py-[3px]'} pl-1 pr-1 text-slate-500`}>{offset + i + 1}</td>
                            <td className={`${twoCol ? 'py-[1.5px]' : 'py-[3px]'}`}>
                              {it.name}
                              {!twoCol && it.mrp ? <span className="text-[9px] text-slate-500"> (MRP {it.mrp})</span> : null}
                              {it.action === 'RETURN' && <b className="text-red-700"> [ফেরত]</b>}
                              {it.action === 'REPLACE' && <b className="text-blue-700"> [রিপ্লেস]</b>}
                            </td>
                            <td className={`${twoCol ? 'py-[1.5px]' : 'py-[3px]'} px-1 text-right tabular-nums`}>{it.action === 'REPLACE' ? 0 : unit(it).toLocaleString()}</td>
                            <td className={`${twoCol ? 'py-[1.5px]' : 'py-[3px]'} px-1 text-center tabular-nums`}>{it.qty}</td>
                            <td className={`${twoCol ? 'py-[1.5px]' : 'py-[3px]'} pr-1 text-right tabular-nums font-semibold`}>{it.action === 'RETURN' ? '-' : ''}{Math.abs(parseAmount(unit(it) * it.qty * (it.action === 'REPLACE' ? 0 : 1))).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                  return (
                    <>
                      {/* ওপরের রঙিন পট্টি */}
                      
                      {/* শিরোনাম */}
                      <p className="text-center text-[10px] leading-none mb-1 text-slate-600">বিসমিল্লাহির রাহমানির রাহিম</p>
                      <div className="flex items-end justify-between pb-2 border-b-2 border-slate-800">
                        <div className="leading-tight flex items-center gap-2">
                          <span className="text-[23px] font-extrabold tracking-wide text-[#0f5b66]">IFZA ELECTRONICS</span>
                          <span className="text-[10px] font-bold uppercase tracking-wider border border-slate-800 rounded-full px-2 py-[1px] text-slate-800">{company}</span>
                        </div>
                        <span className="text-[10px] text-right text-slate-700">{getStaffContacts(company)}</span>
                      </div>
                      <div className="border-b border-slate-800 mt-[2px]" />

                      {/* ক্রেতা ও মেমো */}
                      <div className="mt-1 flex justify-between gap-3 border-l-2 border-slate-800 px-2 py-1 text-[11.5px] leading-snug">
                        <div className="min-w-0">
                          <div className="py-[1px] leading-snug"><b className="text-[16px] text-slate-900">{targetCust?.name}</b></div>
                          {(targetCust?.address || targetCust?.phone) && (
                            <div className="py-[1px] text-[11.5px] leading-snug text-slate-700">{[targetCust?.address, targetCust?.phone].filter(Boolean).join(' · ')}</div>
                          )}
                          <div className="text-[11px] text-slate-600">সর্বশেষ জমা: ৳{Math.round(archiveLastColl).toLocaleString()}{archiveDeadline ? ` · পেমেন্টের শেষ তারিখ: ${new Date(archiveDeadline).toLocaleDateString('bn-BD')}` : ''}</div>
                        </div>
                        <div className="text-right whitespace-nowrap">
                          <div>মেমো: <b>{previewMemoNo()}</b></div>
                          <div className="text-[11.5px] text-slate-700">তারিখ: {memoDate}</div>
                        </div>
                      </div>

                      {/* পণ্যের তালিকা */}
                      <div className={`pt-1.5 ${twoCol ? 'grid grid-cols-2 gap-3' : ''}`}>
                        {parts.map((rows: any[], k: number) => <div key={k}>{renderTable(rows, k * half)}</div>)}
                      </div>

                      {/* হিসাব */}
                      <div className="flex justify-between items-start gap-3 mt-2">
                        <div className="text-[11px] pt-0.5">
                          {archiveGift > 0 && <p className="font-semibold">** এই পণ্যের সাথে গিফট ধার্য করা হয়েছে।</p>}
                        </div>
                        <div className="w-[68mm] text-[12px] tabular-nums leading-snug border border-slate-800 rounded overflow-hidden">
                          <div className="px-2 py-1.5 space-y-0.5">
                            <p className="flex justify-between"><span>পণ্যের মোট</span><span>{money(lineSum)}</span></p>
                            {extraOff > 0 && <p className="flex justify-between"><span>অতিরিক্ত ছাড়</span><span>-৳{extraOff.toLocaleString()}</span></p>}
                            <p className="flex justify-between font-bold text-[14px] border-t border-slate-400 mt-1 pt-1"><span>আজকের বিল</span><span>{money(archiveNetTotal)}</span></p>
                            <p className="flex justify-between"><span>পূর্বের বাকি</span><span>{archivePrevDue !== null ? money(archivePrevDue) : 'N/A'}</span></p>
                            {archiveCashReceived > 0 && <p className="flex justify-between"><span>আজকের জমা</span><span>-৳{Math.round(archiveCashReceived).toLocaleString()}</span></p>}
                            {archiveWaiver > 0 && <p className="flex justify-between"><span>ছাড় (মকুব)</span><span>-৳{Math.round(archiveWaiver).toLocaleString()}</span></p>}
                          </div>
                          <p className="flex justify-between font-bold text-[15px] border-t-2 border-slate-800 px-2 py-1"><span>মোট বাকি</span><span>{archiveFinalTotal !== null ? money(archiveFinalTotal) : 'N/A'}</span></p>
                        </div>
                      </div>

                      {/* নিচের লাইন */}
                      <div className="mt-4 pt-1.5 border-t border-slate-300 flex justify-between items-center text-[10px] text-slate-500">
                        <span>ধন্যবাদ, আমাদের সাথে থাকার জন্য</span>
                        <span className="text-[8px] tracking-[0.2em]">POWERED BY IFZAERP.COM</span>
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
              <SmsSendButton phone={pendingNotification.phone} message={pendingNotification.msg} onSent={() => setTimeout(() => setShowNotificationModal(false), 1200)} />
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
              
              <button onClick={() => setShowNotificationModal(false)} className="w-full py-4 text-slate-400 font-black uppercase text-[10px] tracking-widest">এখন নয় (Close)</button>
            </div>
          </div>
        </div>
      )}
      {editingMemo && (
        <MemoEditModal
          memo={editingMemo}
          userName={user.name}
          onClose={() => setEditingMemo(null)}
          onSaved={() => { fetchRecentMemos(); loadData(); }}
        />
      )}
      <PhotoMemoImport
        open={showPhotoMemo}
        company={dbCo}
        products={products}
        customers={customers}
        user={user as any}
        onClose={() => setShowPhotoMemo(false)}
        onLoad={loadFromPhoto}
      />
    </div>
  );
};

export default Sales;
