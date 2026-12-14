export type SagePart = "full" | "morning" | "afternoon" | "part";
export type SageKind = "holiday" | "unavailable";

export type SageAbsence = {
  id: string;
  employeeId: string;
  kind: SageKind;
  start: string;
  end: string;
  part: SagePart;
  hours?: number;
};

export type SageEmployee = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  team: string;
  department: string;
  absences?: SageAbsence[];
};

export type SageAvailability = {
  schema: "truedesk.availability.v1";
  source: "sage-hr";
  updatedAt: string;
  stale: boolean;
  warning: string;
  sample?: boolean;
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
  availability: SageAvailability | null;
};

export function sageName(person: Pick<SageEmployee, "firstName" | "lastName">): string {
  return `${person.firstName} ${person.lastName}`.trim();
}

export function coversDate(item: SageAbsence, iso: string): boolean {
  return item.start <= iso && iso <= item.end;
}

export function durationLabel(item: Pick<SageAbsence, "start" | "end" | "part" | "hours">): string {
  if (item.part === "morning") return "Morning";
  if (item.part === "afternoon") return "Afternoon";
  if (item.part === "part") return item.hours ? `${item.hours} hours` : "Part of the day";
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

export function availabilityLabel(person: SageEmployee | undefined, today: string): string {
  if (!person) return "Availability unknown";
  const tomorrow = addDaysIso(today, 1);
  const todayItems = dayAbsences(person, today);
  if (todayItems.length) {
    const item = todayItems[0];
    if (item.kind === "unavailable") {
      if (item.part === "afternoon") return "Unavailable this afternoon";
      if (item.part === "morning") return "Unavailable this morning";
      return "Unavailable";
    }
    if (item.part === "afternoon") return "On holiday this afternoon";
    if (item.part === "morning") return "On holiday this morning";
    return "On holiday";
  }
  if (dayAbsences(person, tomorrow).some((item) => item.kind === "holiday")) return "On holiday tomorrow";
  if (dayAbsences(person, tomorrow).length) return "Unavailable tomorrow";
  return "Available";
}

export function assignmentWarnings(person: SageEmployee | undefined, taskDate: string, today: string): string[] {
  if (!person || !taskDate) return [];
  const notes: string[] = [];
  const todayItems = dayAbsences(person, today);
  if (todayItems.length) notes.push(`${sageName(person)} is ${availabilityLabel(person, today).toLowerCase()}.`);
  const onDeadline = taskDate === today ? [] : dayAbsences(person, taskDate);
  if (onDeadline.length) {
    notes.push(`The deadline ${taskDate} falls during their ${onDeadline[0].kind === "holiday" ? "holiday" : "absence"} (${onDeadline[0].start} to ${onDeadline[0].end}).`);
  }
  const horizon = addDaysIso(today, 14);
  const upcoming = (person.absences ?? []).find((item) => item.end >= today && item.start <= horizon && !todayItems.includes(item) && !onDeadline.includes(item));
  if (upcoming) {
    const span = upcoming.end !== upcoming.start ? `${upcoming.start} to ${upcoming.end}` : upcoming.start;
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

export function withAvailability(name: string, linked: boolean, person: SageEmployee | undefined, today: string): string {
  if (!linked) return name;
  return `${name} – ${person ? availabilityLabel(person, today) : "Availability unknown"}`;
}

export function suggestSageId(user: { name: string; username: string }, employees: SageEmployee[]): string {
  const email = user.username.includes("@") ? user.username.toLowerCase() : "";
  const local = user.username.split("@")[0]?.replace(/[._]/g, " ").toLowerCase() ?? "";
  const name = user.name.trim().toLowerCase();
  const byEmail = email ? employees.find((person) => person.email.toLowerCase() === email) : undefined;
  if (byEmail) return byEmail.id;
  const byName = employees.find((person) => sageName(person).toLowerCase() === name);
  if (byName) return byName.id;
  const byLocal = employees.find((person) => sageName(person).toLowerCase() === local);
  return byLocal?.id ?? "";
}
