import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Instagram, LogOut, Plus, Pause, Play, Pencil, Trash2, ExternalLink, MessageCircle, Send } from "lucide-react";
import { supabase, igApi, ruError, MAX_ACTIVE, type Automation, type IgAccount, type Media } from "../supabase";
import PostPicker from "./PostPicker";
import Editor from "./Editor";
import Activity from "./Activity";
import Invites from "./Invites";

const ACTION_LABEL = { reply: "Ответ в комментарии", dm: "Личное сообщение", both: "Комментарий + личное сообщение" };

export default function Dashboard({ session }: { session: Session }) {
  const [account, setAccount] = useState<IgAccount | null | undefined>(undefined);
  const [isAdmin, setIsAdmin] = useState(false);
  const [autos, setAutos] = useState<Automation[]>([]);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<Partial<Automation> | null>(null);
  const [connecting, setConnecting] = useState(false);

  const loadAutos = useCallback(async () => {
    const { data } = await supabase.from("ar_automations").select("*").order("created_at", { ascending: false });
    setAutos((data as Automation[]) ?? []);
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("ig_connected")) setBanner({ ok: true, text: "Instagram подключён." });
    if (q.get("ig_error")) setBanner({ ok: false, text: `Не удалось подключить Instagram: ${q.get("ig_error")}` });
    if (q.toString()) window.history.replaceState(null, "", window.location.pathname);

    igApi<{ account: IgAccount | null }>("status")
      .then((r) => setAccount(r.account))
      .catch((e) => {
        setAccount(null);
        setBanner({ ok: false, text: ruError(e) });
      });
    supabase.from("ar_profiles").select("is_admin").eq("id", session.user.id).maybeSingle()
      .then(({ data }) => setIsAdmin(!!data?.is_admin));
    loadAutos();
  }, [session.user.id, loadAutos]);

  const connect = async () => {
    setConnecting(true);
    try {
      const { url } = await igApi<{ url: string }>("oauth_start", { return_to: window.location.href });
      window.location.href = url;
    } catch (e) {
      setBanner({ ok: false, text: ruError(e) });
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    if (!account || !confirm(`Отключить @${account.username}? Все настроенные посты будут удалены.`)) return;
    await supabase.from("ar_ig_accounts").delete().eq("id", account.id);
    setAccount(null);
    setAutos([]);
  };

  const toggle = async (a: Automation) => {
    const { error } = await supabase.from("ar_automations").update({ enabled: !a.enabled }).eq("id", a.id);
    if (error) return setBanner({ ok: false, text: ruError(error) });
    loadAutos();
  };

  const remove = async (a: Automation) => {
    if (!confirm("Удалить этот пост из автоответов? История тоже удалится.")) return;
    await supabase.from("ar_automations").delete().eq("id", a.id);
    loadAutos();
  };

  const onPicked = (m: Media) => {
    setPicking(false);
    const existing = autos.find((a) => a.media_id === m.id);
    if (existing) return setEditing(existing);
    setEditing({
      account_id: account!.id,
      media_id: m.id,
      permalink: m.permalink,
      caption: m.caption,
      thumbnail_url: m.thumbnail_url,
      enabled: true,
      match_mode: "any",
      keywords: [],
      action: "both",
      reply_texts: [],
      dm_text: "",
      once_per_user: true,
    });
  };

  const activeCount = autos.filter((a) => a.enabled).length;

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Raifchat</h1>
        <div className="flex items-center gap-3 text-sm text-neutral-500">
          <span className="hidden sm:inline">{session.user.email}</span>
          <button className="btn-ghost" onClick={() => supabase.auth.signOut()}>
            <LogOut size={16} /> Выйти
          </button>
        </div>
      </header>

      {banner && (
        <div className={`rounded-lg p-3 text-sm ${banner.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>
          {banner.text}
          <button className="float-right opacity-60" onClick={() => setBanner(null)}>✕</button>
        </div>
      )}

      <section className="card flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Instagram className="text-pink-600" />
          {account === undefined ? (
            <span className="text-neutral-500">Проверяем подключение…</span>
          ) : account ? (
            <div>
              <div className="font-medium">@{account.username}</div>
              <div className="text-xs text-neutral-500">
                Подключено
                {account.token_expires_at &&
                  ` · доступ продлевается автоматически (до ${new Date(account.token_expires_at).toLocaleDateString("ru-RU")})`}
              </div>
            </div>
          ) : (
            <div>
              <div className="font-medium">Instagram не подключён</div>
              <div className="text-xs text-neutral-500">Нужен профессиональный аккаунт (Бизнес или Автор)</div>
            </div>
          )}
        </div>
        {account ? (
          <button className="btn-danger" onClick={disconnect}>Отключить</button>
        ) : (
          <button className="btn-primary" onClick={connect} disabled={connecting || account === undefined}>
            {connecting ? "Переходим в Instagram…" : "Подключить Instagram"}
          </button>
        )}
      </section>

      {account && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">
              Посты <span className="text-sm font-normal text-neutral-500">активно {activeCount} из {MAX_ACTIVE}</span>
            </h2>
            <button className="btn-primary" onClick={() => setPicking(true)}>
              <Plus size={16} /> Добавить пост
            </button>
          </div>

          {autos.length === 0 && (
            <div className="card text-center text-neutral-500">
              Пока нет постов. Нажмите «Добавить пост», выберите публикацию и настройте ответ.
            </div>
          )}

          {autos.map((a) => (
            <div key={a.id} className={`card flex gap-4 ${a.enabled ? "" : "opacity-60"}`}>
              {a.thumbnail_url ? (
                <img src={a.thumbnail_url} alt="" className="h-20 w-20 shrink-0 rounded-lg object-cover" />
              ) : (
                <div className="h-20 w-20 shrink-0 rounded-lg bg-neutral-100" />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${a.enabled ? "bg-green-100 text-green-800" : "bg-neutral-200 text-neutral-600"}`}>
                    {a.enabled ? "Работает" : "На паузе"}
                  </span>
                  {a.permalink && (
                    <a href={a.permalink} target="_blank" rel="noreferrer" className="text-neutral-400 hover:text-neutral-700">
                      <ExternalLink size={14} />
                    </a>
                  )}
                </div>
                <p className="truncate text-sm text-neutral-700">{a.caption || "Без подписи"}</p>
                <p className="text-xs text-neutral-500">
                  {a.match_mode === "any" ? "Любой комментарий" : `Слова: ${a.keywords.join(", ")}`}
                  {" → "}
                  <span className="inline-flex items-center gap-1">
                    {a.action !== "dm" && <MessageCircle size={12} />}
                    {a.action !== "reply" && <Send size={12} />}
                    {ACTION_LABEL[a.action]}
                  </span>
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-start">
                <button className="btn-ghost px-2" title={a.enabled ? "Пауза" : "Включить"} onClick={() => toggle(a)}>
                  {a.enabled ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <button className="btn-ghost px-2" title="Изменить" onClick={() => setEditing(a)}>
                  <Pencil size={16} />
                </button>
                <button className="btn-danger px-2" title="Удалить" onClick={() => remove(a)}>
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {account && autos.length > 0 && <Activity automations={autos} />}
      {isAdmin && <Invites userId={session.user.id} />}

      {picking && <PostPicker onClose={() => setPicking(false)} onPick={onPicked} />}
      {editing && (
        <Editor
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            loadAutos();
          }}
        />
      )}
    </div>
  );
}
