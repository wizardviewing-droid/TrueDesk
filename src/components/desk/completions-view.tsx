import { FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { completionsFolder, packDate, type CompletionPack } from "@/lib/desk/completions";
import { listPackFolders, openFolder, pickFolderPath } from "@/lib/desk/desktop";
import { useDesk } from "@/lib/desk/store";

let cached: { folder: string; at: number; packs: CompletionPack[]; error: string } | null = null;

export async function readCompletionPacks(folder: string): Promise<{ packs: CompletionPack[]; error: string }> {
  const now = Date.now();
  if (cached && cached.folder === folder && now - cached.at < 20000) return { packs: cached.packs, error: cached.error };
  try {
    const rows = await listPackFolders(folder);
    const packs = rows.flatMap((row) => {
      const date = packDate(row.name);
      return date ? [{ name: row.name, path: row.path, date }] : [];
    });
    cached = { folder, at: now, packs, error: "" };
    return { packs, error: "" };
  } catch (reason) {
    const error = reason instanceof Error ? reason.message : "That folder could not be read.";
    cached = { folder, at: now, packs: [], error };
    return { packs: [], error };
  }
}

export function useCompletionPacks(folder: string) {
  const [packs, setPacks] = useState<CompletionPack[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancel = false;
    void readCompletionPacks(folder).then((result) => {
      if (cancel) return;
      setPacks(result.packs);
      setError(result.error);
    });
    return () => {
      cancel = true;
    };
  }, [folder]);
  return { packs, error };
}

export function CompletionsView({ onBack }: { onBack: () => void }) {
  const data = useDesk((s) => s.data);
  const setCompletionsPath = useDesk((s) => s.setCompletionsPath);
  const showToast = useDesk((s) => s.showToast);
  const folder = completionsFolder(data?.completionsPath);
  const { packs, error } = useCompletionPacks(folder);
  const [draft, setDraft] = useState(folder);
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const todays = packs.filter((pack) => pack.date === todayIso);

  async function open(target: string) {
    try {
      await openFolder(target);
    } catch (reason) {
      showToast(reason instanceof Error ? reason.message : "That folder could not be opened.");
    }
  }

  if (!data) return null;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="btn btn-ghost h-9 min-h-9 w-fit px-3" onClick={onBack}>Back</button>
        <button type="button" className="btn btn-navy" onClick={() => void open(folder)}>
          <FolderOpen className="size-4" aria-hidden="true" />
          Open folder
        </button>
      </div>
      <section className="card p-5">
        <h2 className="text-2xl font-semibold text-navy">Completions today · {todays.length}</h2>
        <p className="mt-1 text-sm text-muted">Each folder that starts with today's date is one pack. Delayed folders are not counted.</p>
        {error ? <p className="mt-3 text-sm font-semibold text-coral">{error}</p> : null}
        {todays.length ? (
          <ul className="mt-4 grid gap-2">
            {todays.map((pack) => (
              <li key={pack.path}>
                <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-paper px-3 text-left font-medium text-navy" onClick={() => void open(pack.path)}>
                  <FolderOpen className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{pack.name}</span>
                  <span className="ml-auto text-sm text-muted">Open</span>
                </button>
              </li>
            ))}
          </ul>
        ) : error ? null : (
          <p className="mt-4 text-sm text-muted">No completion packs for today.</p>
        )}
      </section>
      <section className="card grid gap-3 p-5">
        <h2 className="text-lg font-semibold text-navy">Folder</h2>
        <p className="text-sm text-muted">Changing this updates the folder for every desk.</p>
        <input className="input" value={draft} onChange={(event) => setDraft(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              void pickFolderPath(draft).then((picked) => {
                if (typeof picked === "object") setDraft(picked.path);
              });
            }}
          >
            Browse
          </button>
          <button type="button" className="btn btn-navy" onClick={() => setCompletionsPath(draft)}>Save for everyone</button>
        </div>
      </section>
    </div>
  );
}
