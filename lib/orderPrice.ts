// 🧾 অর্ডারের প্রতিটা পণ্যের শুরুর দর — সেলস মেমোর (Sales.tsx lineDefaults) একই নিয়মে:
// SQ Cables: MRP থেকে দোকানের আগের মেমোর % (না থাকলে মাসের অফার %) বাদ
// SQ Light: TP থেকে মাসের অফার % বাদ, অফার না থাকলে ETP
// Transtec: ETP (অথবা বাছাই করলে TP)

export type RateMode = 'TP' | 'ETP';

export const isCableCo = (co: string) => /cable/i.test(co || '');
export const isTranstecCo = (co: string) => /trans/i.test(co || '');

export const defaultOrderPrice = (p: any, company: string, opts: { offer?: any; shopCablePct?: number | null; rateMode?: RateMode }) => {
  const isCable = isCableCo(company);
  const isTranstec = isTranstecCo(company);
  const offer = opts.offer;
  const base = isCable ? (Number(p.mrp) || Number(p.tp) || 0) : (Number(p.tp) || 0);
  let pct = 0;
  if (isTranstec && opts.rateMode === 'TP') pct = 0;
  else if (isCable) pct = opts.shopCablePct ?? (offer ? Number(offer.pct) || 0 : 0);
  else if (offer && Number(offer.pct) > 0) pct = Number(offer.pct);
  else if (Number(p.etp) > 0 && Number(p.tp) > 0) pct = Math.round(((Number(p.tp) - Number(p.etp)) / Number(p.tp)) * 10000) / 100;
  return Math.round(base * (1 - pct / 100) * 100) / 100;
};

export const tk = (n: number) => '৳' + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
