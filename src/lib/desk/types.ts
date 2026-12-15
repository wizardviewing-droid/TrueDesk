export type Role = "manager" | "office" | "client" | "user";
export type Priority = "high" | "normal" | "low";
export type Repeat = "once" | "daily" | "weekly" | "biweekly" | "monthly" | "quarterly" | "annual";
export type Weekday = "monday" | "tuesday" | "wednesday" | "thursday" | "friday";
export type TaskStatus = "pending" | "accepted" | "done";
export type Remind = 0 | 5 | 10 | 15 | 30 | "ontime";
export type ToolKind =
  | "limitation"
  | "time"
  | "bundle"
  | "disbursement"
  | "cleaner"
  | "ax"
  | "infotrack"
  | "kindertons"
  | "letters"
  | "transfers"
  | "custom";
export type CustomMode = "sum-by" | "add-days" | "dedupe";
export type View = "today" | "calendar" | "register" | "tools" | "people" | "availability";
export type SheetName = "tasks" | "diary" | "activity";

export const PRACTICES = [
  "Personal injury",
  "Clinical negligence",
  "Housing disrepair",
  "Conveyancing",
  "Credit hire",
  "Internal",
] as const;

export type DiskStatus = { application: boolean; backup: boolean };

export const PATHS = {
  application: "Y:\\accounts\\Tools\\Task application",
  backup: "Y:\\accounts\\Task app backup",
  update: "Y:\\accounts\\Tools\\Task application\\update",
} as const;

export const VAULT_FILE = "TrueDesk.vault.json";

export type User = {
  id: string;
  username: string;
  name: string;
  role: Role;
  team: string;
  job: string;
  updatedAt?: string;
};

export type Task = {
  id: string;
  title: string;
  matter: string;
  client: string;
  practice: string;
  priority: Priority;
  status: TaskStatus;
  date: string;
  time: string;
  ownerId: string;
  assigneeId: string;
  doerId?: string;
  assignerId: string;
  managerAssigned: boolean;
  returnNote: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string;
  repeat?: Repeat;
  weekday?: Weekday | "";
  remind?: Remind;
};

export type Note = {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: string;
};

export type Attachment = {
  id: string;
  taskId: string;
  name: string;
  mime: string;
  size: number;
  addedBy: string;
  addedAt: string;
};

export type ToolLookup = {
  id: string;
  path: string;
};

export type DeskTool = {
  id: string;
  name: string;
  description: string;
  kind: ToolKind;
  pinned: boolean;
  lookups?: ToolLookup[];
  config?: {
    mode: CustomMode;
    column: string;
    sumColumn?: string;
    days?: number;
  };
};

export type Activity = {
  id: string;
  at: string;
  actorId: string;
  message: string;
  taskId?: string;
};

export type Notice = {
  id: string;
  userId: string;
  taskId?: string;
  message: string;
  at: string;
  read: boolean;
  kind?: "desk" | "rejected" | "absence";
};

export type AbsenceKind = "holiday" | "sick";
export type AbsencePart = "full" | "morning" | "afternoon";

export type Absence = {
  id: string;
  userId: string;
  date: string;
  kind: AbsenceKind;
  part?: AbsencePart;
  setBy: string;
  createdAt: string;
};

export type AbsenceClear = {
  key: string;
  at: string;
};

export type MemoTeam = "all" | "client" | "office" | "manager";

export type TeamMemo = {
  id: string;
  team: MemoTeam;
  body: string;
  label: string;
  authorId: string;
  createdAt: string;
  updatedAt: string;
  fileId?: string;
};

export type DeskData = {
  users: User[];
  tasks: Task[];
  notes: Note[];
  attachments: Attachment[];
  tools: DeskTool[];
  retiredTools?: string[];
  restoredTools?: string[];
  activity: Activity[];
  notices: Notice[];
  memos?: TeamMemo[];
  absences?: Absence[];
  absenceClears?: AbsenceClear[];
  completionsPath?: string;
  removedTasks?: string[];
  removedMemos?: string[];
  removedUsers?: { id: string; username: string }[];
};

export function statusLabel(status: TaskStatus): string {
  if (status === "pending") return "To accept";
  if (status === "done") return "Done";
  return "On the desk";
}

export function roleLabel(role: Role): string {
  if (role === "manager") return "Manager";
  if (role === "office") return "Office team";
  if (role === "client") return "Client team";
  return "Not set";
}

export function isAndrewMilnes(name: string, email = ""): boolean {
  const compact = name.toLowerCase().replace(/[^a-z]+/g, " ").trim();
  return compact === "andrew milnes" || email.toLowerCase().includes("andrew.milnes");
}

/** Availability and the calendar treat client, office, managers and Andrew Milnes as one team. */
export function isMyTeamUser(person: { role: Role; name: string; username: string }): boolean {
  return person.role === "client" || person.role === "office" || person.role === "manager" || isAndrewMilnes(person.name, person.username);
}

export const ASSIGN_GROUPS = [
  { id: "group:all", label: "All users" },
  { id: "group:client", label: "Client team" },
  { id: "group:office", label: "Office team" },
  { id: "group:manager", label: "Manager" },
] as const;

export function isAssignGroup(id: string): boolean {
  return id === "group:all" || ASSIGN_GROUPS.some((group) => group.id === id);
}

/** Named tasks move back off weekends and bank holidays. Team tasks stay on their own date. */
export function bringsForward(assigneeId: string): boolean {
  return !isAssignGroup(assigneeId);
}

export function groupRole(id: string): "manager" | "office" | "client" | null {
  if (id === "group:manager") return "manager";
  if (id === "group:office") return "office";
  if (id === "group:client") return "client";
  return null;
}

/** A manager, office or client team member sees their own team tasks. All users is visible to everyone. */
export function seesTeamTask(assigneeId: string, role: Role): boolean {
  if (assigneeId === "group:all") return true;
  const group = groupRole(assigneeId);
  return group !== null && group === role;
}

export function canDeleteTask(task: { ownerId: string; assigneeId: string; doerId?: string }, user: { id: string; role: Role }): boolean {
  if (user.role === "manager") return true;
  if (task.ownerId === user.id || task.assigneeId === user.id || task.doerId === user.id) return true;
  return task.assigneeId.startsWith("group:") && seesTeamTask(task.assigneeId, user.role);
}

export function memoTeamFor(role: Role): MemoTeam {
  if (role === "client" || role === "office" || role === "manager") return role;
  return "all";
}

export function seesMemo(team: MemoTeam, role: Role): boolean {
  if (team === "all") return true;
  return role === team;
}

export function seesColleague(viewer: { id: string; role: Role }, person: { id: string; role: Role }): boolean {
  if (viewer.id === person.id) return true;
  if (viewer.role === "manager") return true;
  return viewer.role !== "user" && viewer.role === person.role;
}

/** The cover banner, with that person's tasks, stays inside their own team. */
export function sameCoverTeam(viewer: { id: string; role: Role }, person: { id: string; role: Role }): boolean {
  if (viewer.id === person.id) return false;
  if (viewer.role !== person.role) return false;
  return viewer.role === "client" || viewer.role === "office" || viewer.role === "manager";
}

/** Names on who's off today. Client, office and managers can see each other's names, not the tasks. */
export function seesWhoIsOff(viewer: { role: Role }, person: { role: Role }): boolean {
  const known = (role: Role) => role === "client" || role === "office" || role === "manager";
  return known(viewer.role) && known(person.role);
}

export function canMarkSick(actor: { id: string; role: Role }, person: { id: string; role: Role }): boolean {
  return seesColleague(actor, person);
}

export function teamMembers<T extends { id: string; role: Role }>(users: T[], assigneeId: string): T[] {
  if (!isAssignGroup(assigneeId)) return [];
  if (assigneeId === "group:all") return users;
  const role = groupRole(assigneeId);
  return role ? users.filter((person) => person.role === role) : [];
}

export function onMyDesk(task: { assigneeId: string; doerId?: string }, userId: string): boolean {
  return task.assigneeId === userId || task.doerId === userId;
}

export const REPEAT_CHOICES: { id: Repeat; label: string }[] = [
  { id: "once", label: "One-off" },
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "biweekly", label: "Biweekly" },
  { id: "monthly", label: "Monthly" },
  { id: "quarterly", label: "Quarterly" },
  { id: "annual", label: "Annual" },
];

export const WEEKDAY_CHOICES: { id: Weekday; label: string; day: number }[] = [
  { id: "monday", label: "Monday", day: 1 },
  { id: "tuesday", label: "Tuesday", day: 2 },
  { id: "wednesday", label: "Wednesday", day: 3 },
  { id: "thursday", label: "Thursday", day: 4 },
  { id: "friday", label: "Friday", day: 5 },
];

export function weekdayNumber(day: string | undefined): number | null {
  return WEEKDAY_CHOICES.find((item) => item.id === day)?.day ?? null;
}

export function taskWeekday(task: { repeat?: string; weekday?: string }): Weekday | "" {
  if (task.weekday && WEEKDAY_CHOICES.some((item) => item.id === task.weekday)) return task.weekday as Weekday;
  if (task.repeat && WEEKDAY_CHOICES.some((item) => item.id === task.repeat)) return task.repeat as Weekday;
  return "";
}

export function assigneeLabel(id: string, users: { id: string; name: string }[]): string {
  if (id === "group:all") return "All users";
  const group = groupRole(id);
  if (group) return roleLabel(group);
  return users.find((user) => user.id === id)?.name ?? "";
}

export function remindMinutes(value: unknown): Remind {
  if (value === "ontime") return "ontime";
  const minutes = Number(value);
  if (minutes === 5 || minutes === 10 || minutes === 15 || minutes === 30) return minutes;
  return 0;
}

export function taskRepeat(task: { repeat?: string }): Repeat {
  if (task.repeat && WEEKDAY_CHOICES.some((item) => item.id === task.repeat)) return "weekly";
  if (task.repeat && REPEAT_CHOICES.some((item) => item.id === task.repeat)) return task.repeat as Repeat;
  return "once";
}

export function repeatLabel(repeat: Repeat | undefined): string {
  return REPEAT_CHOICES.find((item) => item.id === repeat)?.label ?? "One-off";
}

export function scheduleLabel(task: { repeat?: string; weekday?: string }): string {
  const repeat = taskRepeat(task);
  const day = taskWeekday(task);
  if (repeat === "once" || !day || repeat === "daily") return repeatLabel(repeat);
  const name = WEEKDAY_CHOICES.find((item) => item.id === day)?.label ?? day;
  if (repeat === "weekly") return `Every ${name}`;
  return `${name} · ${repeatLabel(repeat)}`;
}
