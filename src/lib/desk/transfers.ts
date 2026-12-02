import * as XLSX from "xlsx";

export const TRANSFER_PATHS = {
  report: "Y:\\accounts\\Transfers\\LATEST RAW DATA.xls",
  sheets: "Y:\\accounts\\Transfers",
} as const;

export type TransferBand = "ready" | "unbilled" | "disbs" | "exact" | "settled" | "short" | "small";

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

export const TRANSFER_BANDS: { id: TransferBand | "all" | "dropped"; title: string; detail: string }[] = [
  { id: "all", title: "All", detail: "Every matter on today's report" },
  { id: "ready", title: "Ready", detail: "Bill raised, nothing left on profit costs, client balance covers the bill" },
  { id: "unbilled", title: "Bill, work still unbilled", detail: "Client balance covers the bill, but profit costs are still outstanding" },
  { id: "disbs", title: "Disbursements", detail: "No bill yet, and client money can go towards the office disbursements" },
  { id: "exact", title: "Exact cover", detail: "Client balance and office balance net off against the unpaid bill" },
  { id: "settled", title: "Settled", detail: "A settled date, and client money or an office debit is still there" },
  { id: "short", title: "Short", detail: "There is something to transfer, but the client balance does not cover it" },
  { id: "small", title: "Small and conveyancing", detail: "Purchase, sale, remortgage, or anything under £25" },
  { id: "dropped", title: "Dropped off", detail: "On the last report, not on this one" },
];

const CONVEYANCING = /^(purchase|sale|re-?mortgage|transfer of equity)$/i;
const PENNY = 0.009;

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
  const { bills, disbs, pl, office, clientBalance, settled, matterType } = row;
  const billReady = bills >= 1 && Math.abs(pl) <= PENNY && clientBalance + PENNY >= bills;
  const billUnbilled = bills >= 1 && pl > PENNY && clientBalance + PENNY >= bills;
  const disbNeed = Math.min(Math.max(disbs, 0), Math.abs(Math.min(office, 0)));
  const disbBase = bills < 1 && disbs > PENNY && clientBalance > PENNY && office < -PENNY;
  const exact = Math.abs(office + clientBalance - bills) <= PENNY && (clientBalance > PENNY || bills >= 1 || office < -PENNY);
  const settledOn = Boolean(settled) && (clientBalance > PENNY || office < -PENNY);
  const shortBill = bills >= 1 && clientBalance + PENNY < bills;
  const shortDisb = disbBase && clientBalance + PENNY < disbNeed;
  let canTransfer = 0;
  if (billReady || billUnbilled) canTransfer = bills;
  else if (disbBase) canTransfer = Math.min(clientBalance, disbNeed);
  const leave = Math.max(0, clientBalance - canTransfer);
  const gap = shortBill ? Math.max(0, bills - clientBalance) : shortDisb ? Math.max(0, disbNeed - clientBalance) : 0;
  const can = pence(canTransfer);
  const left = pence(leave);
  const shortfall = pence(gap);
  const considered = can > 0 ? can : Math.max(bills, disbs, clientBalance, Math.abs(office));
  if (CONVEYANCING.test(matterType.trim()) || (considered > PENNY && considered < 25)) {
    return { bands: ["small"], canTransfer: can, leave: left, gap: shortfall };
  }
  const bands: TransferBand[] = [];
  if (billReady) bands.push("ready");
  if (billUnbilled) bands.push("unbilled");
  if (disbBase) bands.push("disbs");
  if (exact) bands.push("exact");
  if (settledOn) bands.push("settled");
  if ((shortBill || shortDisb) && !billReady && !billUnbilled) bands.push("short");
  return { bands, canTransfer: can, leave: left, gap: shortfall };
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

export function transferWorkbook(rows: TransferRow[], dropped: { matter: string; client: string; comment: string }[]): Uint8Array {
  const book = XLSX.utils.book_new();
  const header = ["Matter", "Client", "Type", "Work type", "Unpaid bills", "Unpaid disbs", "Outstanding PL", "Office balance", "Client balance", "Can transfer", "Leave on client", "Shortfall", "Settled", "Labels", "Comment"];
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
  if (dropped.length) {
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([["Matter", "Client", "Comment"], ...dropped.map((row) => [row.matter, row.client, row.comment])]),
      "Dropped off",
    );
  }
  const out = XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}
