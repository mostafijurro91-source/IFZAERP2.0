// IFZA ERP — send SMS through UMMAH HOST BD without exposing the API key to the browser.
// Secrets: SMS_API_KEY (required), SMS_SENDER_ID (optional, default 8809617632427)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const API = "https://sms.ummahhostbd.com/api/v1";
const DAILY_CAP = 300;      // all numbers together
const PER_NUMBER_CAP = 10;  // per number per day
const MAX_LEN = 500;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const last10 = (p: string) => String(p || "").replace(/\D/g, "").slice(-10);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success: false, error: "POST only" }, 405);

  const apiKey = Deno.env.get("SMS_API_KEY") || "";
  const senderId = Deno.env.get("SMS_SENDER_ID") || "8809617632427";
  if (!apiKey) return json({ success: false, error: "SMS API key সেট করা নেই" }, 500);

  // New API keys: the request must carry one of this project's publishable keys (verify_jwt is off for this function).
  const keysOf = (name: string): Record<string, string> => { try { return JSON.parse(Deno.env.get(name) || "{}"); } catch { return {}; } };
  // The legacy anon key is still accepted until the legacy keys are turned off in the dashboard.
  const publishable = [...Object.values(keysOf("SUPABASE_PUBLISHABLE_KEYS")), Deno.env.get("SUPABASE_ANON_KEY") || ""].filter(Boolean);
  if (!publishable.includes(req.headers.get("apikey") || "")) return json({ success: false, error: "অনুমতি নেই" }, 401);
  // Use whichever secret key the project has (the old "default" one may be deleted after rotation).
  const secrets = keysOf("SUPABASE_SECRET_KEYS");
  const picked = Object.entries(secrets).find(([name]) => name !== "default") || (secrets["default"] ? ["default", secrets["default"]] : null);
  // Falls back to the legacy key only while it still exists; the log line names the key used (never its value).
  const secretKey = picked ? picked[1] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  console.log("send-sms db key:", picked ? picked[0] : "legacy service_role");
  if (!secretKey) return json({ success: false, error: "Supabase secret key সেট করা নেই" }, 500);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, secretKey);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }

  if (body.action === "balance") {
    try {
      const r = await fetch(`${API}/user/balance?api_key=${encodeURIComponent(apiKey)}`, { signal: AbortSignal.timeout(10000) });
      return json({ success: true, balance: (await r.text()).slice(0, 300) });
    } catch (e) { return json({ success: false, error: String(e) }); }
  }

  const tail = last10(body.phone);
  const message = String(body.message || "").trim();
  if (tail.length !== 10 || !tail.startsWith("1")) return json({ success: false, error: "সঠিক মোবাইল নম্বর নেই" }, 400);
  if (!message) return json({ success: false, error: "মেসেজ খালি" }, 400);
  if (message.length > MAX_LEN) return json({ success: false, error: `মেসেজ ${MAX_LEN} অক্ষরের বেশি` }, 400);

  // only numbers saved in the ERP (customers' phone or a user's login) can receive SMS
  const pattern = "%" + tail.split("").join("%") + "%"; // tolerates 01734-785108, 01734 785108 …
  const { data: cust } = await db.from("customers").select("id, phone").ilike("phone", pattern).limit(200);
  const { data: usr } = await db.from("users").select("id, username").ilike("username", pattern).limit(5);
  const known = (cust || []).some((c: any) => last10(c.phone) === tail) || (usr || []).some((u: any) => last10(u.username) === tail);
  if (!known) return json({ success: false, error: "এই নম্বর ERP-র কোনো কাস্টমারের নয়" }, 403);

  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const { count: total } = await db.from("sms_logs").select("id", { count: "exact", head: true }).eq("status", "SENT").gte("created_at", since);
  if ((total || 0) >= DAILY_CAP) return json({ success: false, error: "আজকের SMS সীমা শেষ" }, 429);
  const { count: mine } = await db.from("sms_logs").select("id", { count: "exact", head: true }).eq("status", "SENT").like("phone", "%" + tail).gte("created_at", since);
  if ((mine || 0) >= PER_NUMBER_CAP) return json({ success: false, error: "এই নম্বরে আজ অনেক SMS গেছে" }, 429);

  const to = "880" + tail;
  let ok = false, text = "";
  try {
    const form = new URLSearchParams({ api_key: apiKey, to, message, sender_id: senderId });
    const r = await fetch(`${API}/sms/send`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString(), signal: AbortSignal.timeout(15000) });
    text = (await r.text()).slice(0, 400);
    let j: any = null; try { j = JSON.parse(text); } catch { /* not json */ }
    ok = r.ok && !(j && ((j.error && j.error !== 0 && j.error !== "0") || j.status === "error" || j.success === false));
  } catch (e) { text = String(e).slice(0, 200); }

  await db.from("sms_logs").insert({ phone: to, message, status: ok ? "SENT" : "FAILED", gateway: "UmmahHostBD", customer_id: body.customerId ? String(body.customerId) : null, meta: { response: text } });
  return json(ok ? { success: true } : { success: false, error: "SMS পাঠানো যায়নি", detail: text }, ok ? 200 : 502);
});
