import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);

export async function igApi<T = any>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("ig-api", { body: { action, ...params } });
  if (error) {
    let msg = error.message;
    try {
      const body = await (error as any).context?.json();
      if (body?.error) msg = body.error;
    } catch { /* keep default */ }
    throw new Error(msg);
  }
  if ((data as any)?.error) throw new Error((data as any).error);
  return data as T;
}

/** Turn Postgres / Supabase errors into Russian text for the user. */
export function ruError(e: unknown): string {
  const m = String((e as any)?.message ?? e);
  if (m.includes("LIMIT_20")) return "Лимит: максимум 20 активных постов. Поставьте один на паузу или удалите.";
  if (m.includes("INVITE_INVALID") || m.includes("Database error saving new user"))
    return "Неверный или уже использованный код приглашения.";
  if (m.includes("duplicate key") && m.includes("account_id")) return "Этот пост уже добавлен.";
  if (m.includes("Invalid login credentials")) return "Неверный email или пароль.";
  if (m.includes("Email not confirmed")) return "Подтвердите email по ссылке из письма.";
  if (m.includes("User already registered")) return "Такой пользователь уже существует. Войдите.";
  if (m.includes("Password should be")) return "Пароль слишком короткий (минимум 6 символов).";
  return m;
}

export type Automation = {
  id: string;
  account_id: string;
  media_id: string;
  permalink: string | null;
  caption: string | null;
  thumbnail_url: string | null;
  enabled: boolean;
  match_mode: "any" | "keywords";
  keywords: string[];
  action: "reply" | "dm" | "both";
  reply_texts: string[];
  dm_text: string;
  once_per_user: boolean;
  created_at: string;
};

export type IgAccount = { id: string; ig_user_id: string; username: string | null; token_expires_at: string | null };

export type Media = {
  id: string;
  caption: string;
  permalink: string;
  thumbnail_url: string | null;
  media_type: string;
  timestamp: string;
};

export const MAX_ACTIVE = 20;
