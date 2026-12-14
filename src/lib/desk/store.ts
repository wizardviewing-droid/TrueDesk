import { format } from "date-fns";
import { create } from "zustand";
import { nextRepeatDate, nextWorkingDay, onWorkingDay, parseISODate, todayISO } from "@/lib/desk/dates";
import { absenceMessage, absencePart, coverTasks, datesBetween, sageCoverMessage } from "@/lib/desk/absence";
import {
  addColleague,
  bootVault,
  changePassword,
  cleanUsername,
  deleteProfileFolders,
  discardAttachment,
  dropWrap,
  exportEnvelope,
  folderLinks,
  installDeskRelease,
  linkFolder,
  persist,
  publishViews,
  readDeskRelease,
  readFile,
  readIncoming,
  readSharedDesk,
  readSharedTools,
  registerAccount,
  resetPilot,
  restoreWrap,
  signOutVault,
  storeFile,
  unlock,
  usernameError,
  wrapFor,
  applySharedPaths,
  adoptIncoming,
  adoptProfileFolders,
  markPathsDirty,
  pathsAwaitingSave,
  publishTask,
  rememberTasks,
  withdrawTask,
} from "@/lib/desk/storage";
import type {
  AbsenceKind,
  CustomMode,
  DeskData,
  DeskTool,
  Note,
  Notice,
  Priority,
  Repeat,
  Role,
  Task,
  TeamMemo,
  User,
  View,
} from "@/lib/desk/types";
import type { DeskRelease } from "@/lib/desk/storage";
import { canDeleteTask, canMarkSick, bringsForward, groupRole, isAssignGroup, remindMinutes, roleLabel, seesColleague, seesTeamTask, taskRepeat, taskWeekday, teamMembers } from "@/lib/desk/types";
import { buildWorkbook } from "@/lib/desk/workbook";
import { withStandardTools } from "@/lib/desk/seed";
import { downloadBytes, XLSX_MIME } from "@/lib/desk/tools-run";

export type SavePhase = "saved" | "saving" | "dirty" | "error";
export type Scope = "mine" | "team";

type State = {
  booted: boolean;
  bootError: string;
  user: User | null;
  data: DeskData | null;
  view: View;
  query: string;
  scope: Scope;
  editorId: string | null;
  viewingId: string | null;
  toolId: string | null;
  pins: string[];
  phase: SavePhase;
  savedAt: string | null;
  saveMessage: string;
  inSync: boolean;
  links: { application: boolean; backup: boolean };
  toast: string | null;
  release: DeskRelease | null;
  checkRelease: () => Promise<void>;
  installRelease: () => Promise<void>;
  composer: {
    date: string;
    time: string;
    priority: Priority;
    repeat: Repeat;
    assigneeId: string;
  };
  composing: boolean;
  setComposer: (patch: Partial<State["composer"]>) => void;
  openCompose: (date?: string) => void;
  closeCompose: () => void;
  boot: () => Promise<void>;
  signIn: (username: string, password: string) => Promise<string | null>;
  register: (input: {
    name: string;
    username: string;
    password: string;
    officeCode: string;
    job: string;
    team: string;
  }) => Promise<string | null>;
  signOut: () => Promise<void>;
  saveNow: () => Promise<void>;
  refreshDesk: () => Promise<void>;
  setView: (view: View) => void;
  setQuery: (query: string) => void;
  setScope: (scope: Scope) => void;
  setTool: (toolId: string | null) => void;
  openTask: (id: string | null) => void;
  openViewer: (id: string) => void;
  closeViewer: () => void;
  showToast: (toast: string) => void;
  createTask: (partial?: Partial<Task>, open?: boolean) => string | null;
  updateTask: (id: string, patch: Partial<Task>) => void;
  assignTask: (id: string, assigneeId: string) => void;
  moveTask: (id: string, date: string) => void;
  moveOn: (id: string) => void;
  toggleDone: (id: string) => void;
  acceptTask: (id: string) => void;
  declineTask: (id: string, reason: string) => void;
  dismissNotice: (id: string) => void;
  removeTask: (id: string) => void;
  addNote: (taskId: string, body: string) => void;
  addTeamMemo: (body: string, team: TeamMemo["team"]) => void;
  addTeamMemoFiles: (files: File[], label: string, team: TeamMemo["team"]) => Promise<void>;
  setMemoLabel: (id: string, label: string) => void;
  removeTeamMemo: (id: string) => void;
  setAbsence: (userId: string, from: string, to: string, kind: AbsenceKind, part?: "full" | "morning" | "afternoon") => void;
  noteSageCover: (rows: { userId: string; kind: "holiday" | "unavailable"; part: "full" | "morning" | "afternoon" | "part"; date: string; label?: string }[]) => void;
  clearAbsence: (userId: string, date: string) => void;
  clearAbsenceDates: (userId: string, dates: string[]) => void;
  setCompletionsPath: (path: string) => void;
  attachFiles: (taskId: string, files: File[], quiet?: boolean) => Promise<void>;
  addFilesAsTasks: (files: File[], date?: string) => Promise<void>;
  downloadAttachment: (id: string, mail?: boolean) => Promise<void>;
  setUserRole: (id: string, role: Role) => void;
  addUser: (input: {
    name: string;
    username: string;
    password: string;
    role: Role;
    job: string;
    team: string;
  }) => Promise<string | null>;
  removeUser: (id: string) => Promise<string | null>;
  updateOwnPassword: (password: string) => Promise<string | null>;
  togglePin: (id: string) => void;
  addCustomTool: (input: {
    name: string;
    description: string;
    mode: CustomMode;
    column: string;
    sumColumn?: string;
    days?: number;
  }) => void;
  removeTool: (id: string) => void;
  setLookupPath: (toolId: string, sourceId: string, path: string) => void;
  link: (slot: "application" | "backup") => Promise<string | null>;
  downloadExcel: () => void;
  downloadVault: () => Promise<void>;
  reset: () => Promise<void>;
};

function pinStore(username: string): string {
  return `truedesk-pins:${username.trim().toLowerCase()}`;
}

function loadPins(username: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(pinStore(username)) || "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function savePins(username: string, pins: string[]) {
  localStorage.setItem(pinStore(username), JSON.stringify(pins));
}

let api: () => State = () => {
  throw new Error("Desk store is not ready.");
};

let chain: Promise<void> = Promise.resolve();
let timer = 0;
let toastTimer = 0;
let checkpoint = 0;
let bootStarted = false;
let hooked = false;

function enqueue(reason: "auto" | "manual" | "checkpoint" | "close"): Promise<void> {
  if (reason !== "auto") window.clearTimeout(timer);
  const run = chain.then(() => flush(reason));
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function stampAbsenceNotices(data: DeskData, person: User, kind: AbsenceKind, date: string, part: "full" | "morning" | "afternoon" = "full") {
  if (!data.notices) data.notices = [];
  const count = coverTasks(data.tasks, person.id, date).length;
  const message = absenceMessage(person.name, kind, count, part, date);
  for (const viewer of data.users) {
    if (viewer.id === person.id || !seesColleague(viewer, person)) continue;
    const id = `off:${viewer.id}:${person.id}:${date}`;
    if (data.notices.some((notice) => notice.id === id)) continue;
    data.notices.unshift({
      id,
      userId: viewer.id,
      message,
      at: new Date().toISOString(),
      read: false,
      kind: "absence",
    });
  }
}

function ensureAbsenceNotices(data: DeskData, user: User): boolean {
  const today = todayISO();
  if (!data.notices) data.notices = [];
  let added = false;
  for (const absence of data.absences ?? []) {
    if (absence.date !== today || absence.userId === user.id) continue;
    const person = data.users.find((item) => item.id === absence.userId);
    if (!person || !seesColleague(user, person)) continue;
    const id = `off:${user.id}:${person.id}:${today}`;
    if (data.notices.some((notice) => notice.id === id)) continue;
    data.notices.unshift({
      id,
      userId: user.id,
      message: absenceMessage(person.name, absence.kind, coverTasks(data.tasks, person.id, today).length, absencePart(absence.part), absence.date),
      at: new Date().toISOString(),
      read: false,
      kind: "absence",
    });
    added = true;
  }
  return added;
}

function stampSageCover(data: DeskData, rows: { userId: string; kind: "holiday" | "unavailable"; part: "full" | "morning" | "afternoon" | "part"; date: string; label?: string }[]): boolean {
  const today = todayISO();
  if (!data.notices) data.notices = [];
  let added = false;
  for (const row of rows) {
    if (row.date !== today) continue;
    const person = data.users.find((item) => item.id === row.userId);
    if (!person) continue;
    const count = coverTasks(data.tasks, person.id, today).length;
    const message = sageCoverMessage(person.name, row.label || (row.kind === "holiday" ? "Holiday" : "Unavailable"), count, row.part, today);
    for (const viewer of data.users) {
      if (viewer.id === person.id || !seesColleague(viewer, person)) continue;
      const id = `off:${viewer.id}:${person.id}:${today}`;
      const existing = data.notices.find((notice) => notice.id === id);
      if (existing) {
        if (existing.message !== message) {
          existing.message = message;
          added = true;
        }
        continue;
      }
      data.notices.unshift({
        id,
        userId: viewer.id,
        message,
        at: new Date().toISOString(),
        read: false,
        kind: "absence",
      });
      added = true;
    }
  }
  return added;
}

function settleTeamTasks(data: DeskData): boolean {
  let changed = false;
  const now = new Date().toISOString();
  for (const task of data.tasks) {
    if (!task.assigneeId.startsWith("group:") || task.status !== "pending") continue;
    task.status = "accepted";
    task.updatedAt = now;
    changed = true;
  }
  return changed;
}

async function pullShared(force = false): Promise<number> {
  const state = api();
  if (!state.data || !state.user) return 0;
  if (!force && (state.phase === "saving" || pathsAwaitingSave())) return 0;
  const shared = await readSharedDesk();
  const tools = await readSharedTools();
  if (!shared && !tools) return 0;
  const latest = api().data;
  if (!latest) return 0;
  if (!force && api().phase !== "saved") return 0;
  const next = structuredClone(latest);
  const paths = shared ? applySharedPaths(next, shared) : false;
  const work = shared ? adoptIncoming(next, shared) : false;
  const fromFile = tools ? applySharedPaths(next, tools) : false;
  const fromProfiles = await adoptProfileFolders(next);
  const settled = settleTeamTasks(next);
  const signedIn = api().user;
  const noted = signedIn ? ensureAbsenceNotices(next, signedIn) : false;
  const fresh = signedIn ? next.users.find((item) => item.id === signedIn.id) : undefined;
  const added = next.users.length - latest.users.length;
  if (!paths && !work && !fromFile && fromProfiles === 0 && !settled && !noted) return Math.max(0, added);
  rememberTasks(next);
  useDesk.setState({
    data: next,
    user: fresh && signedIn ? { ...signedIn, name: fresh.name, role: fresh.role, team: fresh.team, job: fresh.job } : signedIn,
  });
  if (added > 0 || settled || noted) void enqueue("auto");
  return Math.max(0, added);
}

async function pullPaths() {
  await pullShared(false);
}

function takeNewer(current: Task | undefined, incoming: Task): boolean {
  return !current || incoming.updatedAt > current.updatedAt;
}

async function pullInbox() {
  const state = api();
  if (!state.data || !state.user) return;
  const incoming = await readIncoming(state.user).catch(() => null);
  if (!incoming || (!incoming.tasks.length && !incoming.notices.length && !incoming.removed.length)) return;
  const latest = api().data;
  const user = api().user;
  if (!latest || !user) return;
  const next = structuredClone(latest);
  if (!next.notices) next.notices = [];
  if (!next.removedTasks) next.removedTasks = [];
  let changed = false;
  const removed = new Set(next.removedTasks);
  const cutAt = new Map(incoming.removed.map((item) => [item.id, item.updatedAt]));
  for (const task of incoming.tasks) {
    const cut = cutAt.get(task.id);
    if (cut && cut >= task.updatedAt) continue;
    if (removed.has(task.id)) continue;
    const visible = task.assigneeId === user.id || task.doerId === user.id || seesTeamTask(task.assigneeId, user.role);
    const mine = next.tasks.find((item) => item.id === task.id);
    if (!takeNewer(mine, task)) continue;
    if (mine) Object.assign(mine, task);
    else if (visible) next.tasks.unshift(task);
    else continue;
    changed = true;
  }
  for (const item of incoming.removed) {
    const mine = next.tasks.find((task) => task.id === item.id);
    if (mine && mine.updatedAt > item.updatedAt) continue;
    if (mine) {
      next.tasks = next.tasks.filter((task) => task.id !== item.id);
      next.notes = next.notes.filter((note) => note.taskId !== item.id);
      changed = true;
    }
    if (!removed.has(item.id)) {
      next.removedTasks.push(item.id);
      next.removedTasks = next.removedTasks.slice(-400);
      removed.add(item.id);
      changed = true;
    }
  }
  for (const note of incoming.notes) {
    if (removed.has(note.taskId) || next.notes.some((item) => item.id === note.id)) continue;
    next.notes.push(note);
    changed = true;
  }
  for (const notice of incoming.notices) {
    if (notice.userId !== user.id || next.notices.some((item) => item.id === notice.id)) continue;
    next.notices.unshift(notice);
    changed = true;
  }
  if (!changed || !api().data) return;
  useDesk.setState({ data: next });
}

function fanOut(taskId: string) {
  const data = api().data;
  if (!data) return;
  void publishTask(data, taskId).then((error) => {
    if (error) api().showToast(error);
  });
}

function schedule() {
  api().phase;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    void enqueue("auto");
  }, 800);
}

async function flush(reason: "auto" | "manual" | "checkpoint" | "close") {
  const current = api();
  const data = current.data;
  const user = current.user;
  if (!data || !user) return;
  useDesk.setState({ phase: "saving" });
  const before = JSON.stringify(data);
  let report = await persist(data, reason);
  const latest = api().data;
  if (latest && JSON.stringify(latest) !== before) report = await persist(latest, reason);
  const links = await folderLinks().catch(() => api().links);
  useDesk.setState({
    phase: report.ok ? "saved" : "error",
    savedAt: report.savedAt ?? api().savedAt,
    saveMessage: report.message,
    inSync: report.inSync,
    links,
  });
}

function edit(mutator: (data: DeskData) => void) {
  const current = api().data;
  if (!current) return;
  const data = structuredClone(current);
  if (!data.notices) data.notices = [];
  mutator(data);
  data.activity = data.activity.slice(0, 200);
  data.notices = data.notices.slice(0, 100);
  useDesk.setState({ data, phase: "dirty" });
  schedule();
}

function log(data: DeskData, actorId: string, message: string, taskId?: string) {
  data.activity.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    actorId,
    message,
    taskId,
  });
}

let lastCreated: string[] = [];

export function takeCreatedIds(): string[] {
  const ids = lastCreated;
  lastCreated = [];
  return ids;
}

function taskById(data: DeskData, id: string) {
  return data.tasks.find((task) => task.id === id);
}

function handOver(data: DeskData, task: Task, actor: User): "own" | "manager" | "ask" {
  if (!data.notices) data.notices = [];
  if (task.assigneeId === actor.id) {
    task.status = "accepted";
    task.managerAssigned = false;
    return "own";
  }
  if (actor.role === "manager") {
    task.status = "accepted";
    task.managerAssigned = true;
    task.returnNote = "";
    data.notices.unshift({
      id: crypto.randomUUID(),
      userId: task.assigneeId,
      taskId: task.id,
      message: `${actor.name} put “${task.title}” on your desk.`,
      at: new Date().toISOString(),
      read: false,
      kind: "desk",
    });
    return "manager";
  }
  task.status = "pending";
  task.managerAssigned = false;
  return "ask";
}

export const useDesk = create<State>((set, get) => {
  api = get;
  return {
    booted: false,
    bootError: "",
    user: null,
    data: null,
    view: "today",
    query: "",
    scope: "mine",
    editorId: null,
    viewingId: null,
    toolId: "tool-ax",
    pins: [],
    phase: "saved",
    savedAt: null,
    saveMessage: "Both copies match.",
    inSync: true,
    links: { application: false, backup: false },
    toast: null,
    release: null,
    composer: { date: todayISO(), time: "", priority: "normal", repeat: "once", assigneeId: "" },
    composing: false,
    setComposer: (patch) => set({ composer: { ...get().composer, ...patch } }),
    openCompose: (date) => set({ composing: true, editorId: null, composer: { ...get().composer, date: date || todayISO() } }),
    closeCompose: () => set({ composing: false }),
    boot: async () => {
      if (bootStarted) return;
      bootStarted = true;
      try {
        const restored = await bootVault();
        const links = await folderLinks();
        const data = restored ? withStandardTools(restored.data) : null;
        if (data) {
          const tools = await readSharedTools();
          if (tools) applySharedPaths(data, tools);
      if (settleTeamTasks(data)) void enqueue("auto");
        }
        set({
          booted: true,
          user: restored?.user ?? null,
          data,
          links,
          phase: "saved",
        });
        if (restored && data && data !== restored.data) void enqueue("auto");
        if (data) rememberTasks(data);
        if (data && restored?.user && ensureAbsenceNotices(data, restored.user)) void enqueue("auto");
        void pullInbox();
        if (!checkpoint) {
          checkpoint = window.setInterval(() => {
            if (api().data && api().user) void enqueue("checkpoint");
          }, 10 * 60 * 1000);
        }
        if (!hooked) {
          hooked = true;
          const hidden = () => {
            if (document.visibilityState === "hidden" && api().data && api().user) void enqueue("close");
          };
          window.addEventListener("pagehide", () => {
            if (api().data && api().user) void enqueue("close");
          });
          document.addEventListener("visibilitychange", hidden);
          window.setInterval(() => {
            void api().checkRelease();
            void pullPaths();
          }, 10 * 60 * 1000);
          window.setInterval(() => {
            void pullPaths();
            void pullInbox();
          }, 1000);
          window.addEventListener("focus", () => {
            void api().checkRelease();
            void pullPaths();
            void pullInbox();
          });
        }
        void get().checkRelease();
      } catch (error) {
        set({ booted: true, bootError: error instanceof Error ? error.message : "The desk could not be opened." });
      }
    },
    signIn: async (username, password) => {
      const result = await unlock(username, password);
      if ("error" in result) return result.error;
      const data = withStandardTools(result.data);
      const tools = await readSharedTools();
      if (tools) applySharedPaths(data, tools);
      if (settleTeamTasks(data)) void enqueue("auto");
      if (ensureAbsenceNotices(data, result.user)) void enqueue("auto");
      set({ user: result.user, data, view: "today", editorId: null, pins: loadPins(result.user.username), phase: "saved" });
      if (data !== result.data) void enqueue("auto");
      rememberTasks(data);
      void pullInbox();
      void publishViews(data);
      void get().checkRelease();
      return null;
    },
    register: async (input) => {
      const result = await registerAccount(input);
      if ("error" in result) return result.error;
      const data = withStandardTools(result.data);
      const tools = await readSharedTools();
      if (tools) applySharedPaths(data, tools);
      if (settleTeamTasks(data)) void enqueue("auto");
      set({ user: result.user, data, view: "today", editorId: null, pins: loadPins(result.user.username), phase: "saved" });
      if (data !== result.data) void enqueue("auto");
      rememberTasks(data);
      void pullInbox();
      void publishViews(data);
      void get().checkRelease();
      return null;
    },
    signOut: async () => {
      await enqueue("manual");
      signOutVault();
      set({ user: null, data: null, editorId: null, pins: [], toast: null });
    },
    saveNow: async () => {
      await enqueue("manual");
      get().showToast("Saved to both copies.");
    },
    refreshDesk: async () => {
      const added = await pullShared(true);
      await pullInbox();
      get().showToast(added > 0 ? `${added} new ${added === 1 ? "colleague" : "colleagues"}.` : "Colleagues are up to date.");
    },
    setView: (view) => set({ view }),
    setQuery: (query) => set({ query }),
    setScope: (scope) => set({ scope }),
    setTool: (toolId) => set({ toolId, view: "tools" }),
    openTask: (editorId) => set({ editorId }),
    openViewer: (viewingId) => set({ viewingId }),
    closeViewer: () => set({ viewingId: null }),
    showToast: (toast) => {
      set({ toast });
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => set({ toast: null }), 3600);
    },
    checkRelease: async () => {
      const release = await readDeskRelease().catch(() => null);
      set({ release });
    },
    installRelease: async () => {
      get().showToast("Updating the desk…");
      const error = await installDeskRelease();
      if (error) get().showToast(error);
    },
    createTask: (partial = {}, open = true) => {
      const user = get().user;
      if (!user) return null;
      const now = new Date().toISOString();
      const shared = partial.assigneeId && isAssignGroup(partial.assigneeId) ? partial.assigneeId : "";
      if (shared) {
        const members = teamMembers(get().data?.users ?? [], shared);
        const group = groupRole(shared);
        if (group && !members.length) {
          get().showToast("Nobody is on that team yet.");
          return null;
        }
        const doerId = members.some((person) => person.id === partial.doerId) ? partial.doerId ?? "" : "";
        const id = crypto.randomUUID();
        const task: Task = {
          id,
          title: partial.title?.trim() || "New task",
          matter: partial.matter ?? "",
          client: partial.client ?? "",
          practice: partial.practice ?? "",
          priority: partial.priority || "normal",
          status: "accepted",
          date: partial.date ?? todayISO(),
          time: partial.time ?? "",
          ownerId: user.id,
          assigneeId: shared,
          doerId,
          assignerId: user.id,
          managerAssigned: user.role === "manager",
          returnNote: "",
          createdAt: now,
          updatedAt: now,
          completedAt: "",
          repeat: partial.repeat && partial.repeat !== "once" ? partial.repeat : "once",
          weekday: partial.weekday || "",
          remind: remindMinutes(partial.remind),
        };
        edit((data) => {
          data.tasks.unshift(task);
          const label = shared === "group:all" ? "everyone" : `the ${roleLabel(group!).toLowerCase()}`;
          const named = doerId ? data.users.find((person) => person.id === doerId) : undefined;
          if (named) {
            data.notices.unshift({
              id: crypto.randomUUID(),
              userId: named.id,
              taskId: id,
              message: `${user.name} named you on “${task.title}”.`,
              at: now,
              read: false,
              kind: "desk",
            });
          }
          log(
            data,
            user.id,
            named
              ? `${user.name} added “${task.title}” for ${label}. ${named.name} will do it.`
              : `${user.name} added “${task.title}” for ${label}.`,
            id,
          );
        });
        if (open) set({ editorId: id });
        lastCreated = [id];
        get().showToast(shared === "group:all" ? "Everyone will see this in Team tasks." : "On the team task list.");
        fanOut(id);
        return id;
      }
      const assigneeId = partial.assigneeId || user.id;
      const id = crypto.randomUUID();
      const task: Task = {
        id,
        title: partial.title?.trim() || "New task",
        matter: partial.matter ?? "",
        client: partial.client ?? "",
        practice: partial.practice ?? "",
        priority: partial.priority || "normal",
        status: "accepted",
        date: partial.date ?? todayISO(),
        time: partial.time ?? "",
        ownerId: user.id,
        assigneeId,
        doerId: "",
        assignerId: user.id,
        managerAssigned: false,
        returnNote: "",
        createdAt: now,
        updatedAt: now,
        completedAt: "",
        repeat: partial.repeat && partial.repeat !== "once" ? partial.repeat : "once",
        remind: remindMinutes(partial.remind),
      };
      edit((data) => {
        data.tasks.unshift(task);
        const assignee = data.users.find((item) => item.id === assigneeId);
        const placed = handOver(data, task, user);
        const who = assignee?.name ?? "a colleague";
        log(
          data,
          user.id,
          placed === "own"
            ? `${user.name} added “${task.title}”.`
            : placed === "manager"
              ? `${user.name} put “${task.title}” on ${who}'s desk.`
              : `${user.name} asked ${who} to accept “${task.title}”.`,
          id,
        );
      });
      if (open) set({ editorId: id });
      lastCreated = [id];
      if (assigneeId !== user.id) fanOut(id);
      return id;
    },
    updateTask: (id, patch) => {
      const user = get().user;
      edit((data) => {
        const task = taskById(data, id);
        if (!task) return;
        const previous = task.doerId ?? "";
        Object.assign(task, patch, { updatedAt: new Date().toISOString() });
        const named = task.doerId && task.doerId !== previous ? data.users.find((person) => person.id === task.doerId) : undefined;
        if (user && isAssignGroup(task.assigneeId) && task.doerId !== previous) {
          task.assignerId = user.id;
          if (named) {
            task.status = "accepted";
            task.managerAssigned = user.role === "manager";
            data.notices.unshift({
              id: crypto.randomUUID(),
              userId: named.id,
              taskId: id,
              message: `${user.name} named you on “${task.title}”.`,
              at: new Date().toISOString(),
              read: false,
              kind: "desk",
            });
            log(data, user.id, `${user.name} named ${named.name} on “${task.title}”.`, id);
          } else {
            task.status = "accepted";
            task.managerAssigned = false;
            log(data, user.id, `${user.name} cleared the name on “${task.title}”.`, id);
          }
        }
      });
      if (patch.doerId !== undefined || get().data?.tasks.find((item) => item.id === id)?.assigneeId.startsWith("group:")) fanOut(id);
    },
    assignTask: (id, assigneeId) => {
      const user = get().user;
      if (!user) return;
      const grouped = isAssignGroup(assigneeId);
      if (grouped) {
        const role = groupRole(assigneeId);
        const people = role ? get().data?.users.filter((person) => person.role === role) ?? [] : get().data?.users ?? [];
        if (role && !people.length) {
          get().showToast("Nobody is on that team yet.");
          return;
        }
        edit((data) => {
          const task = taskById(data, id);
          if (!task) return;
          task.assigneeId = assigneeId;
          task.doerId = "";
          task.assignerId = user.id;
          task.status = "accepted";
          task.managerAssigned = user.role === "manager";
          task.updatedAt = new Date().toISOString();
          task.completedAt = "";
          const label = assigneeId === "group:all" ? "everyone" : `the ${roleLabel(role!).toLowerCase()}`;
          log(data, user.id, `${user.name} put “${task.title}” on Team tasks for ${label}.`, id);
        });
        get().showToast(assigneeId === "group:all" ? "Everyone will see this in Team tasks." : "Moved to Team tasks.");
        fanOut(id);
        return;
      }
      let toast = "";
      edit((data) => {
        const task = taskById(data, id);
        const assignee = data.users.find((item) => item.id === assigneeId);
        if (!task || !assignee) return;
        task.assigneeId = assigneeId;
        task.doerId = "";
        task.assignerId = user.id;
        task.updatedAt = new Date().toISOString();
        task.completedAt = "";
        const placed = handOver(data, task, user);
        if (placed === "own") {
          log(data, user.id, `${user.name} kept “${task.title}” on their own desk.`, id);
          toast = "Kept on your desk.";
        } else if (placed === "manager") {
          log(data, user.id, `${user.name} put “${task.title}” on ${assignee.name}'s desk.`, id);
          toast = `On ${assignee.name}'s desk. They have been told.`;
        } else {
          log(data, user.id, `${user.name} asked ${assignee.name} to accept “${task.title}”.`, id);
          toast = `Asked ${assignee.name} to accept it.`;
        }
      });
      if (toast) get().showToast(toast);
      fanOut(id);
    },
    moveTask: (id, date) => {
      const user = get().user;
      if (!user || !date) return;
      edit((data) => {
        const task = taskById(data, id);
        if (!task || task.date === date) return;
        task.date = date;
        task.weekday = "";
        task.updatedAt = new Date().toISOString();
        const personal = !task.assigneeId.startsWith("group:") && task.assigneeId !== user.id;
        if (personal) {
          task.assignerId = user.id;
          if (user.role === "manager") {
            if (task.status !== "done") task.status = "accepted";
            task.managerAssigned = true;
            task.returnNote = "";
            if (!data.notices) data.notices = [];
            data.notices.unshift({
              id: crypto.randomUUID(),
              userId: task.assigneeId,
              taskId: task.id,
              message: `${user.name} moved “${task.title}” to ${format(parseISODate(date), "d MMM yyyy")}.`,
              at: new Date().toISOString(),
              read: false,
              kind: "desk",
            });
          } else if (task.status !== "done") {
            task.status = "pending";
            task.managerAssigned = false;
          }
        }
        log(data, user.id, `${user.name} moved “${task.title}” on.`, id);
      });
      fanOut(id);
    },
    moveOn: (id) => {
      const task = get().data?.tasks.find((item) => item.id === id);
      if (!task) return;
      const from = task.date || todayISO();
      get().moveTask(id, nextWorkingDay(from));
      get().showToast("Moved on to the next working day.");
    },
    toggleDone: (id) => {
      const user = get().user;
      if (!user) return;
      let toast = "";
      let doneCopy = "";
      edit((data) => {
        const task = taskById(data, id);
        if (!task) return;
        const now = new Date().toISOString();
        const repeat = taskRepeat(task);
        if (task.status !== "done" && repeat !== "once") {
          const from = task.date || todayISO();
          const next = nextRepeatDate(from, repeat, todayISO(), taskWeekday(task));
          const shown = bringsForward(task.assigneeId) && (repeat === "biweekly" || repeat === "monthly" || repeat === "quarterly" || repeat === "annual" || taskWeekday(task)) ? onWorkingDay(next) : next;
          doneCopy = crypto.randomUUID();
          data.tasks.unshift({
            ...task,
            id: doneCopy,
            status: "done",
            repeat: "once",
            date: from,
            completedAt: now,
            updatedAt: now,
          });
          task.date = next;
          task.status = "accepted";
          task.completedAt = "";
          task.repeat = repeat;
          task.updatedAt = now;
          log(data, user.id, `${user.name} completed “${task.title}”. The next one is ${shown}.`, id);
          toast = `Done. Next one is ${format(parseISODate(shown), "EEE d MMM")}.`;
          return;
        }
        const done = task.status !== "done";
        task.status = done ? "done" : "accepted";
        task.completedAt = done ? now : "";
        task.updatedAt = now;
        log(data, user.id, `${user.name} marked “${task.title}” ${done ? "done" : "open"}.`, id);
      });
      if (toast) get().showToast(toast);
      fanOut(id);
      if (doneCopy) fanOut(doneCopy);
    },
    acceptTask: (id) => {
      const user = get().user;
      if (!user) return;
      edit((data) => {
        const task = taskById(data, id);
        if (!task) return;
        task.status = "accepted";
        task.returnNote = "";
        task.updatedAt = new Date().toISOString();
        log(data, user.id, `${user.name} accepted “${task.title}”.`, id);
      });
      fanOut(id);
    },
    declineTask: (id, reason) => {
      const user = get().user;
      if (!user) return;
      edit((data) => {
        const task = taskById(data, id);
        if (!task) return;
        const note = reason.trim() || "No reason given.";
        task.returnNote = note;
        task.updatedAt = new Date().toISOString();
        if (task.assigneeId.startsWith("group:")) {
          const backTo = task.assignerId;
          task.doerId = "";
          task.status = "accepted";
          task.managerAssigned = false;
          data.notices.unshift({
            id: crypto.randomUUID(),
            userId: backTo,
            taskId: id,
            message: `${user.name} declined “${task.title}”. It is still on the team list.`,
            at: new Date().toISOString(),
            read: false,
            kind: "rejected",
          });
        } else {
          const backTo = task.assignerId;
          task.assigneeId = backTo;
          task.doerId = "";
          task.status = "accepted";
          task.managerAssigned = false;
          data.notices.unshift({
            id: crypto.randomUUID(),
            userId: backTo,
            taskId: id,
            message: `${user.name} rejected “${task.title}”. It is back on your desk.`,
            at: new Date().toISOString(),
            read: false,
            kind: "rejected",
          });
        }
        data.notes.push({
          id: crypto.randomUUID(),
          taskId: id,
          authorId: user.id,
          body: `Declined: ${note}`,
          createdAt: new Date().toISOString(),
        });
        log(data, user.id, `${user.name} rejected “${task.title}”.`, id);
      });
      get().showToast(get().data?.tasks.find((task) => task.id === id)?.assigneeId.startsWith("group:") ? "Left on the team list." : "Sent back.");
      fanOut(id);
    },
    dismissNotice: (id) => {
      edit((data) => {
        const notice = data.notices.find((item) => item.id === id);
        if (notice) notice.read = true;
      });
    },
    removeTask: (id) => {
      const user = get().user;
      if (!user) return;
      const gone: string[] = [];
      let removed = false;
      edit((data) => {
        const task = taskById(data, id);
        if (!task) return;
        if (!canDeleteTask(task, user)) return;
        removed = true;
        gone.push(...data.attachments.filter((item) => item.taskId === id).map((item) => item.id));
        if (!data.removedTasks) data.removedTasks = [];
        if (!data.removedTasks.includes(id)) data.removedTasks.push(id);
        data.removedTasks = data.removedTasks.slice(-400);
        data.tasks = data.tasks.filter((item) => item.id !== id);
        data.notes = data.notes.filter((item) => item.taskId !== id);
        data.attachments = data.attachments.filter((item) => item.taskId !== id);
        log(data, user.id, `${user.name} removed “${task.title}”.`);
      });
      for (const fileId of gone) void discardAttachment(fileId);
      if (removed) void withdrawTask(id);
      if (get().editorId === id) set({ editorId: null });
    },
    addNote: (taskId, body) => {
      const user = get().user;
      const text = body.trim();
      if (!user || !text) return;
      edit((data) => {
        data.notes.push({
          id: crypto.randomUUID(),
          taskId,
          authorId: user.id,
          body: text,
          createdAt: new Date().toISOString(),
        });
        const task = taskById(data, taskId);
        if (task) task.updatedAt = new Date().toISOString();
      });
    },
    addTeamMemo: (body, team) => {
      const user = get().user;
      const text = body.trim();
      if (!user || !text) return;
      const now = new Date().toISOString();
      edit((data) => {
        if (!data.memos) data.memos = [];
        data.memos.unshift({
          id: crypto.randomUUID(),
          team,
          body: text,
          label: "",
          authorId: user.id,
          createdAt: now,
          updatedAt: now,
        });
        data.memos = data.memos.slice(0, 200);
        log(data, user.id, `${user.name} added a team memo.`);
      });
    },
    addTeamMemoFiles: async (files, label, team) => {
      const user = get().user;
      if (!user || !files.length) return;
      const named = label.trim();
      for (const file of files) {
        const stored = await storeFile(file, user.username);
        if ("error" in stored) {
          get().showToast(stored.error);
          continue;
        }
        const now = new Date().toISOString();
        const shown = files.length > 1 && named ? `${named} – ${file.name}` : named || file.name;
        edit((data) => {
          if (!data.memos) data.memos = [];
          data.attachments.push({
            id: stored.id,
            taskId: "memo",
            name: file.name,
            mime: file.type || "application/octet-stream",
            size: file.size,
            addedBy: user.id,
            addedAt: now,
          });
          data.memos.unshift({
            id: crypto.randomUUID(),
            team,
            body: "",
            label: shown,
            authorId: user.id,
            createdAt: now,
            updatedAt: now,
            fileId: stored.id,
          });
          data.memos = data.memos.slice(0, 200);
          log(data, user.id, `${user.name} added “${shown}” to the team memos.`);
        });
      }
    },
    setMemoLabel: (id, label) => {
      const text = label.trim();
      edit((data) => {
        const memo = data.memos?.find((item) => item.id === id);
        if (!memo || memo.label === text) return;
        memo.label = text;
        memo.updatedAt = new Date().toISOString();
      });
    },
    removeTeamMemo: (id) => {
      const user = get().user;
      if (!user) return;
      let fileId = "";
      edit((data) => {
        const memo = data.memos?.find((item) => item.id === id);
        if (!memo) return;
        if (user.role !== "manager" && memo.authorId !== user.id) return;
        fileId = memo.fileId ?? "";
        data.memos = (data.memos ?? []).filter((item) => item.id !== id);
        if (fileId) data.attachments = data.attachments.filter((item) => item.id !== fileId);
        if (!data.removedMemos) data.removedMemos = [];
        if (!data.removedMemos.includes(id)) data.removedMemos.push(id);
        data.removedMemos = data.removedMemos.slice(-400);
        log(data, user.id, `${user.name} removed a team memo.`);
      });
      if (fileId) void discardAttachment(fileId);
    },
    setAbsence: (userId, from, to, kind, part = "full") => {
      const actor = get().user;
      const person = get().data?.users.find((item) => item.id === userId);
      if (!actor || !person) return;
      if (!canMarkSick(actor, person)) {
        get().showToast("You can only book time off for your own team.");
        return;
      }
      const dates = datesBetween(from, to || from);
      if (!dates) {
        get().showToast("Book up to two months at a time.");
        return;
      }
      if (!dates.length) return;
      const today = todayISO();
      edit((data) => {
        if (!data.absences) data.absences = [];
        if (!data.absenceClears) data.absenceClears = [];
        const now = new Date().toISOString();
        for (const date of dates) {
          const key = `${person.id}:${date}`;
          data.absenceClears = data.absenceClears.filter((item) => item.key !== key);
          data.absences = data.absences.filter((item) => item.userId !== person.id || item.date !== date);
          data.absences.push({
            id: crypto.randomUUID(),
            userId: person.id,
            date,
            kind,
            part,
            setBy: actor.id,
            createdAt: now,
          });
          if (date === today) stampAbsenceNotices(data, person, kind, date, part);
        }
        const span = dates.length === 1 ? dates[0] : `${dates[0]} to ${dates[dates.length - 1]}`;
        const portion = part === "morning" ? " for the morning" : part === "afternoon" ? " for the afternoon" : "";
        log(data, actor.id, `${actor.name} marked ${person.name} ${kind === "sick" ? "off sick" : "on holiday"}${portion} for ${span}.`);
      });
      get().showToast(dates.length === 1 ? "Day saved." : `${dates.length} days saved.`);
    },
    noteSageCover: (rows) => {
      const data = get().data;
      if (!data || !rows.length) return;
      const today = todayISO();
      const needed = rows.some((row) => {
        if (row.date !== today) return false;
        const person = data.users.find((item) => item.id === row.userId);
        if (!person) return false;
        return data.users.some((viewer) => {
          if (viewer.id === person.id || !seesColleague(viewer, person)) return false;
          const existing = (data.notices ?? []).find((notice) => notice.id === `off:${viewer.id}:${person.id}:${today}`);
          if (!existing) return true;
          const message = sageCoverMessage(person.name, row.label || (row.kind === "holiday" ? "Holiday" : "Unavailable"), coverTasks(data.tasks, person.id, today).length, row.part, today);
          return existing.message !== message;
        });
      });
      if (!needed) return;
      edit((latest) => {
        stampSageCover(latest, rows);
      });
    },
    clearAbsence: (userId, date) => {
      const actor = get().user;
      if (!actor) return;
      if (actor.role !== "manager" && actor.id !== userId) {
        get().showToast("Only a manager, or that person, can take the day off.");
        return;
      }
      edit((data) => {
        const existing = (data.absences ?? []).some((item) => item.userId === userId && item.date === date);
        if (!existing) return;
        data.absences = (data.absences ?? []).filter((item) => item.userId !== userId || item.date !== date);
        if (!data.absenceClears) data.absenceClears = [];
        const key = `${userId}:${date}`;
        data.absenceClears = data.absenceClears.filter((item) => item.key !== key);
        data.absenceClears.push({ key, at: new Date().toISOString() });
        data.absenceClears = data.absenceClears.slice(-400);
        data.notices = (data.notices ?? []).filter((notice) => !notice.id.endsWith(`:${userId}:${date}`));
        const person = data.users.find((item) => item.id === userId);
        log(data, actor.id, `${actor.name} cleared ${person?.name ?? "a colleague"}'s day off on ${date}.`);
      });
    },
    clearAbsenceDates: (userId, dates) => {
      const actor = get().user;
      if (!actor) return;
      if (actor.role !== "manager" && actor.id !== userId) {
        get().showToast("Only a manager, or that person, can take the day off.");
        return;
      }
      const unique = [...new Set(dates)].filter(Boolean);
      if (!unique.length) return;
      edit((data) => {
        if (!data.absenceClears) data.absenceClears = [];
        const now = new Date().toISOString();
        for (const date of unique) {
          const existing = (data.absences ?? []).some((item) => item.userId === userId && item.date === date);
          if (!existing) continue;
          data.absences = (data.absences ?? []).filter((item) => item.userId !== userId || item.date !== date);
          const key = `${userId}:${date}`;
          data.absenceClears = data.absenceClears.filter((item) => item.key !== key);
          data.absenceClears.push({ key, at: now });
          data.notices = (data.notices ?? []).filter((notice) => !notice.id.endsWith(`:${userId}:${date}`));
        }
        data.absenceClears = data.absenceClears.slice(-400);
        const person = data.users.find((item) => item.id === userId);
        log(data, actor.id, `${actor.name} removed ${person?.name ?? "a colleague"}'s booked time off.`);
      });
      get().showToast(unique.length === 1 ? "Holiday removed." : "Holiday removed.");
    },
    setCompletionsPath: (path) => {
      const folder = path.trim();
      if (!folder) return;
      const user = get().user;
      edit((data) => {
        data.completionsPath = folder;
        if (user) log(data, user.id, `${user.name} set the completions folder.`);
      });
      get().showToast("Completions folder saved for every desk.");
    },
    attachFiles: async (taskId, files, quiet = false) => {
      const user = get().user;
      if (!user) return;
      let added = 0;
      for (const file of files) {
        const stored = await storeFile(file, user.username);
        if ("error" in stored) {
          get().showToast(stored.error);
          continue;
        }
        edit((data) => {
          data.attachments.push({
            id: stored.id,
            taskId,
            name: file.name,
            mime: file.type || "application/octet-stream",
            size: file.size,
            addedBy: user.id,
            addedAt: new Date().toISOString(),
          });
          const task = taskById(data, taskId);
          if (task) task.updatedAt = new Date().toISOString();
          log(data, user.id, `${user.name} attached ${file.name}.`, taskId);
        });
        added += 1;
      }
      if (added && !quiet) get().showToast(added === 1 ? "File added to the task." : `${added} files added.`);
    },
    addFilesAsTasks: async (files, date) => {
      const user = get().user;
      const composer = get().composer;
      if (!user || !files.length) return;
      const assigneeId = composer.assigneeId || user.id;
      let first: string | null = null;
      for (const file of files) {
        const title = file.name.replace(/\.[^.]+$/, "") || file.name;
        const id = get().createTask(
          {
            title,
            date: date || composer.date || todayISO(),
            time: composer.time,
            priority: composer.priority,
            repeat: composer.repeat,
            assigneeId,
          },
          false,
        );
        if (!id) continue;
        if (!first) first = id;
        await get().attachFiles(id, [file], true);
      }
      const assignee = get().data?.users.find((item) => item.id === assigneeId);
      const other = assigneeId !== user.id;
      const who = assignee?.name;
      if (first) set({ editorId: first });
      if (other) get().showToast(user.role === "manager" ? `On ${who ?? "their"} desk.` : `Sent to ${who ?? "them"} to accept.`);
      else if (files.length > 1) get().showToast(`${files.length} tasks added from files.`);
    },
    downloadAttachment: async (id, mail = false) => {
      const file = get().data?.attachments.find((item) => item.id === id);
      if (!file) return;
      try {
        const owner = get().data?.users.find((person) => person.id === file.addedBy)?.username || get().user?.username;
        const opened = owner ? await readFile(file.id, file.name, file.mime, owner, mail) : false;
        if (!opened) get().showToast("That file is not on this desk any more.");
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : "That file could not be opened.");
      }
    },
    setUserRole: (id, role) => {
      const actor = get().user;
      if (!actor || actor.role !== "manager") return;
      edit((data) => {
        const person = data.users.find((item) => item.id === id);
        if (!person || person.role === role) return;
        person.role = role;
        person.team = roleLabel(role);
        person.updatedAt = new Date().toISOString();
        log(data, actor.id, `${actor.name} set ${person.name} as ${roleLabel(role).toLowerCase()}.`);
      });
      const signedIn = get().user;
      const person = get().data?.users.find((item) => item.id === id);
      if (signedIn && person && signedIn.id === person.id) {
        useDesk.setState({ user: { ...signedIn, role: person.role, team: person.team } });
      }
    },
    addUser: async (input) => {
      const actor = get().user;
      const data = get().data;
      if (!actor || !data) return "Sign in again.";
      const result = await addColleague({ actor, data, ...input });
      if ("error" in result) return result.error;
      set({ data: result.data, phase: "dirty" });
      schedule();
      get().showToast(`${input.name.trim()} can sign in.`);
      return null;
    },
    removeUser: async (id) => {
      const actor = get().user;
      const data = get().data;
      if (!actor || !data) return "Sign in again.";
      if (actor.role !== "manager") return "Only a manager can delete a profile.";
      if (actor.id === id) return "You cannot delete the profile you are signed in with.";
      const person = data.users.find((item) => item.id === id);
      if (!person) return "That profile is not on the register.";
      if (person.role === "manager" && data.users.filter((item) => item.role === "manager").length <= 1) {
        return "Keep at least one manager.";
      }
      const next = structuredClone(data);
      const now = new Date().toISOString();
      next.users = next.users.filter((item) => item.id !== id);
      next.removedUsers = [
        ...(next.removedUsers ?? []).filter((item) => item.id !== person.id),
        { id: person.id, username: person.username },
      ];
      for (const task of next.tasks) {
        if (task.assigneeId === id) {
          task.assigneeId = actor.id;
          task.assignerId = actor.id;
          if (task.status !== "done") task.status = "accepted";
          task.managerAssigned = false;
          task.updatedAt = now;
        }
        if (task.ownerId === id) task.ownerId = actor.id;
      }
      next.notices = (next.notices ?? []).filter((notice) => notice.userId !== id);
      log(next, actor.id, `${actor.name} deleted ${person.name}'s profile.`);
      const wrap = wrapFor(person.username);
      dropWrap(person.username);
      set({ data: next, phase: "dirty" });
      await enqueue("manual");
      if (get().phase === "error") {
        if (wrap) restoreWrap(person.username, wrap);
        set({ data, phase: "error" });
        return "The shared drive could not be updated, so the profile was kept.";
      }
      const folderError = await deleteProfileFolders(person.username);
      if (folderError) return folderError;
      get().showToast(`${person.name}'s profile was deleted.`);
      return null;
    },
    updateOwnPassword: async (password) => {
      const user = get().user;
      const data = get().data;
      if (!user || !data) return "Sign in again.";
      const error = await changePassword(user.username, password);
      if (error) return error;
      schedule();
      get().showToast("Password updated. Both copies will save it.");
      return null;
    },
    togglePin: (id) => {
      const user = get().user;
      if (!user) return;
      const pins = get().pins.includes(id) ? get().pins.filter((item) => item !== id) : [...get().pins, id];
      savePins(user.username, pins);
      set({ pins });
    },
    addCustomTool: (input) => {
      const user = get().user;
      if (!user || !input.name.trim() || !input.column.trim()) return;
      const tool: DeskTool = {
        id: crypto.randomUUID(),
        name: input.name.trim(),
        description: input.description.trim() || "A desk tool saved from the library.",
        kind: "custom",
        pinned: false,
        config: {
          mode: input.mode,
          column: input.column.trim(),
          sumColumn: input.sumColumn?.trim() || undefined,
          days: input.days,
        },
      };
      edit((data) => {
        data.tools.push(tool);
        log(data, user.id, `${user.name} added the ${tool.name} tool.`);
      });
      const pins = [...get().pins, tool.id];
      savePins(user.username, pins);
      set({ toolId: tool.id, view: "tools", pins });
    },
    removeTool: (id) => {
      const user = get().user;
      if (!user || user.role !== "manager") {
        get().showToast("Only a manager can delete a tool.");
        return;
      }
      const name = get().data?.tools.find((tool) => tool.id === id)?.name ?? "tool";
      edit((data) => {
        if (!data.tools.some((tool) => tool.id === id)) return;
        data.tools = data.tools.filter((tool) => tool.id !== id);
        data.retiredTools = [...new Set([...(data.retiredTools ?? []), id])];
        log(data, user.id, `${user.name} deleted the ${name} tool.`);
      });
      if (get().toolId === id) set({ toolId: null });
      get().showToast(`${name} deleted.`);
    },
    setLookupPath: (toolId, sourceId, path) => {
      markPathsDirty();
      edit((data) => {
        const tool = data.tools.find((item) => item.id === toolId);
        if (!tool) return;
        const lookups = [...(tool.lookups ?? [])];
        const next = path.trim();
        const row = lookups.find((item) => item.id === sourceId);
        if (!next) {
          tool.lookups = lookups.filter((item) => item.id !== sourceId);
          return;
        }
        if (row) row.path = next;
        else lookups.push({ id: sourceId, path: next });
        tool.lookups = lookups;
      });
      const data = get().data;
      if (data) void publishViews(data);
    },
    link: async (slot) => {
      const error = await linkFolder(slot);
      if (error) return error;
      await enqueue("manual");
      const links = await folderLinks();
      set({ links });
      if (slot === "application") void get().checkRelease();
      get().showToast(slot === "application" ? "Application folder linked." : "Backup folder linked.");
      return null;
    },
    downloadExcel: () => {
      const data = get().data;
      if (!data) return;
      downloadBytes(buildWorkbook(data), "TrueDesk.xlsx", XLSX_MIME);
    },
    downloadVault: async () => {
      await enqueue("manual");
      const json = exportEnvelope();
      if (!json) return;
      downloadBytes(new TextEncoder().encode(json), "TrueDesk.vault.json", "application/json");
    },
    reset: async () => {
      await resetPilot();
      set({ user: null, data: null, editorId: null, pins: [], phase: "saved", links: { application: false, backup: false } });
    },
  };
});

export function matchesQuery(task: Task, notes: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [task.title, task.matter, task.client, task.practice, notes].join(" ").toLowerCase().includes(q);
}

export function cleanUser(value: string): string {
  return cleanUsername(value);
}

export function userNameError(value: string): string | null {
  return usernameError(value);
}

export function priorityRank(priority: Priority): number {
  if (priority === "high") return 0;
  if (priority === "normal") return 1;
  return 2;
}
