import { addDays, occursOn } from "@/lib/desk/dates";
import { onMyDesk, taskRepeat, taskWeekday, type AbsenceKind, type Task } from "@/lib/desk/types";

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

export function coverTasks(tasks: Task[], personId: string, iso: string): Task[] {
  return tasks
    .filter((task) => task.status !== "done" && onMyDesk(task, personId) && Boolean(task.date) && occursOn(task.date, taskRepeat(task), iso, taskWeekday(task)))
    .sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99") || a.title.localeCompare(b.title));
}

export function absenceMessage(name: string, kind: AbsenceKind, count: number): string {
  const why = kind === "sick" ? "off sick" : "on holiday";
  if (count === 0) return `${name} is ${why} today.`;
  if (count === 1) return `${name} is ${why} today. 1 task needs dealing with.`;
  return `${name} is ${why} today. ${count} tasks need dealing with.`;
}
