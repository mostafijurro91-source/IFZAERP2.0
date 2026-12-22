// IFZA ERP — অ্যাডমিনের একবারের ঘোষণা (চ্যাটে লেখা মেসেজ) ফোনে পাঠায়।
// ডাটাবেস থেকে একবার-ব্যবহারের চাবি (ifza_push_config.broadcast_token) দিয়ে ডাকা হয়; পাঠানোর পর চাবি মুছে যায়।
// শুধু অ্যাডমিনের লেখা, ১৫ মিনিটের মধ্যের মেসেজ পাঠায়।
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  const keysOf = (name: string): Record<string, string> => { try { return JSON.parse(Deno.env.get(name) || "{}"); } catch { return {}; } };
  const publishable = [...Object.values(keysOf("SUPABASE_PUBLISHABLE_KEYS")), Deno.env.get("SUPABASE_ANON_KEY") || ""].filter(Boolean);
  if (!publishable.includes(req.headers.get("apikey") || "")) return json({ ok: false, error: "no access" }, 401);
  const secrets = keysOf("SUPABASE_SECRET_KEYS");
  const picked = Object.entries(secrets).find(([n]) => n !== "default") || (secrets["default"] ? ["default", secrets["default"]] : null);
  const secretKey = picked ? picked[1] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secretKey) return json({ ok: false, error: "server key missing" }, 500);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, secretKey, { auth: { persistSession: false } });

  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  const { data: cfg } = await db.from("ifza_push_config").select("*").eq("id", 1).maybeSingle();
  if (!cfg) return json({ ok: false, error: "push not configured" }, 500);
  const tok = String(cfg.broadcast_token || "");
  if (tok.length < 32 || String(body.token || "") !== tok) return json({ ok: false, error: "bad token" }, 403);
  // চাবি একবারই চলে
  await db.from("ifza_push_config").update({ broadcast_token: null }).eq("id", 1);

  const ids = (Array.isArray(body.ids) ? body.ids : []).map((x: any) => Number(x)).filter((x: number) => x > 0).slice(0, 50);
  const { data: msgs } = await db.from("ifza_messages").select("*").in("id", ids);
  const ok = (msgs || []).filter((m: any) => m.from_admin && m.kind === "text" && !m.reply_to && Date.now() - new Date(m.created_at).getTime() < 15 * 60e3);
  if (ok.length === 0) return json({ ok: true, sent: 0, note: "no messages" });

  webpush.setVapidDetails(cfg.subject, cfg.vapid_public, cfg.vapid_private);
  let sent = 0, gone = 0, failed = 0;
  const per: Record<string, number> = {};
  for (const m of ok) {
    const { error: dup } = await db.from("ifza_push_log").insert({ event: "chat", ref: String(m.id) });
    if (dup) continue;
    const { data: subs } = await db.from("ifza_push_subs").select("*").eq("user_id", m.staff_id);
    const payload = JSON.stringify({ title: `📢 ${m.sender_name || "অ্যাডমিন"}`, body: String(m.body).slice(0, 200), tab: "chat", tag: "chat-" + m.staff_id });
    let s1 = 0;
    for (const s of subs || []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: "high" });
        sent++; s1++;
        await db.from("ifza_push_subs").update({ last_ok: new Date().toISOString() }).eq("id", s.id);
      } catch (e: any) {
        const code = e?.statusCode;
        if (code === 404 || code === 410) { gone++; await db.from("ifza_push_subs").delete().eq("id", s.id); } else { failed++; }
      }
    }
    per[m.staff_id] = s1;
    await db.from("ifza_push_log").update({ sent: s1 }).eq("event", "chat").eq("ref", String(m.id));
  }
  console.log("ifza-push-broadcast", ok.length, "messages, sent", sent, "gone", gone, "failed", failed);
  return json({ ok: true, sent, gone, failed, per });
});
