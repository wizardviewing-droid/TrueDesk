import { Pin, Settings, Upload } from "lucide-react";
import { useState } from "react";
import { cx } from "@/lib/cx";
import { MACRO_NEEDS } from "@/lib/desk/sources";
import { useDesk } from "@/lib/desk/store";
import { downloadBytes, bytesToBase64, openOutlook, resultWorkbook, runTool, XLSX_MIME, type MailDraft, type ToolResult } from "@/lib/desk/tools-run";
import type { DeskTool } from "@/lib/desk/types";
import { filesFromPath, pickFilePath, pickFolderPath, desktopApi } from "@/lib/desk/desktop";
import { LettersDesk } from "@/components/desk/letters-view";
import { TransfersDesk } from "@/components/desk/transfers-view";
import { LETTER_PATHS } from "@/lib/desk/letters";
import { TRANSFER_PATHS } from "@/lib/desk/transfers";
import { sourceFolderFiles } from "@/lib/desk/storage";
import { axWorkbook } from "@/lib/desk/macros";

export function ToolsView() {
  const data = useDesk((s) => s.data);
  const toolId = useDesk((s) => s.toolId);
  const setTool = useDesk((s) => s.setTool);
  const pins = useDesk((s) => s.pins);
  const togglePin = useDesk((s) => s.togglePin);
  const removeTool = useDesk((s) => s.removeTool);
  const user = useDesk((s) => s.user);
  const setLookupPath = useDesk((s) => s.setLookupPath);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const tool = data?.tools.find((item) => item.id === toolId) ?? data?.tools[0];
  const settingsTool = data?.tools.find((item) => item.id === settingsFor) ?? null;
  if (!data || !tool) return null;

  return (
    <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <aside className="card h-fit overflow-hidden">
        <h1 className="border-b border-line px-4 py-3 text-xl font-semibold text-navy">Tool library</h1>
        <ul>
          {data.tools.map((item) => (
            <li key={item.id} className={cx("flex items-center border-b border-line last:border-b-0", item.id === tool.id && "bg-gold/15")}>
              <button type="button" className="min-w-0 flex-1 px-4 py-3 text-left" onClick={() => setTool(item.id)}>
                <span className="flex items-center gap-2">
                  <span className={cx("size-2.5 shrink-0 rounded-full", toolLook(item.kind).chip)} aria-hidden="true" />
                  <span className="truncate font-medium">{item.name}</span>
                </span>
                <span className="pl-4 text-sm text-muted">{pins.includes(item.id) ? "On your menu" : "In the library"}</span>
              </button>
              <button type="button" className="btn btn-quiet mr-2 min-w-11 px-3" aria-label={`Settings for ${item.name}`} onClick={() => setSettingsFor(item.id)}>
                <Settings className="size-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <Runner key={tool.id} tool={tool} pinned={pins.includes(tool.id)} onPin={() => togglePin(tool.id)} onSettings={() => setSettingsFor(tool.id)} />
      {settingsTool ? (
        <ToolSettings
          tool={settingsTool}
          manager={user?.role === "manager"}
          onClose={() => setSettingsFor(null)}
          onDelete={() => {
            removeTool(settingsTool.id);
            setSettingsFor(null);
          }}
          onSave={(paths) => {
            for (const [sourceId, path] of Object.entries(paths)) setLookupPath(settingsTool.id, sourceId, path);
            setSettingsFor(null);
          }}
        />
      ) : null}
    </div>
  );
}

function ToolSettings({
  tool,
  manager,
  onClose,
  onSave,
  onDelete,
}: {
  tool: DeskTool;
  manager: boolean;
  onClose: () => void;
  onSave: (paths: Record<string, string>) => void;
  onDelete: () => void;
}) {
  const needs = tool.kind === "ax" || tool.kind === "infotrack" || tool.kind === "kindertons" || tool.kind === "letters" || tool.kind === "transfers" ? MACRO_NEEDS[tool.kind] : [];
  const [paths, setPaths] = useState<Record<string, string>>(() =>
    Object.fromEntries(needs.map((need) => [need.id, tool.lookups?.find((item) => item.id === need.id)?.path || LETTER_PATHS[need.id] || TRANSFER_PATHS[need.id as keyof typeof TRANSFER_PATHS] || ""])),
  );
  const [note, setNote] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function choose(sourceId: string) {
    const folder = needs.find((need) => need.id === sourceId)?.folder;
    const picked = folder ? await pickFolderPath(paths[sourceId] ?? "") : await pickFilePath();
    if (picked === "cancel") return;
    if (picked === "unavailable") {
      setNote("Select location works in the Windows app. You can still paste a path.");
      return;
    }
    setNote("");
    setPaths((current) => ({ ...current, [sourceId]: picked.path }));
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy/45 p-4" role="dialog" aria-label={`${tool.name} settings`}>
      <form
        className="card modal grid max-h-[85dvh] w-full gap-4 overflow-auto p-6"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(paths);
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-navy">{tool.name} settings</h2>
            <p className="mt-1 text-sm text-muted">Choose the files this tool should use, then save. Every desk uses the same paths.</p>
          </div>
          <button type="button" className="btn btn-ghost min-w-11 px-3" onClick={onClose}>Close</button>
        </div>
        {needs.length ? needs.map((need) => (
          <div key={need.id} className="rounded-md border border-line px-4 py-3">
            <p className="font-semibold text-navy">{need.title}</p>
            <p className="mt-1 text-sm text-muted">{need.detail}</p>
            <label className="mt-3 block">
              <span className="label">Path</span>
              <input
                className="input"
                value={paths[need.id] ?? ""}
                placeholder={need.folder ? "No folder selected" : "No file selected"}
                onChange={(event) => setPaths((current) => ({ ...current, [need.id]: event.target.value }))}
              />
            </label>
            <button type="button" className="btn btn-navy mt-3" onClick={() => void choose(need.id)}>{need.folder ? "Select folder" : "Select location"}</button>
          </div>
        )) : (
          <p className="text-sm text-muted">This tool has no file paths to set.</p>
        )}
        {note ? <p className="text-sm text-muted">{note}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-gold">Save</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </div>
        {manager ? (
          <div className="border-t border-line pt-4">
            {confirmDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-muted">Delete {tool.name} from the library?</p>
                <button type="button" className="btn bg-card text-danger shadow-sm" onClick={onDelete}>Delete this tool</button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>Cancel</button>
              </div>
            ) : (
              <button type="button" className="btn bg-card text-danger shadow-sm" onClick={() => setConfirmDelete(true)}>Delete this tool</button>
            )}
          </div>
        ) : null}
      </form>
    </div>
  );
}

function isLetters(tool: DeskTool): boolean {
  return tool.kind === "letters" || tool.id === "tool-letters" || /letters and sf/i.test(tool.name);
}

function isTransfers(tool: DeskTool): boolean {
  return tool.kind === "transfers" || tool.id === "tool-transfers";
}

function toolLook(kind: string): { wash: string; ink: string; chip: string; eyebrow: string } {
  if (kind === "ax") return { wash: "from-[#0c1c4d] via-[#16356f] to-[#1e4f8a]", ink: "text-paper", chip: "bg-[#1e4f8a]", eyebrow: "Remittance" };
  if (kind === "infotrack") return { wash: "from-[#0c4f4a] via-[#0f6e66] to-[#1a9488]", ink: "text-paper", chip: "bg-[#0f6e66]", eyebrow: "Ledgers" };
  if (kind === "kindertons") return { wash: "from-[#fff1c2] via-[#f0c14a] to-[#e2ae32]", ink: "text-navy", chip: "bg-[#e2ae32]", eyebrow: "Court fees" };
  if (kind === "letters") return { wash: "from-[#14361f] via-[#1f6b3a] to-[#2f9a55]", ink: "text-paper", chip: "bg-[#1f6b3a]", eyebrow: "Letters" };
  if (kind === "transfers") return { wash: "from-[#142033] via-[#1d3b4a] to-[#2f6f6a]", ink: "text-paper", chip: "bg-[#2f6f6a]", eyebrow: "Transfers" };
  return { wash: "from-[#eef6ff] via-[#f6f1ff] to-[#fff6dc]", ink: "text-navy", chip: "bg-[#d9ebff]", eyebrow: "Desk tool" };
}

function Runner({ tool, pinned, onPin, onSettings }: { tool: DeskTool; pinned: boolean; onPin: () => void; onSettings: () => void }) {
  const user = useDesk((s) => s.user);
  const [files, setFiles] = useState<File[]>([]);
  const [accident, setAccident] = useState("");
  const [dob, setDob] = useState("");
  const [client, setClient] = useState("");
  const [result, setResult] = useState<ToolResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [hot, setHot] = useState(false);
  const [dropKey, setDropKey] = useState(0);
  const macro = tool.kind === "ax" || tool.kind === "infotrack" || tool.kind === "kindertons";
  const needs = tool.kind === "ax" || tool.kind === "infotrack" || tool.kind === "kindertons" ? MACRO_NEEDS[tool.kind] : [];
  const several = tool.kind === "bundle" || tool.kind === "kindertons";
  const canSample = !macro && tool.kind !== "bundle" && tool.kind !== "custom";
  const ax = tool.kind === "ax";

  async function run(sample: boolean, chosen?: File[]) {
    const picked = chosen ?? files;
    if (chosen) setFiles(chosen);
    setBusy(true);
    const references =
      macro && !sample
        ? (
            await Promise.all(
              needs.map(async (need) => {
                const saved = tool.lookups?.find((item) => item.id === need.id)?.path ?? "";
                const fromDisk = await filesFromPath(saved);
                if (fromDisk.length) return fromDisk;
                return sourceFolderFiles(tool.id, need.id);
              }),
            )
          ).flat()
        : [];
    const output = await runTool(tool, sample ? [] : picked, sample ? undefined : { accident, dob, name: client }, references);
    setResult(output);
    setBusy(false);
  }

  function takeFiles(list: File[]) {
    if (ax && list.length) {
      void run(false, list);
      return;
    }
    setFiles(list);
  }

  function finish() {
    setResult(null);
    setFiles([]);
    setAccident("");
    setDob("");
    setClient("");
    setHot(false);
    setDropKey((key) => key + 1);
  }

  const look = toolLook(isTransfers(tool) ? "transfers" : isLetters(tool) ? "letters" : tool.kind);

  if (isTransfers(tool)) {
    return (
      <section className="card overflow-hidden">
        <div className={cx("relative overflow-hidden bg-linear-to-br px-6 py-6", look.wash, look.ink)}>
          <p className="text-[11px] font-semibold tracking-[0.16em] uppercase opacity-80">{look.eyebrow}</p>
          <h2 className="mt-1 text-3xl font-semibold">{tool.name}</h2>
          <p className="mt-2 max-w-2xl text-sm opacity-90">Drop the raw accounts report. Can transfer is the unpaid bill less the unpaid purchase ledger.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn bg-card text-navy shadow-sm" onClick={onSettings}>
              <Settings className="size-4" aria-hidden="true" />
              Settings
            </button>
            <button type="button" className="btn bg-card text-navy shadow-sm" onClick={onPin}>
              <Pin className="size-4" aria-hidden="true" />
              {pinned ? "Unpin" : "Pin to my menu"}
            </button>
          </div>
        </div>
        <div className="px-5 py-5">
          <TransfersDesk tool={tool} />
        </div>
      </section>
    );
  }

  if (isLetters(tool)) {
    return (
      <section className="card overflow-hidden">
        <div className={cx("relative overflow-hidden bg-linear-to-br px-6 py-6", look.wash, look.ink)}>
          <p className="text-[11px] font-semibold tracking-[0.16em] uppercase opacity-80">{look.eyebrow}</p>
          <h2 className="mt-1 text-3xl font-semibold">{tool.name}</h2>
          <p className="mt-2 max-w-2xl text-sm opacity-90">Type each matter number and Y or N. Run shows a green tick or a red cross for the letter and the bill.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn bg-card text-navy shadow-sm" onClick={onSettings}>
              <Settings className="size-4" aria-hidden="true" />
              Settings
            </button>
            <button type="button" className="btn bg-card text-navy shadow-sm" onClick={onPin}>
              <Pin className="size-4" aria-hidden="true" />
              {pinned ? "Unpin" : "Pin to my menu"}
            </button>
          </div>
        </div>
        <div className="px-5 py-5">
          <LettersDesk tool={tool} />
        </div>
      </section>
    );
  }

  return (
    <section className="card overflow-hidden">
      <div className={cx("relative overflow-hidden bg-linear-to-br px-6 py-6", look.wash, look.ink)}>
        <div className="pointer-events-none absolute -top-8 -right-6 size-32 rounded-full bg-white/15" aria-hidden="true" />
        <div className="pointer-events-none absolute right-16 -bottom-10 size-24 rounded-full bg-white/10" aria-hidden="true" />
        <p className="text-[11px] font-semibold tracking-[0.16em] uppercase opacity-80">{look.eyebrow}</p>
        <h2 className="mt-1 text-3xl font-semibold">{tool.name}</h2>
        <p className="mt-2 max-w-2xl text-sm opacity-90">{tool.description}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn bg-card text-navy shadow-sm" onClick={onSettings}>
            <Settings className="size-4" aria-hidden="true" />
            Settings
          </button>
          <button type="button" className="btn bg-card text-navy shadow-sm" onClick={onPin}>
            <Pin className="size-4" aria-hidden="true" />
            {pinned ? "Unpin" : "Pin to my menu"}
          </button>
        </div>
      </div>
      <div className="grid gap-4 px-5 py-5">
        {tool.kind === "letters" ? <LettersDesk tool={tool} /> : null}
        {tool.kind === "letters" ? null : tool.kind === "limitation" ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              <span className="label">Accident date</span>
              <input className="input" type="date" value={accident} onChange={(event) => setAccident(event.target.value)} />
            </label>
            <label>
              <span className="label">Date of birth</span>
              <input className="input" type="date" value={dob} onChange={(event) => setDob(event.target.value)} />
            </label>
            <label>
              <span className="label">Client</span>
              <input className="input" value={client} onChange={(event) => setClient(event.target.value)} />
            </label>
          </div>
        ) : null}
        {tool.kind === "letters" ? null : (
        <>
        {ax ? null : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-gold" disabled={busy || (macro && !files.length)} onClick={() => void run(false)}>
            {busy ? "Working…" : files.length || accident ? "Run and build workbook" : macro ? "Drop a file first" : "Run the sample"}
          </button>
          {canSample && (files.length || accident) ? (
            <button type="button" className="btn btn-ghost" onClick={() => void run(true)}>Use the sample instead</button>
          ) : null}
          <button type="button" className="btn btn-ghost" onClick={finish}>Clear</button>
        </div>
        )}
        {ax && result ? null : (
        <label
          data-tool-drop
          className={cx(
            "relative block cursor-pointer overflow-hidden rounded-2xl border border-dashed border-navy/20 bg-linear-to-b from-paper to-card px-6 py-8 text-center",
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
            takeFiles([...event.dataTransfer.files]);
          }}
        >
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-navy text-gold shadow-sm">
            <Upload className="size-6" aria-hidden="true" />
          </span>
          <span className="mt-2 block font-medium">
            {busy && ax
              ? "Building the remittance…"
              : files.length
              ? files.map((file) => file.name).join(", ")
              : tool.kind === "kindertons"
                ? "Drop the posting enquiry. The case list is read from the path in settings."
                : ax
                  ? "Select the posting enquiry"
                  : macro
                  ? "Drop the spreadsheet"
                  : "Drop a spreadsheet, or browse"}
          </span>
          <input
            key={dropKey}
            className="sr-only"
            type="file"
            multiple={several}
            onChange={(event) => takeFiles([...(event.target.files ?? [])])}
          />
        </label>
        )}
        <p className="text-sm text-muted">
          {ax
            ? "Choose the posting enquiry. The remittance opens so you can change a reference or add a row, then Done opens it in Outlook."
            : tool.kind === "infotrack"
              ? "You get the ledger, the nominal sheet and the filtered ledger."
              : tool.kind === "kindertons"
                ? "The case list and handler addresses come from the paths in settings. Open in Outlook attaches the workbook. Drop or browse to use a different file."
                : "The desk writes a finished workbook you can download."}
        </p>
        {result && ax ? <AxRemittance result={result} onCancel={finish} /> : result ? <ResultCard result={result} name={tool.name} onComplete={finish} /> : null}
        </>
        )}
      </div>
    </section>
  );
}

const AX_FIELDS = ["Date", "Source reference", "Matter", "Type", "Narrative", "Amount", "Payee"];

function AxRemittance({ result, onCancel }: { result: ToolResult; onCancel: () => void }) {
  const user = useDesk((s) => s.user);
  const [rows, setRows] = useState(() =>
    (result.sheets[0]?.rows ?? []).map((row) => {
      const next: Record<string, string> = {};
      for (const field of AX_FIELDS) next[field] = String(row[field] ?? "");
      return next;
    }),
  );
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const mail = result.emails?.[0];
  const total = rows.reduce((sum, row) => {
    const amount = Number(String(row.Amount ?? "").replace(/[£,\s]/g, ""));
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);

  function setCell(index: number, field: string, value: string) {
    setRows((current) => current.map((row, at) => (at === index ? { ...row, [field]: value } : row)));
  }

  async function done() {
    if (!mail) {
      setNote("There is no email for this remittance.");
      return;
    }
    const api = desktopApi();
    if (!api?.saveSheet) {
      setNote("Saving the sheet works in the Windows app.");
      return;
    }
    setSending(true);
    setNote("");
    try {
      const name = result.filename || "AX remittance.xlsx";
      const saved = await api.saveSheet({ name, base64: bytesToBase64(axWorkbook(rows)) });
      if (!saved) return;
      await openOutlook(mail, undefined, user?.username, [saved]);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Outlook could not be opened.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid gap-3">
      <p className="font-semibold text-navy">{result.summary}</p>
      {result.warnings.map((warning) => (
        <p key={warning} className="text-sm text-muted">{warning}</p>
      ))}
      <div className="overflow-auto rounded-md border border-line">
        <table className="w-full min-w-[52rem] text-left text-sm">
          <thead>
            <tr>
              {AX_FIELDS.map((field) => (
                <th key={field} className="border-b border-line px-2 py-2 font-semibold text-muted">{field}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {AX_FIELDS.map((field) => (
                  <td key={field} className="border-b border-line p-1">
                    <input className="input h-9 min-h-9 px-2" value={row[field] ?? ""} onChange={(event) => setCell(index, field, event.target.value)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="font-semibold text-navy">
        Total {total.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setRows((current) => [...current, Object.fromEntries(AX_FIELDS.map((field) => [field, ""]))])}
        >
          Add a row
        </button>
        <button type="button" className="btn btn-gold" disabled={sending} onClick={() => void done()}>
          {sending ? "Saving…" : "Done"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
      {note ? <p className="text-sm text-muted">{note}</p> : null}
    </div>
  );
}

function ResultCard({ result, name, onComplete }: { result: ToolResult; name: string; onComplete: () => void }) {
  const user = useDesk((s) => s.user);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [hot, setHot] = useState(false);
  const [note, setNote] = useState("");
  const rows = result.sheets[0]?.rows.slice(0, 8) ?? [];
  const headers = rows[0] ? Object.keys(rows[0]) : [];
  const made = result.filename || `${name}.xlsx`;

  async function send(mail: MailDraft) {
    setNote("");
    const chosen = attachment
      ? { name: attachment.name, base64: bytesToBase64(new Uint8Array(await attachment.arrayBuffer())) }
      : { name: made, base64: bytesToBase64(resultWorkbook(result)) };
    try {
      await openOutlook(mail, chosen, user?.username);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Outlook could not be opened.");
    }
  }

  return (
    <div className="rounded-md border border-line">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <p className="font-semibold text-navy">{result.summary}</p>
          {result.sheets.length > 1 ? (
            <p className="text-sm text-muted">{result.sheets.map((sheet) => sheet.name).join(" · ")}</p>
          ) : null}
          {result.warnings.map((warning) => <p key={warning} className="text-sm text-muted">{warning}</p>)}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-navy"
            onClick={() => downloadBytes(resultWorkbook(result), made, XLSX_MIME)}
          >
            Download result
          </button>
          {result.emails?.map((mail, index) => (
            <button
              key={`${mail.subject}-${mail.to}`}
              type="button"
              className="btn btn-gold"
              onClick={() => void send(mail)}
            >
              {index === 0 ? "Open in Outlook" : mail.subject}
            </button>
          ))}
          <button type="button" className="btn btn-gold" onClick={onComplete}>Complete</button>
        </div>
      </div>
      {result.emails?.length ? (
        <label
          className={cx("m-4 block cursor-pointer rounded-md border border-dashed border-line px-3 py-3 text-center text-sm", hot && "border-gold bg-gold/10")}
          onDragOver={(event) => {
            event.preventDefault();
            setHot(true);
          }}
          onDragLeave={() => setHot(false)}
          onDrop={(event) => {
            event.preventDefault();
            setHot(false);
            const file = event.dataTransfer.files[0];
            if (file) setAttachment(file);
          }}
        >
          <span className="font-medium text-navy">
            {attachment ? `Attached: ${attachment.name}` : `Attached: ${made}`}
          </span>
          <span className="mt-1 block text-muted">Drop a file here, or browse, to attach something else.</span>
          <input className="sr-only" type="file" onChange={(event) => setAttachment(event.target.files?.[0] ?? null)} />
        </label>
      ) : null}
      {note ? <p className="px-4 pb-3 text-sm text-muted">{note}</p> : null}
      {headers.length ? (
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>{headers.map((header) => <th key={header} className="border-b border-line px-3 py-2 font-semibold text-muted">{header}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {headers.map((header) => <td key={header} className="border-b border-line px-3 py-2 tabular-nums">{String(row[header] ?? "")}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
