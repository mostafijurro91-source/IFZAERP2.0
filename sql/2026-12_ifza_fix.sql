-- =====================================================================
-- IFZA ERP — ডিসেম্বর ২০২৬ আপডেট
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
--   ৭. স্টাফ ও কাস্টমারের পাসওয়ার্ড সংকেতে বদলে লুকানো টেবিলে রাখা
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
    DELETE FROM replacements WHERE memo_tx_id = p_id::text AND status = 'PENDING';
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

CREATE OR REPLACE FUNCTION ifza_replacement_to_stock(p_id uuid, p_by text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM replacements WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'রিপ্লেস পাওয়া যায়নি'; END IF;
  PERFORM ifza_move(ifza_uuid(r.product_id::text), r.qty::integer, 'REPLACE_IN', 'replacement', p_id::text, r.product_name, p_by);
  DELETE FROM replacements WHERE id = p_id;
END $$;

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

-- ---------- 5. passwords: hashed, in a table nobody can read ----------
CREATE TABLE IF NOT EXISTS ifza_secrets (
  kind text NOT NULL, ref_id text NOT NULL, hash text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref_id)
);
ALTER TABLE ifza_secrets ENABLE ROW LEVEL SECURITY;            -- কোনো policy নেই → ব্রাউজার থেকে পড়া যায় না
REVOKE ALL ON ifza_secrets FROM anon, authenticated;

INSERT INTO ifza_secrets (kind, ref_id, hash)
SELECT 'user', id::text, crypt(trim(password), gen_salt('bf')) FROM users WHERE COALESCE(trim(password), '') <> ''
ON CONFLICT (kind, ref_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now();
UPDATE users SET password = '' WHERE COALESCE(password, '') <> '';

INSERT INTO ifza_secrets (kind, ref_id, hash)
SELECT 'customer', id::text, crypt(trim(portal_password), gen_salt('bf')) FROM customers WHERE COALESCE(trim(portal_password), '') <> ''
ON CONFLICT (kind, ref_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now();
UPDATE customers SET portal_password = '' WHERE COALESCE(portal_password, '') <> '';

-- whenever a screen writes a password, hash it away and blank the column
CREATE OR REPLACE FUNCTION ifza_capture_user_pw() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  IF COALESCE(trim(NEW.password), '') <> '' THEN
    INSERT INTO ifza_secrets (kind, ref_id, hash) VALUES ('user', NEW.id::text, crypt(trim(NEW.password), gen_salt('bf')))
    ON CONFLICT (kind, ref_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now();
    NEW.password := '';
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
    NEW.portal_password := '';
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

GRANT SELECT, INSERT, UPDATE, DELETE ON stock_movements, ifza_offers TO anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE stock_movements_id_seq, ifza_offers_id_seq TO anon, authenticated;
GRANT SELECT ON ifza_stock_audit TO anon, authenticated;
GRANT EXECUTE ON FUNCTION ifza_delete_transaction(uuid, text), ifza_adjust_stock(uuid, integer, text, text, text),
  ifza_replacement_to_stock(uuid, text), increment_stock(uuid, integer),
  ifza_staff_login(text, text), ifza_customer_login(text, text) TO anon, authenticated;

SELECT 'IFZA আপডেট সম্পন্ন ✅' AS result;
