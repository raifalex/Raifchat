import { useState } from "react";
import { Plus, X } from "lucide-react";
import { supabase, ruError, type Automation } from "../supabase";
import Modal from "./Modal";

const DM_LIMIT = 1000;

export default function Editor({
  initial,
  onClose,
  onSaved,
}: {
  initial: Partial<Automation>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [matchMode, setMatchMode] = useState(initial.match_mode ?? "any");
  const [keywords, setKeywords] = useState((initial.keywords ?? []).join(", "));
  const [action, setAction] = useState(initial.action ?? "both");
  const [replies, setReplies] = useState<string[]>(initial.reply_texts?.length ? initial.reply_texts : [""]);
  const [dm, setDm] = useState(initial.dm_text ?? "");
  const [oncePerUser, setOncePerUser] = useState(initial.once_per_user ?? true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const wantsReply = action !== "dm";
  const wantsDm = action !== "reply";

  const save = async () => {
    setErr("");
    const kw = keywords.split(/[,\n]/).map((k) => k.trim()).filter(Boolean);
    const rt = replies.map((r) => r.trim()).filter(Boolean);
    if (matchMode === "keywords" && kw.length === 0) return setErr("Укажите хотя бы одно слово.");
    if (wantsReply && rt.length === 0) return setErr("Напишите текст ответа в комментарии.");
    if (wantsDm && !dm.trim()) return setErr("Напишите текст личного сообщения.");

    const row = {
      account_id: initial.account_id,
      media_id: initial.media_id,
      permalink: initial.permalink,
      caption: initial.caption,
      thumbnail_url: initial.thumbnail_url,
      enabled: initial.enabled ?? true,
      match_mode: matchMode,
      keywords: matchMode === "keywords" ? kw : [],
      action,
      reply_texts: wantsReply ? rt : [],
      dm_text: wantsDm ? dm.trim() : "",
      once_per_user: oncePerUser,
    };

    setBusy(true);
    const { error } = initial.id
      ? await supabase.from("ar_automations").update(row).eq("id", initial.id)
      : await supabase.from("ar_automations").insert(row);
    setBusy(false);
    if (error) return setErr(ruError(error));
    onSaved();
  };

  const Choice = <T extends string>({ value, current, set, children }: { value: T; current: T; set: (v: T) => void; children: React.ReactNode }) => (
    <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${current === value ? "border-neutral-900 bg-neutral-50" : "border-neutral-200"}`}>
      <input type="radio" className="mt-0.5" checked={current === value} onChange={() => set(value)} />
      <span>{children}</span>
    </label>
  );

  return (
    <Modal title={initial.id ? "Настройки поста" : "Новый пост"} onClose={onClose}>
      <div className="space-y-5">
        <div className="flex gap-3">
          {initial.thumbnail_url && <img src={initial.thumbnail_url} alt="" className="h-14 w-14 rounded-lg object-cover" />}
          <p className="line-clamp-3 text-sm text-neutral-600">{initial.caption || "Без подписи"}</p>
        </div>

        <div className="space-y-2">
          <div className="label">1. На какие комментарии реагировать</div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice value="any" current={matchMode} set={setMatchMode}>На любой комментарий</Choice>
            <Choice value="keywords" current={matchMode} set={setMatchMode}>Только если есть слово</Choice>
          </div>
          {matchMode === "keywords" && (
            <div>
              <input className="input" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="цена, хочу, прайс" />
              <p className="mt-1 text-xs text-neutral-500">
                Через запятую. Регистр не важен. Слово ищется внутри текста: «цена» сработает и на «Какая цена?».
              </p>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="label">2. Что сделать</div>
          <div className="grid gap-2 sm:grid-cols-3">
            <Choice value="reply" current={action} set={setAction}>Ответить в комментарии</Choice>
            <Choice value="dm" current={action} set={setAction}>Отправить в личку</Choice>
            <Choice value="both" current={action} set={setAction}>И то, и другое</Choice>
          </div>
        </div>

        {wantsReply && (
          <div className="space-y-2">
            <div className="label">Ответ в комментарии</div>
            {replies.map((r, i) => (
              <div key={i} className="flex gap-2">
                <input
                  className="input"
                  value={r}
                  onChange={(e) => setReplies(replies.map((x, j) => (j === i ? e.target.value : x)))}
                  placeholder={i === 0 ? "{username}, отправили вам всё в личку 💌" : "Ещё вариант ответа"}
                />
                {replies.length > 1 && (
                  <button className="btn-ghost px-2" onClick={() => setReplies(replies.filter((_, j) => j !== i))} aria-label="Убрать">
                    <X size={16} />
                  </button>
                )}
              </div>
            ))}
            <button className="btn-ghost text-xs" onClick={() => setReplies([...replies, ""])} disabled={replies.length >= 5}>
              <Plus size={14} /> Добавить вариант
            </button>
            <p className="text-xs text-neutral-500">
              Если вариантов несколько, каждый раз выбирается случайный. Одинаковые ответы подряд Instagram может посчитать спамом.
            </p>
          </div>
        )}

        {wantsDm && (
          <div className="space-y-1">
            <div className="label">Личное сообщение</div>
            <textarea
              className="input min-h-28"
              maxLength={DM_LIMIT}
              value={dm}
              onChange={(e) => setDm(e.target.value)}
              placeholder={"Привет! Вот ссылка на прайс: https://…"}
            />
            <p className="text-xs text-neutral-500">
              {dm.length}/{DM_LIMIT}. Instagram разрешает одно сообщение на комментарий и только в течение 7 дней после него.
            </p>
          </div>
        )}

        <p className="text-xs text-neutral-500">
          <code className="rounded bg-neutral-100 px-1">{"{username}"}</code> заменится на @ник комментатора.
        </p>

        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={oncePerUser} onChange={(e) => setOncePerUser(e.target.checked)} />
          <span>
            Отвечать каждому человеку только один раз
            <span className="block text-xs text-neutral-500">Рекомендуется: защищает от спама, если человек пишет несколько комментариев.</span>
          </span>
        </label>

        {err && <p className="text-sm text-red-600">{err}</p>}

        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Отмена</button>
          <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</button>
        </div>
      </div>
    </Modal>
  );
}
