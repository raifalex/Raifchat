// Raifchat: Instagram webhook receiver.
//
// GET  -> Meta verification handshake (hub.challenge)
// POST -> comment events. For each comment on a saved post:
//         match (any / keywords) -> send DM (private reply) and/or public reply.
//
// Secrets: IG_APP_SECRET (signature check), IG_WEBHOOK_VERIFY_TOKEN (any string you choose)
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.90.1";

const GRAPH = `https://graph.instagram.com/${Deno.env.get("IG_GRAPH_VERSION") ?? "v23.0"}`;

const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Missing secret ${k}`);
  return v;
};

async function validSignature(raw: string, header: string | null): Promise<boolean> {
  if (!header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(env("IG_APP_SECRET")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
  const given = header.slice(7);
  if (given.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

async function getToken(db: SupabaseClient, accountId: string): Promise<string> {
  const { data } = await db.from("ar_ig_tokens").select("access_token, refreshed_at").eq("account_id", accountId).single();
  if (!data) throw new Error("No token");
  if (Date.now() - new Date(data.refreshed_at).getTime() < 7 * 86400_000) return data.access_token;
  try {
    const res = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${data.access_token}`);
    const r = await res.json();
    if (!res.ok || !r.access_token) throw new Error(JSON.stringify(r));
    await db.from("ar_ig_tokens").update({ access_token: r.access_token, refreshed_at: new Date().toISOString() }).eq("account_id", accountId);
    await db.from("ar_ig_accounts").update({ token_expires_at: new Date(Date.now() + r.expires_in * 1000).toISOString() }).eq("id", accountId);
    return r.access_token;
  } catch (e) {
    console.error("token refresh failed", e);
    return data.access_token;
  }
}

async function graphPost(path: string, token: string, body: unknown) {
  const res = await fetch(`${GRAPH}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error?.message ?? `HTTP ${res.status}`);
  return data;
}

const norm = (s: string) => s.normalize("NFKC").toLocaleLowerCase();
const matches = (text: string, mode: string, keywords: string[]) =>
  mode === "any" || keywords.some((k) => k.trim() && norm(text).includes(norm(k.trim())));

const fill = (tpl: string, username: string) => tpl.replaceAll("{username}", username ? `@${username}` : "").trim();
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

interface CommentValue {
  id: string;
  text?: string;
  parent_id?: string;
  from?: { id: string; username?: string };
  media?: { id: string };
}

async function handleComment(db: SupabaseClient, igUserId: string, v: CommentValue) {
  if (!v?.id || !v.media?.id || !v.from?.id) return;
  if (v.from.id === igUserId) return; // our own reply, never answer ourselves

  const { data: acct } = await db.from("ar_ig_accounts").select("id, owner_id, username").eq("ig_user_id", igUserId).maybeSingle();
  if (!acct) return;
  if (acct.username && v.from.username === acct.username) return;

  const { data: auto } = await db
    .from("ar_automations")
    .select("*")
    .eq("account_id", acct.id)
    .eq("media_id", v.media.id)
    .eq("enabled", true)
    .maybeSingle();
  if (!auto) return;

  const text = v.text ?? "";
  const matched = matches(text, auto.match_mode, auto.keywords ?? []);

  // Insert first: unique comment_id makes Meta's retries harmless.
  const { data: ev, error } = await db
    .from("ar_events")
    .insert({
      automation_id: auto.id,
      owner_id: acct.owner_id,
      comment_id: v.id,
      commenter_id: v.from.id,
      commenter_username: v.from.username ?? null,
      comment_text: text.slice(0, 2000),
      matched,
      skipped_reason: matched ? null : "no_match",
    })
    .select("id")
    .single();
  if (error || !ev) return; // duplicate delivery
  if (!matched) return;

  if (auto.once_per_user) {
    const { count } = await db
      .from("ar_events")
      .select("id", { count: "exact", head: true })
      .eq("automation_id", auto.id)
      .eq("commenter_id", v.from.id)
      .eq("matched", true)
      .is("skipped_reason", null)
      .neq("id", ev.id);
    if ((count ?? 0) > 0) {
      await db.from("ar_events").update({ skipped_reason: "already_answered" }).eq("id", ev.id);
      return;
    }
  }

  const token = await getToken(db, acct.id);
  const username = v.from.username ?? "";
  const errors: string[] = [];
  let dm_sent = false, replied = false;

  // DM first, so a public reply like "sent you a DM" is true when it appears.
  if (auto.action === "dm" || auto.action === "both") {
    try {
      await graphPost("me/messages", token, { recipient: { comment_id: v.id }, message: { text: fill(auto.dm_text, username) } });
      dm_sent = true;
    } catch (e) {
      errors.push(`DM: ${(e as Error).message}`);
    }
  }
  if (auto.action === "reply" || auto.action === "both") {
    try {
      await graphPost(`${v.id}/replies`, token, { message: fill(pick(auto.reply_texts as string[]), username) });
      replied = true;
    } catch (e) {
      errors.push(`Reply: ${(e as Error).message}`);
    }
  }

  await db.from("ar_events").update({ dm_sent, replied, error: errors.join(" | ") || null }).eq("id", ev.id);
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" &&
      url.searchParams.get("hub.verify_token") === Deno.env.get("IG_WEBHOOK_VERIFY_TOKEN");
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "") : new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get("X-Hub-Signature-256")))) {
    console.warn("bad webhook signature");
    return new Response("Bad signature", { status: 401 });
  }

  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  try {
    const payload = JSON.parse(raw);
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field !== "comments") continue;
        try {
          await handleComment(db, String(entry.id), change.value);
        } catch (e) {
          console.error("comment handling failed", e);
        }
      }
    }
  } catch (e) {
    console.error("bad payload", e);
  }
  // Always 200: failures are logged per comment, and retries are deduped anyway.
  return new Response("EVENT_RECEIVED");
});
