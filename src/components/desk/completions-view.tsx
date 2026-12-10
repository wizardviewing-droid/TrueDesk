import { FolderOpen, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { completionsFolder, packDate, type CompletionPack } from "@/lib/desk/completions";
import { addDays, todayISO } from "@/lib/desk/dates";
import { listPackFolders, openFolder, pickFolderPath } from "@/lib/desk/desktop";
import { useDesk } from "@/lib/desk/store";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function packBits(name: string): { when: string; ref: string } {
  const match = name.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s*(.*)$/);
  if (!match) return { when: "", ref: name };
  const month = MONTHS[Number(match[2]) - 1] ?? match[2];
  return { when: `${Number(match[1])} ${month} ${match[3]}`, ref: match[4].trim() || "Pack" };
}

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
  const showToast = useDesk((s) => s.showToast);
  const folder = completionsFolder(data?.completionsPath);
  const { packs, error } = useCompletionPacks(folder);
  const [settings, setSettings] = useState(false);
  const todayIso = todayISO();
  const tomorrowIso = addDays(todayIso, 1);
  const todays = packs.filter((pack) => pack.date === todayIso);
  const tomorrows = packs.filter((pack) => pack.date === tomorrowIso);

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
        <button type="button" className="btn btn-ghost" onClick={() => setSettings(true)}>
          <Settings className="size-4" aria-hidden="true" />
          Settings
        </button>
        <button type="button" className="btn btn-navy" onClick={() => void open(folder)}>
          <FolderOpen className="size-4" aria-hidden="true" />
          Open folder
        </button>
      </div>
      {error ? <p className="card px-5 py-4 text-sm font-semibold text-coral">{error}</p> : null}
      <PackList title={`Today · ${todays.length}`} packs={todays} empty={error ? "" : "No completion packs for today."} onOpen={(path) => void open(path)} />
      <PackList title={`Tomorrow · ${tomorrows.length}`} packs={tomorrows} empty={error ? "" : "No completion packs for tomorrow."} onOpen={(path) => void open(path)} />
      {settings ? <CompletionsSettings folder={folder} onClose={() => setSettings(false)} /> : null}
    </div>
  );
}

function PackList({ title, packs, empty, onOpen }: { title: string; packs: CompletionPack[]; empty: string; onOpen: (path: string) => void }) {
  return (
    <section className="card p-5">
      <h2 className="text-2xl font-semibold text-navy">{title}</h2>
      {packs.length === 0 ? (
        empty ? <p className="mt-3 text-sm text-muted">{empty}</p> : null
      ) : (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {packs.map((pack) => {
            const bits = packBits(pack.name);
            return (
              <li key={pack.path}>
                <button type="button" className="flex min-h-28 w-full flex-col items-start rounded-2xl bg-linear-to-br from-[#f3f8ff] to-[#d9ebff] px-4 py-4 text-left shadow-sm" onClick={() => onOpen(pack.path)}>
                  <span className="text-xs font-semibold tracking-wide text-muted uppercase">{bits.when}</span>
                  <span className="mt-1 text-2xl font-semibold tracking-tight text-navy">{bits.ref}</span>
                  <span className="mt-auto flex items-center gap-1 pt-3 text-sm font-semibold text-sky">
                    <FolderOpen className="size-4" aria-hidden="true" />
                    Open
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function CompletionsSettings({ folder, onClose }: { folder: string; onClose: () => void }) {
  const setCompletionsPath = useDesk((s) => s.setCompletionsPath);
  const [draft, setDraft] = useState(folder);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy/45 p-4" role="dialog" aria-label="Completions settings">
      <div className="card grid w-full max-w-lg gap-3 p-5">
        <h2 className="text-xl font-semibold text-navy">Completions settings</h2>
        <p className="text-sm text-muted">Changing this updates the folder for every desk.</p>
        <input className="input" value={draft} onChange={(event) => setDraft(event.target.value)} />
        <div className="flex flex-wrap justify-end gap-2">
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
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-navy" onClick={() => { setCompletionsPath(draft); onClose(); }}>Save for everyone</button>
        </div>
      </div>
    </div>
  );
}
