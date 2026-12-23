import { notifyPush } from '../lib/push';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Company, User, Customer, CompanyRecord, formatCurrency } from '../types';
import { supabase, mapToDbCompany, db, bdToday, bdDayStart, bdDayEnd } from '../lib/supabase';
import ExpensePanel from './ExpensePanel';
import { parseAmount, toLocale } from '../lib/utils';
import SmsSendButton from './SmsSendButton';
import { withShopLink } from '../lib/shopLink';
import { getWaiverMax, isWaiverTx, requestShort, recordWaiver, isNonCashTx, nonCashLabel, emptyExtras, requestExtras, extrasTotals, hasExtras, extrasMeta, extrasSummary, recordDepositExtras, linesText, DepositExtras as Extras } from '../lib/waiver';
import DepositExtras from './DepositExtras';

interface CollectionsProps {
   company: Company;
   user: User;
   companies: CompanyRecord[];
}

interface MultiBalance {
   reg: number;
   book: number;
}

const Collections: React.FC<CollectionsProps> = ({ company, user, companies }) => {
   const [pendingRequests, setPendingRequests] = useState<any[]>([]);
   const [confirmedToday, setConfirmedToday] = useState<any[]>([]);
   const [customers, setCustomers] = useState<Customer[]>([]);
   const [loading, setLoading] = useState(true);
   const [isSaving, setIsSaving] = useState(false);

   const [selectedArea, setSelectedArea] = useState<string>("");
   const [selectedCust, setSelectedCust] = useState<Customer | null>(null);
   const [targetCompany, setTargetCompany] = useState<Company>(company);
   const [amount, setAmount] = useState<string>("");
   const [shortAmt, setShortAmt] = useState<string>("");   // দোকান কত টাকা কম দিল (মকুব)
   const [waiverMax, setWaiverMax] = useState<number>(20);
   const [extras, setExtras] = useState<Extras>(emptyExtras());   // রিপ্লেস মাল / গিফট / ফেরত মাল (নগদ নয়)
   const [collectionType, setCollectionType] = useState<'REGULAR' | 'BOOKING'>('REGULAR');
   const [showAreaDropdown, setShowAreaDropdown] = useState<boolean>(false);
   const [areaSearch, setAreaSearch] = useState<string>("");
   const [showCustDropdown, setShowCustDropdown] = useState<boolean>(false);
   const [custSearch, setCustSearch] = useState<string>("");
   const dropdownRef = useRef<HTMLDivElement>(null);

   const [showNotificationModal, setShowNotificationModal] = useState(false);
   const [pendingNotification, setPendingNotification] = useState<{phone: string, msg: string} | null>(null);

   const [custBalances, setCustBalances] = useState<Record<string, MultiBalance>>({});

   const [globalStats, setGlobalStats] = useState<any>({
      todayTotal: 0,
      coTotals: {}, // Dynamic map for company totals
      salesTotal: 0,
      pendingTotal: 0
   });

   const isAdmin: boolean = user.role === 'ADMIN';
   const isStaff: boolean = user.role === 'STAFF';

   useEffect(() => { fetchData(); }, [user.company, company]);
   useEffect(() => { getWaiverMax().then(setWaiverMax); }, []);
   useEffect(() => {
      if (isAdmin) setTargetCompany(company);
   }, [company, isAdmin]);
   useEffect(() => {
      if (selectedCust) fetchCustomerBalances(selectedCust.id);
      else {
         const initial: Record<string, MultiBalance> = {};
         companies.forEach(co => { initial[co.name] = { reg: 0, book: 0 }; });
         setCustBalances(initial);
      }
   }, [selectedCust, targetCompany]);

   useEffect(() => {
      const channel = supabase
         .channel("collection-realtime")
         .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "collection_requests" },
            () => fetchData()
         )
         .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "transactions" },
            () => fetchData()
         )
         .subscribe();

      return () => {
         supabase.removeChannel(channel);
      };
   }, [user.company, company, companies]);

   useEffect(() => {
      const handleClickOutside = (event: MouseEvent) => {
         if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
            setShowAreaDropdown(false);
            setShowCustDropdown(false);
         }
      };
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
   }, []);

   const fetchData = async () => {
      setLoading(true);
      try {
         const today: string = bdToday();
         const dbUserCompany: string = mapToDbCompany(user.company);
         const [custRes, reqRes, txRes] = await Promise.all([
            db.getCustomers(),
            supabase.from('collection_requests').select('*, customers(name, address, phone)').eq('status', 'PENDING').order('created_at', { ascending: false }),
            supabase.from('transactions').select('*, customers(name, phone)').gte('created_at', bdDayStart(today)).order('created_at', { ascending: false })
         ]);

         setCustomers(custRes || []);
         let filteredRequests: any[] = reqRes.data || [];
         if (isStaff) filteredRequests = filteredRequests.filter((r: any) => r.company === dbUserCompany);
         setPendingRequests(filteredRequests);

         let confirmed: any[] = (txRes.data || []).filter((tx: any) => tx.payment_type === 'COLLECTION');
         if (isStaff) confirmed = confirmed.filter((tx: any) => tx.company === dbUserCompany);
         setConfirmedToday(confirmed);

         let totalCollection: number = 0;
         const coTotals: Record<string, { collected: number, sales: number }> = {};
         
         companies.forEach(co => { coTotals[co.name] = { collected: 0, sales: 0 }; });

         txRes.data?.forEach((tx: any) => {
            const amt: number = parseAmount(tx.amount);
            const co: string = mapToDbCompany(tx.company);
            if (!coTotals[co]) coTotals[co] = { collected: 0, sales: 0 };

            if (tx.payment_type === 'COLLECTION') {
               if (isNonCashTx(tx)) return;   // মকুব, রিপ্লেস মাল, গিফট নগদ আদায় নয়
               coTotals[co].collected += amt;
               totalCollection += amt;
            } else if (tx.payment_type === 'DUE') {
               coTotals[co].sales += amt;
            }
         });

         setGlobalStats({
            todayTotal: totalCollection,
            coTotals,
            salesTotal: Object.values(coTotals).reduce((sum, c) => sum + c.sales, 0),
            pendingTotal: filteredRequests.reduce((sum: number, r: any) => sum + parseAmount(r.amount), 0)
         });
      } finally { setLoading(false); }
   };

   const fetchCustomerBalances = async (customerId: string) => {
      try {
         // using shared parseAmount from lib/utils
         const dbUserCompany: string = mapToDbCompany(user.company);
         let query = supabase.from('transactions').select('amount, company, payment_type, meta, items').eq('customer_id', customerId);
         if (isStaff) query = query.eq('company', dbUserCompany);
         const { data: txs } = await query;
         const newBalances: Record<string, MultiBalance> = {};
         companies.forEach(co => { newBalances[co.name] = { reg: 0, book: 0 }; });
         txs?.forEach((tx: any) => {
            const amt: number = parseAmount(tx.amount);
            const dbCo: string = mapToDbCompany(tx.company);
            const isBooking: boolean = tx.meta?.is_booking === true || tx.items?.[0]?.note?.includes('বুকিং');
            if (newBalances[dbCo]) {
               if (tx.payment_type === 'COLLECTION') {
                  if (isBooking) newBalances[dbCo].book += amt;
                  else newBalances[dbCo].reg -= amt;
               } else if (tx.payment_type === 'DUE') newBalances[dbCo].reg += amt;
            }
         });
         setCustBalances(newBalances);
      } catch (err) { }
   };

   const handleManualSubmit = async () => {
      const amountNum: number = amount.trim() ? parseFloat(amount) : 0;
      const exOn: boolean = collectionType === 'REGULAR' && hasExtras(extras);
      if (!selectedCust || isNaN(amountNum) || amountNum < 0 || (amountNum === 0 && !exOn)) return alert("দোকান এবং সঠিক অ্যামাউন্ট দিন!");
      const shortNum: number = shortAmt.trim() ? parseFloat(shortAmt) : 0;
      if (isNaN(shortNum) || shortNum < 0) return alert("'কত টাকা কম দিল' ঘরে সঠিক অঙ্ক দিন, না হলে খালি রাখুন।");
      if (shortNum > 0 && collectionType === 'BOOKING') return alert("বুকিং অগ্রিমে কম দেওয়া (মকুব) লেখা যায় না।");
      if (shortNum > 0 && !isAdmin && shortNum > waiverMax) return alert(`এক বারে সর্বোচ্চ ৳${waiverMax} কম লেখা যায়। এর বেশি হলে পুরোটা বাকি থাকবে, অথবা অ্যাডমিনকে বলুন।`);
      if (shortNum > 0 && !confirm(`জমা ৳${amountNum} আর দোকান কম দিয়েছে ৳${shortNum}।\nঅ্যাডমিন অনুমোদন করলে এই ৳${shortNum} মকুব হিসেবে আলাদা লেখা থাকবে, দোকানের বাকিতে যোগ হবে না। ঠিক আছে?`)) return;
      if (exOn) {
         const et = extrasTotals(extras);
         if (!confirm(`হাতে পাওয়া নগদ: ৳${amountNum.toLocaleString()}\n${extrasSummary(extras).split(' • ').join('\n')}\n\nদোকানের বাকি কমবে মোট ৳${(amountNum + et.total + shortNum).toLocaleString()}, কিন্তু আদায়ে উঠবে শুধু নগদ ৳${amountNum.toLocaleString()}। ঠিক আছে?`)) return;
      }
      setIsSaving(true);
      try {
         const submissionTag: string = collectionType === 'BOOKING' ? `[BOOKING] ${user.name}` : user.name;
         const { data: crData, error } = await supabase.from('collection_requests').insert([{
            customer_id: selectedCust.id, 
            company: mapToDbCompany(targetCompany),
            amount: amountNum, 
            submitted_by: submissionTag, 
            status: 'PENDING',
            meta: (shortNum > 0 || exOn) ? { ...(shortNum > 0 ? { short: Math.round(shortNum * 100) / 100 } : {}), ...(exOn ? extrasMeta(extras) : {}) } : null,
         }]).select('id').single();
         if (error) throw error;
         if (crData?.id) notifyPush('collection', crData.id);
         setAmount(""); setShortAmt(""); setExtras(emptyExtras());
         alert(exOn
            ? `অনুমোদনের জন্য পাঠানো হয়েছে ✅\nএখনো দোকানের বাকি থেকে কিছুই কাটা হয়নি। "অপেক্ষমাণ রিকোয়েস্ট" তালিকায় APPROVE চাপলে তবেই ৳${(amountNum + extrasTotals(extras).total + shortNum).toLocaleString()} কমবে।`
            : "কালেকশন রিকোয়েস্ট পাঠানো হয়েছে! ✅");
         fetchData();
      } catch (err: any) { alert("ত্রুটি: " + err.message); } finally { setIsSaving(false); }
   };

   const handleApprove = async (req: any) => {
      if (!isAdmin || isSaving) return;
      setIsSaving(true);
      try {
         const isBooking: boolean = req.submitted_by?.includes('[BOOKING]');
         const memoIdMatch: RegExpMatchArray | null = req.submitted_by?.match(/\[DH-MEMO-([^\]]+)\]/);
         const memoId: string | null = memoIdMatch ? memoIdMatch[1] : null;

         let cleanSubmittedBy: string = req.submitted_by || '';
         if (memoIdMatch) cleanSubmittedBy = cleanSubmittedBy.replace(memoIdMatch[0], '').trim();
         cleanSubmittedBy = cleanSubmittedBy.replace('[BOOKING]', '').trim();

         // দোকান কত টাকা কম দিয়েছে (মকুব) — অ্যাডমিন নিজে হ্যাঁ বললে তবেই লেখা হয়
         const shortNum: number = isBooking ? 0 : requestShort(req);
         let doWaive: boolean = shortNum > 0;
         const ownEntry: boolean = !!cleanSubmittedBy && cleanSubmittedBy === user.name;   // অ্যাডমিন নিজে জমা লিখেছেন: জমার সময়ই হ্যাঁ বলেছেন, আবার জিজ্ঞেস নয়
         if (doWaive && !ownEntry) {
            const max = await getWaiverMax(true);
            const msg = shortNum > max
               ? `⚠️ ${cleanSubmittedBy} লিখেছেন দোকান ৳${shortNum} কম দিয়েছে, যা সীমা ৳${max}-এর বেশি।\nOK = মকুব হিসেবে লিখবেন, Cancel = শুধু ৳${parseAmount(req.amount)} জমা হবে, কম অংশটা বাকিতে থাকবে।`
               : `${cleanSubmittedBy} লিখেছেন দোকান ৳${shortNum} কম দিয়েছে।\nOK = মকুব হিসেবে আলাদা লেখা হবে, Cancel = কম অংশটা বাকিতে থাকবে।`;
            doWaive = confirm(msg);
         }

         const cashAmt: number = parseAmount(req.amount);
         const ex: Extras = isBooking ? emptyExtras() : requestExtras(req);
         const exT = extrasTotals(ex);
         if (hasExtras(ex) && !ownEntry && !confirm(`${cleanSubmittedBy} এর জমা:\n💵 নগদ ৳${cashAmt.toLocaleString()}\n${extrasSummary(ex).split(' • ').join('\n')}\n\nOK = সব অনুমোদন (দোকানের বাকি কমবে ৳${(cashAmt + exT.total).toLocaleString()}, আদায়ে উঠবে শুধু নগদ ৳${cashAmt.toLocaleString()})\nCancel = এখন অনুমোদন নয়`)) { setIsSaving(false); return; }

         // শুধু হাতে পাওয়া নগদ টাকাই "আদায়"; নগদ ০ হলে আদায়ের লেনদেন হয় না
         let txData: any = null;
         if (cashAmt > 0) {
         const { data: txIns, error: txErr } = await supabase.from('transactions').insert([{
            customer_id: req.customer_id, 
            company: req.company, 
            amount: cashAmt,
            payment_type: 'COLLECTION', 
            submitted_by: cleanSubmittedBy,
            items: [{ note: isBooking ? `📅 বুকিং অগ্রিম জমা (${cleanSubmittedBy})` : `💰 নগদ আদায় অনুমোদন (${cleanSubmittedBy})` }],
            meta: memoId ? { dh_memo_id: memoId } : {},   // ডেলিভারি হাবের কোন মেমোর টাকা, সেটা লেনদেনের সাথেই লেখা থাকে
         }]).select().single();
         if (txErr) throw txErr;
         txData = txIns;
         }

         // রিপ্লেস মাল / গিফট / ফেরত মাল: বাকি কমে, আদায়ে নগদ হিসেবে ওঠে না
         let extrasOk = true;
         if (hasExtras(ex)) {
            try {
               await recordDepositExtras({ customerId: req.customer_id, company: req.company, extras: ex, memo: memoId || (txData ? String(txData.id) : null), requestedBy: cleanSubmittedBy, cash: cashAmt });
            } catch (eErr: any) {
               extrasOk = false;
               alert(`${cashAmt > 0 ? `নগদ ৳${cashAmt} জমা ঠিকমতো হয়েছে, কিন্তু ` : ''}রিপ্লেস/গিফট/ফেরতের অংশ লেখা যায়নি: ${eErr.message}\nএই অংশটা অপেক্ষমাণ তালিকায় রেখে দিলাম, ঠিক করে আবার অনুমোদন করুন।`);
            }
         }

         if (doWaive) {
            try {
               await recordWaiver({ customerId: req.customer_id, company: req.company, amount: shortNum, note: `জমা ৳${parseAmount(req.amount)}-এর সাথে কম দিয়েছে`, memo: memoId || (txData ? String(txData.id) : null), requestedBy: cleanSubmittedBy });
            } catch (wErr: any) {
               alert(`জমা ৳${parseAmount(req.amount)} ঠিকমতো হয়েছে, কিন্তু ৳${shortNum} মকুব লেখা যায়নি: ${wErr.message}\nড্যাশবোর্ডে দোকানের পাশে 🤝 বোতাম দিয়ে পরে লিখতে পারেন।`);
            }
         }

         // ১. ডেলিভারি হাব মেমো লিংক আপডেট
         
         // (আগে এখানে delivery_tasks-এ লেখার চেষ্টা হতো, কিন্তু ডেটাবেস সেটা সবসময় ফিরিয়ে দিত; এখন উপরের meta.dh_memo_id দিয়েই চলে)

         if (!extrasOk) {
            // নগদ অংশ হয়ে গেছে: অনুরোধে শুধু বাকি অংশগুলো রেখে দিই, যাতে আবার অনুমোদন করলে নগদ দুবার না ওঠে
            await supabase.from('collection_requests').update({ amount: 0, meta: { ...extrasMeta(ex), cash_done: cashAmt } }).eq('id', req.id);
            fetchData();
            return;
         }
         await supabase.from('collection_requests').delete().eq('id', req.id);

         // --- ম্যানুয়াল মেসেজ টার্মিনাল ওপেন করা ---
         if (req.customers?.phone) {
            try {
               // লেটেস্ট ব্যালেন্স ক্যালকুলেট করা (মেসেজের জন্য)
               const { data: allTxs } = await supabase
                  .from('transactions')
                  .select('amount, payment_type, items, meta')
                  .eq('customer_id', req.customer_id)
                  .eq('company', req.company);
               
               let totalDue = 0;
               allTxs?.forEach(tx => {
                  const a = parseAmount(tx.amount);
                  const isBk = tx.meta?.is_booking === true || tx.items?.[0]?.note?.includes('বুকিং');
                  if (isBk) return;
                  if (tx.payment_type === 'DUE') totalDue += a;
                  else if (tx.payment_type === 'COLLECTION') totalDue -= a;
               });

               // শেষে দোকানের নিজের লিংক: চাপলেই পাসওয়ার্ড ছাড়া নিজের বাকি, মেমো আর জমা দেখবে
               const parts: string[] = [];
               if (cashAmt > 0) parts.push(`নগদ ৳${toLocale(cashAmt)}`);
               if (ex.replace.length) parts.push(`রিপ্লেস মাল (${linesText(ex.replace)}) বাবদ ৳${toLocale(exT.replace)}`);
               if (exT.gift > 0) parts.push(`গিফট বাবদ ৳${toLocale(exT.gift)}`);
               if (ex.ret.length) parts.push(`ফেরত মাল (${linesText(ex.ret)}) বাবদ ৳${toLocale(exT.ret)}`);
               if (doWaive && shortNum > 0 && hasExtras(ex)) parts.push(`ছাড় ৳${toLocale(shortNum)}`);
               const body = hasExtras(ex)
                  ? `প্রিয় কাস্টমার, আপনার ${req.company} কোম্পানির বকেয়া থেকে ${parts.join(', ')} বাদ দেওয়া হয়েছে।`
                  : `প্রিয় কাস্টমার, আপনার ${req.company} কোম্পানির ${isBooking ? 'বুকিং বাবদ' : 'বকেয়া বাবদ'} ৳${toLocale(req.amount)} জমা গ্রহণ করা হয়েছে।`;
               const msg = await withShopLink(`${body} আপনার বর্তমান মোট বকেয়া ৳${totalDue.toLocaleString()}। ধন্যবাদ - ইফজা ইআরপি`, req.customer_id);
               
               // Set notification and show modal manually (No automatic API call as requested)
               setPendingNotification({ phone: req.customers.phone, msg: msg });
               setShowNotificationModal(true);
            } catch (err) {
               console.error('Notification preparation failed:', err);
            }
         }

         fetchData();
      } catch (err: any) { alert("ত্রুটি: " + err.message); } finally { setIsSaving(false); }
   };

   const handleDeleteRequest = async (reqId: string) => {
      if (!confirm("আপনি কি এই কালেকশন রিকোয়েস্টটি মুছে ফেলতে চান?")) return;
      setIsSaving(true);
      try {
         const { error } = await supabase.from('collection_requests').delete().eq('id', reqId);
         if (error) throw error;
         fetchData();
      } catch (err: any) { alert("ত্রুটি: " + err.message); } finally { setIsSaving(false); }
   };

   const handleDeleteTransaction = async (tx: any) => {
      if (!isAdmin && !isStaff) return;
      const txIdShort: string = String(tx.id).slice(-6).toUpperCase();
      if (!confirm(`আপনি কি নিশ্চিত এই জমার এন্ট্রিটি (#${txIdShort}) ডিলিট করতে চান?`)) return;
      setIsSaving(true);
      try {
         const { error } = await supabase.rpc('ifza_delete_transaction', { p_id: tx.id, p_by: user?.name || null });
         if (error) throw error;
         fetchData();
      } catch (err: any) { alert("ত্রুটি: " + err.message); } finally { setIsSaving(false); }
   };

   const safeFormat = (val: any): string => parseAmount(val || 0).toLocaleString();

   // কে কত টাকা জমা দিল তার হিসাব (Staff-wise totals)
   const staffSummary = useMemo(() => {
      const summary: Record<string, number> = {};
      // পেন্ডিং এবং কনফার্মড সব ডাটা যোগ করে নাম অনুযায়ী সাজানো
      [...pendingRequests, ...confirmedToday].forEach((item: any) => {
         const rawName: string = item.submitted_by || '';
         const cleanName: string = rawName.replace(/\[DH-MEMO-[^\]]+\]/g, '').replace('[BOOKING]', '').trim();
         if (!cleanName || isNonCashTx(item)) return;   // মকুব, রিপ্লেস, গিফট নগদ নয় (অপেক্ষমাণ অনুরোধের amount শুধু নগদ)
         summary[cleanName] = (summary[cleanName] || 0) + parseAmount(item.amount);
      });
      return Object.entries(summary).sort((a: [string, number], b: [string, number]) => b[1] - a[1]);
   }, [pendingRequests, confirmedToday]);

   const currentBalances = useMemo(() => {
      const dbCo: string = mapToDbCompany(targetCompany);
      return custBalances[dbCo] || { reg: 0, book: 0 };
   }, [targetCompany, custBalances]);

   const uniqueAreas = useMemo(() => Array.from(new Set(customers.map((c: Customer) => c.address?.trim()).filter(Boolean))).sort(), [customers]);
   const filteredAreas = useMemo(() => uniqueAreas.filter((a: string) => a.toLowerCase().includes(areaSearch.toLowerCase())), [uniqueAreas, areaSearch]);
   const filteredCustomers = useMemo(() => customers.filter((c: Customer) => !selectedArea || c.address === selectedArea), [customers, selectedArea]);
   const searchedCustomers = useMemo(() => filteredCustomers.filter((c: Customer) =>
      c.name.toLowerCase().includes(custSearch.toLowerCase()) || (c.phone && c.phone.includes(custSearch))
   ), [filteredCustomers, custSearch]);

   return (
      <div className="space-y-8 pb-40 animate-reveal text-slate-900 font-sans">

         {/* 👤 STAFF SUMMARY CARDS (কে কত জমা দিল) */}
         <div className="flex overflow-x-auto gap-4 pb-4 custom-scroll no-scrollbar">
            {staffSummary.map(([name, total]: [string, number]) => (
               <div key={name} className="min-w-[180px] bg-white p-6 rounded-[2rem] border border-blue-50 shadow-md flex flex-col items-center group hover:border-blue-500 transition-all">
                  <div className="w-10 h-10 bg-blue-50 rounded-full flex items-center justify-center text-blue-600 font-black mb-2 text-xs uppercase italic">{name.slice(0, 2)}</div>
                  <p className="text-[9px] font-black uppercase text-slate-400 tracking-widest text-center">{name}</p>
                  <p className="text-lg font-black italic text-blue-600 tracking-tighter">৳{safeFormat(total)}</p>
               </div>
            ))}
            {staffSummary.length === 0 && (
                <div className="text-[10px] font-black text-slate-300 uppercase tracking-widest italic ml-4">আজকের জমার কোনো হিসাব নেই...</div>
            )}
         </div>

         {/* 📊 MAIN TOTALS */}
         <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900 p-8 rounded-[2.5rem] text-white shadow-2xl relative overflow-hidden">
               <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-3 italic">আজকের মোট আদায়</p>
               <p className="text-3xl font-black italic tracking-tighter">৳{safeFormat(globalStats.todayTotal)}</p>
            </div>
            <div className="bg-white p-6 rounded-[2.5rem] border border-slate-100 shadow-md">
                <p className="text-[10px] font-black text-orange-500 tracking-widest mb-1 italic">PENDING APPROVAL</p>
                <p className="text-2xl font-black italic text-slate-900 tracking-tighter">৳{safeFormat(globalStats.pendingTotal)}</p>
            </div>
         </div>

         <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* 💰 COLLECTION FORM */}
            <div className="bg-white p-10 md:p-14 rounded-[4rem] border border-slate-100 shadow-2xl space-y-10 relative overflow-hidden h-fit">
               <div className="flex items-center gap-6 relative z-10">
                  <div className="w-16 h-16 bg-blue-600 rounded-[1.8rem] flex items-center justify-center text-white text-3xl font-black italic">C</div>
                  <div>
                     <h3 className="text-2xl font-black uppercase italic tracking-tighter text-slate-900">কালেকশন টার্মিনাল</h3>
                     <p className="text-[10px] text-slate-400 font-bold uppercase mt-2 tracking-widest italic">Secure Receipt Management</p>
                  </div>
               </div>

               <div className="space-y-8 relative z-10">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 relative" ref={dropdownRef}>
                     <div className="space-y-2 relative">
                        <button onClick={() => setShowAreaDropdown(!showAreaDropdown)} className={`w-full p-5 bg-slate-50 border-2 border-slate-100 rounded-3xl text-left outline-none font-bold text-sm flex items-center justify-between ${selectedArea ? 'border-blue-500' : ''}`}>
                           {selectedArea ? <span className="font-black text-blue-700 text-xs uppercase">{selectedArea}</span> : <span className="text-xs font-bold text-slate-400 uppercase">এরিয়া...</span>}
                           <span>▼</span>
                        </button>
                        {showAreaDropdown && (
                           <div className="absolute top-[85px] left-0 right-0 z-[600] bg-white border-2 border-slate-100 rounded-3xl shadow-2xl overflow-hidden">
                              <input className="w-full p-4 border-b-2 border-slate-100 font-bold text-xs outline-none bg-slate-50" placeholder="এরিয়া সার্চ..." value={areaSearch} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAreaSearch(e.target.value)} />
                              <div className="max-h-60 overflow-y-auto">
                                 <div onClick={() => { setSelectedArea(""); setShowAreaDropdown(false); setAreaSearch(""); setSelectedCust(null); }} className="p-4 hover:bg-blue-50 cursor-pointer font-bold text-xs uppercase text-slate-400 italic">সকল এরিয়া</div>
                                 {filteredAreas.map((a: string) => <div key={a} onClick={() => { setSelectedArea(a); setShowAreaDropdown(false); setAreaSearch(""); setSelectedCust(null); setShowCustDropdown(true); }} className="p-4 hover:bg-blue-50 cursor-pointer font-black text-xs uppercase">{a}</div>)}
                              </div>
                           </div>
                        )}
                     </div>

                     <div className="space-y-2 relative">
                        <button onClick={() => setShowCustDropdown(!showCustDropdown)} className={`w-full p-5 bg-slate-50 border-2 border-slate-100 rounded-3xl text-left outline-none font-black text-xs flex items-center justify-between ${selectedCust ? 'border-blue-500' : ''}`}>
                           {selectedCust ? <span className="font-black text-blue-700 text-xs uppercase">{selectedCust.name}</span> : <span className="text-xs font-bold text-slate-400 uppercase">দোকান...</span>}
                           <span>▼</span>
                        </button>
                        {showCustDropdown && (
                           <div className="absolute top-[85px] left-0 right-0 z-[500] bg-white border-2 border-slate-100 rounded-3xl shadow-2xl overflow-hidden">
                              <input className="w-full p-4 border-b-2 border-slate-100 font-bold text-xs outline-none bg-slate-50" placeholder="দোকান সার্চ..." value={custSearch} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCustSearch(e.target.value)} />
                              <div className="max-h-60 overflow-y-auto">
                                 {searchedCustomers.map((c: Customer) => (
                                    <div key={c.id} onClick={() => { setSelectedCust(c); setShowCustDropdown(false); setCustSearch(""); }} className="p-4 hover:bg-blue-50 cursor-pointer font-black text-xs uppercase flex justify-between">
                                       <span>{c.name}</span>
                                       <span className="text-[9px] text-slate-400 font-bold italic">{c.address}</span>
                                    </div>
                                 ))}
                              </div>
                           </div>
                        )}
                     </div>
                  </div>

                  <div className="bg-slate-100 p-2 rounded-[2rem] flex gap-2">
                     <button className="flex-1 py-4 rounded-2xl font-black uppercase text-[10px] tracking-widest bg-white text-blue-600 shadow-xl">💰 সাধারণ জমা</button>
                  </div>

                  <div className="bg-slate-900 p-8 rounded-[3rem] border border-white/5 shadow-2xl space-y-6">
                     <div className="flex flex-col items-center">
                        <p className="text-[10px] font-black text-rose-400 uppercase tracking-[0.4em] mb-2 italic">মালের বকেয়া</p>
                        <p className={`text-4xl font-black italic tracking-tighter ${currentBalances.reg > 1 ? 'text-rose-400' : 'text-emerald-400'}`}>৳{safeFormat(currentBalances.reg)}</p>
                     </div>
                     <div className="flex flex-wrap gap-2 mt-4">
                        {companies.map((co) => (
                           <button 
                             key={co.id} 
                             disabled={isStaff && user.company !== co.name} 
                             onClick={() => setTargetCompany(co.name)} 
                             className={`flex-1 min-w-[30%] py-3.5 px-2 rounded-2xl font-black uppercase text-[9px] border transition-all ${targetCompany === co.name ? 'bg-blue-600 border-blue-500 text-white shadow-lg' : 'bg-white/5 border-white/5 text-slate-500'} ${isStaff && user.company !== co.name ? 'hidden' : ''}`}
                           >
                              {co.name}
                           </button>
                        ))}
                     </div>
                  </div>

                  <div className="relative">
                     <input type="number" className="w-full p-10 bg-blue-50 border-none rounded-[3.5rem] text-center text-6xl font-black italic text-blue-600 outline-none shadow-inner" placeholder="0.00" value={amount} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAmount(e.target.value)} />
                     <div className="absolute left-10 top-1/2 -translate-y-1/2 text-4xl font-black text-blue-200">৳</div>
                  </div>

                  {collectionType === 'REGULAR' && (
                     <div className="bg-amber-50 border-2 border-amber-100 rounded-[2rem] p-5 space-y-2">
                        <label className="block text-[11px] font-black text-amber-700">🤝 দোকান কত টাকা কম দিল? (না দিলে খালি রাখুন)</label>
                        <input type="number" min="0" className="w-full p-4 bg-white border border-amber-200 rounded-2xl text-center text-2xl font-black text-amber-700 outline-none" placeholder="যেমন ৫" value={shortAmt} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setShortAmt(e.target.value)} />
                        <p className="text-[10px] font-bold text-amber-600 leading-relaxed">মেমোর চেয়ে অল্প কম দিলে এখানে লিখুন। অ্যাডমিন অনুমোদন করলে এটা "মকুব" হিসেবে আলাদা লেখা থাকবে, বাকিতে জমবে না।{!isAdmin && ` এক বারে সর্বোচ্চ ৳${waiverMax}।`}</p>
                     </div>
                  )}

                  {collectionType === 'REGULAR' && selectedCust && (
                     <DepositExtras company={mapToDbCompany(targetCompany)} value={extras} onChange={setExtras} />
                  )}
                  {collectionType === 'REGULAR' && selectedCust && hasExtras(extras) && (() => {
                     const cash = parseFloat(amount) || 0; const sh = parseFloat(shortAmt) || 0;
                     const cut = cash + extrasTotals(extras).total + sh;
                     return (
                        <div className="bg-amber-50 border-2 border-amber-200 rounded-2xl p-4 text-[12px] font-bold text-amber-800 leading-relaxed">
                           ⏳ এখনো কিছুই কাটা হয়নি। নিচের "অনুমোদনের জন্য পাঠান" চাপুন, তারপর অপেক্ষমাণ তালিকায় APPROVE দিলে তবেই বাকি কমবে।<br />
                           এখন বাকি ৳{safeFormat(currentBalances.reg)} → অনুমোদনের পরে হবে <b>৳{safeFormat(currentBalances.reg - cut)}</b> (কমবে ৳{safeFormat(cut)}, এর মধ্যে নগদ ৳{safeFormat(cash)})
                        </div>
                     );
                  })()}

                  <button disabled={isSaving || (!amount && !hasExtras(extras)) || !selectedCust} onClick={handleManualSubmit} className="w-full bg-blue-600 text-white py-8 rounded-[3rem] font-black uppercase text-xs tracking-[0.4em] shadow-2xl transition-all disabled:opacity-20">
                     {isSaving ? 'SYNCING...' : (hasExtras(extras) ? 'অনুমোদনের জন্য পাঠান ➔' : 'সেভ করুন ➔')}
                  </button>
               </div>
            </div>

            {/* ⏳ PENDING & TODAY'S LIST */}
            <div className="space-y-8 h-full">
               <div className="bg-white rounded-[3.5rem] border border-slate-100 shadow-xl overflow-hidden flex flex-col min-h-[700px] lg:min-h-[900px]">
                  <div className="p-10 border-b bg-slate-50/50 flex justify-between items-center">
                     <div>
                        <h4 className="text-xl font-black text-slate-800 uppercase italic tracking-tighter">অপেক্ষমাণ রিকোয়েস্ট ({pendingRequests.length})</h4>
                     </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-8 space-y-4">
                     {pendingRequests.map((req: any) => (
                        <div key={req.id} className="bg-white p-6 rounded-[2.5rem] border-2 border-slate-50 shadow-sm flex flex-col sm:flex-row justify-between items-center gap-6 group animate-reveal hover:border-blue-100">
                           <div className="min-w-0 flex-1">
                              <h4 className="font-black text-slate-800 uppercase italic text-[15px] truncate mb-1">{req.customers?.name}</h4>
                              <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
                                 {req.company} • {req.submitted_by?.replace(/\[DH-MEMO-[^\]]+\]/g, '').replace('[BOOKING]', '').trim()}
                              </p>
                           </div>
                           <div className="flex items-center gap-3">
                              <div className="text-right">
                                 {hasExtras(requestExtras(req)) ? (<>
                                    <p className="text-[10px] font-black text-slate-500">অনুমোদন দিলে বাকি কমবে</p>
                                    <p className="text-xl font-black italic tracking-tighter text-slate-900">৳{safeFormat(parseAmount(req.amount) + extrasTotals(requestExtras(req)).total + requestShort(req))}</p>
                                    <p className="text-[10px] font-black text-emerald-700">💵 নগদ ৳{safeFormat(req.amount)}</p>
                                 </>) : (
                                 <p className="text-xl font-black italic tracking-tighter text-slate-900">৳{safeFormat(req.amount)}</p>
                                 )}
                                 {requestShort(req) > 0 && <p className="text-[10px] font-black text-amber-600">🤝 কম দিয়েছে ৳{safeFormat(requestShort(req))}</p>}
                                 {hasExtras(requestExtras(req)) && <p className="text-[10px] font-black text-indigo-600 max-w-[240px] text-right leading-snug">{extrasSummary(requestExtras(req))}</p>}
                                 {Number(req.meta?.cash_done) > 0 && <p className="text-[9px] font-bold text-slate-400">নগদ ৳{safeFormat(req.meta.cash_done)} আগেই জমা হয়েছে</p>}
                              </div>
                              {isAdmin && (
                                 <button onClick={() => handleApprove(req)} className="bg-emerald-600 text-white px-5 py-2.5 rounded-xl font-black text-[9px] uppercase shadow-md">APPROVE</button>
                              )}
                              {(isAdmin || req.submitted_by?.includes(user.name)) && (
                                 <button onClick={() => handleDeleteRequest(req.id)} className="w-10 h-10 bg-rose-50 text-rose-500 rounded-xl flex items-center justify-center font-bold hover:bg-rose-500 hover:text-white transition-all">✕</button>
                              )}
                           </div>
                        </div>
                     ))}
                     {pendingRequests.length === 0 && (
                         <div className="text-center py-20 opacity-20 italic font-black uppercase text-xs tracking-widest">সব রিকোয়েস্ট অনুমোদিত ✅</div>
                     )}
                  </div>

                  <div className="p-10 border-t bg-emerald-50/30">
                     <h4 className="text-[11px] font-black text-emerald-600 uppercase italic tracking-widest mb-6">আজকের কনফার্মড আদায়</h4>
                     <div className="space-y-4">
                        {confirmedToday.map((tx: any) => (
                           <div key={tx.id} className="p-5 rounded-[2rem] border-2 bg-white border-emerald-100 flex justify-between items-center group">
                              <div className="min-w-0 flex-1">
                                 <h4 className="font-black text-slate-700 uppercase italic text-[13px] truncate mb-1">{tx.customers?.name}</h4>
                                 <p className="text-[8px] font-bold text-slate-400 uppercase">{tx.company} • {tx.submitted_by}</p>
                              </div>
                              <div className="flex items-center gap-4">
                                 <p className={`text-lg font-black italic ${isNonCashTx(tx) ? 'text-indigo-600' : 'text-emerald-700'}`}>{isNonCashTx(tx) ? nonCashLabel(tx) + ' ' : ''}৳{safeFormat(tx.amount)}</p>
                                 {!isNonCashTx(tx) && (<>
                                 <button
                                    onClick={async () => {
                                       if (!tx.customers?.phone) { alert('কাস্টমারের ফোন নাম্বার পাওয়া যায়নি!'); return; }
                                       setPendingNotification({ phone: tx.customers.phone, msg: await withShopLink(`প্রিয় কাস্টমার, আপনার ${tx.company} কোম্পানির বকেয়া বাবদ ৳${toLocale(tx.amount)} জমা গ্রহণ করা হয়েছে। ধন্যবাদ - ইফজা ইআরপি` , tx.customer_id) });
                                       setShowNotificationModal(true);
                                    }}
                                    className="text-blue-500 hover:text-blue-700 transition-all text-sm"
                                    title="SMS পাঠান"
                                 >📨</button>
                                 <button 
                                    onClick={() => {
                                       if (tx.customers?.phone) {
                                          const msg = `প্রিয় কাস্টমার, আপনার ${tx.company} কোম্পানির বকেয়া বাবদ ৳${toLocale(tx.amount)} জমা গ্রহণ করা হয়েছে। ধন্যবাদ - ইফজা ইআরপি`;
                                          const cleanPhone = tx.customers.phone.replace(/\D/g, '');
                                          const waPhone = cleanPhone.length === 11 && cleanPhone.startsWith('01') ? '88' + cleanPhone : cleanPhone;
                                          window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`, '_blank');
                                       } else {
                                          alert('কাস্টমারের ফোন নাম্বার পাওয়া যায়নি!');
                                       }
                                    }}
                                    className="text-emerald-500 hover:text-emerald-700 transition-all text-sm"
                                    title="WhatsApp এ পাঠান"
                                 >
                                    💬
                                 </button>
                                 </>)}
                                 {(isAdmin || (isStaff && tx.submitted_by === user.name && !isNonCashTx(tx))) && (
                                    <button onClick={() => handleDeleteTransaction(tx)} className="text-rose-300 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-all">🗑️</button>
                                 )}
                              </div>
                           </div>
                        ))}
                     </div>
                  </div>
               </div>
            </div>
         </div>

         {/* 🚚🎁 খরচ: ভ্যান ভাড়া, গিফট, অন্যান্য */}
         <ExpensePanel user={user} company={company} />

         {/* 🔔 MANUAL NOTIFICATION TRIGGER MODAL */}
         {showNotificationModal && pendingNotification && (
            <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-md z-[6000] flex items-center justify-center p-6">
               <div className="bg-white rounded-[3.5rem] w-full max-w-lg p-10 space-y-8 animate-reveal border-4 border-blue-600 shadow-[0_30px_90px_rgba(37,99,235,0.4)]">
                  <div className="flex justify-between items-start">
                     <div>
                        <h3 className="text-2xl font-black uppercase italic tracking-tighter text-slate-900">মেসেজ কনফার্মেশন</h3>
                        <p className="text-[10px] text-blue-600 font-bold uppercase mt-2 tracking-widest italic">Manual Dispatch Hub</p>
                     </div>
                     <button onClick={() => setShowNotificationModal(false)} className="text-3xl text-slate-300 hover:text-rose-500 font-black">✕</button>
                  </div>

                  <div className="space-y-6">
                     <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase text-slate-400 ml-4 italic tracking-widest">Recipient</label>
                        <div className="p-5 bg-slate-50 border-2 border-slate-100 rounded-2xl font-black text-blue-700 text-sm italic">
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
                        <span className="text-xl">💬</span> WhatsApp এ পাঠান
                     </button>
                     
                     <button onClick={() => setShowNotificationModal(false)} className="w-full py-4 text-slate-400 font-black uppercase text-[10px] tracking-widest">এখন নয় (Close)</button>
                  </div>
               </div>
            </div>
         )}

         {loading && (
            <div className="fixed inset-0 bg-white/60 backdrop-blur-sm z-[9999] flex flex-col items-center justify-center font-black uppercase italic text-blue-600 tracking-[0.4em]">
               Syncing Collection Nodes...
            </div>
         )}
      </div>
   );
};

export default Collections;
