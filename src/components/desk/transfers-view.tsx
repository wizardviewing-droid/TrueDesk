import { format } from "date-fns";
import { useRef, useState } from "react";
import { cx } from "@/lib/cx";
import { parseISODate } from "@/lib/desk/dates";
import { filesFromPath, pickFilePath, saveNamedSheet } from "@/lib/desk/desktop";
import { deskDisk } from "@/lib/desk/disk";
import { useDesk } from "@/lib/desk/store";
import { bytesToBase64 } from "@/lib/desk/tools-run";
import {
  TRANSFER_BANDS,
  emptyMemory,
  money,
  parseMemory,
  parseTransferReport,
  transferFileName,
  transferWorkbook,
  withMemory,
  type TransferBand,
  type TransferMemory,
  type TransferRow,
} from "@/lib/desk/transfers";
import type { DeskTool } from "@/lib/desk/types";

const BAND_WASH: Record<string, string> = {
  all: "border-navy bg-navy text-paper",
  ready: "border-[#1f6b3a] bg-[#e7f6ec] text-[#14361f]",
  unbilled: "border-[#a68400] bg-[#fff6cc] text-[#5c4a00]",
  disbs: "border-[#1e4f8a] bg-[#e7f0fa] text-[#0c1c4d]",
  exact: "border-[#c45c12] bg-[#fff1e6] text-[#6b3208]",
  settled: "border-[#5c4d99] bg-[#f3f0ff] text-[#2e2850]",
  short: "border-[#b42318] bg-[#fdeceb] text-[#7a1a14]",
  small: "border-[#8a8175] bg-[#f6f4f0] text-[#3f3a34]",
  dropped: "border-line bg-paper text-navy",
};

export function TransfersDesk({ tool }: { tool: DeskTool }) {
  const tasks = useDesk((s) => s.data?.tasks ?? []);
  const createTask = useDesk((s) => s.createTask);
  const openTask = useDesk((s) => s.openTask);
  const showToast = useDesk((s) => s.showToast);
  const reportPath = tool.lookups?.find((item) => item.id === "report")?.path ?? "";
  const sheetFolder = tool.lookups?.find((item) => item.id === "sheets")?.path ?? "";
  const memoryRef = useRef<TransferMemory>(emptyMemory());
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [dropped, setDropped] = useState<{ matter: string; client: string; comment: string }[]>([]);
  const [band, setBand] = useState<TransferBand | "all" | "dropped" | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [loaded, setLoaded] = useState("");
  const [loadId, setLoadId] = useState(0);

  async function load(path: string) {
    const target = path.trim();
    if (!target) {
      setNote("Set the report path in settings, or choose a file.");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const files = await filesFromPath(target);
      const file = files[0];
      if (!file) throw new Error("That report could not be read. Check the file in settings.");
      const parsed = parseTransferReport(await file.arrayBuffer());
      if (!parsed.length) throw new Error("That file has no matters. Use the client to office transfer report.");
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
      setDropped(joined.dropped);
      setBand("all");
      setLoaded(file.name);
      setLoadId((value) => value + 1);
      await deskDisk().writeTransfers(JSON.stringify(nextMemory));
      setNote(await saveSheet(joined.rows, joined.dropped));
    } catch (error) {
      setNote(error instanceof Error ? error.message : "That report could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSheet(nextRows: TransferRow[], nextDropped: { matter: string; client: string; comment: string }[]) {
    const folder = sheetFolder.trim();
    if (!folder) return "Comments are kept. Choose a folder in settings and the daily sheet will be saved there.";
    const name = transferFileName();
    try {
      const saved = await saveNamedSheet(folder, name, bytesToBase64(transferWorkbook(nextRows, nextDropped)));
      return `Today's sheet saved to ${saved}`;
    } catch (error) {
      return error instanceof Error ? error.message : "Today's sheet could not be saved.";
    }
  }

  async function commitComment(matter: string, comment: string, list: "rows" | "dropped") {
    const memory = memoryRef.current;
    const nextMemory: TransferMemory = {
      ...memory,
      savedAt: new Date().toISOString(),
      comments: { ...memory.comments, [matter]: comment },
    };
    memoryRef.current = nextMemory;
    const nextRows = list === "rows" ? rows.map((row) => (row.matter === matter ? { ...row, comment } : row)) : rows;
    const nextDropped = dropped.map((row) => (row.matter === matter ? { ...row, comment } : row));
    if (list === "rows") setRows(nextRows);
    setDropped(nextDropped);
    try {
      await deskDisk().writeTransfers(JSON.stringify(nextMemory));
      const saved = await saveSheet(nextRows, nextDropped);
      setNote(saved);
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
    if (band && band !== "all" && band !== "dropped" && !row.bands.includes(band)) return false;
    if (!needle) return true;
    return [row.matter, row.client, row.matterType, row.worktype, row.comment].join(" ").toLowerCase().includes(needle);
  });
  const droppedShown = dropped.filter((row) => !needle || [row.matter, row.client, row.comment].join(" ").toLowerCase().includes(needle));

  function tileMoney(id: TransferBand | "all" | "dropped") {
    if (id === "dropped") return dropped.length ? `${dropped.length}` : "0";
    const list = id === "all" ? rows : rows.filter((row) => row.bands.includes(id));
    const total = list.reduce((sum, row) => sum + (id === "short" ? row.gap : row.canTransfer), 0);
    return `${list.length} · ${money(total)}`;
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-navy" disabled={busy} onClick={() => void load(reportPath)}>
          {busy ? "Loading…" : "Load today's report"}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void chooseFile()}>
          Choose a file
        </button>
        <p className="text-sm text-muted">{loaded ? `Loaded ${loaded}` : reportPath || "No report path yet. Set one in settings."}</p>
      </div>
      {note ? <p className="text-sm text-navy">{note}</p> : null}
      {rows.length ? (
        <>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {TRANSFER_BANDS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={cx("rounded-xl border px-3 py-3 text-left", band === item.id ? BAND_WASH[item.id] : "border-line bg-card text-navy")}
                onClick={() => setBand(item.id)}
              >
                <span className="block text-sm font-semibold">{item.title}</span>
                <span className={cx("mt-1 block text-lg font-semibold tabular-nums", band === item.id ? "" : "text-navy")}>{tileMoney(item.id)}</span>
                <span className={cx("mt-1 block text-xs", band === item.id ? "opacity-80" : "text-muted")}>{item.detail}</span>
              </button>
            ))}
          </div>
          {band ? (
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted">Type a comment and leave the cell. It comes back on the next upload.</p>
                <input className="input max-w-xs" placeholder="Search matter or client" value={query} onChange={(event) => setQuery(event.target.value)} />
              </div>
              {band === "dropped" ? (
                <DroppedSheet key={loadId} rows={droppedShown} onComment={(matter, comment) => void commitComment(matter, comment, "dropped")} />
              ) : (
                <TransferSheet
                  key={loadId}
                  rows={shown}
                  tasks={tasks}
                  onComment={(matter, comment) => void commitComment(matter, comment, "rows")}
                  onTask={(row) => {
                    const existing = tasks.find((task) => task.matter === row.matter && task.status !== "done");
                    if (existing) {
                      openTask(existing.id);
                      return;
                    }
                    const amount = row.canTransfer || row.gap;
                    createTask({
                      title: amount ? `Transfer ${money(amount)} on ${row.matter}` : `Transfer on ${row.matter}`,
                      matter: row.matter,
                      client: row.client,
                    });
                  }}
                />
              )}
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted">Load the report, then click a tile. That category opens as a sheet across the screen.</p>
      )}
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
        {["Matter", "Client", "Type", "Unpaid bill", "Disbs", "PL", "Office", "Client balance", "Can transfer", "Leave on client", "Settled", "Labels", "Comment", "Task"].map((title) => (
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

function DroppedSheet({
  rows,
  onComment,
}: {
  rows: { matter: string; client: string; comment: string }[];
  onComment: (matter: string, comment: string) => void;
}) {
  return (
    <div className="transfer-sheet">
      <div className="transfer-dropped-head">
        {["Matter", "Client", "Comment"].map((title) => (
          <div key={title} className="cell cell-head">{title}</div>
        ))}
      </div>
      {rows.length === 0 ? <p className="px-3 py-6 text-sm text-muted">Every matter from the last report is still on this one.</p> : rows.map((row) => (
        <div key={row.matter} className="transfer-dropped-row">
          <div className="cell font-semibold">{row.matter}</div>
          <div className="cell">{row.client}</div>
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
        </div>
      ))}
    </div>
  );
}

function bandLabel(band: TransferBand): string {
  if (band === "ready") return "Ready";
  if (band === "unbilled") return "Unbilled";
  if (band === "disbs") return "Disbs";
  if (band === "exact") return "Exact";
  if (band === "settled") return "Settled";
  if (band === "short") return "Short";
  return "Small";
}

function rowTone(row: TransferRow): string {
  if (row.bands.includes("ready")) return "is-ready";
  if (row.bands.includes("unbilled")) return "is-unbilled";
  if (row.bands.includes("short")) return "is-short";
  if (row.bands.includes("disbs")) return "is-disbs";
  if (row.bands.includes("exact")) return "is-exact";
  return "";
}
