import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { supabase, type Automation } from "../supabase";

type Ev = {
  id: string;
  automation_id: string;
  commenter_username: string | null;
  comment_text: string | null;
  matched: boolean;
  skipped_reason: string | null;
  replied: boolean;
  dm_sent: boolean;
  error: string | null;
  created_at: string;
};

const REASON: Record<string, string> = {
  no_match: "нет ключевого слова",
  already_answered: "этому человеку уже отвечали",
};

export default function Activity({ automations }: { automations: Automation[] }) {
  const [events, setEvents] = useState<Ev[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    const { data } = await supabase.from("ar_events").select("*").order("created_at", { ascending: false }).limit(50);
    setEvents((data as Ev[]) ?? []);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const thumb = (id: string) => automations.find((a) => a.id === id)?.thumbnail_url;

  const status = (e: Ev) => {
    if (e.skipped_reason) return <span className="text-neutral-500">Пропущено: {REASON[e.skipped_reason] ?? e.skipped_reason}</span>;
    const done = [e.replied && "ответ в комментарии", e.dm_sent && "сообщение в личку"].filter(Boolean).join(" + ");
    return (
      <span>
        {done && <span className="text-green-700">✓ {done}</span>}
        {e.error && <span className="block text-red-600">Ошибка: {e.error}</span>}
      </span>
    );
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Последние комментарии</h2>
        <button className="btn-ghost" onClick={load} disabled={loading}>
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} /> Обновить
        </button>
      </div>
      <div className="card divide-y divide-neutral-100 p-0">
        {events.length === 0 && <p className="p-5 text-center text-sm text-neutral-500">Пока ничего. Как только кто-то прокомментирует пост, это появится здесь.</p>}
        {events.map((e) => (
          <div key={e.id} className="flex gap-3 p-3 text-sm">
            {thumb(e.automation_id) ? (
              <img src={thumb(e.automation_id)!} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
            ) : (
              <div className="h-10 w-10 shrink-0 rounded bg-neutral-100" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-2">
                <span className="font-medium">@{e.commenter_username ?? "?"}</span>
                <span className="shrink-0 text-xs text-neutral-400">{new Date(e.created_at).toLocaleString("ru-RU")}</span>
              </div>
              <p className="truncate text-neutral-700">{e.comment_text}</p>
              <p className="text-xs">{status(e)}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
