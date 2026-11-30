-- =====================================================================
-- IFZA ERP — দুটো ভাঙা জিনিস ঠিক করা (কোনো ডেটা মোছে না)
-- ১. কাস্টমার নোটিফিকেশনের টেবিল ছিল না → সব নোটিফিকেশন হারিয়ে যেত
-- ২. ফাস্ট বুকিং পাতার তালিকা লোড হতো না (কাস্টমারের সাথে সংযোগ ছিল না)
-- =====================================================================
CREATE TABLE IF NOT EXISTS notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  customer_id uuid REFERENCES customers(id) ON DELETE CASCADE,
  title       text,
  message     text,
  type        text,
  is_read     boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_notifications_customer ON notifications (customer_id, created_at DESC);
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow All Access" ON notifications;
CREATE POLICY "Allow All Access" ON notifications FOR ALL USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON notifications TO anon, authenticated;
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE fast_booking_orders ADD CONSTRAINT fast_booking_orders_customer_id_fkey
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
NOTIFY pgrst, 'reload schema';
SELECT 'ঠিক হয়েছে ✅' AS result;
