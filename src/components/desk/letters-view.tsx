import { useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { desktopApi, filesFromPath } from "@/lib/desk/desktop";
import { LETTER_PATHS, LETTER_TO, OLD_LISTS_PATH, billFile, cleanEmail, isSavedList, letterBody, letterFile, listStamp } from "@/lib/desk/letters";
import { bytesToBase64 } from "@/lib/desk/tools-run";
import type { DeskTool } from "@/lib/desk/types";
import { useDesk } from "@/lib/desk/store";

type Mark = "" | "yes" | "no";
type Line = { matter: string; sf: string; letter: Mark; bill: Mark; letterName: string; billName: string; cc: string };

const BLANKS = 8;

function emptyLine(): Line {
  return { matter: "", sf: "", letter: "", bill: "", letterName: "", billName: "", cc: "" };
}

function lookup(tool: DeskTool, id: string): string {
  const saved = tool.lookups?.find((item) => item.id === id)?.path?.trim() || "";
  if (id === "lists" && (!saved || saved.replace(/[\\/]+$/g, "").toLowerCase() === OLD_LISTS_PATH.toLowerCase())) return LETTER_PATHS.lists;
  return saved || LETTER_PATHS[id] || "";
}

function sheetRows(bytes: ArrayBuffer, preferred: string): string[][] {
  const book = XLSX.read(bytes, { type: "array" });
  const name = book.SheetNames.find((item) => item.toLowerCase() === preferred.toLowerCase()) ?? book.SheetNames[0];
  if (!name) return [];
  return XLSX.utils.sheet_to_json<string[]>(book.Sheets[name], { header: 1, raw: false, defval: "" });
}

function listBytes(rows: string[][]): Uint8Array {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Matters");
  const out = XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer | Uint8Array | number[];
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  if (ArrayBuffer.isView(out)) return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  return Uint8Array.from(out);
}

function sfValue(value: string): string {
  const text = value.trim().toUpperCase();
  if (text.startsWith("Y")) return "Y";
  if (text.startsWith("N")) return "N";
  return "";
}

function markOf(value: string): Mark {
  const text = value.trim().toLowerCase();
  if (!text) return "";
  if (text.startsWith("no")) return "no";
  if (text.includes("found") || text === "yes") return "yes";
  return "";
}

function pad(lines: Line[]): Line[] {
  const next = [...lines];
  while (next.length < BLANKS) next.push(emptyLine());
  return next;
}

function sheetFrom(lines: Line[]): string[][] {
  return [
    ["Matter number", "SF?", "Letter found", "Bill found"],
    ...lines
      .filter((line) => line.matter.trim())
      .map((line) => [
        line.matter.trim(),
        line.sf,
        line.letter === "yes" ? "Letter found" : line.letter === "no" ? "No letter" : "",
        line.bill === "yes" ? "Bill found" : line.bill === "no" ? "No bill" : "",
      ]),
  ];
}

function MarkIcon({ found, label, name }: { found: Mark; label: string; name: string }) {
  if (!found) return <span className="text-sm text-muted">—</span>;
  const yes = found === "yes";
  return (
    <span className="grid justify-items-center gap-1">
      <svg viewBox="0 0 32 32" className="size-8" role="img" aria-label={yes ? `${label} found` : `No ${label.toLowerCase()}`}>
        <circle cx="16" cy="16" r="14" fill={yes ? "#1f8a4c" : "#d64545"} />
        {yes ? (
          <path d="M8.5 16.5 13.2 21.2 23.5 10.8" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M11 11 21 21 M21 11 11 21" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        )}
      </svg>
      <span className="max-w-52 text-xs leading-4 text-muted">{yes ? name : "Not found"}</span>
    </span>
  );
}

export function LettersDesk({ tool }: { tool: DeskTool }) {
  const user = useDesk((s) => s.user);
  const showToast = useDesk((s) => s.showToast);
  const [lines, setLines] = useState<Line[]>(() => pad([]));
  const [busy, setBusy] = useState("");
  const [outstanding, setOutstanding] = useState<{ name: string; path: string; year: string; month: string }[]>([]);
  const [selected, setSelected] = useState("");
  const [ran, setRan] = useState(false);
  const [note, setNote] = useState("");
  const root = lookup(tool, "lists");

  function edit(index: number, patch: Partial<Line>) {
    setLines((current) => current.map((line, item) => (item === index ? { ...line, ...patch } : line)));
    setRan(false);
  }

  async function refresh() {
    const api = desktopApi();
    if (!api?.lettersList || !root) return;
    const files = await api.lettersList(root);
    setOutstanding(files);
    setSelected((current) => (files.some((file) => file.path === current) ? current : ""));
  }

  useEffect(() => {
    void refresh().catch(() => setNote("The saved lists folder could not be read."));
  }, [root]);

  async function openList(filePath: string) {
    setRan(false);
    setNote("");
    if (!/\.(xlsx|xlsm|xls|xlsb|csv)$/i.test(filePath)) {
      setSelected("");
      setNote("That file was left as it is. Letters and bills are not changed.");
      return;
    }
    const [saved] = await filesFromPath(filePath).catch(() => []);
    if (!saved) {
      setSelected("");
      setNote("That file could not be read into the grid. It was left as it is.");
      return;
    }
    setSelected(filePath);
    const table = sheetRows(await saved.arrayBuffer(), "Matters").slice(1);
    const loaded = table
      .map((row) => ({
        matter: String(row[0] ?? "").trim(),
        sf: sfValue(String(row[1] ?? "")),
        letter: markOf(String(row[2] ?? "")),
        bill: markOf(String(row[3] ?? "")),
        letterName: "",
        billName: "",
        cc: "",
      }))
      .filter((line) => line.matter);
    setLines(pad(loaded));
  }

  function pasteMatters(index: number, text: string) {
    const chunks = text.split(/\r?\n/).map((line) => line.split("\t")).filter((chunk, item, all) => chunk.join("").trim() || item < all.length - 1);
    if (chunks.length < 2 && !text.includes("\t")) return false;
    setLines((current) => {
      const next = [...current];
      chunks.forEach((chunk, offset) => {
        const at = index + offset;
        while (next.length <= at) next.push(emptyLine());
        next[at] = {
          ...next[at],
          matter: (chunk[0] ?? "").trim(),
          sf: chunk[1] ? sfValue(chunk[1]) : next[at].sf,
          letter: "",
          bill: "",
          letterName: "",
          billName: "",
        };
      });
      return next;
    });
    setRan(false);
    return true;
  }

  async function fileNames() {
    const api = desktopApi();
    if (!api?.lettersDir) throw new Error("Checking the files works in the Windows app.");
    return api.lettersDir(lookup(tool, "bills"));
  }

  async function checkFiles() {
    const filled = lines.filter((line) => line.matter.trim());
    if (!filled.length) {
      setNote("Enter at least one matter number.");
      return;
    }
    setBusy("Checking the letters and bills…");
    setNote("");
    try {
      const names = await fileNames();
      const catalogue = names.map((item) => item.name);
      setLines((current) =>
        current.map((line) => {
          if (!line.matter.trim()) return line;
          const letterName = letterFile(catalogue, line.matter.trim());
          const billName = billFile(catalogue, line.matter.trim());
          return {
            ...line,
            letter: letterName ? "yes" : "no",
            bill: billName ? "yes" : "no",
            letterName,
            billName,
          };
        }),
      );
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Those files could not be checked.");
    }
    setBusy("");
  }

  async function saveList() {
    const api = desktopApi();
    const filled = lines.filter((line) => line.matter.trim());
    if (!api?.lettersWrite) {
      showToast("Saving a list works in the Windows app. Close it and open it again so it can update.");
      return;
    }
    if (!filled.length) {
      showToast("Enter at least one matter number.");
      return;
    }
    setBusy("Saving…");
    setNote("");
    try {
      const stamp = listStamp();
      const saved = await api.lettersWrite({
        root,
        year: stamp.year,
        month: stamp.month,
        name: stamp.name,
        base64: bytesToBase64(listBytes(sheetFrom(lines))),
      });
      setSelected(saved);
      showToast(`Saved ${saved}`);
      try {
        await refresh();
      } catch {
        setNote("The list was saved, but the outstanding list could not be refreshed.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "That list could not be saved.";
      setNote(message);
      showToast(message);
    }
    setBusy("");
  }

  async function runSelected() {
    const api = desktopApi();
    const filled = lines.filter((line) => line.matter.trim());
    if (!api?.lettersDir || !api.openOutlook || !filled.length) {
      setNote("Enter the matter numbers first.");
      return;
    }
    setBusy("Reading the files…");
    setNote("");
    try {
      const names = await fileNames();
      const emails = new Map<string, string>();
      const emailPath = lookup(tool, "emails");
      if (emailPath) {
        const [book] = await filesFromPath(emailPath);
        if (book) {
          for (const line of sheetRows(await book.arrayBuffer(), "Data1").slice(1)) {
            const key = String(line[0] ?? "").trim().toLowerCase();
            const email = cleanEmail(String(line[1] ?? ""));
            if (key && email) emails.set(key, email);
          }
        }
      }
      const body = letterBody();
      const catalogue = names.map((item) => item.name);
      const made: Line[] = filled.map((line) => {
        const matter = line.matter.trim();
        const letterName = letterFile(catalogue, matter);
        const billName = billFile(catalogue, matter);
        return {
          ...line,
          matter,
          letter: letterName ? "yes" : "no",
          bill: billName ? "yes" : "no",
          letterName,
          billName,
          cc: emails.get(matter.toLowerCase()) ?? "",
        };
      });
      setLines(pad(made));
      const problems: string[] = [];
      for (let index = 0; index < made.length; index += 1) {
        const line = made[index];
        const letter = names.find((item) => item.name === line.letterName)?.path ?? "";
        const bill = names.find((item) => item.name === line.billName)?.path ?? "";
        if (!letter && !bill) continue;
        setBusy(`Opening ${index + 1} of ${made.length}`);
        try {
          await api.openOutlook({
            to: LETTER_TO,
            cc: line.cc,
            subject: `A1${line.matter}`,
            body,
            username: user?.username ?? "",
            fileName: "",
            fileBase64: "",
            files: [letter, bill].filter(Boolean),
          });
        } catch (error) {
          problems.push(error instanceof Error ? error.message : `The email for ${line.matter} could not be opened.`);
        }
      }
      setRan(true);
      if (selected && isSavedList(selected) && api.lettersWrite) {
        await api.lettersWrite({ root, filePath: selected, base64: bytesToBase64(listBytes(sheetFrom(made))) });
      }
      setNote(problems[0] || (emailPath ? "" : "No email list is set, so the messages have no CC address. Choose it in Settings."));
    } catch (error) {
      setNote(error instanceof Error ? error.message : "That list could not be run.");
    }
    setBusy("");
  }

  async function confirm() {
    const api = desktopApi();
    if (!api?.lettersRename || !selected) return;
    setBusy("Renaming…");
    try {
      const next = await api.lettersRename({ root, filePath: selected });
      setLines(pad([]));
      setRan(false);
      setSelected("");
      await refresh();
      showToast(`Completed. Renamed to ${next.split(/[/\\]/).pop() ?? "SENT"}.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "That file could not be renamed.");
    }
    setBusy("");
  }

  return (
    <div className="grid gap-4">
      <div className="overflow-auto rounded-xl border border-line">
        <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
          <thead>
            <tr className="bg-paper">
              {["Matter number", "SF?", "Letter found", "Bill found"].map((title) => (
                <th key={title} className="border border-line px-3 py-2 font-semibold text-navy">{title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={index}>
                <td className="border border-line p-0">
                  <input
                    className="h-11 w-full bg-transparent px-3 outline-none"
                    value={line.matter}
                    aria-label={`Matter number ${index + 1}`}
                    onChange={(event) => edit(index, { matter: event.target.value, letter: "", bill: "", letterName: "", billName: "" })}
                    onPaste={(event) => {
                      if (pasteMatters(index, event.clipboardData.getData("text"))) event.preventDefault();
                    }}
                  />
                </td>
                <td className="w-24 border border-line p-0">
                  <input
                    className="h-11 w-full bg-transparent px-3 text-center font-semibold uppercase outline-none"
                    value={line.sf}
                    maxLength={1}
                    aria-label={`SF for row ${index + 1}`}
                    placeholder="Y/N"
                    onChange={(event) => edit(index, { sf: sfValue(event.target.value) })}
                  />
                </td>
                <td className="w-56 border border-line px-3 py-2 text-center"><MarkIcon found={line.letter} label="Letter" name={line.letterName} /></td>
                <td className="w-56 border border-line px-3 py-2 text-center"><MarkIcon found={line.bill} label="Bill" name={line.billName} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-ghost" onClick={() => setLines((current) => [...current, emptyLine()])}>Add a row</button>
        <button type="button" className="btn btn-ghost" onClick={() => { setLines(pad([])); setSelected(""); setRan(false); setNote(""); }}>Clear</button>
        <button type="button" className="btn btn-navy" disabled={Boolean(busy)} onClick={() => void checkFiles()}>Check files</button>
        <button type="button" className="btn btn-gold" disabled={Boolean(busy)} onClick={() => void saveList()}>Save today's list</button>
      </div>
      {busy ? <p className="text-sm text-muted">{busy}</p> : null}
      <p className="text-sm text-muted">A letter is the Word document. A bill is the Excel document. A green tick means it was found. A red cross means it was not.</p>
      <div className="rounded-2xl border border-line">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h3 className="font-semibold text-navy">Outstanding letters</h3>
          <button type="button" className="btn btn-ghost" onClick={() => void refresh()}>Refresh</button>
        </div>
        <p className="border-b border-line px-4 py-2 text-sm text-muted">Last month and this month, in Letters to be sent. Any file whose name does not contain SENT. Click one to load it into the grid.</p>
        {outstanding.length ? (
          <ul className="max-h-48 overflow-auto">
            {outstanding.map((file) => (
              <li key={file.path}>
                <button type="button" className={file.path === selected ? "w-full bg-gold/20 px-4 py-2 text-left" : "w-full px-4 py-2 text-left"} onClick={() => void openList(file.path)}>
                  <span className="block font-medium">{file.name}</span>
                  <span className="text-sm text-muted">{file.month} {file.year}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="px-4 py-3 text-sm text-muted">Nothing is waiting in last month or this month.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-navy" disabled={Boolean(busy)} onClick={() => void runSelected()}>Run</button>
        {ran && selected ? <button type="button" className="btn btn-gold" disabled={Boolean(busy)} onClick={() => void confirm()}>Confirm completed</button> : null}
      </div>
      {note ? <p className="text-sm text-muted">{note}</p> : null}
    </div>
  );
}
