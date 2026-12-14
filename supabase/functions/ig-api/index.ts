// Raifchat: Instagram connection + media lookup.
//
// GET  ?code=...&state=...   Instagram OAuth callback (public, redirects back to the app)
// POST { action: "oauth_start", return_to }   -> { url }
// POST { action: "status" }                   -> { account }
// POST { action: "media", after? }            -> { items, next }
// POST { action: "resolve", url }             -> { item }
//
// Secrets: IG_APP_ID, IG_APP_SECRET (from Meta app > Instagram > API setup with Instagram login)
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.90.1";

const GRAPH = `https://graph.instagram.com/${Deno.env.get("IG_GRAPH_VERSION") ?? "v23.0"}`;
const SCOPES = [
  "instagram_business_basic",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages",
].join(",");

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Missing secret ${k}`);
  return v;
};

const admin = () => createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
const redirectUri = () => `${env("SUPABASE_URL")}/functions/v1/ig-api`;

async function igFetch(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const msg = body.error?.message ?? body.error_message ?? `HTTP ${res.status}`;
    throw new Error(`Instagram: ${msg}`);
  }
  return body;
}

// Long-lived tokens last 60 days. Refresh weekly whenever we touch the account.
async function getToken(db: SupabaseClient, accountId: string): Promise<string> {
  const { data } = await db.from("ar_ig_tokens").select("access_token, refreshed_at").eq("account_id", accountId).single();
  if (!data) throw new Error("Instagram не подключён");
  const age = Date.now() - new Date(data.refreshed_at).getTime();
  if (age < 7 * 86400_000) return data.access_token;
  try {
    const r = await igFetch(
      `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${data.access_token}`,
    );
    await db.from("ar_ig_tokens").update({ access_token: r.access_token, refreshed_at: new Date().toISOString() }).eq("account_id", accountId);
    await db.from("ar_ig_accounts").update({ token_expires_at: new Date(Date.now() + r.expires_in * 1000).toISOString() }).eq("id", accountId);
    return r.access_token;
  } catch (e) {
    console.error("token refresh failed", e);
    return data.access_token;
  }
}

async function handleCallback(url: URL): Promise<Response> {
  const db = admin();
  const state = url.searchParams.get("state") ?? "";
  const { data: st } = await db.from("ar_oauth_states").select("*").eq("state", state).single();
  if (!st) return new Response("Ссылка для входа недействительна. Вернитесь в приложение и нажмите «Подключить» ещё раз.", { status: 400 });
  await db.from("ar_oauth_states").delete().eq("state", state);

  const [userId, returnTo] = [st.user_id as string, (st.return_to as string) || "/"];
  const back = (q: string) => Response.redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}${q}`, 302);

  if (Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) return back("ig_error=" + encodeURIComponent("Ссылка устарела, попробуйте ещё раз"));
  const code = (url.searchParams.get("code") ?? "").replace(/#_$/, "");
  if (!code) return back("ig_error=" + encodeURIComponent(url.searchParams.get("error_description") ?? "Вход в Instagram отменён"));

  try {
    const form = new URLSearchParams({
      client_id: env("IG_APP_ID"),
      client_secret: env("IG_APP_SECRET"),
      grant_type: "authorization_code",
      redirect_uri: redirectUri(),
      code,
    });
    const short = await igFetch("https://api.instagram.com/oauth/access_token", { method: "POST", body: form });
    const long = await igFetch(
      `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${env("IG_APP_SECRET")}&access_token=${short.access_token}`,
    );
    const token: string = long.access_token;
    const me = await igFetch(`${GRAPH}/me?fields=user_id,username&access_token=${token}`);
    const igUserId = String(me.user_id ?? me.id);

    const { data: existing } = await db.from("ar_ig_accounts").select("id, owner_id").eq("ig_user_id", igUserId).maybeSingle();
    if (existing && existing.owner_id !== userId) {
      return back("ig_error=" + encodeURIComponent(`@${me.username} уже подключён другим пользователем`));
    }

    const { data: acct, error } = await db
      .from("ar_ig_accounts")
      .upsert(
        {
          owner_id: userId,
          ig_user_id: igUserId,
          username: me.username,
          token_expires_at: new Date(Date.now() + (long.expires_in ?? 5184000) * 1000).toISOString(),
          connected_at: new Date().toISOString(),
        },
        { onConflict: "owner_id" },
      )
      .select("id")
      .single();
    if (error) throw error;
    await db.from("ar_ig_tokens").upsert({ account_id: acct.id, access_token: token, refreshed_at: new Date().toISOString() });

    // Ask Instagram to send comment webhooks for this account to our app.
    await igFetch(`${GRAPH}/me/subscribed_apps?subscribed_fields=comments,messages&access_token=${token}`, { method: "POST" });

    return back("ig_connected=1");
  } catch (e) {
    console.error("oauth callback failed", e);
    return back("ig_error=" + encodeURIComponent(String((e as Error).message ?? e)));
  }
}

const mediaFields = "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp";
const toItem = (m: Record<string, string>) => ({
  id: m.id,
  caption: m.caption ?? "",
  permalink: m.permalink,
  thumbnail_url: m.thumbnail_url ?? m.media_url ?? null,
  media_type: m.media_type,
  timestamp: m.timestamp,
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const url = new URL(req.url);

  if (req.method === "GET") {
    if (url.searchParams.has("state")) return handleCallback(url);
    return new Response("ok");
  }

  try {
    const db = admin();
    const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: auth } = await db.auth.getUser(jwt);
    const user = auth?.user;
    if (!user) return json({ error: "Нужно войти в систему" }, 401);

    const body = await req.json().catch(() => ({}));
    const action = body.action as string;

    if (action === "oauth_start") {
      let returnTo: string;
      try {
        const u = new URL(String(body.return_to));
        if (!/^https?:$/.test(u.protocol)) throw new Error();
        returnTo = `${u.origin}${u.pathname}`;
      } catch {
        return json({ error: "Bad return_to" }, 400);
      }
      const state = crypto.randomUUID();
      await db.from("ar_oauth_states").delete().lt("created_at", new Date(Date.now() - 3600_000).toISOString());
      await db.from("ar_oauth_states").insert({ state, user_id: user.id, return_to: returnTo });
      const q = new URLSearchParams({
        enable_fb_login: "0",
        force_authentication: "1",
        client_id: env("IG_APP_ID"),
        redirect_uri: redirectUri(),
        response_type: "code",
        scope: SCOPES,
        state,
      });
      return json({ url: `https://www.instagram.com/oauth/authorize?${q}` });
    }

    const { data: acct } = await db.from("ar_ig_accounts").select("*").eq("owner_id", user.id).maybeSingle();
    if (action === "status") {
      if (!acct) return json({ account: null, redirect_uri: redirectUri() });
      await getToken(db, acct.id);
      const { data: fresh } = await db.from("ar_ig_accounts").select("*").eq("id", acct.id).single();
      return json({ account: fresh, redirect_uri: redirectUri() });
    }

    if (!acct) return json({ error: "Сначала подключите Instagram" }, 400);
    const token = await getToken(db, acct.id);

    if (action === "media") {
      const after = body.after ? `&after=${encodeURIComponent(body.after)}` : "";
      const r = await igFetch(`${GRAPH}/me/media?fields=${mediaFields}&limit=24${after}&access_token=${token}`);
      return json({ items: (r.data ?? []).map(toItem), next: r.paging?.next ? r.paging.cursors?.after : null });
    }

    if (action === "resolve") {
      const m = String(body.url ?? "").match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
      if (!m) return json({ error: "Это не похоже на ссылку на пост Instagram" }, 400);
      const shortcode = m[1];
      let after = "";
      for (let page = 0; page < 8; page++) {
        const r = await igFetch(`${GRAPH}/me/media?fields=${mediaFields}&limit=50${after}&access_token=${token}`);
        const hit = (r.data ?? []).find((x: Record<string, string>) => (x.permalink ?? "").includes(`/${shortcode}`));
        if (hit) return json({ item: toItem(hit) });
        if (!r.paging?.next) break;
        after = `&after=${encodeURIComponent(r.paging.cursors.after)}`;
      }
      return json({ error: `Пост не найден у @${acct.username}. Это должен быть ваш пост (проверены последние 400).` }, 404);
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
