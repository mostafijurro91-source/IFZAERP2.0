-- =====================================================================
-- IFZA ERP — ডিসেম্বর ২০২৬ আপডেট (ভাগ ১ — নিরাপদ: কোনো ডেটা মোছা হয় না)
-- Supabase → SQL Editor → New query → পুরো ফাইল পেস্ট করে Run চাপুন।
-- একাধিকবার চালালেও সমস্যা নেই। কোনো টেবিল বা ডেটা মোছা হয় না।
--
-- যা যোগ হয়:
--   ১. স্টকের খাতা (stock_movements) — প্রতিটা মাল ঢোকা-বের হওয়ার রেকর্ড
--   ২. মেমো সেভ হলে স্টক ডেটাবেসের ভেতরেই একসাথে কমে (নেট গেলেও আধা-আধি হয় না)
--   ৩. যেকোনো জায়গা থেকে মেমো মুছলে স্টক, মেমোর নগদ জমা আর রিপ্লেস ফেরত যায়
--   ৪. মাল কেনা, স্টক সমন্বয়, রিপ্লেস ফেরত — সব খাতায় লেখা হয়
--   ৫. মাসের অফার % রাখার টেবিল
--   ৬. মেমোর প্রতিটা পণ্যের সাথে কেনা দর (DB) সেভ — আসল লাভের হিসাবের জন্য
--   ৭. পাসওয়ার্ডের সংকেত-কপি (পুরনো পাসওয়ার্ড এখনো থাকে — ভাগ ২-এ মোছা হবে)
--   ৮. রিপ্লেসের পুরো যাত্রার হিসাব (দোকান → হাতে → কোম্পানি → ফেরত), কিছুই মোছা হয় না
-- ফেরত যেতে চাইলে: IFZA-undo.sql
-- =====================================================================
SET search_path = public, extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ---------- helpers ----------
CREATE OR REPLACE FUNCTION ifza_uuid(t text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN t::uuid;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION ifza_int(v jsonb) RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN round((v #>> '{}')::numeric)::integer;
EXCEPTION WHEN others THEN RETURN 0;
END $$;

-- ---------- 1. stock ledger ----------
CREATE TABLE IF NOT EXISTS stock_movements (
  id          bigserial PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  product_id  uuid NOT NULL,
  company     text,
  qty         integer NOT NULL,            -- + ঢুকল, − বের হলো
  kind        text NOT NULL,               -- OPENING PURCHASE SALE RETURN REPLACE_OUT REPLACE_IN ADJUST COUNT MEMO_DELETE OTHER
  ref_type    text,
  ref_id      text,
  note        text,
  by_name     text
);
CREATE INDEX IF NOT EXISTS idx_sm_product ON stock_movements (product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sm_ref ON stock_movements (ref_type, ref_id);

ALTER TABLE replacements   ADD COLUMN IF NOT EXISTS memo_tx_id text;
ALTER TABLE company_ledger ADD COLUMN IF NOT EXISTS meta jsonb DEFAULT '{}'::jsonb;
ALTER TABLE transactions   ADD COLUMN IF NOT EXISTS meta jsonb DEFAULT '{}'::jsonb;

-- the one place stock changes: product row + ledger line, same DB transaction
CREATE OR REPLACE FUNCTION ifza_move(p_product uuid, p_qty integer, p_kind text, p_ref_type text, p_ref_id text, p_note text, p_by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_co text;
BEGIN
  IF p_product IS NULL OR COALESCE(p_qty, 0) = 0 THEN RETURN; END IF;
  UPDATE products SET stock = COALESCE(stock, 0) + p_qty WHERE id = p_product RETURNING company INTO v_co;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO stock_movements (product_id, company, qty, kind, ref_type, ref_id, note, by_name)
  VALUES (p_product, v_co, p_qty, p_kind, p_ref_type, p_ref_id, p_note, p_by);
END $$;

-- one opening line per product = stock at the moment this update runs
INSERT INTO stock_movements (product_id, company, qty, kind, note)
SELECT p.id, p.company, COALESCE(p.stock, 0)::integer, 'OPENING', 'আপডেটের সময়ের স্টক'
FROM products p
WHERE NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.product_id = p.id);

-- old helper kept for old screens, but now it also writes the ledger
DROP FUNCTION IF EXISTS increment_stock(uuid, integer);
CREATE OR REPLACE FUNCTION increment_stock(row_id uuid, amt integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ifza_move(row_id, amt, 'OTHER', NULL, NULL, 'পুরনো স্ক্রিন থেকে', NULL);
END $$;

-- new product typed with an opening stock
CREATE OR REPLACE FUNCTION ifza_product_after_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(NEW.stock, 0) <> 0 THEN
    INSERT INTO stock_movements (product_id, company, qty, kind, note) VALUES (NEW.id, NEW.company, NEW.stock::integer, 'OPENING', 'নতুন পণ্যের শুরুর স্টক');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ifza_product_ins ON products;
CREATE TRIGGER trg_ifza_product_ins AFTER INSERT ON products FOR EACH ROW EXECUTE FUNCTION ifza_product_after_insert();

-- ---------- 2. memo → stock (only memos from the new screen: meta.stock_v = 2) ----------
CREATE OR REPLACE FUNCTION ifza_tx_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE it jsonb; outa jsonb := '[]'::jsonb; v_cost numeric;
BEGIN
  IF NEW.payment_type = 'DUE' AND COALESCE(NEW.meta->>'stock_v', '') = '2' AND jsonb_typeof(NEW.items) = 'array' THEN
    FOR it IN SELECT value FROM jsonb_array_elements(NEW.items) LOOP
      IF ifza_uuid(it->>'id') IS NOT NULL AND NOT (it ? 'cost') THEN
        SELECT COALESCE(db_price, 0) INTO v_cost FROM products WHERE id = ifza_uuid(it->>'id');
        it := it || jsonb_build_object('cost', COALESCE(v_cost, 0));
      END IF;
      outa := outa || jsonb_build_array(it);
    END LOOP;
    NEW.items := outa;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ifza_tx_bi ON transactions;
CREATE TRIGGER trg_ifza_tx_bi BEFORE INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION ifza_tx_before_insert();

CREATE OR REPLACE FUNCTION ifza_tx_after_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE it jsonb; q integer; act text;
BEGIN
  IF NEW.payment_type = 'DUE' AND COALESCE(NEW.meta->>'stock_v', '') = '2' AND jsonb_typeof(NEW.items) = 'array' THEN
    FOR it IN SELECT value FROM jsonb_array_elements(NEW.items) LOOP
      q := ifza_int(it->'qty'); act := COALESCE(it->>'action', 'SALE');
      CONTINUE WHEN ifza_uuid(it->>'id') IS NULL OR q = 0;
      IF act = 'RETURN' THEN
        PERFORM ifza_move(ifza_uuid(it->>'id'), q, 'RETURN', 'memo', NEW.id::text, NULL, NEW.submitted_by);
      ELSIF act = 'REPLACE' THEN
        PERFORM ifza_move(ifza_uuid(it->>'id'), -q, 'REPLACE_OUT', 'memo', NEW.id::text, NULL, NEW.submitted_by);
      ELSE
        PERFORM ifza_move(ifza_uuid(it->>'id'), -q, 'SALE', 'memo', NEW.id::text, NULL, NEW.submitted_by);
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ifza_tx_ai ON transactions;
CREATE TRIGGER trg_ifza_tx_ai AFTER INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION ifza_tx_after_insert();

-- delete any transaction safely; a memo gives back its stock, its cash entry and its pending replacements
CREATE OR REPLACE FUNCTION ifza_delete_transaction(p_id uuid, p_by text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t record; m record; it jsonb; q integer; n integer := 0;
BEGIN
  SELECT * INTO t FROM transactions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  IF t.payment_type = 'DUE' THEN
    IF EXISTS (SELECT 1 FROM stock_movements WHERE ref_type = 'memo' AND ref_id = p_id::text) THEN
      FOR m IN SELECT product_id, SUM(qty) s FROM stock_movements WHERE ref_type = 'memo' AND ref_id = p_id::text GROUP BY product_id LOOP
        PERFORM ifza_move(m.product_id, -m.s::integer, 'MEMO_DELETE', 'memo_del', p_id::text, 'মেমো মোছা', p_by); n := n + 1;
      END LOOP;
    ELSIF jsonb_typeof(t.items) = 'array' THEN          -- memo made before this update
      FOR it IN SELECT value FROM jsonb_array_elements(t.items) LOOP
        q := ifza_int(it->'qty');
        CONTINUE WHEN ifza_uuid(it->>'id') IS NULL OR q = 0;
        PERFORM ifza_move(ifza_uuid(it->>'id'), CASE WHEN it->>'action' = 'RETURN' THEN -q ELSE q END, 'MEMO_DELETE', 'memo_del', p_id::text, 'পুরনো মেমো মোছা', p_by); n := n + 1;
      END LOOP;
    END IF;
    DELETE FROM transactions WHERE payment_type = 'COLLECTION' AND meta->>'memo_tx_id' = p_id::text;
    UPDATE replacements SET status = 'CANCELLED', done_at = now(), rp_note = 'মেমো মোছা হয়েছে' WHERE memo_tx_id = p_id::text AND status = 'PENDING';
  END IF;
  DELETE FROM transactions WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'lines', n);
END $$;

-- ---------- 3. purchases, adjustments, replacements ----------
CREATE OR REPLACE FUNCTION ifza_ledger_after_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE it jsonb;
BEGIN
  IF NEW.type = 'PURCHASE' AND COALESCE(NEW.meta->>'stock_v', '') = '2' AND jsonb_typeof(NEW.items_json) = 'array' THEN
    FOR it IN SELECT value FROM jsonb_array_elements(NEW.items_json) LOOP
      PERFORM ifza_move(ifza_uuid(it->>'id'), ifza_int(it->'qty'), 'PURCHASE', 'purchase', NEW.id::text, NEW.note, NULL);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ifza_ledger_ai ON company_ledger;
CREATE TRIGGER trg_ifza_ledger_ai AFTER INSERT ON company_ledger FOR EACH ROW EXECUTE FUNCTION ifza_ledger_after_insert();

-- change stock by a difference (never overwrite), with a reason
CREATE OR REPLACE FUNCTION ifza_adjust_stock(p_product uuid, p_delta integer, p_reason text, p_by text, p_kind text DEFAULT 'ADJUST')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
  IF COALESCE(trim(p_reason), '') = '' THEN RAISE EXCEPTION 'স্টক বদলানোর কারণ লিখুন'; END IF;
  PERFORM ifza_move(p_product, p_delta, CASE WHEN p_kind = 'COUNT' THEN 'COUNT' ELSE 'ADJUST' END, 'adjust', NULL, p_reason, p_by);
  SELECT stock INTO v FROM products WHERE id = p_product;
  RETURN v;
END $$;

-- (ifza_replacement_to_stock নিচে রিপ্লেস অংশে)

-- stock check: what the ledger says vs what the product row says
DROP VIEW IF EXISTS ifza_stock_audit;
CREATE VIEW ifza_stock_audit AS
SELECT p.id, p.name, p.company, COALESCE(p.stock, 0) AS stock,
  COALESCE(SUM(m.qty), 0)::integer AS ledger_stock,
  COALESCE(SUM(m.qty) FILTER (WHERE m.kind = 'OPENING'), 0)::integer AS opening,
  COALESCE(SUM(m.qty) FILTER (WHERE m.kind = 'PURCHASE'), 0)::integer AS purchased,
  COALESCE(-SUM(m.qty) FILTER (WHERE m.kind = 'SALE'), 0)::integer AS sold,
  COALESCE(SUM(m.qty) FILTER (WHERE m.kind = 'RETURN'), 0)::integer AS returned,
  COALESCE(-SUM(m.qty) FILTER (WHERE m.kind = 'REPLACE_OUT'), 0)::integer AS replace_out,
  COALESCE(SUM(m.qty) FILTER (WHERE m.kind = 'REPLACE_IN'), 0)::integer AS replace_in,
  COALESCE(SUM(m.qty) FILTER (WHERE m.kind = 'MEMO_DELETE'), 0)::integer AS memo_deleted,
  COALESCE(SUM(m.qty) FILTER (WHERE m.kind IN ('ADJUST', 'COUNT', 'OTHER')), 0)::integer AS adjusted
FROM products p LEFT JOIN stock_movements m ON m.product_id = p.id
GROUP BY p.id, p.name, p.company, p.stock;

-- ---------- 4. monthly offer % ----------
CREATE TABLE IF NOT EXISTS ifza_offers (
  id          bigserial PRIMARY KEY,
  company     text NOT NULL,
  ym          text NOT NULL,                       -- '2026-12'
  pct         numeric NOT NULL DEFAULT 0,          -- SQ Light: TP থেকে %
  steps       text NOT NULL DEFAULT '',            -- ক্যাবল: '10+4' (MRP থেকে ধাপে ধাপে)
  reimbursed  boolean NOT NULL DEFAULT false,      -- কোম্পানি এই ছাড় পরে ফেরত দেয় (ক্লেইম)
  note        text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company, ym)
);

-- ---------- 5. passwords (ভাগ ১: পুরনো পাসওয়ার্ড মোছা হয় না; শুধু সংকেত করা কপি তৈরি হয়) ----------
CREATE TABLE IF NOT EXISTS ifza_secrets (
  kind text NOT NULL, ref_id text NOT NULL, hash text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref_id)
);
ALTER TABLE ifza_secrets ENABLE ROW LEVEL SECURITY;            -- কোনো policy নেই → ব্রাউজার থেকে পড়া যায় না
REVOKE ALL ON ifza_secrets FROM anon, authenticated;

INSERT INTO ifza_secrets (kind, ref_id, hash)
SELECT 'user', id::text, crypt(trim(password), gen_salt('bf')) FROM users WHERE COALESCE(trim(password), '') <> ''
ON CONFLICT (kind, ref_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now();
INSERT INTO ifza_secrets (kind, ref_id, hash)
SELECT 'customer', id::text, crypt(trim(portal_password), gen_salt('bf')) FROM customers WHERE COALESCE(trim(portal_password), '') <> ''
ON CONFLICT (kind, ref_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now();

-- নতুন বা বদলানো পাসওয়ার্ডের সংকেত-কপি রাখে। ভাগ ১-এ পুরনো ঘর খালি করে না (ভাগ ২-এ করবে)।
CREATE TABLE IF NOT EXISTS ifza_settings (k text PRIMARY KEY, v text NOT NULL);
INSERT INTO ifza_settings (k, v) VALUES ('blank_plain_passwords', '0') ON CONFLICT (k) DO NOTHING;
ALTER TABLE ifza_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ifza_settings FROM anon, authenticated;

CREATE OR REPLACE FUNCTION ifza_capture_user_pw() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  IF COALESCE(trim(NEW.password), '') <> '' THEN
    INSERT INTO ifza_secrets (kind, ref_id, hash) VALUES ('user', NEW.id::text, crypt(trim(NEW.password), gen_salt('bf')))
    ON CONFLICT (kind, ref_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now();
    IF (SELECT v FROM ifza_settings WHERE k = 'blank_plain_passwords') = '1' THEN NEW.password := ''; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ifza_user_pw ON users;
CREATE TRIGGER trg_ifza_user_pw BEFORE INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION ifza_capture_user_pw();

CREATE OR REPLACE FUNCTION ifza_capture_customer_pw() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  IF COALESCE(trim(NEW.portal_password), '') <> '' THEN
    INSERT INTO ifza_secrets (kind, ref_id, hash) VALUES ('customer', NEW.id::text, crypt(trim(NEW.portal_password), gen_salt('bf')))
    ON CONFLICT (kind, ref_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now();
    IF (SELECT v FROM ifza_settings WHERE k = 'blank_plain_passwords') = '1' THEN NEW.portal_password := ''; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ifza_customer_pw ON customers;
CREATE TRIGGER trg_ifza_customer_pw BEFORE INSERT OR UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION ifza_capture_customer_pw();

CREATE OR REPLACE FUNCTION ifza_staff_login(p_username text, p_password text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE u record;
BEGIN
  SELECT x.* INTO u FROM users x JOIN ifza_secrets s ON s.kind = 'user' AND s.ref_id = x.id::text
  WHERE lower(trim(x.username)) = lower(trim(p_username)) AND s.hash = crypt(trim(p_password), s.hash) LIMIT 1;
  IF NOT FOUND THEN PERFORM pg_sleep(0.6); RETURN NULL; END IF;
  RETURN to_jsonb(u) - 'password';
END $$;

CREATE OR REPLACE FUNCTION ifza_customer_login(p_username text, p_password text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE c record;
BEGIN
  SELECT x.* INTO c FROM customers x JOIN ifza_secrets s ON s.kind = 'customer' AND s.ref_id = x.id::text
  WHERE lower(trim(x.portal_username)) = lower(trim(p_username)) AND COALESCE(trim(p_username), '') <> '' AND s.hash = crypt(trim(p_password), s.hash) LIMIT 1;
  IF NOT FOUND THEN PERFORM pg_sleep(0.6); RETURN NULL; END IF;
  RETURN to_jsonb(c) - 'portal_password';
END $$;

-- ---------- 6. রিপ্লেস: পুরো যাত্রার হিসাব, কিছুই মোছা হয় না ----------
-- PENDING (দোকান বলেছে) → RECEIVED (হাতে পেলাম) → SENT_TO_COMPANY (কোম্পানিতে পাঠালাম)
--   → RETURNED_STOCK (ভালো মাল ফেরত, স্টকে) / RETURNED_CREDIT (টাকা/ক্রেডিট) / REJECTED (কোম্পানি বাতিল)
-- CANCELLED (ভুল এন্ট্রি / দোকান আনেনি)
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS claimed_qty   integer;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS received_at   timestamptz;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS sent_at       timestamptz;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS challan       text;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS done_at       timestamptz;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS credit_amount numeric;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS rp_note       text;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS parent_id     text;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS by_name       text;
ALTER TABLE replacements ADD COLUMN IF NOT EXISTS good_given    boolean;

-- একটা লাইনের থেকে কিছু পিস আলাদা লাইনে সরানো (একই ডেটাবেস ধাপে); আলাদা হওয়া লাইনের id ফেরত দেয়
CREATE OR REPLACE FUNCTION ifza_rp_split(p_id uuid, p_qty integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r replacements%ROWTYPE;
BEGIN
  SELECT * INTO r FROM replacements WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'রিপ্লেস পাওয়া যায়নি'; END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR p_qty > r.qty THEN RAISE EXCEPTION 'পরিমাণ ঠিক নেই — সর্বোচ্চ % পিস', r.qty; END IF;
  IF p_qty = r.qty THEN RETURN p_id; END IF;
  UPDATE replacements SET qty = qty - p_qty WHERE id = p_id;
  r.id := gen_random_uuid(); r.qty := p_qty; r.parent_id := p_id::text;
  INSERT INTO replacements SELECT r.*;
  RETURN r.id;
END $$;

CREATE OR REPLACE FUNCTION ifza_rp_new_claim(p_customer uuid, p_company text, p_product uuid, p_name text, p_qty integer, p_good_given boolean, p_by text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid;
BEGIN
  IF COALESCE(p_qty, 0) <= 0 THEN RAISE EXCEPTION 'পরিমাণ দিন'; END IF;
  INSERT INTO replacements (customer_id, company, product_name, product_id, qty, claimed_qty, status, by_name, good_given)
  VALUES (p_customer, p_company, p_name, p_product, p_qty, p_qty, 'PENDING', p_by, COALESCE(p_good_given, false)) RETURNING id INTO v;
  IF p_good_given THEN
    PERFORM ifza_move(p_product, -p_qty, 'REPLACE_OUT', 'replacement', v::text, 'রিপ্লেসে ভালো মাল দেওয়া', p_by);
  END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION ifza_rp_receive(p_id uuid, p_qty integer, p_by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; t uuid;
BEGIN
  SELECT * INTO r FROM replacements WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'PENDING' THEN RAISE EXCEPTION 'এই রিপ্লেস আগেই বুঝে নেওয়া হয়েছে বা পাওয়া যায়নি'; END IF;
  IF COALESCE(p_qty, 0) <= 0 THEN RAISE EXCEPTION 'কয় পিস পেলেন লিখুন'; END IF;
  UPDATE replacements SET claimed_qty = COALESCE(claimed_qty, qty) WHERE id = p_id;
  IF p_qty > r.qty THEN
    UPDATE replacements SET qty = p_qty WHERE id = p_id; t := p_id;
  ELSE
    t := ifza_rp_split(p_id, p_qty);      -- কম এলে বাকিটা "দোকান বলেছে" তালিকায় থেকে যায়
  END IF;
  UPDATE replacements SET status = 'RECEIVED', received_at = now(), by_name = COALESCE(p_by, by_name) WHERE id = t;
END $$;

CREATE OR REPLACE FUNCTION ifza_rp_send(p_id uuid, p_qty integer, p_challan text, p_by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; t uuid;
BEGIN
  SELECT * INTO r FROM replacements WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'RECEIVED' THEN RAISE EXCEPTION 'শুধু হাতে পাওয়া মাল কোম্পানিতে পাঠানো যায়'; END IF;
  t := ifza_rp_split(p_id, p_qty);
  UPDATE replacements SET status = 'SENT_TO_COMPANY', sent_at = now(), challan = NULLIF(trim(COALESCE(p_challan, '')), ''), by_name = COALESCE(p_by, by_name) WHERE id = t;
END $$;

-- কোম্পানি থেকে ফেরত: p_mode = 'STOCK' (ভালো মাল, স্টকে যোগ) | 'CREDIT' (টাকা/ক্রেডিট) | 'REJECT' (বাতিল)
CREATE OR REPLACE FUNCTION ifza_rp_company_back(p_id uuid, p_qty integer, p_mode text, p_amount numeric, p_note text, p_by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; t uuid;
BEGIN
  SELECT * INTO r FROM replacements WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'SENT_TO_COMPANY' THEN RAISE EXCEPTION 'শুধু কোম্পানিতে পাঠানো মালের ফেরত নেওয়া যায়'; END IF;
  IF p_mode NOT IN ('STOCK', 'CREDIT', 'REJECT') THEN RAISE EXCEPTION 'ফেরতের ধরন ঠিক নেই'; END IF;
  t := ifza_rp_split(p_id, p_qty);
  UPDATE replacements SET
    status = CASE p_mode WHEN 'STOCK' THEN 'RETURNED_STOCK' WHEN 'CREDIT' THEN 'RETURNED_CREDIT' ELSE 'REJECTED' END,
    done_at = now(), credit_amount = CASE WHEN p_mode = 'CREDIT' THEN p_amount END,
    rp_note = NULLIF(trim(COALESCE(p_note, '')), ''), by_name = COALESCE(p_by, by_name)
  WHERE id = t;
  IF p_mode = 'STOCK' THEN
    PERFORM ifza_move(ifza_uuid(r.product_id::text), p_qty, 'REPLACE_IN', 'replacement', t::text, 'কোম্পানি থেকে রিপ্লেস ফেরত', p_by);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION ifza_rp_cancel(p_id uuid, p_note text, p_by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM replacements WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.status NOT IN ('PENDING', 'RECEIVED') THEN RAISE EXCEPTION 'শুধু কোম্পানিতে না পাঠানো রিপ্লেস বাতিল করা যায়'; END IF;
  -- এই রিপ্লেসের জন্য দোকানদারকে ভালো মাল দেওয়া হয়ে থাকলে সেটা স্টকে ফেরত
  IF r.good_given THEN
    PERFORM ifza_move(ifza_uuid(r.product_id::text), r.qty::integer, 'MEMO_DELETE', 'replacement_cancel', p_id::text, 'রিপ্লেস বাতিল', p_by);
  END IF;
  UPDATE replacements SET status = 'CANCELLED', done_at = now(), rp_note = NULLIF(trim(COALESCE(p_note, '')), ''), by_name = COALESCE(p_by, by_name) WHERE id = p_id;
END $$;

-- পুরনো "Add to Stock" বোতামের জন্য: পুরো পরিমাণ ভালো মাল হিসেবে স্টকে, লাইন মোছা হয় না
CREATE OR REPLACE FUNCTION ifza_replacement_to_stock(p_id uuid, p_by text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q integer;
BEGIN
  SELECT qty INTO q FROM replacements WHERE id = p_id;
  PERFORM ifza_rp_company_back(p_id, q, 'STOCK', NULL, NULL, p_by);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON stock_movements, ifza_offers TO anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE stock_movements_id_seq, ifza_offers_id_seq TO anon, authenticated;
GRANT SELECT ON ifza_stock_audit TO anon, authenticated;
GRANT EXECUTE ON FUNCTION ifza_delete_transaction(uuid, text), ifza_adjust_stock(uuid, integer, text, text, text),
  ifza_replacement_to_stock(uuid, text), increment_stock(uuid, integer),
  ifza_rp_new_claim(uuid, text, uuid, text, integer, boolean, text), ifza_rp_receive(uuid, integer, text),
  ifza_rp_send(uuid, integer, text, text), ifza_rp_company_back(uuid, integer, text, numeric, text, text), ifza_rp_cancel(uuid, text, text),
  ifza_staff_login(text, text), ifza_customer_login(text, text) TO anon, authenticated;

SELECT 'IFZA আপডেট (ভাগ ১) সম্পন্ন ✅' AS result;
