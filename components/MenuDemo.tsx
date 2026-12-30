import React, { useState } from 'react';
import Sidebar from './Sidebar';
import { tabTitle } from '../lib/menu';
// শুধু দেখানোর জন্য (preview শাখা) — লাইভে যায় না
const MenuDemo: React.FC = () => {
  const role = (new URLSearchParams(location.search).get('role') || 'ADMIN') as any;
  const [tab, setTab] = useState(role === 'CUSTOMER' ? 'portal_dashboard' : 'dashboard');
  const [open, setOpen] = useState(false);
  const [co, setCo] = useState<any>('Transtec');
  const user: any = { id: 'demo', name: 'Demo', role, company: 'Transtec' };
  const companies: any = [{ id: 1, name: 'Transtec' }, { id: 2, name: 'SQ Light' }, { id: 3, name: 'SQ Cables' }];
  return (
    <div className="flex h-screen bg-[#f1f5f9] overflow-hidden">
      <Sidebar activeTab={tab} setActiveTab={setTab} onLogout={() => {}} user={user} companies={companies} selectedCompany={co} onCompanyChange={setCo} isOpen={open} onClose={() => setOpen(false)} />
      <main className="flex-1 flex flex-col md:ml-[320px] overflow-hidden relative">
        <header className="h-20 bg-white border-b border-slate-200 flex items-center px-6 gap-4">
          <button onClick={() => setOpen(true)} className="md:hidden p-2.5 bg-slate-900 text-white rounded-xl">☰</button>
          <div><h1 className="text-[15px] font-bold text-slate-900" style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>{tabTitle(tab, role)}</h1>
          <p className="text-[8px] font-black text-cyan-600 uppercase mt-1.5 italic">• Node: {co}</p></div>
        </header>
        <div className="flex-1 overflow-y-auto p-4 pb-28"><div className="bg-white rounded-2xl p-6 text-slate-400 text-sm">পাতার জায়গা ({tab})</div></div>
      </main>
    </div>
  );
};
export default MenuDemo;
