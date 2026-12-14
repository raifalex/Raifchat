import { useEffect, useState } from "react";
import { igApi, ruError, type Media } from "../supabase";
import Modal from "./Modal";

export default function PostPicker({ onClose, onPick }: { onClose: () => void; onPick: (m: Media) => void }) {
  const [items, setItems] = useState<Media[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [link, setLink] = useState("");
  const [err, setErr] = useState("");

  const load = async (after?: string) => {
    setLoading(true);
    try {
      const r = await igApi<{ items: Media[]; next: string | null }>("media", after ? { after } : {});
      setItems((prev) => (after ? [...prev, ...r.items] : r.items));
      setNext(r.next);
    } catch (e) {
      setErr(ruError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const byLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setLoading(true);
    try {
      const r = await igApi<{ item: Media }>("resolve", { url: link.trim() });
      onPick(r.item);
    } catch (e) {
      setErr(ruError(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal title="Выберите пост" onClose={onClose} wide>
      <form onSubmit={byLink} className="mb-4 flex gap-2">
        <input
          className="input"
          placeholder="Вставьте ссылку на пост или Reels: https://www.instagram.com/p/…"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        <button className="btn-primary shrink-0" disabled={!link.trim() || loading}>Найти</button>
      </form>
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}

      <p className="mb-2 text-sm text-neutral-500">или выберите из последних публикаций:</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {items.map((m) => (
          <button
            key={m.id}
            onClick={() => onPick(m)}
            className="group relative aspect-square overflow-hidden rounded-lg bg-neutral-100 text-left"
            title={m.caption}
          >
            {m.thumbnail_url && <img src={m.thumbnail_url} alt="" className="h-full w-full object-cover transition group-hover:scale-105" />}
            {m.media_type === "VIDEO" && <span className="absolute right-1 top-1 rounded bg-black/60 px-1 text-[10px] text-white">Reels</span>}
            <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 p-1 text-[11px] text-white">
              {new Date(m.timestamp).toLocaleDateString("ru-RU")}
            </span>
          </button>
        ))}
      </div>
      {loading && <p className="mt-3 text-center text-sm text-neutral-500">Загрузка…</p>}
      {!loading && next && (
        <button className="btn-ghost mt-3 w-full" onClick={() => load(next)}>Показать ещё</button>
      )}
    </Modal>
  );
}
