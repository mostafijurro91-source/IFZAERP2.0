-- =====================================================================
-- IFZA ERP — ভাগ ২: পুরনো খোলা পাসওয়ার্ড মুছে ফেলা
-- শুধু তখনই চালাবেন, যখন নতুন সাইটে কয়েক দিন সবাই ঠিকমতো লগইন করতে পারছে।
-- এরপর পাসওয়ার্ড শুধু সংকেত আকারে থাকবে; কেউ (আপনিও) আর খোলা পাসওয়ার্ড দেখতে পারবেন না।
-- কেউ পাসওয়ার্ড ভুলে গেলে "টিম" পাতা থেকে নতুন পাসওয়ার্ড দিন।
-- =====================================================================
SET search_path = public, extensions;
-- আগে নিশ্চিত হই প্রতিটা পাসওয়ার্ডের সংকেত-কপি আছে
INSERT INTO ifza_secrets (kind, ref_id, hash)
SELECT 'user', id::text, crypt(trim(password), gen_salt('bf')) FROM users WHERE COALESCE(trim(password), '') <> ''
ON CONFLICT (kind, ref_id) DO NOTHING;
INSERT INTO ifza_secrets (kind, ref_id, hash)
SELECT 'customer', id::text, crypt(trim(portal_password), gen_salt('bf')) FROM customers WHERE COALESCE(trim(portal_password), '') <> ''
ON CONFLICT (kind, ref_id) DO NOTHING;

UPDATE ifza_settings SET v = '1' WHERE k = 'blank_plain_passwords';
UPDATE users SET password = '' WHERE COALESCE(password, '') <> '';
UPDATE customers SET portal_password = '' WHERE COALESCE(portal_password, '') <> '';

SELECT 'ভাগ ২ সম্পন্ন — খোলা পাসওয়ার্ড আর নেই ✅' AS result;
