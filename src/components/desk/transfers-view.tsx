import { format } from "date-fns";
import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { cx } from "@/lib/cx";
import { parseISODate } from "@/lib/desk/dates";
import { deleteSavedSheet, filesFromPath, listFolder, pickFilePath, saveNamedSheet } from "@/lib/desk/desktop";
import { deskDisk } from "@/lib/desk/disk";
import { useDesk } from "@/lib/desk/store";
import { bytesToBase64 } from "@/lib/desk/tools-run";
import {
  TRANSFER_BANDS,
  TRANSFER_PATHS,
  emptyMemory,
  money,
  parseMemory,
  parseSavedSheet,
  parseTransferReport,
  recentTransferSheets,
  transferFileName,
  transferWorkbook,
  withMemory,
  type TransferBand,
  type TransferMemory,
  type TransferRow,
} from "@/lib/desk/transfers";
import type { DeskTool } from "@/lib/desk/types";

const TILE: Record<string, string> = {
  all: "border-navy bg-navy text-paper",
  ready: "border-[#1f6b3a] bg-[#1f6b3a] text-white",
  short: "border-[#b42318] bg-[#b42318] text-white",
  matched: "border-[#c45c12] bg-[#e07a2f] text-white",
  review: "border-[#8a6a12] bg-[#a68400] text-white",
  settled: "border-[#5c4d99] bg-[#5c4d99] text-white",
};

export function TransfersDesk({ tool }: { tool: DeskTool }) {
  const tasks = useDesk((s) => s.data?.tasks ?? []);
  const createTask = useDesk((s) => s.createTask);
  const addNote = useDesk((s) => s.addNote);
  const openTask = useDesk((s) => s.openTask);
  const showToast = useDesk((s) => s.showToast);
  const sheetFolder = tool.lookups?.find((item) => item.id === "sheets")?.path || TRANSFER_PATHS.sheets;
  const memoryRef = useRef<TransferMemory>(emptyMemory());
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [band, setBand] = useState<TransferBand | "all" | null>(null);
  const [pending, setPending] = useState<TransferRow | null>(null);
  const [taskNote, setTaskNote] = useState("");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archive, setArchive] = useState<{ name: string; path: string }[]>([]);
  const [archived, setArchived] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ name: string; path: string } | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [loaded, setLoaded] = useState("");
  const [loadId, setLoadId] = useState(0);
  const [hot, setHot] = useState(false);

  async function readReport(file: File) {
    setBusy(true);
    setNote("");
    try {
      const parsed = parseTransferReport(await file.arrayBuffer());
      if (!parsed.length) throw new Error("That file has no matters. Drop the client to office transfer report.");
      const memory = parseMemory(await deskDisk().readTransfers());
      const joined = withMemory(parsed, memory);
      const nextMemory: TransferMemory = {
        savedAt: new Date().toISOString(),
        matters: parsed.map((row) => row.matter),
        names: { ...memory.names, ...Object.fromEntries(parsed.map((row) => [row.matter, row.client])) },
        comments: memory.comments,
      };
      memoryRef.current = nextMemory;
      setRows(joined.rows);
      setBand("all");
      setLoaded(file.name);
      setLoadId((value) => value + 1);
      setArchived(false);
      await deskDisk().writeTransfers(JSON.stringify(nextMemory));
      setNote(await saveSheet(joined.rows));
    } catch (error) {
      setNote(error instanceof Error ? error.message : "That report could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function openArchive(path: string, name: string) {
    setBusy(true);
    setNote("");
    setArchiveOpen(false);
    try {
      const files = await filesFromPath(path);
      const file = files[0];
      if (!file) throw new Error("That sheet could not be read.");
      const saved = parseSavedSheet(await file.arrayBuffer());
      if (!saved.rows.length) throw new Error("That sheet has no matters.");
      const memory = parseMemory(await deskDisk().readTransfers());
      memoryRef.current = memory;
      const joined = withMemory(saved.rows, memory);
      setRows(joined.rows.map((row) => ({ ...row, comment: memory.comments[row.matter] || saved.comments[row.matter] || "" })));
      setBand("all");
      setLoaded(name);
      setLoadId((value) => value + 1);
      setArchived(true);
      setNote("This is a saved sheet. A comment you change is kept for the next report.");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "That sheet could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  async function showArchive() {
    const folder = sheetFolder.trim();
    if (!folder) {
      setNote("Choose the sheet folder in settings. Each day's sheet is kept there for a month.");
      return;
    }
    setBusy(true);
    try {
      const files = recentTransferSheets(await listFolder(folder));
      setArchive(files);
      setArchiveOpen(true);
      if (!files.length) setNote("No saved sheets from the last month yet. Today's sheet is kept when you load a report.");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The archive could not be read.");
    } finally {
      setBusy(false);
    }
  }

  async function removeSheet(item: { name: string; path: string }) {
    setBusy(true);
    try {
      await deleteSavedSheet(sheetFolder, item.path);
      setArchive((current) => current.filter((row) => row.path !== item.path));
      if (loaded === item.name) {
        setRows([]);
        setBand(null);
        setArchived(false);
      }
      setNote(`${item.name} was deleted.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "That file could not be deleted.");
    } finally {
      setPendingDelete(null);
      setBusy(false);
    }
  }

  async function load(path: string) {
    const target = path.trim();
    if (!target) {
      setNote("Drop the raw report, or choose a file.");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const files = await filesFromPath(target);
      const file = files[0];
      if (!file) throw new Error("That report could not be read. Drop the file instead.");
      setBusy(false);
      await readReport(file);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "That report could not be loaded.");
      setBusy(false);
    }
  }

  async function saveSheet(nextRows: TransferRow[]) {
    const folder = sheetFolder.trim();
    if (!folder) return "Comments are kept. Choose a folder in settings and the daily sheet will be saved there.";
    const name = transferFileName();
    try {
      const saved = await saveNamedSheet(folder, name, bytesToBase64(transferWorkbook(nextRows)));
      return `Today's sheet saved to ${saved}`;
    } catch (error) {
      return error instanceof Error ? error.message : "Today's sheet could not be saved.";
    }
  }

  async function commitComment(matter: string, comment: string) {
    const memory = memoryRef.current;
    const nextMemory: TransferMemory = {
      ...memory,
      savedAt: new Date().toISOString(),
      comments: { ...memory.comments, [matter]: comment },
    };
    memoryRef.current = nextMemory;
    const nextRows = rows.map((row) => (row.matter === matter ? { ...row, comment } : row));
    setRows(nextRows);
    try {
      await deskDisk().writeTransfers(JSON.stringify(nextMemory));
      setNote(archived ? "Comment kept. It will come through on the next report." : await saveSheet(nextRows));
    } catch (error) {
      showToast(error instanceof Error ? error.message : "That comment could not be saved.");
    }
  }

  async function chooseFile() {
    const picked = await pickFilePath();
    if (picked === "cancel") return;
    if (picked === "unavailable") {
      setNote("Choosing a file works in the Windows app. Set the report path in settings.");
      return;
    }
    await load(picked.path);
  }

  const needle = query.trim().toLowerCase();
  const shown = rows.filter((row) => {
    if (band && band !== "all" && !row.bands.includes(band)) return false;
    if (!needle) return true;
    return [row.matter, row.client, row.matterType, row.worktype, row.comment].join(" ").toLowerCase().includes(needle);
  });
  function tileMoney(id: TransferBand | "all") {
    const list = id === "all" ? rows : rows.filter((row) => row.bands.includes(id));
    const total = list.reduce((sum, row) => sum + (id === "short" ? row.gap : id === "review" ? row.bills : id === "matched" || id === "settled" ? row.clientBalance : row.canTransfer), 0);
    return `${list.length} · ${money(total)}`;
  }

  function taskTitle(row: TransferRow) {
    const amount = row.canTransfer || row.gap;
    return amount ? `Transfer ${money(amount)} on ${row.matter}` : `Transfer on ${row.matter}`;
  }

  const sheet = (
    <TransferSheet
      key={loadId}
      rows={shown}
      tasks={tasks}
      onComment={(matter, comment) => void commitComment(matter, comment)}
      onTask={(row) => {
        const existing = tasks.find((task) => task.matter === row.matter && task.status !== "done");
        if (existing) {
          openTask(existing.id);
          return;
        }
        setTaskNote("");
        setPending(row);
      }}
    />
  );
  function takeFiles(list: FileList | File[]) {
    const file = [...list].find((item) => /\.(xls|xlsx|xlsm|xlsb|csv)$/i.test(item.name));
    if (!file) {
      setNote("Drop the raw transfer report. It is the spreadsheet from the accounts system.");
      return;
    }
    void readReport(file);
  }

  const sure = pendingDelete ? (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-card p-5 text-navy shadow-lg">
        <p className="text-lg font-semibold">Are you sure?</p>
        <p className="mt-2 text-sm">Delete {pendingDelete.name}? It will be removed from the save folder.</p>
        <div className="mt-4 flex gap-2">
          <button type="button" className="btn btn-navy" disabled={busy} onClick={() => void removeSheet(pendingDelete)}>Delete</button>
          <button type="button" className="btn btn-ghost" onClick={() => setPendingDelete(null)}>Cancel</button>
        </div>
      </div>
    </div>
  ) : null;

  if (rows.length) {
    return (
      <div className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          <button type="button" className="btn btn-ghost" onClick={() => { setRows([]); setBand(null); setPending(null); setArchiveOpen(false); }}>Close</button>
          <p className="font-semibold text-navy">{loaded}</p>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void showArchive()}>Archive</button>
          <p className="text-sm text-muted">Sheets save to {sheetFolder}. Change the folder in Settings.</p>
          <input className="input ml-auto max-w-xs" placeholder="Search matter or client" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <div className="flex gap-2 overflow-x-auto px-3 py-2">
          {TRANSFER_BANDS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={cx("shrink-0 rounded-lg border-2 px-3 py-2 text-left", TILE[item.id], band === item.id ? "ring-2 ring-navy ring-offset-2" : "")}
              onClick={() => setBand(item.id)}
            >
              <span className="block text-sm font-semibold">{item.title}</span>
              <span className="block text-sm font-semibold tabular-nums">{tileMoney(item.id)}</span>
            </button>
          ))}
        </div>
        {archiveOpen ? (
          <div className="flex max-h-40 flex-wrap gap-2 overflow-auto border-b border-line px-3 py-2">
            {archive.length ? archive.map((item) => (
              <div key={item.path} className="flex items-center gap-1 rounded-md border border-line bg-card pr-1">
                <button type="button" className="btn btn-ghost" onClick={() => void openArchive(item.path, item.name)}>
                  {item.name.replace(/\.xlsx$/i, "")}
                </button>
                <button type="button" className="px-2 text-sm font-semibold text-[#b42318]" onClick={() => setPendingDelete(item)}>Delete</button>
              </div>
            )) : <p className="text-sm text-muted">No sheets from the last month.</p>}
          </div>
        ) : null}
        {note ? <p className="px-3 pb-1 text-sm text-navy">{note}</p> : null}
        <div className="min-h-0 flex-1 overflow-hidden">{sheet}</div>
        {pending ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-navy/40 p-4">
            <div className="w-full max-w-md rounded-xl bg-card p-5 text-navy shadow-lg">
              <p className="text-lg font-semibold">Add this task?</p>
              <p className="mt-2 text-sm">{pending.matter} · {pending.client}</p>
              <p className="mt-1 text-sm text-muted">{taskTitle(pending)}</p>
              <label className="mt-3 block">
                <span className="label">Note (optional)</span>
                <textarea className="input mt-1 min-h-20 py-2" value={taskNote} onChange={(event) => setTaskNote(event.target.value)} />
              </label>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  className="btn btn-navy"
                  onClick={() => {
                    const id = createTask({ title: taskTitle(pending), matter: pending.matter, client: pending.client }, false);
                    if (id && taskNote.trim()) addNote(id, taskNote.trim());
                    showToast("Task added.");
                    setTaskNote("");
                    setPending(null);
                  }}
                >
                  Add task
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => { setTaskNote(""); setPending(null); }}>Cancel</button>
              </div>
            </div>
          </div>
        ) : null}
        {sure}
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <label
        className={cx(
          "relative block cursor-pointer overflow-hidden rounded-2xl border border-dashed border-navy/20 bg-linear-to-b from-paper to-card px-6 py-10 text-center",
          hot && "border-gold bg-gold/15",
        )}
        onDragOver={(event) => {
          event.preventDefault();
          setHot(true);
        }}
        onDragLeave={() => setHot(false)}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setHot(false);
          takeFiles(event.dataTransfer.files);
        }}
      >
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-navy text-gold shadow-sm">
          <Upload className="size-6" aria-hidden="true" />
        </span>
        <span className="mt-3 block text-lg font-semibold text-navy">{busy ? "Reading the report…" : "Drop the raw transfer report"}</span>
        <span className="mt-1 block text-sm text-muted">The accounts spreadsheet, as it comes out. Comments already saved come back onto the same matter. Sheets save to {sheetFolder}. Change the folder in Settings.</span>
        <input
          className="sr-only"
          type="file"
          accept=".xls,.xlsx,.xlsm,.xlsb,.csv"
          onChange={(event) => {
            if (event.target.files?.length) takeFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void chooseFile()}>
          Choose a file
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void showArchive()}>
          Archive
        </button>
      </div>
      {archiveOpen ? (
        <div className="flex flex-wrap gap-2">
          {archive.length ? archive.map((item) => (
            <div key={item.path} className="flex items-center gap-1 rounded-md border border-line bg-card pr-1">
              <button type="button" className="btn btn-ghost" onClick={() => void openArchive(item.path, item.name)}>
                {item.name.replace(/\.xlsx$/i, "")}
              </button>
              <button type="button" className="px-2 text-sm font-semibold text-[#b42318]" onClick={() => setPendingDelete(item)}>Delete</button>
            </div>
          )) : <p className="text-sm text-muted">No sheets from the last month.</p>}
        </div>
      ) : null}
      {note ? <p className="text-sm text-navy">{note}</p> : null}
      {sure}
    </div>
  );
}

function TransferSheet({
  rows,
  tasks,
  onComment,
  onTask,
}: {
  rows: TransferRow[];
  tasks: { id: string; matter: string; status: string }[];
  onComment: (matter: string, comment: string) => void;
  onTask: (row: TransferRow) => void;
}) {
  return (
    <div className="transfer-sheet">
      <div className="transfer-head">
        {["Matter", "Client", "Type", "Unpaid bill", "Unpaid disbs", "Unpaid PL", "Office", "Client balance", "Can transfer", "Leave on client", "Settled", "Labels", "Comment", "Task"].map((title) => (
          <div key={title} className="cell cell-head">{title}</div>
        ))}
      </div>
      {rows.length === 0 ? <p className="px-3 py-6 text-sm text-muted">Nothing in this category.</p> : rows.map((row) => {
        const open = tasks.find((task) => task.matter === row.matter && task.status !== "done");
        const labels = [row.fresh ? "New" : "", row.linked ? "Linked" : "", ...row.bands.map(bandLabel)].filter(Boolean).join(" · ");
        return (
          <div key={row.matter} className={cx("transfer-row", rowTone(row))}>
            <div className="cell font-semibold">{row.matter}</div>
            <div className="cell"><span className="truncate">{row.client}</span></div>
            <div className="cell"><span className="truncate">{row.matterType}</span></div>
            <div className="cell justify-end">{money(row.bills)}</div>
            <div className="cell justify-end">{money(row.disbs)}</div>
            <div className="cell justify-end">{money(row.pl)}</div>
            <div className="cell justify-end">{money(row.office)}</div>
            <div className="cell justify-end">{money(row.clientBalance)}</div>
            <div className="cell justify-end font-semibold">{money(row.canTransfer)}</div>
            <div className="cell justify-end">{money(row.leave)}</div>
            <div className="cell">{row.settled ? format(parseISODate(row.settled), "d MMM yyyy") : ""}</div>
            <div className="cell text-xs font-semibold">{labels}</div>
            <div className="cell">
              <input
                className="w-full bg-transparent outline-none"
                aria-label={`Comment for ${row.matter}`}
                defaultValue={row.comment}
                onBlur={(event) => {
                  if (event.target.value !== row.comment) onComment(row.matter, event.target.value);
                }}
              />
            </div>
            <div className="cell">
              <button type="button" className="text-sm font-semibold text-navy" onClick={() => onTask(row)}>
                {open ? "Open" : "Add task"}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function bandLabel(band: TransferBand): string {
  if (band === "ready") return "Ready";
  if (band === "short") return "Short";
  if (band === "matched") return "Balances match";
  if (band === "review") return "To review";
  return "Settled";
}

function rowTone(row: TransferRow): string {
  if (row.bands.includes("ready")) return "is-ready";
  if (row.bands.includes("short")) return "is-short";
  if (row.bands.includes("matched")) return "is-exact";
  if (row.bands.includes("review")) return "is-review";
  if (row.bands.includes("settled")) return "is-disbs";
  return "";
}
