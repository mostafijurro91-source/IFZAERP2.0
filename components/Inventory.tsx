
import React, { useState, useEffect, useMemo } from 'react';
import { Product, Company, UserRole, formatCurrency } from '../types';
import { supabase, mapToDbCompany } from '../lib/supabase';
import { parseAmount } from '../lib/utils';
import ReorderList from './ReorderList';

interface InventoryProps {
  company: Company;
  role: UserRole;
}

const Inventory: React.FC<InventoryProps> = ({ company, role }) => {
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showEditModal, setShowEditModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // New Product State
  const [newProd, setNewProd] = useState({ name: '', db_price: '', etp: '', tp: '', mrp: '', stock: '0' });

  const dbCo = mapToDbCompany(company);
  const isAdmin = role === 'ADMIN';
  // 📜 দামের ইতিহাস: দাম বদলালে নতুন সারি জমা হয় (পুরনো মেমোর হিসাব বদলায় না, মেমোতে বিক্রির দিনের দাম সেভ থাকে)
  const [priceHist, setPriceHist] = useState<{ name: string; rows: any[] } | null>(null);
  const openPriceHistory = async (p: any) => {
    const { data, error } = await supabase.from('ifza_price_history').select('mrp, tp, etp, db_price, valid_from, source, estimated, changed_by')
      .eq('product_id', p.id).order('valid_from', { ascending: false }).limit(50);
    if (error) return alert('ইতিহাস আনা যায়নি: ' + error.message);
    setPriceHist({ name: p.name, rows: data || [] });
  };

  useEffect(() => { 
    fetchProducts();
    const channel = supabase
      .channel('inventory-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => fetchProducts())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => fetchProducts())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'replacements' }, () => fetchProducts())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'company_ledger' }, () => fetchProducts())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [company]);

  const fetchProducts = async () => {
    try {
      setLoading(true);
      const { data: prodData } = await supabase.from('products').select('*').eq('company', dbCo).order('name');
      const productsList = prodData || [];

      const { data: ledgerData } = await supabase.from('company_ledger').select('items_json').eq('company', dbCo).eq('type', 'PURCHASE');
      const { data: txData } = await supabase.from('transactions').select('items, payment_type').eq('company', dbCo);
      const { data: replData } = await supabase.from('replacements').select('product_id, product_name, qty').eq('company', dbCo);

      const statsMap: Record<string, { purchased: number, sold: number, replaced: number, returned: number }> = {};

      const getStatKey = (pId: string, pName: string) => {
        const match = productsList.find(p => p.id === pId || p.name.toLowerCase().trim() === pName?.toLowerCase().trim());
        return match ? match.id : null;
      };

      ledgerData?.forEach(ledger => {
        ledger.items_json?.forEach((it: any) => {
          const key = getStatKey(it.id, it.name);
            if (key) {
            if (!statsMap[key]) statsMap[key] = { purchased: 0, sold: 0, replaced: 0, returned: 0 };
            statsMap[key].purchased += parseAmount(it.qty || 0);
          }
        });
      });

      txData?.forEach(tx => {
        tx.items?.forEach((it: any) => {
          const key = getStatKey(it.id, it.name);
            if (key) {
            if (!statsMap[key]) statsMap[key] = { purchased: 0, sold: 0, replaced: 0, returned: 0 };
            if (it.action === 'SALE' || !it.action) statsMap[key].sold += parseAmount(it.qty || 0);
            if (it.action === 'RETURN') statsMap[key].returned += parseAmount(it.qty || 0);
          }
        });
      });

      replData?.forEach(rp => {
        const key = getStatKey(rp.product_id, rp.product_name);
        if (key) {
          if (!statsMap[key]) statsMap[key] = { purchased: 0, sold: 0, replaced: 0, returned: 0 };
          statsMap[key].replaced += parseAmount(rp.qty || 0);
        }
      });

      const enrichedProducts = productsList.map(p => {
        const s = statsMap[p.id] || { purchased: 0, sold: 0, replaced: 0, returned: 0 };
        const calculatedStock = (s.purchased + s.returned) - (s.sold + s.replaced);
        return {
          ...p,
          purchased: s.purchased,
          sold: s.sold,
          replaced: s.replaced,
          returned: s.returned,
          calcStock: calculatedStock
        };
      });

      setProducts(enrichedProducts);
    } finally { setLoading(false); }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || !newProd.name) return;
    setIsSaving(true);
    try {
        const { error } = await supabase.from('products').insert([{
        name: newProd.name.trim(),
        db_price: parseAmount(newProd.db_price) || 0,
        etp: parseAmount(newProd.etp) || 0,
        tp: parseAmount(newProd.tp) || 0,
        mrp: parseAmount(newProd.mrp) || 0,
        stock: parseAmount(newProd.stock) || 0,
        company: dbCo
      }]);
      if (error) throw error;
      alert("নতুন প্রোডাক্ট সফলভাবে যোগ করা হয়েছে! ✅");
      setShowAddModal(false);
      setNewProd({ name: '', db_price: '', etp: '', tp: '', mrp: '', stock: '0' });
      fetchProducts();
    } catch (err: any) { alert("ত্রুটি: " + err.message); } finally { setIsSaving(false); }
  };

  // স্টক কখনো সরাসরি বসানো হয় না — শুধু পার্থক্য (+/−) যোগ হয়, কারণসহ, স্টকের খাতায় লেখা থাকে
  const whoAmI = () => { try { return JSON.parse(localStorage.getItem('ifza_user') || '{}').name || null; } catch { return null; } };
  const adjustStock = async (id: string, delta: number, reason?: string | null) => {
    if (!delta) return true;
    const why = reason ?? prompt(`স্টক ${delta > 0 ? '+' : ''}${delta} করছেন। কারণ লিখুন (যেমন: ভাঙা, গণনায় কম/বেশি):`);
    if (!why || !why.trim()) { alert('কারণ না লিখলে স্টক বদলানো যাবে না।'); return false; }
    const { error } = await supabase.rpc('ifza_adjust_stock', { p_product: id, p_delta: delta, p_reason: why.trim(), p_by: whoAmI() });
    if (error) { alert(error.message); return false; }
    return true;
  };
  const handleQuickAdjust = async (id: string, amt: number) => {
    if (await adjustStock(id, amt)) fetchProducts();
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct || isSaving) return;
    setIsSaving(true);
    try {
        const { error } = await supabase.from('products').update({
        name: editingProduct.name,
        db_price: parseAmount(editingProduct.db_price) || 0,
        etp: parseAmount(editingProduct.etp) || 0,
        tp: parseAmount(editingProduct.tp),
        mrp: parseAmount(editingProduct.mrp)
      }).eq('id', editingProduct.id);
      if (error) throw error;
      // এডিটের পাতা খোলার সময় যে স্টক ছিল তার সাথে পার্থক্যটুকুই যোগ হবে — এর মধ্যে হওয়া বিক্রি হারাবে না
      const opened = products.find(p => p.id === editingProduct.id);
      const delta = Math.round(parseAmount(editingProduct.stock) - parseAmount(opened?.stock));
      if (delta !== 0 && !(await adjustStock(editingProduct.id, delta))) return;
      setShowEditModal(false);
      fetchProducts();
    } finally { setIsSaving(false); }
  };

  const filtered = useMemo(() => products.filter(p => p.name.toLowerCase().includes(search.toLowerCase())), [products, search]);
  
  // 4 Types of Valuation
  const totalStockValDB = useMemo(() => products.reduce((acc, p) => acc + ((p.stock || 0) * (parseAmount(p.db_price) || parseAmount(p.tp) || 0)), 0), [products]);
  const totalStockValETP = useMemo(() => products.reduce((acc, p) => acc + ((p.stock || 0) * (parseAmount(p.etp) || parseAmount(p.tp) || 0)), 0), [products]);
  const totalStockValTP = useMemo(() => products.reduce((acc, p) => acc + ((p.stock || 0) * (parseAmount(p.tp) || 0)), 0), [products]);
  const totalStockValMRP = useMemo(() => products.reduce((acc, p) => acc + ((p.stock || 0) * (parseAmount(p.mrp) || 0)), 0), [products]);

  // Expected Profit Valuation
  const expectedProfitTP = useMemo(() => totalStockValTP - totalStockValDB, [totalStockValTP, totalStockValDB]);
  const expectedProfitMRP = useMemo(() => totalStockValMRP - totalStockValDB, [totalStockValMRP, totalStockValDB]);

  return (
    <div className="space-y-8 pb-40 text-slate-900 animate-reveal">
      {role === 'ADMIN' && <ReorderList company={String(company)} />}

      {/* 📊 4 Tiers Valuation & Profit Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-gradient-to-br from-indigo-900 to-slate-900 text-white p-4 rounded-3xl shadow-lg border border-indigo-500/20">
          <p className="text-[8px] font-black uppercase tracking-widest text-indigo-300 italic">DB Price Valuation (কেনা মূল্য)</p>
          <h4 className="text-base md:text-lg font-black italic mt-1 text-white">{formatCurrency(totalStockValDB)}</h4>
        </div>
        <div className="bg-white p-4 rounded-3xl shadow-sm border border-slate-100">
          <p className="text-[8px] font-black uppercase tracking-widest text-slate-400 italic">ETP Price Valuation</p>
          <h4 className="text-base md:text-lg font-black italic mt-1 text-cyan-600">{formatCurrency(totalStockValETP)}</h4>
        </div>
        <div className="bg-white p-4 rounded-3xl shadow-sm border border-slate-100">
          <p className="text-[8px] font-black uppercase tracking-widest text-slate-400 italic">TP Price Valuation</p>
          <h4 className="text-base md:text-lg font-black italic mt-1 text-indigo-600">{formatCurrency(totalStockValTP)}</h4>
        </div>
        <div className="bg-white p-4 rounded-3xl shadow-sm border border-slate-100">
          <p className="text-[8px] font-black uppercase tracking-widest text-slate-400 italic">MRP Price Valuation</p>
          <h4 className="text-base md:text-lg font-black italic mt-1 text-purple-600">{formatCurrency(totalStockValMRP)}</h4>
        </div>
        <div className="bg-emerald-50/70 p-4 rounded-3xl shadow-sm border border-emerald-200/50">
          <p className="text-[8px] font-black uppercase tracking-widest text-emerald-600 italic">সম্ভাব্য লাভ (TP - DB)</p>
          <h4 className="text-base md:text-lg font-black italic mt-1 text-emerald-700">+{formatCurrency(expectedProfitTP)}</h4>
        </div>
        <div className="bg-purple-50/70 p-4 rounded-3xl shadow-sm border border-purple-200/50">
          <p className="text-[8px] font-black uppercase tracking-widest text-purple-600 italic">সম্ভাব্য লাভ (MRP - DB)</p>
          <h4 className="text-base md:text-lg font-black italic mt-1 text-purple-700">+{formatCurrency(expectedProfitMRP)}</h4>
        </div>
      </div>

      <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-xl overflow-hidden animate-reveal">
        {/* -- Unified Header Content Start -- */}
        <div className="p-4 md:p-5 bg-slate-50 border-b flex flex-col md:flex-row gap-4 justify-between items-center relative z-10 transition-all">
          <div className="flex-1 w-full flex flex-col sm:flex-row gap-4">
            <div className="flex-1 flex gap-2 items-center bg-white px-4 rounded-xl shadow-sm border w-full h-[3rem]">
              <span className="text-slate-400 text-xs">🔍</span>
              <input type="text" placeholder="মডেল সার্চ করুন..." className="flex-1 p-1 bg-transparent border-none text-[11px] font-black uppercase outline-none" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          </div>

          <div className="flex gap-2 w-full md:w-auto h-[3rem]">
            {isAdmin && (
              <button onClick={() => setShowAddModal(true)} className="flex-1 md:flex-none bg-blue-600 text-white px-5 rounded-xl font-black text-[9px] uppercase shadow-md active:scale-95 transition-all hover:bg-blue-700 whitespace-nowrap">+ অ্যাড মডেল</button>
            )}
            <button onClick={fetchProducts} className="bg-slate-900 text-white px-5 rounded-xl font-black text-[9px] uppercase shadow-md active:scale-95 transition-all hover:bg-slate-800">🔄 রিফ্রেশ</button>
          </div>
        </div>
        {/* -- Unified Header Content End -- */}

        <div className="overflow-x-auto custom-scroll max-h-[65vh]">
          <table className="w-full text-left min-w-[1100px]">
            <thead className="bg-slate-900 text-white/50 text-[8px] font-black uppercase tracking-widest italic border-b border-white/5 sticky top-0 z-[100]">
              <tr>
                <th className="px-2 py-2.5 text-center">#</th>
                <th className="px-2 py-2.5">Product Model</th>
                <th className="px-2 py-2.5 text-center">DB Rate</th>
                <th className="px-2 py-2.5 text-center">ETP Rate</th>
                <th className="px-2 py-2.5 text-center">TP Rate</th>
                <th className="px-2 py-2.5 text-center">Purchased</th>
                <th className="px-2 py-2.5 text-center text-rose-400">Sold</th>
                <th className="px-2 py-2.5 text-center text-cyan-400">Repl.</th>
                <th className="px-2 py-2.5 text-center text-emerald-400">Retr.</th>
                <th className="px-2 py-2.5 text-center text-blue-400">Net</th>
                <th className="px-2 py-2.5 text-center bg-white/5 text-emerald-400">Stock</th>
                <th className="px-2 py-2.5 text-center text-indigo-400">Value (DB)</th>
                <th className="px-2 py-2.5 text-right">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50 text-[11px] font-bold italic">
              {loading ? (
                <tr><td colSpan={13} className="py-20 text-center animate-pulse text-slate-300 font-black uppercase italic tracking-[0.4em]">Syncing...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={13} className="py-20 text-center text-slate-300 font-black uppercase">No Data</td></tr>
              ) : filtered.map((p, idx) => (
                <tr key={p.id} className="hover:bg-blue-50/30 transition-all group animate-reveal">
                  <td className="px-2 py-1.5 text-center text-slate-400 text-[10px]">{idx + 1}</td>
                  <td className="px-2 py-1.5">
                    <p className="font-black uppercase italic text-slate-800 leading-none text-[11px]">{p.name}</p>
                    <p className="text-[7px] text-slate-400 uppercase mt-0.5 tracking-tight">MRP: ৳{p.mrp}</p>
                  </td>
                  <td className="px-2 py-1.5 text-center text-indigo-950 font-black bg-indigo-50/50 rounded-lg">৳{p.db_price || p.tp || 0}</td>
                  <td className="px-2 py-1.5 text-center text-cyan-700 font-bold">৳{p.etp || 0}</td>
                  <td className="px-2 py-1.5 text-center text-slate-800 font-black">৳{p.tp}</td>
                  <td className="px-2 py-1.5 text-center text-slate-500">{p.purchased}</td>
                  <td className="px-2 py-1.5 text-center text-rose-500">{p.sold}</td>
                  <td className="px-2 py-1.5 text-center text-cyan-600">{p.replaced}</td>
                  <td className="px-2 py-1.5 text-center text-emerald-500">+{p.returned}</td>
                  <td className="px-2 py-1.5 text-center text-blue-600 font-black">{p.calcStock}</td>
                  <td className="px-2 py-1.5 text-center bg-emerald-50/20">
                    <div className="flex items-center justify-center gap-1.5">
                      <button onClick={() => handleQuickAdjust(p.id, -1)} className="w-5 h-5 bg-white border border-rose-100 text-rose-500 rounded flex items-center justify-center hover:bg-rose-500 hover:text-white transition-all shadow-sm text-[10px] font-black">-</button>
                      <span className={`min-w-[18px] text-[12px] font-black italic ${p.stock < 10 ? 'text-rose-600' : 'text-slate-900'}`}>{p.stock}</span>
                      <button onClick={() => handleQuickAdjust(p.id, 1)} className="w-5 h-5 bg-white border border-emerald-100 text-emerald-500 rounded flex items-center justify-center hover:bg-emerald-500 hover:text-white transition-all shadow-sm text-[10px] font-black">+</button>
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-center text-indigo-600 font-black">৳{((p.stock || 0) * (parseAmount(p.db_price) || parseAmount(p.tp) || 0)).toLocaleString()}</td>
                  <td className="px-2 py-1.5 text-right">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => { setEditingProduct(p); setShowEditModal(true); }} className="w-7 h-7 bg-white border text-indigo-600 rounded flex items-center justify-center text-[9px] hover:bg-indigo-600 hover:text-white shadow-sm transition-all">📝</button>
                      <button onClick={() => openPriceHistory(p)} title="দামের ইতিহাস" className="w-7 h-7 bg-white border text-amber-600 rounded flex items-center justify-center text-[9px] hover:bg-amber-500 hover:text-white shadow-sm transition-all">📜</button>
                      {isAdmin && (
                        <button onClick={async () => { if (confirm(`ডিলিট? ${p.name}`)) { await supabase.from('products').delete().eq('id', p.id); fetchProducts(); } }} className="w-7 h-7 bg-white border text-rose-500 rounded flex items-center justify-center text-[9px] hover:bg-rose-500 hover:text-white shadow-sm transition-all">🗑️</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ➕ ADD PRODUCT MODAL */}
      {showAddModal && (
        <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-xl z-[2000] flex items-center justify-center p-4 text-slate-900 animate-reveal">
          <div className="bg-white p-10 rounded-[3.5rem] w-full max-w-lg shadow-2xl">
            <div className="flex justify-between items-center mb-8 border-b pb-4">
              <h3 className="text-xl font-black uppercase italic tracking-tighter">নতুন মডেল এন্ট্রি</h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-300 text-3xl font-black hover:text-rose-500">×</button>
            </div>
            <form onSubmit={handleAddProduct} className="space-y-6">
              <div className="space-y-1.5">
                <label className="text-[9px] font-black uppercase text-slate-400 ml-4 italic">মডেল নাম</label>
                <input required className="w-full p-5 bg-slate-50 border-2 border-slate-100 rounded-2xl outline-none font-black uppercase italic text-sm focus:border-blue-500 transition-all" value={newProd.name} onChange={e => setNewProd({ ...newProd, name: e.target.value })} placeholder="যেমন: 2.0 RM" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black uppercase text-indigo-600 ml-4 italic">DB Rate (কেনা দাম)</label>
                  <input required type="number" className="w-full p-4 bg-indigo-50/30 border-2 border-indigo-100 rounded-2xl outline-none font-black italic text-lg text-indigo-950" value={newProd.db_price} onChange={e => setNewProd({ ...newProd, db_price: e.target.value })} placeholder="0" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black uppercase text-cyan-600 ml-4 italic">ETP Rate</label>
                  <input required type="number" className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl outline-none font-black italic text-lg" value={newProd.etp} onChange={e => setNewProd({ ...newProd, etp: e.target.value })} placeholder="0" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black uppercase text-slate-400 ml-4 italic">TP Rate</label>
                  <input required type="number" className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl outline-none font-black italic text-lg" value={newProd.tp} onChange={e => setNewProd({ ...newProd, tp: e.target.value })} placeholder="0" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black uppercase text-slate-400 ml-4 italic">MRP Rate</label>
                  <input required type="number" className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl outline-none font-black italic text-lg" value={newProd.mrp} onChange={e => setNewProd({ ...newProd, mrp: e.target.value })} placeholder="0" />
                </div>
              </div>
              <div className="p-8 bg-blue-600 rounded-[2.5rem] text-center shadow-xl">
                <label className="text-white/50 text-[9px] font-black uppercase block italic mb-3 tracking-[0.4em]">প্রাথমিক স্টক সংখ্যা</label>
                <input required type="number" className="w-full bg-transparent border-none outline-none text-white text-6xl font-black italic text-center tracking-tighter" value={newProd.stock} onChange={e => setNewProd({ ...newProd, stock: e.target.value })} />
              </div>
              <button disabled={isSaving} type="submit" className="w-full bg-slate-900 text-white py-7 rounded-[2rem] font-black uppercase text-xs tracking-[0.4em] shadow-xl active:scale-95 transition-all">
                {isSaving ? "SAVING..." : "মালটি ইনভেন্টরিতে যোগ করুন ➔"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 📝 EDIT MODAL */}
      {priceHist && (
        <div className="fixed inset-0 bg-black/50 z-[200] flex items-center justify-center p-4" onClick={() => setPriceHist(null)}>
          <div className="bg-white rounded-2xl p-5 w-full max-w-lg max-h-[80vh] overflow-y-auto text-slate-900" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-3">
              <p className="font-black">📜 দামের ইতিহাস: {priceHist.name}</p>
              <button onClick={() => setPriceHist(null)} className="text-2xl leading-none text-slate-400">×</button>
            </div>
            <p className="text-[11px] text-slate-500 mb-3">দাম বদলালে এখানে নতুন সারি জমা হয়। পুরনো মেমোতে বিক্রির দিনের দাম সেভ থাকে, তাই পুরনো মাসের লাভ-লস বদলায় না। "আনুমানিক" মানে পুরনো মেমো দেখে বের করা।</p>
            {priceHist.rows.length === 0 ? <p className="text-sm text-slate-500">কোনো ইতিহাস নেই</p> : (
              <table className="w-full text-xs border">
                <thead className="bg-slate-100"><tr><th className="p-2 text-left">কবে থেকে</th><th className="p-2 text-right">MRP</th><th className="p-2 text-right">TP</th><th className="p-2 text-right">ETP</th><th className="p-2 text-right">কেনা</th></tr></thead>
                <tbody>{priceHist.rows.map((r, i) => (
                  <tr key={i} className="border-t">
                    <td className="p-2">{new Date(r.valid_from).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' })}
                      <span className="block text-[10px] text-slate-400">{r.estimated ? 'আনুমানিক (মেমো থেকে)' : r.source === 'current' ? 'চালুর দিনের দাম' : `বদলেছেন: ${r.changed_by || '—'}`}</span></td>
                    <td className="p-2 text-right">{r.mrp ?? '—'}</td><td className="p-2 text-right">{r.tp ?? '—'}</td><td className="p-2 text-right">{r.etp ?? '—'}</td><td className="p-2 text-right">{r.db_price ?? '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </div>
      )}
      {showEditModal && editingProduct && (
        <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-xl z-[2000] flex items-center justify-center p-4 text-slate-900 animate-reveal">
          <div className="bg-white p-10 rounded-[3.5rem] w-full max-w-lg shadow-2xl">
            <div className="flex justify-between items-center mb-8 border-b pb-4">
              <h3 className="text-xl font-black uppercase italic tracking-tighter">মডেল ইনফরমেশন এডিট</h3>
              <button onClick={() => setShowEditModal(false)} className="text-slate-300 text-3xl font-black hover:text-rose-500">×</button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-6">
              <div className="space-y-1.5">
                <label className="text-[9px] font-black uppercase text-slate-400 ml-4 italic">মডেল নাম</label>
                <input required className="w-full p-5 bg-slate-50 border-2 border-slate-100 rounded-2xl outline-none font-black uppercase italic text-sm focus:border-indigo-500 transition-all" value={editingProduct.name} onChange={e => setEditingProduct({ ...editingProduct, name: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black uppercase text-indigo-600 ml-4 italic">DB Rate (কেনা দাম)</label>
                  <input type="number" className="w-full p-4 bg-indigo-50/30 border-2 border-indigo-100 rounded-2xl outline-none font-black italic text-lg text-indigo-950" value={editingProduct.db_price || ''} onChange={e => setEditingProduct({ ...editingProduct, db_price: Number(e.target.value) })} placeholder="0" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black uppercase text-cyan-600 ml-4 italic">ETP Rate</label>
                  <input type="number" className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl outline-none font-black italic text-lg" value={editingProduct.etp || ''} onChange={e => setEditingProduct({ ...editingProduct, etp: Number(e.target.value) })} placeholder="0" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black uppercase text-slate-400 ml-4 italic">TP Rate</label>
                  <input type="number" className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl outline-none font-black italic text-lg" value={editingProduct.tp} onChange={e => setEditingProduct({ ...editingProduct, tp: Number(e.target.value) })} />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[9px] font-black uppercase text-slate-400 ml-4 italic">MRP Rate</label>
                  <input type="number" className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl outline-none font-black italic text-lg" value={editingProduct.mrp} onChange={e => setEditingProduct({ ...editingProduct, mrp: Number(e.target.value) })} />
                </div>
              </div>
              <div className="p-8 bg-slate-900 rounded-[2.5rem] text-center shadow-2xl relative overflow-hidden group">
                <div className="absolute top-0 right-0 w-20 h-20 bg-blue-500/10 rounded-full blur-2xl group-hover:scale-150 transition-transform"></div>
                <label className="text-white/30 text-[9px] font-black uppercase block italic mb-3 tracking-[0.4em]">স্টক ব্যালেন্স (Final Adjustment)</label>
                <input type="number" className="w-full bg-transparent border-none outline-none text-white text-6xl font-black italic text-center tracking-tighter" value={editingProduct.stock} onChange={e => setEditingProduct({ ...editingProduct, stock: Number(e.target.value) })} />
              </div>
              <button disabled={isSaving} type="submit" className="w-full bg-indigo-600 text-white py-7 rounded-[2rem] font-black uppercase text-xs tracking-[0.4em] shadow-xl active:scale-95 transition-all">
                {isSaving ? "SYNCING..." : "কনফার্ম আপডেট করুন ➔"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Inventory;
