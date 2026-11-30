-- =====================================================================
-- IFZA ERP — ফেরত যাওয়া (Undo)
-- নতুন সংস্করণে বড় সমস্যা হলে: (১) Vercel-এ আগের সাইটে ফেরত যান (Instant Rollback),
-- (২) এই ফাইল Supabase → SQL Editor-এ চালান।
-- এটা নতুন নিয়ম (trigger/function) সরিয়ে পুরনো নিয়মে ফেরায়। কোনো হিসাব (মেমো, জমা, কাস্টমার) মোছে না।
-- নতুন টেবিলগুলো (stock_movements, ifza_offers ইত্যাদি) থেকে যায়, পুরনো সাইট এগুলো ছোঁয় না।
-- ভাগ ২ চালানোর পরে Undo করলে পুরনো সাইটে লগইন হবে না — ভাগ ২ শুধু সব ঠিক থাকলে চালাবেন।
-- =====================================================================
DROP TRIGGER IF EXISTS trg_ifza_tx_bi ON transactions;
DROP TRIGGER IF EXISTS trg_ifza_tx_ai ON transactions;
DROP TRIGGER IF EXISTS trg_ifza_ledger_ai ON company_ledger;
DROP TRIGGER IF EXISTS trg_ifza_product_ins ON products;
DROP TRIGGER IF EXISTS trg_ifza_user_pw ON users;
DROP TRIGGER IF EXISTS trg_ifza_customer_pw ON customers;

-- পুরনো increment_stock (খাতা ছাড়া, আগের মতো)
CREATE OR REPLACE FUNCTION increment_stock(row_id uuid, amt integer)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE products SET stock = stock + amt WHERE id = row_id;
END $$;
GRANT EXECUTE ON FUNCTION increment_stock(uuid, integer) TO anon, authenticated;


SELECT 'Undo সম্পন্ন — পুরনো নিয়মে ফেরত ✅' AS result;
