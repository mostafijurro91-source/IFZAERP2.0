// IFZA ERP — ফোনের নোটিফিকেশন (Web Push) পাঠায়।
// ব্রাউজার একটা ঘটনা ঘটার পর (চ্যাট মেসেজ, দলের চ্যাট, অর্ডার বা অর্ডারের কথা, অর্ডার/ডেলিভারির অবস্থা বদল, কালেকশন জমা, বা পরীক্ষা) এই ফাংশনকে ডাকে:
// { event, id }। ফাংশন নিজে ডাটাবেস থেকে রেকর্ডটা পড়ে, যে ডেকেছে সে-ই ঘটনাটা ঘটিয়েছে কি না মিলিয়ে, ঠিক মানুষদের ফোনে পাঠায়।
// একই ঘটনায় দুবার পাঠায় না (ifza_push_log)। VAPID চাবি থাকে ifza_push_config-এ (শুধু সার্ভার পড়তে পারে)।
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const money = (v: unknown) => "৳" + Math.round(Number(v) || 0).toLocaleString("en-IN");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  const keysOf = (name: string): Record<string, string> => { try { return JSON.parse(Deno.env.get(name) || "{}"); } catch { return {}; } };
  const publishable = [...Object.values(keysOf("SUPABASE_PUBLISHABLE_KEYS")), Deno.env.get("SUPABASE_ANON_KEY") || ""].filter(Boolean);
  if (!publishable.includes(req.headers.get("apikey") || "")) return json({ ok: false, error: "no access" }, 401);
  const secrets = keysOf("SUPABASE_SECRET_KEYS");
  const picked = Object.entries(secrets).find(([n]) => n !== "default") || (secrets["default"] ? ["default", secrets["default"]] : null);
  const secretKey = picked ? picked[1] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secretKey) return json({ ok: false, error: "server key missing" }, 500);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, secretKey, { auth: { persistSession: false } });

  // কে ডাকছে: লগইনের টোকেন থেকে ERP ইউজার
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: au } = await db.auth.getUser(token);
  const meta: any = au?.user?.app_metadata || {};
  if (meta.kind !== "staff" || !meta.uid) return json({ ok: false, error: "login needed" }, 401);
  const { data: me } = await db.from("users").select("id, name, role, session_version").eq("id", meta.uid).maybeSingle();
  if (!me || String(me.session_version ?? 0) !== String(meta.sv ?? "0")) return json({ ok: false, error: "login expired" }, 401);
  const role = String(me.role || "").toUpperCase();

  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  const event = String(body.event || "");
  const id = String(body.id ?? "");

  const admins = async () => ((await db.from("users").select("id").eq("role", "ADMIN")).data || []).map((u: any) => u.id);
  const deliveryMen = async () => ((await db.from("users").select("id").eq("role", "DELIVERY")).data || []).map((u: any) => u.id);
  let to: string[] = [];
  let title = "", text = "", tab = "dashboard", tag = "";
  const fresh = (at: string) => Date.now() - new Date(at).getTime() < 10 * 60e3;

  if (event === "test") {
    to = [me.id]; title = "🔔 IFZA ERP"; text = "ফোনের নোটিফিকেশন ঠিকমতো চালু হয়েছে ✅"; tag = "test-" + Date.now();
  } else if (event === "chat") {
    const { data: m } = await db.from("ifza_messages").select("*").eq("id", id).maybeSingle();
    if (!m || m.sender_id !== me.id || !fresh(m.created_at)) return json({ ok: false, error: "not yours" }, 403);
    to = m.from_admin ? [m.staff_id] : await admins();
    if (m.kind === "order") {
      // নতুন অর্ডার: অ্যাডমিন আর ডেলিভারি ম্যান দুজনেই পান (অ্যাডমিন পাঠালে SR-ও)
      to = [...(await admins()), ...(await deliveryMen()), ...(m.from_admin ? [m.staff_id] : [])];
      const o: any = m.order_data || {};
      title = `🧾 নতুন অর্ডার: ${m.sender_name || "SR"}`;
      text = `${o.shop_name || "দোকান"} — ${(o.lines || []).length}টা পণ্য, মোট ${money(o.total)} (${o.company || ""})`;
      tag = "order-" + m.id;
    } else if (m.reply_to) {
      // অর্ডারের নিচে কথা: অ্যাডমিন, ডেলিভারি ম্যান আর সেই SR
      const { data: o } = await db.from("ifza_messages").select("order_data").eq("id", m.reply_to).maybeSingle();
      to = [...(await admins()), ...(await deliveryMen()), m.staff_id];
      title = `💬 ${m.sender_name || "নতুন কথা"} (অর্ডার: ${(o as any)?.order_data?.shop_name || ""})`;
      text = String(m.body).slice(0, 160); tag = "order-" + m.reply_to;
    } else {
      title = `💬 ${m.sender_name || "নতুন মেসেজ"}`; text = String(m.body).slice(0, 160); tag = "chat-" + m.staff_id;
    }
    tab = "chat";
  } else if (event === "team") {
    // 👥 দলের চ্যাট: যে পাঠালেন তিনি ছাড়া অ্যাডমিন, সব SR আর ডেলিভারি ম্যান
    const { data: m } = await db.from("ifza_team_chat").select("*").eq("id", id).maybeSingle();
    if (!m || m.sender_id !== me.id || !fresh(m.created_at)) return json({ ok: false, error: "not yours" }, 403);
    to = ((await db.from("users").select("id").in("role", ["ADMIN", "STAFF", "DELIVERY"])).data || []).map((u: any) => u.id);
    title = `👥 দল: ${m.sender_name || "নতুন মেসেজ"}`; text = String(m.body).slice(0, 160); tab = "team_chat"; tag = "team-chat";
  } else if (event === "order_status") {
    const { data: m } = await db.from("ifza_messages").select("*").eq("id", id).maybeSingle();
    if (!m || m.kind !== "order" || !["SEEN", "DONE", "CANCELLED"].includes(m.order_status) || !m.order_status_at || !fresh(m.order_status_at)) return json({ ok: false, error: "not allowed" }, 403);
    if (!(role === "ADMIN" || m.sender_id === me.id)) return json({ ok: false, error: "not allowed" }, 403);
    const o: any = m.order_data || {};
    to = role === "ADMIN" ? [m.sender_id] : await admins();
    if (m.order_status === "DONE" || m.order_status === "CANCELLED") to = [...to, ...(await deliveryMen())];
    const word: Record<string, string> = { SEEN: "👀 অর্ডার দেখা হয়েছে", DONE: "✅ অর্ডারের মেমো হয়েছে", CANCELLED: "❌ অর্ডার বাতিল" };
    title = word[m.order_status] || "অর্ডার";
    text = `${o.shop_name || "দোকান"} — মোট ${money(o.total)}${m.order_status_by ? ` (${m.order_status_by})` : ""}`;
    tab = "chat"; tag = "order-" + m.id;
  } else if (event === "order_delivery") {
    const { data: m } = await db.from("ifza_messages").select("*").eq("id", id).maybeSingle();
    if (!m || m.kind !== "order" || !["PACKED", "DELIVERED"].includes(m.delivery_status) || !m.delivery_status_at || !fresh(m.delivery_status_at)) return json({ ok: false, error: "not allowed" }, 403);
    if (!["ADMIN", "DELIVERY"].includes(role)) return json({ ok: false, error: "not allowed" }, 403);
    const o: any = m.order_data || {};
    to = [m.sender_id, m.staff_id, ...(await admins())];
    title = m.delivery_status === "DELIVERED" ? "🚚 অর্ডার ডেলিভারি হয়েছে" : "📦 অর্ডারের মাল গোছানো হয়েছে";
    text = `${o.shop_name || "দোকান"} — মোট ${money(o.total)}${m.delivery_status_by ? ` (${m.delivery_status_by})` : ""}`;
    tab = "chat"; tag = "order-" + m.id;
  } else if (event === "collection") {
    const { data: r } = await db.from("collection_requests").select("*").eq("id", id).maybeSingle();
    if (!r || !fresh(r.created_at) || !["ADMIN", "STAFF", "DELIVERY"].includes(role)) return json({ ok: false, error: "not allowed" }, 403);
    const who = String(r.submitted_by || "").replace(/^\[[^\]]*\]\s*/, "") || me.name;
    // নগদের সাথে রিপ্লেস মাল / গিফট / ফেরত মাল থাকলে সেটাও জানাই; অনুমোদনের আগে কিছুই কাটা হয় না
    const m: any = r.meta || {};
    const sumL = (l: any) => Array.isArray(l) ? l.reduce((t: number, x: any) => t + (Number(x?.qty) || 0) * (Number(x?.price) || 0), 0) : 0;
    const extra: string[] = [];
    if (sumL(m.replace) > 0 || (Array.isArray(m.replace) && m.replace.length)) extra.push(`রিপ্লেস মাল ${money(sumL(m.replace))}`);
    if (Number(m.gift) > 0) extra.push(`গিফট ${money(m.gift)}`);
    if (Array.isArray(m.ret) && m.ret.length) extra.push(`ফেরত মাল ${money(sumL(m.ret))}`);
    to = await admins(); title = extra.length ? "💰 জমা: নগদ আর রিপ্লেস/গিফট" : "💰 নতুন কালেকশন জমা";
    text = extra.length
      ? `${who}: নগদ ${money(r.amount)} + ${extra.join(" + ")} (${r.company || ""})। অনুমোদন দিলে তবেই বাকি কমবে।`
      : `${who} ${money(r.amount)} জমা দিয়েছেন (${r.company || ""})। অনুমোদন করুন।`;
    tab = "collections"; tag = "coll-" + r.id;
  } else {
    return json({ ok: false, error: "unknown event" }, 400);
  }

  to = [...new Set(to)].filter(u => u && (event === "test" || u !== me.id));
  if (to.length === 0) return json({ ok: true, sent: 0 });

  // একই ঘটনা একবারই
  if (event !== "test") {
    const ref = event === "order_status" || event === "order_delivery" ? `${id}:${title}` : event === "team" ? `team:${id}` : id;
    const { error: dup } = await db.from("ifza_push_log").insert({ event, ref });
    if (dup) return json({ ok: true, sent: 0, duplicate: true });
  }

  const { data: cfg } = await db.from("ifza_push_config").select("*").eq("id", 1).maybeSingle();
  if (!cfg) return json({ ok: false, error: "push not configured" }, 500);
  webpush.setVapidDetails(cfg.subject, cfg.vapid_public, cfg.vapid_private);

  const { data: subs } = await db.from("ifza_push_subs").select("*").in("user_id", to);
  const payload = JSON.stringify({ title, body: text, tab, tag });
  let sent = 0, gone = 0, failed = 0;
  await Promise.all((subs || []).map(async (s: any) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: "high" });
      sent++;
      await db.from("ifza_push_subs").update({ last_ok: new Date().toISOString() }).eq("id", s.id);
    } catch (e: any) {
      const code = e?.statusCode;
      if (code === 404 || code === 410) { gone++; await db.from("ifza_push_subs").delete().eq("id", s.id); }
      else { failed++; console.log("push fail", code, String(e?.body || e).slice(0, 200)); }
    }
  }));
  if (event !== "test") await db.from("ifza_push_log").update({ sent }).eq("event", event).eq("ref", event === "order_status" || event === "order_delivery" ? `${id}:${title}` : event === "team" ? `team:${id}` : id);
  console.log("ifza-push", event, "to", to.length, "devices", (subs || []).length, "sent", sent, "gone", gone, "failed", failed);
  return json({ ok: true, sent, devices: (subs || []).length, gone, failed });
});
