import { pad, parseISODate } from "@/lib/desk/dates";

export const DEFAULT_COMPLETIONS_PATH = "Y:\\Accounts Conveyancing Shared\\Completions\\Auto completions pack";

export type CompletionPack = { name: string; path: string; date: string };

export function completionsFolder(path: string | undefined): string {
  const trimmed = path?.trim();
  return trimmed || DEFAULT_COMPLETIONS_PATH;
}

/** A pack folder starts with a UK date, such as 11.12.2026 681371. Delayed folders are ignored. */
export function packDate(name: string): string | null {
  const match = name.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s|$)/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${year}-${pad(month)}-${pad(day)}`;
  const check = parseISODate(iso);
  if (check.getFullYear() !== year || check.getMonth() + 1 !== month || check.getDate() !== day) return null;
  return iso;
}
