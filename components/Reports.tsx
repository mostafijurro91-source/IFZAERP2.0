
import ProfitLossReport from './ProfitLossReport';
import CableProfitReport from './CableProfitReport';
import YearEndForm from './YearEndForm';
import ImsReport from './ImsReport';
import { isNonCashTx as isWaiverTx } from '../lib/waiver';   // নগদ ছাড়া সব (মকুব, রিপ্লেস মাল, গিফট) আদায়ের যোগফলের বাইরে
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Company, formatCurrency, UserRole, Product, Customer } from '../types';
import { supabase, CUSTOMER_COLS, mapToDbCompany, bdToday, bdDayStart, bdDayEnd } from '../lib/supabase';
import { parseAmount } from '../lib/utils';
import { jsPDF } from 'jspdf';
import * as html2canvasModule from 'html2canvas';

const html2canvas = (html2canvasModule as any).default || html2canvasModule;

interface ReportsProps {
  company: Company;
  userRole?: UserRole;
  userName?: string;
}

type ReportType = 'MAIN' | 'CUSTOMER_DUES' | 'STOCK_REPORT' | 'DELIVERY_LOG_A4' | 'PURCHASE_HISTORY' | 'BOOKING_LOG' | 'COLLECTION_REPORT' | 'CUSTOMER_LEDGER' | 'COMPANY_SALES' | 'PRODUCT_SALES_REPORT' | 'TOP_CUSTOMERS' | 'PROFIT_LOSS' | 'YEAR_END_FORM' | 'CABLE_PL' | 'IMS';

const Reports: React.FC<ReportsProps> = ({ company, userRole, userName }) => {
  // মেনুর খোঁজা থেকে কোনো কাগজ বেছে নিলে সেটা সরাসরি খোলে
  const takeOpenReport = (): ReportType | null => { try { const r = sessionStorage.getItem('ifza_open_report'); if (r) { sessionStorage.removeItem('ifza_open_report'); return r as ReportType; } } catch { /* ignore */ } return null; };
  const [activeReport, setActiveReport] = useState<ReportType>(() => takeOpenReport() || 'MAIN');
  useEffect(() => {
    const onOpen = () => { const r = takeOpenReport(); if (r) setActiveReport(r); };
    window.addEventListener('ifza-open-report', onOpen);
    return () => window.removeEventListener('ifza-open-report', onOpen);
  }, []);
  const [loading, setLoading] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [reportData, setReportData] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDate, setSelectedDate] = useState(bdToday());
  const [selectedMemo, setSelectedMemo] = useState<any>(null);
  const [showMemoModal, setShowMemoModal] = useState(false);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const [ledgerCustomers, setLedgerCustomers] = useState<any[]>([]);

  const reportRef = useRef<HTMLDivElement>(null);
  const memoRef = useRef<HTMLDivElement>(null);

  const getMemoNo = (id: string, date?: string, meta?: any) => {
    const d = date ? new Date(date) : new Date();
    const yr = String(d.getFullYear()).slice(-2);
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const serial = meta?.daily_serial ? String(meta.daily_serial).padStart(4, '0') : String(id).slice(-4).toUpperCase();
    return `INV-${yr}${mo}${day}-${serial}`;
  };

  useEffect(() => {
    if (activeReport !== 'MAIN') {
      if (activeReport === 'CUSTOMER_LEDGER') {
        loadLedgerCustomers();
      } else {
        fetchReport(activeReport);
      }
    }
  }, [activeReport, company, selectedDate, selectedCustomerId]);

  useEffect(() => {
    const channel = supabase
      .channel('reports-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => {
        if (activeReport !== 'MAIN' && activeReport !== 'CUSTOMER_LEDGER') fetchReport(activeReport);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'collection_requests' }, () => {
        if (activeReport !== 'MAIN' && activeReport !== 'CUSTOMER_LEDGER') fetchReport(activeReport);
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [activeReport, company, selectedDate, selectedCustomerId]);

  const loadLedgerCustomers = async () => {
    const { data } = await supabase.from('customers').select('id, name, address').order('name');
    setLedgerCustomers(data || []);
  };

  const fetchReport = async (type: ReportType) => {
    if (type === 'PROFIT_LOSS' || type === 'YEAR_END_FORM' || type === 'CABLE_PL') return;
    setLoading(true);
    setReportData([]);
    const dbCompany = mapToDbCompany(company);
    try {
      if (type === 'STOCK_REPORT') {
        const [prodRes, ledgerRes, txRes, replRes, bookRes] = await Promise.all([
          supabase.from('products').select('*').eq('company', dbCompany).order('name'),
          supabase.from('company_ledger').select('items_json').eq('company', dbCompany).eq('type', 'PURCHASE'),
          supabase.from('transactions').select('items, payment_type').eq('company', dbCompany),
          supabase.from('replacements').select('product_id, product_name, qty').eq('company', dbCompany),
          Promise.resolve({ data: [] as any[] })
        ]);

        const productsList = prodRes.data || [];
        const statsMap: Record<string, any> = {};

        productsList.forEach((p: Product) => {
          statsMap[p.id] = { purchased: 0, sold: 0, replaced: 0, returned: 0 };
        });

        // Track regular purchases strictly for cross-checking if needed
        ledgerRes.data?.forEach((l: any) => l.items_json?.forEach((it: any) => {
          if (statsMap[it.id]) statsMap[it.id].purchased += parseAmount(it.qty || 0);
        }));

        // Track sales from Transactions (POS Sales)
        txRes.data?.forEach((tx: any) => tx.items?.forEach((it: any) => {
          if (statsMap[it.id]) {
            if (it.action === 'SALE' || !it.action) statsMap[it.id].sold += parseAmount(it.qty || 0);
            if (it.action === 'RETURN') statsMap[it.id].returned += parseAmount(it.qty || 0);
          }
        }));

        // Track sales from Bookings (Wholesale Deliveries)
        bookRes.data?.forEach((b: any) => b.items?.forEach((it: any) => {
          if (statsMap[it.id]) {
            statsMap[it.id].sold += parseAmount(it.delivered_qty || 0);
          }
        }));

        // Track warranty replacements
        replRes.data?.forEach((rp: any) => {
          if (statsMap[rp.product_id]) statsMap[rp.product_id].replaced += parseAmount(rp.qty || 0);
        });

        setReportData(productsList.map((p: Product) => {
          const map = statsMap[p.id];
          // Determine true historical "purchased" by reverse calculating from the true current DB stock
          // Equation: stock = purchased - sold - replaced + returned
          // Therfore: purchased = stock + sold + replaced - returned
          const dynamicPurchased = parseAmount(p.stock) + map.sold + map.replaced - map.returned;

          return {
            ...p,
            ...map,
            purchased: dynamicPurchased > 0 ? dynamicPurchased : map.purchased,
            current_stock: p.stock
          };
        }));
      }
      else if (type === 'DELIVERY_LOG_A4') {
        const start = bdDayStart(selectedDate);
        const end = bdDayEnd(selectedDate);
        const { data } = await supabase
          .from('transactions')
          .select('*, customers(name, address)')
          .eq('payment_type', 'DUE')
          .gte('created_at', start)
          .lte('created_at', end)
          .order('created_at', { ascending: true });
        setReportData(data || []);
      }
      else if (type === 'COLLECTION_REPORT') {
        const start = bdDayStart(selectedDate);
        const end = bdDayEnd(selectedDate);
        const { data } = await supabase
          .from('transactions')
          .select('*, customers(name)')
          .eq('payment_type', 'COLLECTION')
          .eq('company', dbCompany)
          .gte('created_at', start)
          .lte('created_at', end)
          .order('created_at', { ascending: false });
        setReportData((data || []).filter((t: any) => !isWaiverTx(t)));   // নগদ আদায়ের তালিকা; মকুব আলাদা (খরচের পাতায় "মকুব")
      }
      else if (type === 'BOOKING_LOG') {
        // পুরোনো বুকিং টেবিল আর নেই; বুকিং এখন আলাদা বুকিং খাতায়
        const data: any[] = [];

        const flattened: any[] = [];
        data?.forEach((b: any) => {
          const totalOrd = b.items?.reduce((s: number, i: any) => s + parseAmount(i.qty || 0), 0) || 0;
          const totalDel = b.items?.reduce((s: number, i: any) => s + parseAmount(i.delivered_qty || 0), 0) || 0;

            if (!b.items || b.items.length === 0) {
            flattened.push({
              ...b,
              is_first_of_booking: true,
              item_id: 'no-item',
              item_name: 'No Items Found',
              item_price: 0,
              item_ord: 0,
              item_del: 0,
              item_rem: 0,
              item_rem_val: 0,
              booking_total: parseAmount(b.total_amount || 0),
              booking_advance: parseAmount(b.advance_amount || 0)
            });
          } else {
            b.items.forEach((it: any, idx: number) => {
              const rem = Math.max(0, parseAmount(it.qty || 0) - parseAmount(it.delivered_qty || 0));
              flattened.push({
                ...b,
                is_first_of_booking: idx === 0,
                item_id: it.id,
                item_name: it.name,
                item_price: parseAmount(it.unitPrice || 0),
                item_ord: parseAmount(it.qty || 0),
                item_del: parseAmount(it.delivered_qty || 0),
                item_rem: rem,
                item_rem_val: rem * parseAmount(it.unitPrice || 0),
                booking_total: parseAmount(b.total_amount || 0),
                booking_advance: parseAmount(b.advance_amount || 0)
              });
            });
          }
        });
        setReportData(flattened);
      }
      else if (type === 'PURCHASE_HISTORY') {
        const { data } = await supabase
          .from('company_ledger')
          .select('*')
          .eq('company', dbCompany)
          .eq('type', 'PURCHASE')
          .order('date', { ascending: false });
        setReportData(data || []);
      }
      else if (type === 'CUSTOMER_DUES') {
        const { data: custs } = await supabase.from('customers').select(CUSTOMER_COLS).order('name');
        
        let allTx: any[] = [];
        let page = 0;
        while (true) {
          const { data: txData } = await supabase.from('transactions')
            .select('customer_id, amount, payment_type, company, meta, items')
            .eq('company', dbCompany)
            .range(page * 1000, (page + 1) * 1000 - 1);
          
          if (txData) allTx = allTx.concat(txData);
          if (!txData || txData.length < 1000) break;
          page++;
        }

        const dues: Record<string, number> = {};
        allTx.forEach((tx: any) => {
          const cid = tx.customer_id;
          if (!dues[cid]) dues[cid] = 0;
          const amt = parseAmount(tx.amount || 0);
          const isBooking = tx.meta?.is_booking === true || tx.items?.[0]?.note?.includes('বুকিং');
          // if (isBooking) return;
          
          if (tx.payment_type === 'DUE') {
            dues[cid] += amt;
          } else if (tx.payment_type === 'COLLECTION') {
            dues[cid] -= amt;
          }
        });
        
        const finalData = custs?.map((c: any) => ({ ...c, balance: dues[c.id] || 0 })).filter((c: any) => Math.abs(c.balance) > 1) || [];
        
        // Sort by address then name using localeCompare for proper Bengali support
        finalData.sort((a: any, b: any) => {
          const addrA = (a.address || '').trim();
          const addrB = (b.address || '').trim();
          const addrCmp = addrA.localeCompare(addrB, 'bn');
          if (addrCmp !== 0) return addrCmp;
          
          const nameA = (a.name || '').trim();
          const nameB = (b.name || '').trim();
          return nameA.localeCompare(nameB, 'bn');
        });

        setReportData(finalData);
      }
      else if (type === 'CUSTOMER_LEDGER') {
        if (!selectedCustomerId) {
          setReportData([]);
          return;
        }
        const { data } = await supabase
          .from('transactions')
          .select('*, customers(name, address)')
          .eq('customer_id', selectedCustomerId)
          .eq('company', dbCompany)
          .order('created_at', { ascending: true });
        
        let balance = 0;
        const processed = data?.map(tx => {
          const amt = parseAmount(tx.amount);
          if (tx.payment_type === 'COLLECTION') {
            balance -= amt;
          } else {
            balance += amt;
          }
          return { ...tx, runningBalance: balance };
        });
        setReportData(processed || []);
      }
      else if (type === 'COMPANY_SALES') {
        const [{ data: cos }, { data: txs }] = await Promise.all([
          supabase.from('companies').select('*').order('name'),
          supabase.from('transactions').select('company, amount, payment_type, meta')
        ]);

        const salesMap: Record<string, number> = {};
        const commissionMap: Record<string, number> = {};
        const collectionMap: Record<string, number> = {};
        const myEarningsMap: Record<string, number> = {};
        
        let totalSalesAll = 0;
        let totalCommAll = 0;
        let totalCollAll = 0;
        let totalMyEarnAll = 0;

        const myCommRates: Record<string, number> = {
          'SQ Light': 0.08,
          'Transtec': 0.07,
          'SQ Cables': 0.02
        };

        txs?.forEach((tx: any) => {
          const co = tx.company || 'Unknown';
          const amt = parseAmount(tx.amount || 0);
          
          if (tx.payment_type === 'COLLECTION') {
            if (isWaiverTx(tx)) return;   // মকুব নগদ আদায় নয় (বাকির হিসাবে ঠিকই ধরা আছে)
            collectionMap[co] = (collectionMap[co] || 0) + amt;
            totalCollAll += amt;
          } else {
            salesMap[co] = (salesMap[co] || 0) + amt;
            totalSalesAll += amt;
            
            const comm = parseAmount(tx.meta?.total_commission || 0);
            commissionMap[co] = (commissionMap[co] || 0) + comm;
            totalCommAll += comm;

            const rate = myCommRates[co] || 0;
            const earn = amt * rate;
            myEarningsMap[co] = (myEarningsMap[co] || 0) + earn;
            totalMyEarnAll += earn;
          }
        });

        const companyNames = new Set<string>();
        ['Transtec', 'SQ Light', 'SQ Cables'].forEach(c => companyNames.add(c));
        cos?.forEach((c: any) => { if (c.name) companyNames.add(c.name); });
        txs?.forEach((tx: any) => { if (tx.company && tx.company !== 'Unknown') companyNames.add(tx.company); });

        const rows = Array.from(companyNames).sort().map((name: string) => {
          const sales = salesMap[name] || 0;
          return {
            name: name,
            sales: sales,
            commission: commissionMap[name] || 0,
            collection: collectionMap[name] || 0,
            myEarnings: myEarningsMap[name] || 0,
            percentage: totalSalesAll > 0 ? (sales / totalSalesAll) * 100 : 0,
            grandTotalSales: totalSalesAll,
            grandTotalComm: totalCommAll,
            grandTotalColl: totalCollAll,
            grandTotalMyEarn: totalMyEarnAll
          };
        });

        setReportData(rows);
      }
      else if (type === 'PRODUCT_SALES_REPORT') {
        const weekStart = new Date();
        weekStart.setDate(weekStart.getDate() - 7);
        const weekStartISO = weekStart.toISOString();

        const [prodRes, txRes, bookRes, replRes] = await Promise.all([
          supabase.from('products').select('*').eq('company', dbCompany).order('name'),
          supabase.from('transactions').select('items, payment_type, created_at').eq('company', dbCompany),
          Promise.resolve({ data: [] as any[] }),
          supabase.from('replacements').select('product_id, qty, created_at').eq('company', dbCompany)
        ]);

        const productsList = prodRes.data || [];
        const statsMap: Record<string, any> = {};

        productsList.forEach((p: Product) => {
          statsMap[p.id] = { 
            pos_total: 0, book_total: 0, repl_total: 0,
            pos_week: 0, book_week: 0, repl_week: 0,
            total_sold: 0, total_value: 0 
          };
        });

        txRes.data?.forEach((tx: any) => tx.items?.forEach((it: any) => {
          const pid = it.id || it.product_id;
          if (statsMap[pid]) {
            const qty = parseAmount(it.qty || 0);
            const val = qty * parseAmount(it.tp || it.price || 0); 
            const isWeekly = tx.created_at >= weekStartISO;

            if (it.action === 'SALE' || !it.action) {
              statsMap[pid].pos_total += qty;
              statsMap[pid].total_sold += qty;
              statsMap[pid].total_value += val;
              if (isWeekly) statsMap[pid].pos_week += qty;
            } else if (it.action === 'RETURN') {
              statsMap[pid].pos_total -= qty;
              statsMap[pid].total_sold -= qty;
              statsMap[pid].total_value -= val;
              if (isWeekly) statsMap[pid].pos_week -= qty;
            }
          }
        }));

        bookRes.data?.forEach((b: any) => b.items?.forEach((it: any) => {
          const pid = it.product_id || it.id;
          if (statsMap[pid]) {
            const qty = parseAmount(it.delivered_qty);
            const val = qty * parseAmount(it.unitPrice);
            const isWeekly = b.created_at >= weekStartISO;

            statsMap[pid].book_total += qty;
            statsMap[pid].total_sold += qty;
            statsMap[pid].total_value += val;
            if (isWeekly) statsMap[pid].book_week += qty;
          }
        }));

        replRes.data?.forEach((rp: any) => {
          const pid = rp.product_id;
          if (statsMap[pid]) {
            const qty = parseAmount(rp.qty);
            const isWeekly = rp.created_at >= weekStartISO;
            statsMap[pid].repl_total += qty;
            if (isWeekly) statsMap[pid].repl_week += qty;
          }
        });

        setReportData(productsList.map((p: Product) => {
          const s = statsMap[p.id];
          return {
            ...p,
            ...s,
            total_gross: (s.total_sold || 0) + (s.repl_total || 0)
          };
        }).filter(p => p.total_sold !== 0 || p.repl_total !== 0));
      }
      else if (type === 'TOP_CUSTOMERS') {
        const { data: custs } = await supabase.from('customers').select(CUSTOMER_COLS);
        let allTx: any[] = [];
        let page = 0;
        while (true) {
          const { data: txData } = await supabase.from('transactions')
            .select('customer_id, amount, payment_type, company')
            .eq('company', dbCompany)
            .range(page * 1000, (page + 1) * 1000 - 1);
          
          if (txData) allTx = allTx.concat(txData);
          if (!txData || txData.length < 1000) break;
          page++;
        }

        const salesMap: Record<string, number> = {};
        allTx.forEach((tx: any) => {
          if (tx.payment_type === 'DUE') {
            const cid = tx.customer_id;
            salesMap[cid] = (salesMap[cid] || 0) + parseAmount(tx.amount || 0);
          }
        });

        const ranked = (custs || []).map(c => ({
          ...c,
          total_sales: salesMap[c.id] || 0
        })).filter(c => c.total_sales > 0).sort((a, b) => b.total_sales - a.total_sales);

        setReportData(ranked.slice(0, 10));
      }
    } catch (err) { console.error("Report Fetch Error:", err); } finally { setLoading(false); }
  };

  const handleDownloadPDF = async (ref: React.RefObject<HTMLDivElement | null>, filename: string) => {
    if (!ref.current || isDownloading) return;
    setIsDownloading(true);

    // Prevent cropping on mobile/small screens by making wrapper temporarily visible
    const parent = ref.current.parentElement;
    const parentOverflow = parent ? parent.style.overflowX : '';
    if (parent) parent.style.overflowX = 'visible';

    try {
      const element = ref.current;
      const canvas = await html2canvas(element, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false
      });
      const imgData = canvas.toDataURL('image/jpeg', 0.95);

      // A4 dimensions in mm
      const pageWidth = 210;
      const pageHeight = 297;
      const margin = 10;
      const contentWidth = pageWidth - (2 * margin);

      // Calculate number of pages needed
      const imgWidth = contentWidth;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      const pageHeightUsable = pageHeight - (2 * margin);
      const numPages = Math.ceil(imgHeight / pageHeightUsable);

      // Create PDF with proper A4 size
      const pdf = new jsPDF('p', 'mm', 'a4');

      for (let i = 0; i < numPages; i++) {
        const sourceY = (i * pageHeightUsable * canvas.height) / imgHeight;
        const sourceHeight = Math.min(pageHeightUsable * canvas.height / imgHeight, canvas.height - sourceY);

        const croppedCanvas = document.createElement('canvas');
        croppedCanvas.width = canvas.width;
        croppedCanvas.height = sourceHeight;
        const ctx = croppedCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(canvas, 0, sourceY, canvas.width, sourceHeight, 0, 0, canvas.width, sourceHeight);
          const croppedImgData = croppedCanvas.toDataURL('image/jpeg', 0.95);

          pdf.addImage(croppedImgData, 'JPEG', margin, margin, imgWidth, (sourceHeight * imgWidth) / canvas.width);

          if (i < numPages - 1) {
            pdf.addPage();
          }
        }
      }

      pdf.save(`${filename}_${new Date().getTime()}.pdf`);
    } catch (err) {
      console.error("PDF Generation Error:", err);
      alert("PDF ডাউনলোড ব্যর্থ হয়েছে: " + (err instanceof Error ? err.message : 'Unknown error'));
    } finally {
      if (parent) parent.style.overflowX = parentOverflow;
      setIsDownloading(false);
    }
  };

  const downloadMemoPDF = async () => {
    if (!memoRef.current || isDownloading) return;
    setIsDownloading(true);
    try {
      const canvas = await html2canvas(memoRef.current, { 
        scale: 3, 
        useCORS: true, 
        backgroundColor: '#ffffff' 
      });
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

      pdf.save(`Old_Memo_${selectedMemo?.customers?.name || 'Unknown'}_${new Date().toLocaleDateString('bn-BD')}.pdf`);
    } catch (e) { 
      alert("PDF তৈরি করা যায়নি।"); 
    } finally { 
      setIsDownloading(false); 
    }
  };

  const filteredData = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return reportData.filter((item: any) => {
      if (!item) return false;
      const name = (item.name || item.customers?.name || item.item_name || item.note || "").toLowerCase();
      return !q || name.includes(q);
    });
  }, [reportData, searchQuery]);

  const summary = useMemo(() => {
    if (activeReport === 'BOOKING_LOG') {
      return {
        totalRemQty: filteredData.reduce((s: number, i: any) => s + parseAmount(i.item_rem || 0), 0),
        totalRemVal: filteredData.reduce((s: number, i: any) => s + parseAmount(i.item_rem_val || 0), 0),
        totalBookingBill: filteredData.filter((i: any) => i.is_first_of_booking).reduce((s: number, i: any) => s + parseAmount(i.booking_total || 0), 0),
        totalBookingAdvance: filteredData.filter((i: any) => i.is_first_of_booking).reduce((s: number, i: any) => s + parseAmount(i.booking_advance || 0), 0),
      };
    }
    if (activeReport === 'STOCK_REPORT') {
      return {
        totalRemQty: filteredData.reduce((s: number, i: any) => s + parseAmount(i.current_stock || 0), 0),
        totalRemVal: filteredData.reduce((s: number, i: any) => s + (parseAmount(i.current_stock || 0) * parseAmount(i.db_price || i.tp || 0)), 0)
      };
    }
    if (activeReport === 'CUSTOMER_DUES') {
      return { 
        totalRemQty: 0, 
        totalRemVal: filteredData.reduce((s: number, i: any) => {
          const bal = parseAmount(i.balance || 0);
          return s + (bal > 0 ? bal : 0);
        }, 0) 
      };
    }
    if (activeReport === 'COMPANY_SALES') {
      return {
        totalRemQty: 0,
        totalRemVal: filteredData.length > 0 ? filteredData[0].grandTotalSales : 0,
        totalComm: filteredData.length > 0 ? filteredData[0].grandTotalComm : 0,
        totalColl: filteredData.length > 0 ? filteredData[0].grandTotalColl : 0,
        totalMyEarn: filteredData.length > 0 ? filteredData[0].grandTotalMyEarn : 0
      };
    }
    if (activeReport === 'PRODUCT_SALES_REPORT') {
      return {
        totalPosSold: filteredData.reduce((s: number, i: any) => s + parseAmount(i.pos_total || 0), 0),
        totalBookingSold: filteredData.reduce((s: number, i: any) => s + parseAmount(i.book_total || 0), 0),
        totalRepl: filteredData.reduce((s: number, i: any) => s + parseAmount(i.repl_total || 0), 0),
        totalGross: filteredData.reduce((s: number, i: any) => s + parseAmount(i.total_gross || 0), 0),
        totalRemQty: filteredData.reduce((s: number, i: any) => s + parseAmount(i.total_sold || 0), 0),
        totalRemVal: filteredData.reduce((s: number, i: any) => s + parseAmount(i.total_value || 0), 0)
      };
    }
    if (activeReport === 'TOP_CUSTOMERS') {
      return { totalRemQty: 0, totalRemVal: filteredData.reduce((s: number, i: any) => s + parseAmount(i.total_sales || 0), 0) };
    }
    return {
      totalRemQty: 0,
      totalRemVal: filteredData.reduce((s: number, i: any) => s + parseAmount(i.amount || 0), 0)
    };
  }, [filteredData, activeReport]);

  if (activeReport === 'PROFIT_LOSS') return <ProfitLossReport onBack={() => setActiveReport('MAIN')} />;
  if (activeReport === 'CABLE_PL' && userRole === 'ADMIN') return <CableProfitReport onBack={() => setActiveReport('MAIN')} />;
  if (activeReport === 'YEAR_END_FORM' && userRole === 'ADMIN') return <YearEndForm onBack={() => setActiveReport('MAIN')} />;
  if (activeReport === 'IMS' && userRole === 'ADMIN') return <ImsReport onBack={() => setActiveReport('MAIN')} />;

  if (activeReport === 'MAIN') {
    const reportOptions = [
      { id: 'COLLECTION_REPORT', title: 'COLLECTION LOG', icon: '💰', desc: 'আজকের নগদ কালেকশন', color: 'from-emerald-500 to-teal-400' },
      { id: 'STOCK_REPORT', title: 'STOCK LIST', icon: '📦', desc: 'ইনভেন্টরি লেজার', color: 'from-indigo-500 to-cyan-500' },
      { id: 'DELIVERY_LOG_A4', title: 'DELIVERY SHEET', icon: '🚚', desc: 'প্রতিদিনের ডেলিভারি শিট', color: 'from-orange-500 to-amber-400' },
      { id: 'PURCHASE_HISTORY', title: 'PURCHASE LOG', icon: '📒', desc: 'কোম্পানি ক্রয় হিসাব', color: 'from-slate-700 to-slate-900' },
      { id: 'CUSTOMER_DUES', title: 'DUE REPORT', icon: '💸', desc: 'মার্কেট বকেয়া', color: 'from-rose-500 to-pink-500' },
      { id: 'CUSTOMER_LEDGER', title: 'SHOP LEDGER', icon: '📜', desc: 'দোকানদার লেজার রিপোর্ট', color: 'from-violet-500 to-purple-500' },
      { id: 'COMPANY_SALES', title: 'COMPANY SALES', icon: '📊', desc: 'সব কোম্পানির সেলস রিপোর্ট', color: 'from-fuchsia-500 to-rose-400' },
      { id: 'PRODUCT_SALES_REPORT', title: 'ITEM SALES', icon: '📈', desc: 'পণ্য বিক্রয় রিপোর্ট', color: 'from-sky-500 to-indigo-400' },
      { id: 'TOP_CUSTOMERS', title: 'TOP 10 RANKING', icon: '🏆', desc: 'বেস্ট কাস্টমার র‍্যাংকিং', color: 'from-yellow-400 to-orange-500' },
      ...(userRole === 'ADMIN' ? [{ id: 'IMS', title: 'মাসে কত পিস (IMS)', icon: '📦', desc: 'কোন মাল কত পিস বিক্রি, ইকো কত পিস', color: 'from-teal-500 to-emerald-400' }] : []),
      ...(userRole === 'ADMIN' ? [{ id: 'PROFIT_LOSS', title: 'লাভ-লোকসান', icon: '📊', desc: 'মাস ও বছরের লাভ, খরচ, গিফট', color: 'from-emerald-600 to-lime-500' }] : []),
      ...(userRole === 'ADMIN' ? [{ id: 'CABLE_PL', title: 'Cables লাভ-লস', icon: '📉', desc: 'ছাড়, কাগজে আর আসল লাভ-লস, টার্গেট', color: 'from-rose-500 to-orange-400' }] : []),
      ...(userRole === 'ADMIN' ? [{ id: 'YEAR_END_FORM', title: 'হালনাগাদ ফর্ম', icon: '📝', desc: 'দোকানের নাম, ফোন আর বাকি মেলানোর কাগজ', color: 'from-amber-500 to-yellow-400' }] : [])
    ];

    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 pb-32 px-2 md:px-6">
        {reportOptions.map((item: any) => (
          <div 
            key={item.id} 
            onClick={() => setActiveReport(item.id as ReportType)} 
            className="group relative bg-white p-8 rounded-[2.5rem] shadow-lg hover:shadow-2xl cursor-pointer border border-slate-100 flex flex-col justify-between overflow-hidden transition-all duration-300 hover:-translate-y-2 animate-reveal"
          >
            <div className={`absolute top-0 right-0 w-32 h-32 bg-gradient-to-br ${item.color} rounded-bl-full opacity-10 group-hover:opacity-20 transition-opacity`}></div>
            <div className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${item.color} flex items-center justify-center text-3xl mb-6 shadow-lg text-white transform group-hover:scale-110 transition-transform duration-300`}>
              {item.icon}
            </div>
            <div className="relative z-10">
              <h3 className="text-xl font-black uppercase italic text-slate-800 leading-tight mb-2">{item.title}</h3>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-widest">{item.desc}</p>
            </div>
            <div className="absolute bottom-6 right-6 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
              <div className={`w-10 h-10 rounded-[1rem] bg-gradient-to-br ${item.color} text-white flex items-center justify-center font-bold shadow-md`}>➔</div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="bg-white p-4 md:p-12 rounded-[4rem] shadow-2xl min-h-[85vh] border animate-reveal text-black">
      <div className="flex justify-between items-center mb-8 no-print flex-wrap gap-4">
        <button onClick={() => setActiveReport('MAIN')} className="bg-slate-900 text-white px-8 py-5 rounded-[1.5rem] font-black text-[11px] uppercase">← ফিরে যান</button>
        <div className="flex gap-4 items-center bg-slate-50 p-3 rounded-[2rem] border">
          {(activeReport === 'DELIVERY_LOG_A4' || activeReport === 'COLLECTION_REPORT') && (
            <input type="date" className="p-3 border rounded-[1.2rem] text-[10px] font-black" value={selectedDate} onChange={(e: any) => setSelectedDate(e.target.value)} />
          )}
          
          {activeReport === 'CUSTOMER_LEDGER' && (
            <select 
              className="p-3 border rounded-[1.2rem] text-[10px] font-black outline-none bg-white min-w-[200px]"
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
            >
              <option value="">দোকান সিলেক্ট করুন...</option>
              {ledgerCustomers.map(c => (
                <option key={c.id} value={c.id}>{c.name} - {c.address}</option>
              ))}
            </select>
          )}

          <input className="p-3 border rounded-[1.2rem] text-[10px] font-black outline-none bg-white" placeholder="সার্চ..." value={searchQuery} onChange={(e: any) => setSearchQuery(e.target.value)} />
          <button disabled={isDownloading || loading} onClick={() => handleDownloadPDF(reportRef, `IFZA_${activeReport}`)} className="bg-emerald-600 text-white px-5 py-4 rounded-[1.2rem] font-black text-[9px] uppercase shadow-lg">PDF ডাউনলোড</button>
        </div>
      </div>

      <div className="w-full overflow-x-auto custom-scroll">
        <div ref={reportRef} className="printable-content p-10 bg-white text-black min-h-fit flex flex-col border-2 border-black mx-auto" style={{ width: '100%', minWidth: '850px', minHeight: '1202px' }}>
          <div className="text-center border-b-4 border-black pb-8 mb-10 relative">
            <h1 className="text-5xl font-black uppercase italic mb-1 tracking-tighter text-black leading-none">IFZA ELECTRONICS</h1>
            <p className="text-xl font-black uppercase tracking-[0.5em] mb-4 text-black">{activeReport.replace(/_/g, ' ')} SUMMARY</p>

            {activeReport === 'BOOKING_LOG' ? (
              <div className="mt-4 p-8 bg-white border-[6px] border-rose-600 rounded-[3rem] inline-block shadow-2xl animate-reveal ring-[15px] ring-rose-50">
                <p className="text-[12px] font-black uppercase text-rose-600 tracking-[0.3em] mb-3 italic">TOTAL PENDING ITEMS (বাকি মালের মোট সংখ্যা)</p>
                <p className="text-8xl font-black italic tracking-tighter text-rose-700 leading-none">{summary.totalRemQty} <span className="text-3xl font-bold">Pcs</span></p>
                <div className="mt-4 pt-4 border-t-2 border-rose-100 flex items-center justify-center gap-6">
                  <p className="text-[12px] font-black text-rose-500 uppercase tracking-widest italic">Inventory Valuation: ৳{(summary.totalRemVal || 0).toLocaleString()}</p>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center">
                <p className="text-[12px] font-black uppercase italic opacity-60 bg-slate-100 py-2 px-6 inline-block rounded-full">Date: {new Date().toLocaleDateString('bn-BD')} | Node: {company}</p>
                {activeReport === 'STOCK_REPORT' && (
                  <p className="mt-4 text-2xl font-black italic text-indigo-600">Total Stock Value: ৳{(summary.totalRemVal || 0).toLocaleString()}</p>
                )}
              </div>
            )}
          </div>

          <table className="w-full border-collapse border-2 border-black">
            <thead>
              <tr className="bg-slate-900 text-white text-[10px] font-black uppercase italic border-b-2 border-black">
                <th className="p-3 border-r border-white/20 text-center w-10">Sl</th>
                {activeReport === 'DELIVERY_LOG_A4' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-left">দোকান ও ঠিকানা</th>
                    <th className="p-3 border-r border-white/20 text-center w-24">কোম্পানি</th>
                    <th className="p-3 border-r border-white/20 text-right w-28">মেমো বিল</th>
                    <th className="p-3 border-r border-white/20 text-center w-32">সংগ্রহ (Manual)</th>
                    <th className="p-3 text-center w-32">স্বাক্ষর</th>
                  </>
                ) : activeReport === 'COLLECTION_REPORT' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-left">দোকানের নাম</th>
                    <th className="p-3 border-r border-white/20 text-center w-24">কোম্পানি</th>
                    <th className="p-3 border-r border-white/20 text-right w-32">টাকার পরিমাণ</th>
                    <th className="p-3 text-center">সংগ্রহকারী (By)</th>
                  </>
                ) : activeReport === 'BOOKING_LOG' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-left">দোকান ও আইটেম বিবরণ</th>
                    <th className="p-3 border-r border-white/20 text-center w-24">অর্ডার</th>
                    <th className="p-3 border-r border-white/20 text-center w-24">ডেলিভারি</th>
                    <th className="p-3 border-r border-white/20 text-center w-24 bg-rose-700">বাকি (পিস)</th>
                    <th className="p-3 text-right w-36">বাকি টাকা (Val)</th>
                  </>
                ) : activeReport === 'PURCHASE_HISTORY' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-center w-24">তারিখ</th>
                    <th className="p-3 border-r border-white/20 text-left">পণ্য ও পরিমাণ</th>
                    <th className="p-3 text-right w-32">মোট ক্রয় মূল্য</th>
                  </>
                ) : activeReport === 'STOCK_REPORT' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-left">পণ্যের নাম</th>
                    <th className="p-3 border-r border-white/20 text-center w-16">ক্রয় (+)</th>
                    <th className="p-3 border-r border-white/20 text-center w-16">বিক্রয় (-)</th>
                    <th className="p-3 border-r border-white/20 text-center w-20 bg-slate-800">স্টক</th>
                    <th className="p-3 text-right w-32">স্টক মূল্য (DB/কেনা)</th>
                  </>
                ) : activeReport === 'CUSTOMER_LEDGER' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-center w-24">তারিখ</th>
                    <th className="p-3 border-r border-white/20 text-left">মেমো/বিবরণ</th>
                    <th className="p-3 border-r border-white/20 text-right w-24">বিল/পণ্য</th>
                    <th className="p-3 border-r border-white/20 text-right w-24">জমা/নগদ</th>
                    <th className="p-3 border-r border-white/20 text-right w-28 bg-slate-800">জের (Dues)</th>
                    <th className="p-3 border-r border-white/20 text-center w-20">স্বাক্ষর (মাল)</th>
                    <th className="p-3 text-center w-20">স্বাক্ষর (নগদ)</th>
                  </>
                ) : activeReport === 'COMPANY_SALES' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-left">কোম্পানির নাম</th>
                    <th className="p-3 border-r border-white/20 text-right w-32">মোট সেল</th>
                    <th className="p-3 border-r border-white/20 text-right w-32">দোকানি কমিশন</th>
                    <th className="p-3 border-r border-white/20 text-right w-32 bg-indigo-900">আমার কমিশন</th>
                    <th className="p-3 border-r border-white/20 text-right w-32">সংগ্রহ (Cash)</th>
                    <th className="p-3 text-center w-24">পার্সেন্টেজ (%)</th>
                  </>
                ) : activeReport === 'TOP_CUSTOMERS' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-center w-16">RANK</th>
                    <th className="p-3 border-r border-white/20 text-left">CUSTOMER (দোকান)</th>
                    <th className="p-3 border-r border-white/20 text-left">PHONE & ADDRESS</th>
                    <th className="p-3 text-right w-36">TOTAL SALES (৳)</th>
                  </>
                ) : activeReport === 'PRODUCT_SALES_REPORT' ? (
                  <>
                    <th className="p-3 border-r border-white/20 text-left">পণ্যের বিবরণ</th>
                    <th className="p-3 border-r border-white/20 text-center w-40">সাপ্তাহিক (বডি / বুক / রিপ)</th>
                    <th className="p-3 border-r border-white/20 text-center w-40">এ যাবত (বডি / বুক / রিপ)</th>
                    <th className="p-3 border-r border-white/20 text-center w-24 bg-indigo-900">মোট পিস</th>
                    <th className="p-3 text-right w-36">মোট মূল্য (TP)</th>
                  </>
                ) : (
                  <>
                    <th className="p-3 border-r border-white/20 text-left">দোকানের বিবরণ</th>
                    <th className="p-3 text-right w-32">টাকা (Balance)</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="text-[12px] font-bold italic">
              {loading ? (
                <tr><td colSpan={10} className="p-24 text-center animate-pulse text-slate-300 font-black uppercase tracking-[0.4em]">Node Data Synchronizing...</td></tr>
              ) : filteredData.length === 0 ? (
                <tr><td colSpan={10} className="p-24 text-center opacity-30 uppercase font-black tracking-widest italic">কোনো তথ্য পাওয়া যায়নি</td></tr>
              ) : filteredData.map((item: any, idx: number) => (
                <tr key={idx} className="border-b-2 border-black text-black hover:bg-slate-50 transition-all">
                  <td className="p-3 border-r border-black text-center font-black">{(idx + 1).toString().padStart(2, '0')}</td>
                  {activeReport === 'DELIVERY_LOG_A4' ? (
                    <>
                      <td className="p-3 border-r border-black">
                        <div className="flex justify-between items-start">
                          <div>
                            <p className="font-black uppercase">{item.customers?.name}</p>
                            <p className="text-[9px] italic opacity-60">📍 {item.customers?.address}</p>
                            <p className="text-[8px] font-black text-cyan-600 mt-1 uppercase italic bg-cyan-50 px-1 inline-block rounded">{getMemoNo(item.id, item.created_at, item.meta)}</p>
                          </div>
                          <button onClick={() => { setSelectedMemo(item); setShowMemoModal(true); }} className="no-print opacity-30 hover:opacity-100 transition-opacity" title="মেমো প্রিন্ট">⎙</button>
                        </div>
                      </td>
                      <td className="p-3 border-r border-black text-center uppercase text-[9px] font-black">{item.company}</td>
                      <td className="p-3 border-r border-black text-right font-black italic">৳{parseAmount(item.amount).toLocaleString()}</td>
                      <td className="p-3 border-r border-black"></td>
                      <td className="p-3"></td>
                    </>
                  ) : activeReport === 'COLLECTION_REPORT' ? (
                    <>
                      <td className="p-3 border-r border-black">
                        <p className="font-black uppercase">{item.customers?.name}</p>
                      </td>
                      <td className="p-3 border-r border-black text-center uppercase text-[9px] font-black">{item.company}</td>
                      <td className="p-3 border-r border-black text-right font-black italic text-emerald-600">৳{parseAmount(item.amount).toLocaleString()}</td>
                      <td className="p-3 text-center leading-tight">
                        <div className="flex flex-col items-center gap-1">
                          <span className="text-cyan-700 bg-cyan-50 px-3 py-1 rounded-lg border border-cyan-100 shadow-sm font-black uppercase text-[10px]">
                            {item.submitted_by || 'জানা নেই'}
                          </span>
                          {item.meta?.approved_by && (
                            <span className="text-[8px] font-bold text-slate-400 uppercase italic">
                              Appr: {item.meta.approved_by}
                            </span>
                          )}
                        </div>
                      </td>
                    </>
                  ) : activeReport === 'BOOKING_LOG' ? (
                    <>
                      <td className={`p-3 border-r border-black ${item.is_first_of_booking ? 'bg-slate-50' : ''}`}>
                        {item.is_first_of_booking && (
                          <div className="mb-2 pb-2 border-b border-black/10">
                            <p className="font-black uppercase italic leading-none text-indigo-700">{item.customers?.name}</p>
                            <div className="flex justify-between mt-1 text-[9px] font-bold text-slate-600 uppercase bg-slate-100 p-1.5 rounded-lg border border-slate-200">
                              <span className="text-indigo-600">Bill: ৳{parseAmount(item.booking_total).toLocaleString()}</span>
                              <span className="text-emerald-600">Paid: ৳{parseAmount(item.booking_advance).toLocaleString()}</span>
                              <span className="text-rose-600">Due: ৳{(parseAmount(item.booking_total) - parseAmount(item.booking_advance)).toLocaleString()}</span>
                            </div>
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <span className={`w-1.5 h-1.5 rounded-full ${item.item_rem > 0 ? 'bg-rose-500 animate-pulse' : 'bg-emerald-500'}`}></span>
                          <p className={`text-[12px] font-black uppercase italic tracking-tighter leading-none ${item.item_rem > 0 ? 'text-cyan-900' : 'text-slate-400'}`}>{item.item_name}</p>
                        </div>
                        {item.item_rem > 0 && <p className="text-[8px] font-black text-slate-400 mt-1 uppercase">Unit: ৳{(item.item_price || 0).toLocaleString()}</p>}
                      </td>
                      <td className="p-3 border-r border-black text-center font-bold text-slate-400">{(item.item_ord || 0)}</td>
                      <td className="p-3 border-r border-black text-center font-bold text-emerald-600">{(item.item_del || 0)}</td>
                      <td className={`p-3 border-r border-black text-center font-black text-lg italic ${item.item_rem > 0 ? 'text-rose-700 bg-rose-50' : 'text-emerald-600 bg-emerald-50'}`}>
                        {(item.item_rem || 0)}
                      </td>
                      <td className={`p-3 text-right italic font-black text-sm ${item.item_rem > 0 ? 'text-rose-600' : 'text-emerald-600 opacity-40'}`}>
                        ৳{(item.item_rem_val || 0).toLocaleString()}
                      </td>
                    </>
                  ) : activeReport === 'PURCHASE_HISTORY' ? (
                    <>
                      <td className="p-3 border-r border-black text-center">{item.date ? new Date(item.date).toLocaleDateString('bn-BD') : ''}</td>
                      <td className="p-3 border-r border-black uppercase text-[10px] leading-tight">{item.note}</td>
                      <td className="p-3 text-right font-black text-emerald-600">৳{(item.amount || 0).toLocaleString()}</td>
                    </>
                  ) : activeReport === 'STOCK_REPORT' ? (
                    <>
                      <td className="p-3 border-r border-black uppercase">
                        <p className="font-black">{item.name}</p>
                        <p className="text-[8px] opacity-50 uppercase">Rate: ৳{(item.db_price || item.tp || 0)} (DB) | TP: ৳{(item.tp || 0)}</p>
                      </td>
                      <td className="p-3 border-r border-black text-center text-emerald-600">+{(item.purchased || 0)}</td>
                      <td className="p-3 border-r border-black text-center text-rose-600">-{(item.sold || 0)}</td>
                      <td className="p-3 border-r border-black text-center font-black bg-slate-50 text-base italic">{(item.current_stock || 0)}</td>
                      <td className="p-3 text-right font-black italic">৳{(parseAmount(item.current_stock || 0) * parseAmount(item.db_price || item.tp || 0)).toLocaleString()}</td>
                    </>
                  ) : activeReport === 'CUSTOMER_LEDGER' ? (
                    <>
                      <td className="p-3 border-r border-black text-center text-[10px]">{new Date(item.created_at).toLocaleDateString('bn-BD')}</td>
                      <td className="p-3 border-r border-black font-black uppercase text-[10px]">
                        {item.payment_type === 'DUE' ? getMemoNo(item.id, item.created_at, item.meta) : 'টাকা জমা'}
                      </td>
                      <td className="p-3 border-r border-black text-right font-black text-indigo-700">
                        {item.payment_type === 'DUE' ? `৳${parseAmount(item.amount).toLocaleString()}` : '-'}
                      </td>
                      <td className="p-3 border-r border-black text-right font-black text-emerald-600">
                        {item.payment_type === 'COLLECTION' ? `৳${parseAmount(item.amount).toLocaleString()}` : '-'}
                      </td>
                      <td className="p-3 border-r border-black text-right font-black bg-slate-50 text-base italic text-rose-600">
                        ৳{parseAmount(item.runningBalance).toLocaleString()}
                      </td>
                      <td className="p-3 border-r border-black text-center"></td>
                      <td className="p-3 text-center"></td>
                    </>
                  ) : activeReport === 'COMPANY_SALES' ? (
                    <>
                      <td className="p-3 border-r border-black uppercase">
                        <p className="font-black text-[11px]">{item.name || 'Unknown'}</p>
                      </td>
                      <td className="p-3 border-r border-black text-right font-black italic text-[13px] text-slate-700">
                        ৳{parseAmount(item.sales || 0).toLocaleString()}
                      </td>
                      <td className="p-3 border-r border-black text-right font-black italic text-[13px] text-rose-600">
                        ৳{parseAmount(item.commission || 0).toLocaleString()}
                      </td>
                      <td className="p-3 border-r border-black text-right font-black italic text-sm text-indigo-700 bg-indigo-50">
                        ৳{parseAmount(item.myEarnings || 0).toLocaleString()}
                      </td>
                      <td className="p-3 border-r border-black text-right font-black italic text-[13px] text-emerald-600">
                        ৳{parseAmount(item.collection || 0).toLocaleString()}
                      </td>
                      <td className="p-3 text-center">
                        <div className="flex flex-col items-center">
                          <div className="w-full bg-slate-100 h-1 rounded-full overflow-hidden mb-1 border border-slate-200">
                            <div className="bg-indigo-600 h-full" style={{ width: `${Math.min(100, Math.max(0, Number(item.percentage) || 0))}%` }}></div>
                          </div>
                          <span className="font-black text-indigo-600 text-[8px]">{(Number(item.percentage) || 0).toFixed(1)}%</span>
                        </div>
                      </td>
                    </>
                  ) : activeReport === 'TOP_CUSTOMERS' ? (
                    <>
                      <td className="p-3 border-r border-black text-center font-black text-2xl italic text-slate-400 opacity-60">#{idx + 1}</td>
                      <td className="p-3 border-r border-black font-black text-slate-800 uppercase leading-tight">
                        {item.name}
                      </td>
                      <td className="p-3 border-r border-black font-bold text-xs text-slate-500">
                        {item.phone}<br/>{item.address}
                      </td>
                      <td className="p-3 border-r border-black text-right font-black italic text-lg text-emerald-600 bg-emerald-50/50">
                        ৳{parseAmount(item.total_sales).toLocaleString()}
                      </td>
                    </>
                  ) : activeReport === 'PRODUCT_SALES_REPORT' ? (
                    <>
                      <td className="p-3 border-r border-black uppercase text-[11px]">
                        <p className="font-black leading-tight">{item.name}</p>
                        <p className="text-[8px] opacity-50 uppercase mt-1">Code: {String(item.id || '').slice(0,8)}</p>
                      </td>
                      <td className="p-3 border-r border-black text-center text-[10px] bg-slate-50">
                        <div className="flex justify-center gap-1 font-black">
                          <span className="text-cyan-600">{item.pos_week || 0}</span>
                          <span className="text-slate-300">/</span>
                          <span className="text-indigo-600">{item.book_week || 0}</span>
                          <span className="text-slate-300">/</span>
                          <span className="text-rose-600">{item.repl_week || 0}</span>
                        </div>
                        <div className="text-[7px] opacity-40 uppercase font-bold mt-1">L7 Days</div>
                      </td>
                      <td className="p-3 border-r border-black text-center text-[10px]">
                        <div className="flex justify-center gap-1 font-bold">
                          <span className="text-cyan-700">{item.pos_total || 0}</span>
                          <span className="text-slate-200">/</span>
                          <span className="text-indigo-700">{item.book_total || 0}</span>
                          <span className="text-slate-200">/</span>
                          <span className="text-rose-700">{item.repl_total || 0}</span>
                        </div>
                        <div className="text-[7px] opacity-30 uppercase font-bold mt-1">All History</div>
                      </td>
                      <td className={`p-3 border-r border-black text-center font-black text-lg italic bg-indigo-50 text-indigo-700`}>
                        {item.total_gross || 0}
                      </td>
                      <td className="p-3 text-right font-black italic text-sm">
                        ৳{parseAmount(item.total_value).toLocaleString()}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="p-3 border-r border-black">
                        <p className="uppercase font-black">{item.name}</p>
                        <p className="text-[9px] italic opacity-60">📍 {item.address}</p>
                      </td>
                      <td className={`p-3 text-right font-black italic text-base ${(item.balance || 0) > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                        ৳{Math.abs(item.balance || 0).toLocaleString()}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-16 border-t-4 border-black pt-8 flex justify-between items-end">
            <div className="text-[10px] font-black uppercase italic space-y-2">
              <p className="text-cyan-600 font-black">* IFZA ELECTRONICS GROUP (OFFICIAL REPORT)</p>
              <p>* GENERATED BY: {userName}</p>
              <p>* BRANCH/NODE: {company}</p>
              <p>* TIMESTAMP: {new Date().toLocaleString('bn-BD')}</p>
            </div>
            <div className="w-96 space-y-3 text-right">
              <div className="flex justify-between text-[11px] font-black border-b-2 border-black/10 pb-2 uppercase italic text-slate-400">
                <span>Item Records:</span>
                <span>{filteredData.length}</span>
              </div>
              {activeReport === 'BOOKING_LOG' && (
                <>
                  <div className="flex justify-between text-sm font-black text-indigo-600 italic border-b border-indigo-100 pb-1">
                    <span>মোট বুকিং বিল (Total Bill):</span>
                    <span>৳{(summary.totalBookingBill || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-sm font-black text-emerald-600 italic border-b border-emerald-100 pb-1">
                    <span>মোট জমা (Total Advance):</span>
                    <span>৳{(summary.totalBookingAdvance || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-sm font-black text-rose-600 italic border-b-2 border-rose-100 pb-2">
                    <span>বাকি মালের সংখ্যা (Requirement):</span>
                    <span>{(summary.totalRemQty || 0)} Pcs</span>
                  </div>
                </>
              )}
              {activeReport === 'PRODUCT_SALES_REPORT' ? (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-black text-cyan-600 italic border-b border-black/5 pb-1">
                    <span>মোট নগদ (POS Total):</span>
                    <span>{(summary.totalPosSold || 0).toLocaleString()} Pcs</span>
                  </div>
                  <div className="flex justify-between text-[11px] font-black text-indigo-600 italic border-b border-black/5 pb-1">
                    <span>মোট বুকিং (Booking Total):</span>
                    <span>{(summary.totalBookingSold || 0).toLocaleString()} Pcs</span>
                  </div>
                  <div className="flex justify-between text-[11px] font-black text-rose-600 italic border-b border-black/5 pb-1">
                    <span>মোট রিপ্লেস (Replace Total):</span>
                    <span>{(summary.totalRepl || 0).toLocaleString()} Pcs</span>
                  </div>
                  <div className="flex justify-between text-[11px] font-black text-slate-800 italic border-b border-black/5 pb-1 mt-2">
                    <span>সর্বমোট (সেল + রিপ্লেস):</span>
                    <span>{(summary.totalGross || 0).toLocaleString()} Pcs</span>
                  </div>
                  <div className="flex justify-between text-[22px] font-black text-black tracking-tighter leading-none pt-2">
                    <span className="uppercase italic">TOTAL NET SALES:</span>
                    <span>৳{(summary.totalRemVal || 0).toLocaleString()}</span>
                  </div>
                </div>
              ) : activeReport === 'COMPANY_SALES' ? (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-black text-slate-500 italic border-b border-black/5 pb-1">
                    <span>সার্বিক সেল (Across All):</span>
                    <span>৳{(summary.totalRemVal || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-[11px] font-black text-rose-600 italic border-b border-rose-50 pb-1">
                    <span>মোট দোকানি কমিশন (Expense):</span>
                    <span>৳{(summary.totalComm || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-[11px] font-black text-indigo-600 italic border-b border-indigo-50 pb-1">
                    <span>মোট আপনার কমিশন (My Earnings):</span>
                    <span>৳{(summary.totalMyEarn || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-[11px] font-black text-emerald-600 italic border-b border-emerald-50 pb-1">
                    <span>মোট কালেকশন (Received):</span>
                    <span>৳{(summary.totalColl || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-[18px] font-black text-black tracking-tighter leading-none pt-2 mt-2 border-t-2 border-black">
                    <span className="uppercase italic">NET OUTSTANDING (মার্কেট বকেয়া):</span>
                    <span>৳{((summary.totalRemVal || 0) - (summary.totalColl || 0)).toLocaleString()}</span>
                  </div>
                </div>
              ) : (
                <div className="flex justify-between text-3xl font-black text-black tracking-tighter leading-none pt-2">
                  <span className="uppercase">{activeReport === 'BOOKING_LOG' ? 'NET REQUIREMENT:' : activeReport === 'TOP_CUSTOMERS' ? 'TOP 10 TOTAL:' : 'NET TOTAL SUM:'}</span>
                  <span>৳{(summary.totalRemVal || 0).toLocaleString()}</span>
                </div>
              )}
            </div>
          </div>

          <div className="mt-auto pt-20 text-center">
            <p className="text-[8px] font-black uppercase tracking-[0.5em] opacity-20">SYSTEM CORE v4.8.2 • POWERED BY IFZAERP.COM</p>
          </div>
        </div>
      </div>

      {/* 🧾 OLD MEMO REPRINT MODAL */}
      {showMemoModal && selectedMemo && (
        <div className="fixed inset-0 bg-black/98 backdrop-blur-3xl z-[5000] flex flex-col items-center p-4 overflow-y-auto no-print">
          <div className="w-full max-w-[148mm] flex justify-between items-center mb-8 sticky top-0 z-[5001] bg-slate-900/90 p-6 rounded-[2.5rem] border border-white/10">
            <button onClick={() => setShowMemoModal(false)} className="text-white font-black uppercase text-[10px] px-6 transition-colors hover:text-cyan-400">← ফিরে যান</button>
            <button disabled={isDownloading} onClick={downloadMemoPDF} className="bg-white text-slate-900 px-8 py-4 rounded-xl font-black text-[10px] uppercase shadow-xl active:scale-95">PDF ডাউনলোড ⎙</button>
          </div>

          <div ref={memoRef} className={`bg-white w-[148mm] min-h-fit ${(selectedMemo.items?.length || 0) > 30 ? 'p-6' : 'p-10'} flex flex-col font-sans text-black relative overflow-hidden`}>
            <p className="text-center font-bold text-[11px] mb-1 italic leading-tight text-black">বিসমিল্লাহির রাহমানির রাহিম</p>

            <div className={`text-center border-b border-black ${(selectedMemo.items?.length || 0) > 30 ? 'pb-2 mb-2' : 'pb-4 mb-4'}`}>
              <h1 className={`${(selectedMemo.items?.length || 0) > 30 ? 'text-[22px]' : 'text-[26px]'} font-black uppercase italic tracking-tighter leading-none mb-1 text-cyan-600`}>IFZA ELECTRONICS</h1>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] mb-1 text-black">{selectedMemo.company} DIVISION</p>
            </div>

            <div className={`flex justify-between items-start ${(selectedMemo.items?.length || 0) > 30 ? 'mb-2' : 'mb-6'}`}>
              <div className="space-y-1 flex-1">
                <p className={`${(selectedMemo.items?.length || 0) > 30 ? 'text-[15px]' : 'text-[18px]'} font-black uppercase italic leading-tight text-cyan-600`}>{selectedMemo.customers?.name}</p>
                <p className="text-[10px] font-bold text-black">📍 ঠিকানা: {selectedMemo.customers?.address}</p>
                <p className="text-[11px] text-cyan-600 font-black mt-2 uppercase italic leading-none">
                  মেমো নাম্বার: {getMemoNo(selectedMemo.id, selectedMemo.created_at, selectedMemo.meta)}
                </p>
              </div>

              <div className="text-right space-y-0.5 w-44">
                <p className="text-[9px] font-black uppercase text-black mb-1">তারিখ: {new Date(selectedMemo.created_at).toLocaleDateString('bn-BD')}</p>
                <p className="flex justify-between font-black text-[11px] text-slate-500"><span>পূর্বের বাকি:</span> <span>৳{parseAmount(selectedMemo.meta?.previous_due).toLocaleString()}</span></p>
                <p className="flex justify-between font-black text-[13px] border-t border-black pt-0.5 text-black"><span>মেমো বিল:</span> <span className="text-cyan-700">৳{parseAmount(selectedMemo.amount).toLocaleString()}</span></p>
                <p className="flex justify-between font-black text-[15px] border-t-2 border-black pt-1 text-black bg-slate-50 px-1 mt-1"><span>মোট বাকি:</span> <span className="text-red-600">৳{(parseAmount(selectedMemo.meta?.final_balance) || (parseAmount(selectedMemo.amount) + parseAmount(selectedMemo.meta?.previous_due))).toLocaleString()}</span></p>
              </div>
            </div>

            <div className="flex-1 mt-2">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="text-[9px] font-black uppercase italic border-b-2 border-black text-left text-black">
                    <th className="py-1 w-8">Sl</th>
                    <th className="py-1">বিবরণ (Description)</th>
                    <th className="py-1 text-center w-16">দর</th>
                    <th className="py-1 text-center w-12">Qty</th>
                    <th className="py-1 text-right w-20">মোট</th>
                  </tr>
                </thead>
                <tbody className={`${(selectedMemo.items?.length || 0) > 40 ? "text-[7.5px]" : (selectedMemo.items?.length || 0) > 25 ? "text-[8.5px]" : "text-[10px]"} text-black`}>
                  {selectedMemo.items?.map((it: any, idx: number) => (
                    <tr key={idx} className={`font-bold italic border-b border-black/10 ${it.action === 'RETURN' ? 'text-red-600' : it.action === 'REPLACE' ? 'text-cyan-600' : 'text-black'}`}>
                      <td className={`${(selectedMemo.items?.length || 0) > 30 ? 'py-0.5' : 'py-1.5'}`}>{idx + 1}</td>
                      <td className={`${(selectedMemo.items?.length || 0) > 30 ? 'py-0.5' : 'py-1.5'} uppercase`}>
                        <span>{it.name}</span>
                        {it.mrp && <span className="ml-2 text-[7px] font-black opacity-40">MRP: ৳{it.mrp}</span>}
                        {it.action && it.action !== 'SALE' && <span className="ml-2 text-[7px] border border-black px-1 rounded uppercase">[{it.action}]</span>}
                      </td>
                      <td className={`${(selectedMemo.items?.length || 0) > 30 ? 'py-0.5' : 'py-1.5'} text-center`}>৳{it.price || 0}</td>
                      <td className={`${(selectedMemo.items?.length || 0) > 30 ? 'py-0.5' : 'py-1.5'} text-center`}>{it.qty}</td>
                      <td className={`${(selectedMemo.items?.length || 0) > 30 ? 'py-0.5' : 'py-1.5'} text-right`}>৳{parseAmount(it.total).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className={`${(selectedMemo.items?.length || 0) > 30 ? 'mt-4' : 'mt-8'} border-t-2 border-black pt-2 flex justify-between items-end`}>
              <div className="text-[8px] font-black uppercase italic space-y-0.5">
                <p className="text-cyan-600 font-extrabold">* IFZA ELECTRONICS GR.</p>
                <p>মেমো তৈরী: {selectedMemo.submitted_by}</p>
                <p>প্রিন্ট সময়: {new Date().toLocaleString('bn-BD')}</p>
              </div>
              <div className="text-right">
                <p className={`${(selectedMemo.items?.length || 0) > 30 ? 'text-[12px]' : 'text-[15px]'} font-black italic tracking-tighter text-black`}>TOTAL: ৳{parseAmount(selectedMemo.amount).toLocaleString()}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Reports;
