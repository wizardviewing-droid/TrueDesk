import * as XLSX from "xlsx";

export const TRANSFER_PATHS = {
  report: "Y:\\accounts\\Transfers\\LATEST RAW DATA.xls",
  sheets: "Y:\\accounts\\Transfers",
} as const;

export type TransferBand = "ready" | "short" | "matched" | "review" | "settled";

export type TransferRow = {
  matter: string;
  client: string;
  matterType: string;
  worktype: string;
  bills: number;
  disbs: number;
  pl: number;
  office: number;
  clientBalance: number;
  settled: string;
  canTransfer: number;
  leave: number;
  gap: number;
  bands: TransferBand[];
  comment: string;
  fresh: boolean;
  linked: boolean;
};

export type TransferMemory = {
  savedAt: string;
  matters: string[];
  names: Record<string, string>;
  comments: Record<string, string>;
};

export const TRANSFER_BANDS: { id: TransferBand | "all"; title: string; detail: string }[] = [
  { id: "all", title: "All", detail: "Every matter on today's report" },
  { id: "ready", title: "Ready", detail: "Unpaid bill less unpaid purchase ledger, and the client balance covers it" },
  { id: "short", title: "Short", detail: "Part of the bill is transferable, but the client balance does not cover it" },
  { id: "matched", title: "Balances match", detail: "Office and client balances match, and there is no unpaid bill" },
  { id: "review", title: "To review", detail: "An unpaid bill settled more than a month ago, and nothing on it can be transferred" },
  { id: "settled", title: "Settled", detail: "A settled date, and client money or an office debit is still there" },
];

const PENNY = 0.009;

function olderThanMonth(iso: string, today = new Date()): boolean {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const settled = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const cutoff = new Date(today.getFullYear(), today.getMonth() - 1, today.getDate());
  return settled < cutoff;
}

function pence(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function emptyMemory(): TransferMemory {
  return { savedAt: "", matters: [], names: {}, comments: {} };
}

export function parseMemory(text: string | null): TransferMemory {
  if (!text) return emptyMemory();
  try {
    const parsed = JSON.parse(text) as Partial<TransferMemory>;
    return {
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
      matters: Array.isArray(parsed.matters) ? parsed.matters.filter((item) => typeof item === "string") : [],
      names: parsed.names && typeof parsed.names === "object" ? Object.fromEntries(Object.entries(parsed.names).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {},
      comments: parsed.comments && typeof parsed.comments === "object" ? Object.fromEntries(Object.entries(parsed.comments).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {},
    };
  } catch {
    return emptyMemory();
  }
}

function matterText(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return Number.isInteger(value) ? String(value) : String(value);
  return String(value ?? "").trim();
}

function asNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/[£,\s]/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function settledText(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${value.getFullYear()}-${month}-${day}`;
  }
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    return `${date.getUTCFullYear()}-${month}-${day}`;
  }
  const text = String(value ?? "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const uk = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (uk) return `${uk[3]}-${uk[2].padStart(2, "0")}-${uk[1].padStart(2, "0")}`;
  return "";
}

export function classifyTransfer(row: Omit<TransferRow, "bands" | "canTransfer" | "leave" | "gap" | "comment" | "fresh" | "linked">): Pick<TransferRow, "bands" | "canTransfer" | "leave" | "gap"> {
  const { bills, disbs, pl, office, clientBalance, settled } = row;
  const billed = Math.max(0, bills - Math.max(pl, 0));
  const canTransfer = Math.min(Math.max(clientBalance, 0), billed);
  const gap = Math.max(0, billed - Math.max(clientBalance, 0));
  const covered = billed > PENNY && clientBalance + PENNY >= billed;
  const balance = Math.abs(office);
  const sameBalance = Math.abs(balance - clientBalance) <= 0.02 && balance > PENNY && clientBalance > PENNY;
  const unpaidExplains = (Math.abs(disbs) > PENNY && Math.abs(balance - Math.abs(disbs)) <= 0.02) || (Math.abs(pl) > PENNY && Math.abs(balance - Math.abs(pl)) <= 0.02);
  const matched = bills <= PENNY && sameBalance && !unpaidExplains;
  const settledOn = Boolean(settled) && (clientBalance > PENNY || office < -PENNY);
  const review = bills > PENNY && olderThanMonth(settled) && canTransfer <= PENNY;
  const can = pence(canTransfer);
  const left = pence(Math.max(0, clientBalance - canTransfer));
  const shortfall = pence(gap);
  const band: TransferBand | null = covered ? "ready" : canTransfer > PENNY ? "short" : review ? "review" : matched ? "matched" : settledOn ? "settled" : null;
  return { bands: band ? [band] : [], canTransfer: can, leave: left, gap: shortfall };
}

export function parseTransferReport(bytes: ArrayBuffer | Uint8Array): Omit<TransferRow, "comment" | "fresh" | "linked">[] {
  const book = XLSX.read(bytes, { type: "array", cellDates: true });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet) return [];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });
  const header = grid.findIndex((row) => matterText(row?.[0]).toLowerCase() === "matter");
  if (header < 0) return [];
  const rows: Omit<TransferRow, "comment" | "fresh" | "linked">[] = [];
  for (const line of grid.slice(header + 1)) {
    const matter = matterText(line?.[0]);
    if (!matter || matter.toLowerCase() === "matter" || /grand total/i.test(matter)) continue;
    const base = {
      matter,
      client: String(line?.[1] ?? "").trim(),
      bills: asNumber(line?.[2]),
      disbs: asNumber(line?.[3]),
      pl: asNumber(line?.[4]),
      office: asNumber(line?.[5]),
      clientBalance: asNumber(line?.[6]),
      matterType: String(line?.[7] ?? "").trim(),
      worktype: String(line?.[8] ?? "").trim(),
      settled: settledText(line?.[9]),
    };
    rows.push({ ...base, ...classifyTransfer(base) });
  }
  return rows;
}

export function parseSavedSheet(bytes: ArrayBuffer | Uint8Array): { rows: Omit<TransferRow, "comment" | "fresh" | "linked">[]; comments: Record<string, string> } {
  const book = XLSX.read(bytes, { type: "array", cellDates: true });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet) return { rows: [], comments: {} };
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });
  const header = grid.findIndex((row) => matterText(row?.[0]).toLowerCase() === "matter" && String(row?.[4] ?? "").toLowerCase().includes("bill"));
  if (header < 0) return { rows: [], comments: {} };
  const titles = (grid[header] ?? []).map((cell) => String(cell ?? "").trim().toLowerCase());
  const at = (name: string) => titles.findIndex((title) => title === name);
  const rows: Omit<TransferRow, "comment" | "fresh" | "linked">[] = [];
  const comments: Record<string, string> = {};
  for (const line of grid.slice(header + 1)) {
    const matter = matterText(line?.[at("matter")]);
    if (!matter || matter.toLowerCase() === "matter") continue;
    const base = {
      matter,
      client: String(line?.[at("client")] ?? "").trim(),
      matterType: String(line?.[at("type")] ?? "").trim(),
      worktype: String(line?.[at("work type")] ?? "").trim(),
      bills: asNumber(line?.[at("unpaid bills")]),
      disbs: asNumber(line?.[at("unpaid disbs")]),
      pl: asNumber(line?.[at("unpaid pl")]),
      office: asNumber(line?.[at("office balance")]),
      clientBalance: asNumber(line?.[at("client balance")]),
      settled: settledText(line?.[at("settled")]),
    };
    const comment = String(line?.[at("comment")] ?? "").trim();
    if (comment) comments[matter] = comment;
    rows.push({ ...base, ...classifyTransfer(base) });
  }
  return { rows, comments };
}

export function recentTransferSheets(names: { name: string; path: string }[], today = new Date()): { name: string; path: string }[] {
  const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 31).getTime();
  return names
    .flatMap((item) => {
      const match = item.name.match(/^Transfers - (\d{2})\.(\d{2})\.(\d{4})\.xlsx$/i);
      if (!match) return [];
      const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
      if (Number.isNaN(date.getTime()) || date.getTime() < cutoff) return [];
      return [{ name: item.name, path: item.path, time: date.getTime() }];
    })
    .sort((a, b) => b.time - a.time)
    .map(({ name, path }) => ({ name, path }));
}

export function withMemory(rows: Omit<TransferRow, "comment" | "fresh" | "linked">[], memory: TransferMemory): { rows: TransferRow[]; dropped: { matter: string; client: string; comment: string }[] } {
  const seen = new Set(memory.matters);
  const clients = new Map<string, number>();
  for (const row of rows) {
    const key = row.client.trim().toLowerCase();
    if (key) clients.set(key, (clients.get(key) ?? 0) + 1);
  }
  const today = new Set(rows.map((row) => row.matter));
  return {
    rows: rows.map((row) => ({
      ...row,
      comment: memory.comments[row.matter] ?? "",
      fresh: seen.size > 0 && !seen.has(row.matter),
      linked: (clients.get(row.client.trim().toLowerCase()) ?? 0) > 1,
    })),
    dropped: memory.matters
      .filter((matter) => !today.has(matter))
      .map((matter) => ({ matter, client: memory.names[matter] ?? "", comment: memory.comments[matter] ?? "" })),
  };
}

export function money(value: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(value || 0);
}

export function transferFileName(date = new Date()): string {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `Transfers - ${day}.${month}.${date.getFullYear()}.xlsx`;
}

export function transferWorkbook(rows: TransferRow[]): Uint8Array {
  const book = XLSX.utils.book_new();
  const header = ["Matter", "Client", "Type", "Work type", "Unpaid bills", "Unpaid disbs", "Unpaid PL", "Office balance", "Client balance", "Can transfer", "Leave on client", "Shortfall", "Settled", "Labels", "Comment"];
  const body = rows.map((row) => [
    row.matter,
    row.client,
    row.matterType,
    row.worktype,
    row.bills,
    row.disbs,
    row.pl,
    row.office,
    row.clientBalance,
    row.canTransfer,
    row.leave,
    row.gap,
    row.settled,
    [row.fresh ? "New" : "", row.linked ? "Linked" : "", ...row.bands].filter(Boolean).join(", "),
    row.comment,
  ]);
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([header, ...body]), "Transfers");
  const out = XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}
