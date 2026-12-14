import { format } from "date-fns";
import { addDays, occursOn, parseISODate, todayISO } from "@/lib/desk/dates";
import { onMyDesk, bringsForward, taskRepeat, taskWeekday, type Absence, type AbsenceKind, type AbsencePart, type Task } from "@/lib/desk/types";

export function datesBetween(from: string, to: string): string[] | null {
  if (!from) return [];
  let start = from;
  let end = to || from;
  if (end < start) [start, end] = [end, start];
  const dates: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    dates.push(cursor);
    if (dates.length > 62) return null;
    cursor = addDays(cursor, 1);
  }
  return dates;
}

export function absencePart(value: string | undefined): AbsencePart {
  return value === "morning" || value === "afternoon" ? value : "full";
}

export function coverTasks(tasks: Task[], personId: string, iso: string): Task[] {
  return tasks
    .filter((task) => task.status !== "done" && onMyDesk(task, personId) && Boolean(task.date) && occursOn(task.date, taskRepeat(task), iso, taskWeekday(task), bringsForward(task.assigneeId)))
    .sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99") || a.title.localeCompare(b.title));
}

export function absenceWhen(date: string, part: AbsencePart = "full", today = todayISO()): string {
  if (date === today) {
    if (part === "morning") return "this morning";
    if (part === "afternoon") return "this afternoon";
    return "today";
  }
  if (date === addDays(today, 1)) {
    if (part === "morning") return "tomorrow morning";
    if (part === "afternoon") return "tomorrow afternoon";
    return "tomorrow";
  }
  const label = format(parseISODate(date), "EEEE d MMMM");
  if (part === "morning") return `on the morning of ${label}`;
  if (part === "afternoon") return `on the afternoon of ${label}`;
  return `on ${label}`;
}

function tasksNeed(lead: string, count: number): string {
  if (count === 0) return lead;
  if (count === 1) return `${lead} 1 task needs dealing with.`;
  return `${lead} ${count} tasks need dealing with.`;
}

export function absenceMessage(name: string, kind: AbsenceKind, count: number, part: AbsencePart = "full", date = todayISO()): string {
  const why = kind === "sick" ? "off sick" : "on holiday";
  return tasksNeed(`${name} is ${why} ${absenceWhen(date, part)}.`, count);
}

export function sageCoverMessage(name: string, label: string, count: number, part: AbsencePart | "part" = "full", date = todayISO()): string {
  if (part === "part") return `${name} has ${label}.`;
  const when = absenceWhen(date, part === "morning" || part === "afternoon" ? part : "full");
  return tasksNeed(`${name} has ${label} ${when}.`, count);
}

export type BookedRange = {
  from: string;
  to: string;
  kind: AbsenceKind;
  part: AbsencePart;
  dates: string[];
};

/** Consecutive days of the same kind and part, so 1–5 December is one booking. */
export function bookedRanges(items: Absence[]): BookedRange[] {
  const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || absencePart(a.part).localeCompare(absencePart(b.part)));
  const ranges: BookedRange[] = [];
  for (const item of sorted) {
    const part = absencePart(item.part);
    const last = ranges[ranges.length - 1];
    if (last && last.kind === item.kind && last.part === part && addDays(last.to, 1) === item.date) {
      last.to = item.date;
      last.dates.push(item.date);
      continue;
    }
    ranges.push({ from: item.date, to: item.date, kind: item.kind, part, dates: [item.date] });
  }
  return ranges;
}

export function rangeLabel(from: string, to: string, part: AbsencePart = "full"): string {
  const start = parseISODate(from);
  const end = parseISODate(to);
  const sameMonth = start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth();
  const span = from === to ? format(start, "do MMMM") : sameMonth ? `${format(start, "do")} to ${format(end, "do MMMM")}` : `${format(start, "do MMMM")} to ${format(end, "do MMMM")}`;
  if (part === "morning") return `${span}, morning`;
  if (part === "afternoon") return `${span}, afternoon`;
  return span;
}