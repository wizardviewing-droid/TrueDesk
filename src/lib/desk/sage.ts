import { ukSpan } from "@/lib/desk/dates";

export type SagePart = "full" | "morning" | "afternoon" | "part";
export type SageKind = "holiday" | "unavailable";

export type SageStatusSpan = { id: string; name: string; start: string; end: string };

export type SageStatusDay = { id: string; name: string; workingDays: number[]; custom?: boolean };

function dayNumber(word: string): number {
  const value = word.toLowerCase();
  if (value.startsWith("mo")) return 1;
  if (value.startsWith("tu")) return 2;
  if (value.startsWith("we")) return 3;
  if (value.startsWith("th")) return 4;
  if (value.startsWith("fr")) return 5;
  if (value.startsWith("sa")) return 6;
  if (value.startsWith("su")) return 7;
  return 0;
}

/** "Mon Wed Fri" is Mon, Wed and Fri. "Monday to Thursday" is that range. */
export function daysFromStatusName(name: string): number[] | null {
  const text = name.toLowerCase();
  const found: number[] = [];
  for (const match of text.matchAll(/\b(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)\b/g)) {
    const day = dayNumber(match[1] ?? "");
    if (day) found.push(day);
  }
  if (!found.length) return null;
  const unique = [...new Set(found)];
  if (unique.length === 2 && /(?:\bto\b|[-–—])/.test(text)) {
    const start = Math.min(found[0], found[1]);
    const end = Math.max(found[0], found[1]);
    return Array.from({ length: end - start + 1 }, (_, index) => start + index);
  }
  return unique.sort((left, right) => left - right);
}

export type SageAbsence = {
  id: string;
  employeeId: string;
  kind: SageKind;
  policy?: string;
  start: string;
  end: string;
  part: SagePart;
  hours?: number;
  timeFrom?: string;
  timeTo?: string;
};

export type SageEmployee = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  team: string;
  department: string;
  employmentStatusId?: string;
  employmentStatus?: string;
  statusHistory?: SageStatusSpan[];
  absences?: SageAbsence[];
};

export type SageAvailability = {
  schema: "truedesk.availability.v1";
  source: "sage-hr";
  updatedAt: string;
  stale: boolean;
  warning: string;
  sample?: boolean;
  employmentStatuses?: SageStatusDay[];
  employees: SageEmployee[];
};

export type SageMapping = { userId: string; sageEmployeeId: string; duplicateOk?: boolean };

export type SagePublic = {
  enabled: boolean;
  site: string;
  keySaved: boolean;
  times: string[];
  lastSuccess: string;
  lastAttempt: string;
  lastError: string;
  nextDue: string;
  overdue: boolean;
  employeeCount: number;
  absenceCount: number;
  stale: boolean;
  sample: boolean;
  employees: SageEmployee[];
  mappings: SageMapping[];
  employmentStatuses: SageStatusDay[];
  availability: SageAvailability | null;
};

export function sageName(person: Pick<SageEmployee, "firstName" | "lastName">): string {
  return `${person.firstName} ${person.lastName}`.trim();
}

export function coversDate(item: SageAbsence, iso: string): boolean {
  return item.start <= iso && iso <= item.end;
}

function isSickness(name: string): boolean {
  return /sick|illness|medical|hospital|dentist|doctor|\bgp\b|appointment/.test(name.toLowerCase());
}

export function isSicknessLeave(item: { policy?: string }): boolean {
  return isSickness(item.policy?.trim() || "");
}

/** Sickness is shown for today only, never as a future span. */
export function shownAbsences(person: SageEmployee, iso: string, today: string): SageAbsence[] {
  return dayAbsences(person, iso).filter((item) => iso === today || !isSicknessLeave(item));
}

export function absenceTitle(item: Pick<SageAbsence, "kind" | "policy" | "part" | "hours" | "start" | "end" | "timeFrom" | "timeTo">): string {
  const raw = item.policy?.trim() || (item.kind === "holiday" ? "Holiday" : "Unavailable");
  const name = isSickness(raw) ? "Sickness" : raw;
  if (name === "Sickness") return "Sickness";
  if (item.timeFrom && item.timeTo) return `${name} ${item.timeFrom}–${item.timeTo}`;
  if (item.part === "morning") return `${name}, morning`;
  if (item.part === "afternoon") return `${name}, afternoon`;
  if (item.part === "part") return item.hours ? `${name}, ${durationLabel(item).toLowerCase()}` : `${name}, part of the day`;
  return name;
}

export function durationLabel(item: Pick<SageAbsence, "start" | "end" | "part" | "hours">): string {
  if (item.part === "morning") return "Morning";
  if (item.part === "afternoon") return "Afternoon";
  if (item.part === "part") {
    if (!item.hours) return "Part of the day";
    const shown = Number.isInteger(item.hours) ? String(item.hours) : String(item.hours);
    return `${shown} hour${item.hours === 1 ? "" : "s"}`;
  }
  if (item.start === item.end) return "Full day";
  const start = Date.parse(`${item.start}T00:00:00`);
  const end = Date.parse(`${item.end}T00:00:00`);
  if (Number.isNaN(start) || Number.isNaN(end)) return `${item.start} to ${item.end}`;
  const days = Math.round((end - start) / 86400000) + 1;
  return `${days} day${days === 1 ? "" : "s"}`;
}

export function nextWorkingDay(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  date.setDate(date.getDate() + 1);
  while (date.getDay() === 0 || date.getDay() === 6) date.setDate(date.getDate() + 1);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function addDaysIso(iso: string, count: number): string {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + count);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function dayAbsences(person: SageEmployee, iso: string): SageAbsence[] {
  return (person.absences ?? []).filter((item) => coversDate(item, iso));
}

export function primaryAbsence(items: SageAbsence[]): SageAbsence | undefined {
  return items.find((item) => item.kind === "holiday" && item.part === "full")
    ?? items.find((item) => item.kind === "holiday")
    ?? items.find((item) => item.part === "full")
    ?? items[0];
}

export function isoWeekday(iso: string): number {
  const date = new Date(`${iso}T00:00:00`);
  const day = date.getDay();
  return day === 0 ? 7 : day;
}

export function statusOnDate(person: SageEmployee, iso: string): { id: string; name: string } {
  const rows = (person.statusHistory ?? []).filter((item) => item.start <= iso && (!item.end || iso <= item.end));
  rows.sort((left, right) => right.start.localeCompare(left.start));
  const picked = rows[0];
  const currentName = person.employmentStatus || "";
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (iso >= todayIso && currentName && daysFromStatusName(currentName) && currentName !== picked?.name) {
    return { id: person.employmentStatusId || "", name: currentName };
  }
  if (picked) return { id: picked.id, name: picked.name };
  return { id: person.employmentStatusId || "", name: currentName };
}

export function workingDaysFor(person: SageEmployee, iso: string, statuses: SageStatusDay[]): number[] {
  const status = statusOnDate(person, iso);
  const parsed = daysFromStatusName(status.name);
  const match = statuses.find((item) => item.name && item.name === status.name) || statuses.find((item) => item.id && item.id === status.id);
  if (match?.custom && match.name === status.name) {
    const chosen = match.workingDays.filter((day) => day >= 1 && day <= 7);
    return chosen.length ? chosen : [1, 2, 3, 4, 5];
  }
  if (parsed) return parsed;
  const days = (match?.workingDays ?? [1, 2, 3, 4, 5]).filter((day) => day >= 1 && day <= 7);
  return days.length ? days : [1, 2, 3, 4, 5];
}

/** Weekday the person does not work. Ordinary Saturday and Sunday are left off the calendar. */
export function isNonWorkingDay(person: SageEmployee, iso: string, statuses: SageStatusDay[]): boolean {
  const weekday = isoWeekday(iso);
  if (weekday >= 6) return false;
  return !workingDaysFor(person, iso, statuses).includes(weekday);
}

export function availabilityLabel(person: SageEmployee | undefined, today: string, statuses: SageStatusDay[] = []): string {
  if (!person) return "Availability unknown";
  const tomorrow = addDaysIso(today, 1);
  const todayItems = shownAbsences(person, today, today);
  if (todayItems.length) {
    const item = primaryAbsence(todayItems) ?? todayItems[0];
    return absenceTitle(item);
  }
  if (isNonWorkingDay(person, today, statuses)) return "Non-working day";
  const tomorrowMain = primaryAbsence(shownAbsences(person, tomorrow, today));
  if (tomorrowMain) return `Tomorrow: ${absenceTitle(tomorrowMain)}`;
  if (isNonWorkingDay(person, tomorrow, statuses)) return "Non-working day tomorrow";
  return "Available";
}

export function assignmentWarnings(person: SageEmployee | undefined, taskDate: string, today: string, statuses: SageStatusDay[] = []): string[] {
  if (!person || !taskDate) return [];
  const notes: string[] = [];
  const todayItems = shownAbsences(person, today, today);
  if (todayItems.length) notes.push(`${sageName(person)} is ${availabilityLabel(person, today, statuses).toLowerCase()}.`);
  else if (isNonWorkingDay(person, today, statuses)) notes.push(`${sageName(person)} is on a non-working day.`);
  const onDeadline = taskDate === today ? [] : shownAbsences(person, taskDate, today);
  const deadline = primaryAbsence(onDeadline);
  if (deadline?.part === "part") {
    notes.push(`${absenceTitle(deadline)}. They are not off all day.`);
  } else if (deadline) {
    notes.push(`The deadline ${ukSpan(taskDate, taskDate)} falls during their ${absenceTitle(deadline)} (${ukSpan(deadline.start, deadline.end)}).`);
  } else if (taskDate !== today && isNonWorkingDay(person, taskDate, statuses)) {
    notes.push(`The deadline ${ukSpan(taskDate, taskDate)} is a non-working day for them.`);
  }
  const horizon = addDaysIso(today, 14);
  const upcoming = (person.absences ?? []).find((item) => !isSicknessLeave(item) && item.part !== "part" && item.end >= today && item.start <= horizon && !todayItems.includes(item) && !onDeadline.includes(item));
  if (upcoming) {
    const span = ukSpan(upcoming.start, upcoming.end);
    notes.push(`${sageName(person)} is away ${span}. That may affect this task.`);
  }
  return notes;
}

export function linkedSageEmployee(
  pack: { mappings: SageMapping[]; availability: SageAvailability | null } | null | undefined,
  userId: string,
): SageEmployee | undefined {
  if (!pack || !userId || userId.startsWith("group:")) return undefined;
  const id = pack.mappings.find((item) => item.userId === userId)?.sageEmployeeId;
  if (!id) return undefined;
  return pack.availability?.employees.find((person) => person.id === id);
}

export function withAvailability(name: string, linked: boolean, person: SageEmployee | undefined, today: string, statuses: SageStatusDay[] = []): string {
  if (!linked) return name;
  return `${name} – ${person ? availabilityLabel(person, today, statuses) : "Availability unknown"}`;
}

function normName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function onlyId(matches: SageEmployee[]): string {
  return matches.length === 1 ? matches[0].id : "";
}

function nameDistance(left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let previous = i - 1;
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const next = left[i - 1] === right[j - 1] ? previous : Math.min(previous, row[j], row[j - 1]) + 1;
      previous = row[j];
      row[j] = next;
    }
  }
  return row[right.length];
}

export function suggestSageId(user: { name: string; username: string }, employees: SageEmployee[]): string {
  const name = normName(user.name);
  const email = user.username.includes("@") ? user.username.toLowerCase().trim() : "";
  const local = normName(user.username.split("@")[0] ?? "");
  if (email) {
    const byEmail = onlyId(employees.filter((person) => person.email.toLowerCase() === email));
    if (byEmail) return byEmail;
  }
  const exact = onlyId(employees.filter((person) => normName(sageName(person)) === name));
  if (exact) return exact;
  const parts = name.split(" ").filter(Boolean);
  if (parts.length >= 2) {
    const byBoth = onlyId(employees.filter((person) => normName(person.firstName) === parts[0] && normName(person.lastName) === parts[parts.length - 1]));
    if (byBoth) return byBoth;
  }
  const byLocal = onlyId(employees.filter((person) => normName(sageName(person)) === local));
  if (byLocal) return byLocal;
  const first = parts[0] || local;
  if (first.length < 3) return "";
  const byFirst = onlyId(employees.filter((person) => normName(person.firstName) === first));
  if (byFirst) return byFirst;
  if (first.length < 4) return "";
  return onlyId(employees.filter((person) => {
    const other = normName(person.firstName);
    if (other.length < 4) return false;
    if (other.startsWith(first) || first.startsWith(other)) return Math.abs(other.length - first.length) <= 3;
    return first.length >= 5 && nameDistance(first, other) <= 2;
  }));
}
