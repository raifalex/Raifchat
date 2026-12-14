import { useEffect, useState } from "react";
import { Copy, Trash2 } from "lucide-react";
import { supabase, ruError } from "../supabase";

type Invite = { code: string; note: string | null; used_by: string | null; used_at: string | null; created_at: string };

export default function Invites({ userId }: { userId: string }) {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    const { data } = await supabase.from("ar_invites").select("*").order("created_at", { ascending: false });
    setInvites((data as Invite[]) ?? []);
  };

  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    setErr("");
    const { error } = await supabase.from("ar_invites").insert({ created_by: userId, note: note.trim() || null });
    if (error) return setErr(ruError(error));
    setNote("");
    load();
  };

  const remove = async (code: string) => {
    await supabase.from("ar_invites").delete().eq("code", code);
    load();
  };

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Приглашения <span className="text-sm font-normal text-neutral-500">(видно только администратору)</span></h2>
      <div className="card space-y-3">
        <p className="text-sm text-neutral-600">
          Создайте код и отправьте его человеку вместе со ссылкой на это приложение. Он зарегистрируется с этим кодом и подключит свой Instagram.
          Каждый пользователь видит только свои посты.
        </p>
        <div className="flex gap-2">
          <input className="input" placeholder="Для кого (необязательно)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn-primary shrink-0" onClick={create}>Создать код</button>
        </div>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="divide-y divide-neutral-100">
          {invites.map((i) => (
            <div key={i.code} className="flex items-center justify-between gap-2 py-2 text-sm">
              <div>
                <code className="rounded bg-neutral-100 px-2 py-0.5">{i.code}</code>
                {i.note && <span className="ml-2 text-neutral-500">{i.note}</span>}
              </div>
              {i.used_by ? (
                <span className="text-xs text-neutral-400">использован {new Date(i.used_at!).toLocaleDateString("ru-RU")}</span>
              ) : (
                <div className="flex gap-1">
                  <button className="btn-ghost px-2" title="Скопировать" onClick={() => navigator.clipboard.writeText(i.code)}>
                    <Copy size={14} />
                  </button>
                  <button className="btn-danger px-2" title="Удалить" onClick={() => remove(i.code)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
