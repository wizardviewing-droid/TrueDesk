import {
  createMaster,
  decryptBlob,
  decryptBytes,
  encryptBlob,
  encryptBytes,
  fromB64,
  toB64,
  unwrapMaster,
  wrapMaster,
  type Wrap,
} from "@/lib/desk/crypto";
import { deskDisk } from "@/lib/desk/disk";
import { buildSeed, OFFICE_CODE } from "@/lib/desk/seed";
import { roleLabel, seesTeamTask, type DeskData, type DiskStatus, type Note, type Notice, type Role, type Task, type User } from "@/lib/desk/types";
import { APP_VERSION, isNewerVersion } from "@/lib/desk/version";
import { buildWorkbook, parseWorkbook } from "@/lib/desk/workbook";

export type Slot = "application" | "backup";

export type Envelope = {
  version: 1;
  savedAt: string;
  wraps: Record<string, Wrap>;
  iv: string;
  data: string;
};

type Session = {
  master: CryptoKey;
  wraps: Record<string, Wrap>;
};

type StoredBlob = { iv: string; data: ArrayBuffer };
type ProfileFile = {
  username: string;
  wrap: Wrap;
};

const RESERVED_USERS = new Set(["update", "attachments", "tools", "_runtime"]);
const handles = new Map<string, FileSystemDirectoryHandle>();
const memoryBlobs = new Map<string, StoredBlob>();

let session: Session | null = null;
let latestJson = "";
let lastSnapshot = "";
let pathsDirty = false;

export function markPathsDirty() {
  pathsDirty = true;
}

export function pathsAwaitingSave() {
  return pathsDirty;
}

let knownTaskIds: Set<string> | null = null;

export function rememberTasks(data: DeskData) {
  knownTaskIds = new Set(data.tasks.map((task) => task.id));
}

/** Pull tasks, notes and notices saved by someone else. A deleted profile stays deleted. */
function removedIds(data: DeskData): Set<string> {
  return new Set((data.removedUsers ?? []).map((item) => item.id));
}

function buryUsers(local: DeskData, extra: { id: string; username: string }[] = []): boolean {
  const byId = new Map((local.removedUsers ?? []).map((item) => [item.id, item]));
  for (const item of extra) {
    if (item?.id && item.username) byId.set(item.id, { id: item.id, username: item.username });
  }
  const removed = [...byId.values()];
  const gone = new Set(removed.map((item) => item.id));
  const before = local.users.length;
  local.users = local.users.filter((user) => user?.id && !gone.has(user.id));
  const changed = local.users.length !== before || removed.length !== (local.removedUsers?.length ?? 0);
  local.removedUsers = removed;
  return changed;
}

function adoptUsers(local: DeskData, shared: DeskData): boolean {
  let changed = buryUsers(local, shared.removedUsers ?? []);
  const gone = removedIds(local);
  for (const user of shared.users ?? []) {
    if (!user?.id || !user.username || gone.has(user.id)) continue;
    const mine = local.users.find((item) => item.id === user.id || item.username === user.username);
    if (!mine) {
      local.users.push(structuredClone(user));
      changed = true;
      continue;
    }
    if ((user.updatedAt || "") > (mine.updatedAt || "")) {
      mine.name = user.name;
      mine.role = user.role;
      mine.team = user.team;
      mine.job = user.job;
      mine.updatedAt = user.updatedAt;
      changed = true;
    }
  }
  return changed;
}

function keepWrap(username: string, wrap: Wrap) {
  if (!session || session.wraps[username]) return;
  session = { ...session, wraps: { ...session.wraps, [username]: wrap } };
}

function userFromProfile(json: string): { user: User; wrap: Wrap } | null {
  try {
    const value = JSON.parse(json) as {
      id?: string;
      username?: string;
      name?: string;
      role?: string;
      team?: string;
      job?: string;
      updatedAt?: string;
      savedAt?: string;
      wrap?: Wrap;
    };
    const username = value.username?.trim().toLowerCase() ?? "";
    if (!value.id || !value.name?.trim() || !value.wrap?.salt || !value.wrap.iv || !value.wrap.wrapped) return null;
    if (usernameError(username)) return null;
    const role: Role = value.role === "manager" || value.role === "office" || value.role === "client" ? value.role : "user";
    const updatedAt = value.updatedAt || value.savedAt || "";
    return {
      user: {
        id: value.id,
        username,
        name: value.name.trim(),
        role,
        team: value.team?.trim() || roleLabel(role),
        job: value.job?.trim() || "Accounts",
        updatedAt,
      },
      wrap: value.wrap,
    };
  } catch {
    return null;
  }
}

/** A new sign-up always writes a profile folder. Pull anyone this desk has not got yet, and keep their password wrap so the next save does not lock them out. */
export async function adoptProfileFolders(local: DeskData): Promise<number> {
  let files: string[] = [];
  try {
    files = await deskDisk().listProfiles();
  } catch {
    return 0;
  }
  let added = 0;
  const gone = removedIds(local);
  for (const json of files) {
    const parsed = userFromProfile(json);
    if (!parsed) continue;
    if (gone.has(parsed.user.id)) {
      await deskDisk().deleteProfile(parsed.user.username).catch(() => {});
      continue;
    }
    keepWrap(parsed.user.username, parsed.wrap);
    const mine = local.users.find((item) => item.id === parsed.user.id || item.username === parsed.user.username);
    if (!mine) {
      local.users.push(parsed.user);
      added += 1;
      continue;
    }
    const profileAt = parsed.user.updatedAt || "";
    if (profileAt && profileAt > (mine.updatedAt || "") && (mine.role !== parsed.user.role || mine.team !== parsed.user.team || mine.name !== parsed.user.name || mine.job !== parsed.user.job)) {
      mine.name = parsed.user.name;
      mine.role = parsed.user.role;
      mine.team = parsed.user.team;
      mine.job = parsed.user.job;
      mine.updatedAt = profileAt;
      added += 1;
    }
  }
  return added;
}

export function adoptIncoming(local: DeskData, shared: DeskData): boolean {
  let changed = adoptUsers(local, shared);
  const removed = new Set([...(local.removedTasks ?? []), ...(shared.removedTasks ?? [])]);
  if ((local.removedTasks?.length ?? 0) !== removed.size) {
    local.removedTasks = [...removed];
    changed = true;
  }
  const kept = local.tasks.filter((task) => !removed.has(task.id));
  if (kept.length !== local.tasks.length) {
    local.tasks = kept;
    changed = true;
  }
  const localTasks = new Map(local.tasks.map((task) => [task.id, task]));
  for (const task of shared.tasks) {
    if (removed.has(task.id)) continue;
    const mine = localTasks.get(task.id);
    if (!mine) {
      if (knownTaskIds?.has(task.id)) continue;
      local.tasks.push(structuredClone(task));
      changed = true;
      continue;
    }
    if (task.updatedAt > mine.updatedAt) {
      Object.assign(mine, structuredClone(task));
      changed = true;
    }
  }
  const noteIds = new Set(local.notes.map((note) => note.id));
  for (const note of shared.notes) {
    if (noteIds.has(note.id)) continue;
    local.notes.push(structuredClone(note));
    changed = true;
  }
  if (!local.notices) local.notices = [];
  const noticeIds = new Set(local.notices.map((notice) => notice.id));
  for (const notice of shared.notices ?? []) {
    if (noticeIds.has(notice.id)) continue;
    local.notices.unshift(structuredClone(notice));
    changed = true;
  }
  const fileIds = new Set(local.attachments.map((file) => file.id));
  for (const file of shared.attachments) {
    if (fileIds.has(file.id)) continue;
    local.attachments.push(structuredClone(file));
    changed = true;
  }
  const droppedMemos = new Set([...(local.removedMemos ?? []), ...(shared.removedMemos ?? [])]);
  if ((local.removedMemos?.length ?? 0) !== droppedMemos.size) {
    local.removedMemos = [...droppedMemos];
    changed = true;
  }
  if (!local.memos) local.memos = [];
  local.memos = local.memos.filter((memo) => !droppedMemos.has(memo.id));
  const memoById = new Map(local.memos.map((memo) => [memo.id, memo]));
  for (const memo of shared.memos ?? []) {
    if (!memo?.id || droppedMemos.has(memo.id)) continue;
    const mine = memoById.get(memo.id);
    if (!mine) {
      local.memos.push(structuredClone(memo));
      memoById.set(memo.id, memo);
      changed = true;
      continue;
    }
    if ((memo.updatedAt || "") > (mine.updatedAt || "")) {
      Object.assign(mine, structuredClone(memo));
      changed = true;
    }
  }
  if (!local.absences) local.absences = [];
  if (!local.absenceClears) local.absenceClears = [];
  const clears = new Map<string, string>();
  for (const item of [...local.absenceClears, ...(shared.absenceClears ?? [])]) {
    if (!item?.key || !item.at) continue;
    const prev = clears.get(item.key);
    if (!prev || item.at > prev) clears.set(item.key, item.at);
  }
  const byKey = new Map(local.absences.map((item) => [`${item.userId}:${item.date}`, item]));
  for (const absence of shared.absences ?? []) {
    if (!absence?.userId || !absence.date) continue;
    const key = `${absence.userId}:${absence.date}`;
    const mine = byKey.get(key);
    if (!mine || (absence.createdAt || "") > (mine.createdAt || "")) {
      byKey.set(key, structuredClone(absence));
      changed = true;
    }
  }
  const keptAbsences = [...byKey.entries()].filter(([key, absence]) => {
    const cleared = clears.get(key);
    return !(cleared && cleared >= (absence.createdAt || ""));
  });
  if (keptAbsences.length !== local.absences.length) changed = true;
  local.absences = keptAbsences.map(([, absence]) => absence).sort((a, b) => a.date.localeCompare(b.date) || a.userId.localeCompare(b.userId));
  const nextClears = [...clears.entries()].map(([key, at]) => ({ key, at })).slice(-400);
  if (nextClears.length !== local.absenceClears.length) changed = true;
  local.absenceClears = nextClears;
  return changed;
}

export async function readSharedTools(): Promise<DeskData | null> {
  try {
    const json = await deskDisk().readTools();
    if (!json) return null;
    const parsed = JSON.parse(json) as { tools?: DeskData["tools"] };
    if (!Array.isArray(parsed.tools)) return null;
    return { tools: parsed.tools } as DeskData;
  } catch {
    return null;
  }
}

export async function readSharedDesk(): Promise<DeskData | null> {
  if (!session) return null;
  try {
    const envelope = await collect();
    if (!envelope) return null;
    session = { ...session, wraps: { ...envelope.wraps, ...session.wraps } };
    const data = await decryptData(session.master, envelope);
    const taken = new Set(data.users.map((user) => user.username));
    const wraps = { ...session.wraps };
    let dropped = false;
    for (const item of data.removedUsers ?? []) {
      if (!item.username || taken.has(item.username) || !wraps[item.username]) continue;
      delete wraps[item.username];
      dropped = true;
    }
    if (dropped) session = { ...session, wraps };
    return data;
  } catch {
    return null;
  }
}

export function applySharedPaths(local: DeskData, shared: DeskData): boolean {
  let changed = false;
  for (const tool of local.tools) {
    const remote = shared.tools.find((item) => item.id === tool.id);
    if (!remote) continue;
    if (!remote.lookups?.length) continue;
    const left = JSON.stringify(tool.lookups ?? []);
    const right = JSON.stringify(remote.lookups);
    if (left === right) continue;
    tool.lookups = remote.lookups.map((item) => ({ ...item }));
    changed = true;
  }
  const remotePath = shared.completionsPath?.trim() ?? "";
  if (remotePath && remotePath !== (local.completionsPath?.trim() ?? "")) {
    local.completionsPath = remotePath;
    changed = true;
  }
  return changed;
}

function parseEnvelope(json: string | null): Envelope | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Envelope;
    if (value?.version !== 1 || !value.data || !value.wraps) return null;
    return value;
  } catch {
    return null;
  }
}

function parseProfile(json: string | null): ProfileFile | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as ProfileFile;
    if (!value?.username || !value.wrap?.salt || !value.wrap.iv || !value.wrap.wrapped) return null;
    return value;
  } catch {
    return null;
  }
}

function packBlob(stored: StoredBlob): string {
  const iv = fromB64(stored.iv);
  const body = new Uint8Array(stored.data);
  const packed = new Uint8Array(iv.byteLength + body.byteLength);
  packed.set(iv, 0);
  packed.set(body, iv.byteLength);
  return toB64(packed);
}

function unpackBlob(packed: string): StoredBlob | null {
  const bytes = fromB64(packed);
  if (bytes.byteLength <= 12) return null;
  const iv = bytes.slice(0, 12);
  const body = bytes.slice(12);
  return { iv: toB64(iv), data: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
}

async function handleGet(slot: string): Promise<FileSystemDirectoryHandle | null> {
  return handles.get(slot) ?? null;
}

async function handleSet(slot: string, handle: FileSystemDirectoryHandle): Promise<void> {
  handles.set(slot, handle);
}

async function readableHandle(slot: Slot): Promise<FileSystemDirectoryHandle | null> {
  return handles.get(slot) ?? null;
}

export async function folderLinks(): Promise<DiskStatus> {
  return deskDisk().status();
}

async function collect(): Promise<Envelope | null> {
  return parseEnvelope(await deskDisk().readVault());
}

function savedMessage(status: DiskStatus): { inSync: boolean; message: string } {
  if (status.application && status.backup) return { inSync: true, message: "Both copies match." };
  if (!status.application && !status.backup) return { inSync: false, message: "The shared drive could not be updated." };
  const missed = status.application ? "the backup folder" : "the application folder";
  return { inSync: false, message: `Saved, but could not update ${missed}.` };
}

async function writeProfiles(data: DeskData): Promise<string | null> {
  if (!session) return null;
  for (const user of data.users) {
    const wrap = session.wraps[user.username];
    if (!wrap) continue;
    const json = JSON.stringify({
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      team: user.team,
      job: user.job,
      updatedAt: user.updatedAt || "",
      wrap,
      savedAt: new Date().toISOString(),
    });
    const status = await deskDisk().writeProfile(user.username, json);
    if (!status.application && !status.backup) return `${user.name}'s profile folder could not be saved.`;
  }
  return null;
}

async function writeSinks(json: string, data: DeskData | null): Promise<{ inSync: boolean; message: string }> {
  const status = await deskDisk().writeVault(json);
  latestJson = json;
  const report = savedMessage(status);
  if (!report.inSync && !status.application && !status.backup) return report;
  if (data) {
    const profileError = await writeProfiles(data);
    if (profileError) return { inSync: false, message: profileError };
    await publishViews(data);
  }
  return report;
}
async function decryptData(master: CryptoKey, envelope: Envelope): Promise<DeskData> {
  const bytes = await decryptBytes(master, envelope.iv, envelope.data);
  return parseWorkbook(bytes);
}

async function seal(data: DeskData): Promise<string> {
  if (!session) throw new Error("Sign in before saving.");
  const bytes = buildWorkbook(data);
  const exact = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const sealed = await encryptBytes(session.master, exact);
  const envelope: Envelope = {
    version: 1,
    savedAt: new Date().toISOString(),
    wraps: session.wraps,
    iv: sealed.iv,
    data: sealed.data,
  };
  return JSON.stringify(envelope);
}

export type Unlocked = { user: User; data: DeskData };

async function loadVault(): Promise<Unlocked | null> {
  const disk = deskDisk();
  const status = await disk.status();
  if (disk.kind === "shared" && !status.application && !status.backup) {
    throw new Error("The shared drive is not available. The desk only saves to Y:\\accounts\\Tools\\Task application and Y:\\accounts\\Task app backup.");
  }
  const envelope = await collect();
  if (!envelope) await seedVault();
  return null;
}

async function seedVault() {
  const data = buildSeed();
  const master = await createMaster();
  const wraps: Record<string, Wrap> = {};
  wraps.__office__ = await wrapMaster(master, OFFICE_CODE);
  session = { master, wraps };
  const json = await seal(data);
  await writeSinks(json, data);
  session = null;
}

export async function unlock(username: string, password: string): Promise<Unlocked | { error: string }> {
  const envelope = await collect();
  if (!envelope) return { error: "The register could not be opened." };
  const name = username.trim().toLowerCase();
  const profile = parseProfile(await deskDisk().readProfile(name));
  const wrap = profile?.wrap ?? envelope.wraps[name];
  if (!wrap) return { error: "That username or password is not on the register." };
  const master = await unwrapMaster(password, wrap);
  if (!master) return { error: "That username or password is not on the register." };
  try {
    const data = await decryptData(master, envelope);
    const user = data.users.find((item) => item.username === name);
    if (!user) return { error: "That username or password is not on the register." };
    session = { master, wraps: { ...envelope.wraps, [name]: wrap } };
    lastSnapshot = JSON.stringify(data);
    return { user, data };
  } catch {
    return { error: "The register could not be read." };
  }
}

export function cleanUsername(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ".");
}

export function usernameError(username: string): string | null {
  if (!/^[a-z0-9.]{3,24}$/.test(username)) return "Use 3 to 24 letters, numbers or dots.";
  if (RESERVED_USERS.has(username)) return "That username is reserved.";
  return null;
}

export async function registerAccount(input: {
  name: string;
  username: string;
  password: string;
  officeCode: string;
  job: string;
  team: string;
}): Promise<Unlocked | { error: string }> {
  const envelope = await collect();
  if (!envelope) return { error: "The register could not be opened." };
  const office = envelope.wraps.__office__;
  if (!office) return { error: "Office enrolment is not set up." };
  const master = await unwrapMaster(input.officeCode.trim(), office);
  if (!master) return { error: "That office code was not recognised." };
  const username = cleanUsername(input.username);
  const invalid = usernameError(username);
  if (invalid) return { error: invalid };
  if (input.password.length < 8) return { error: "Use a password of at least 8 characters." };
  if (!input.name.trim()) return { error: "Enter your name." };
  const data = await decryptData(master, envelope);
  if (data.users.some((user) => user.username === username)) {
    return { error: "That username is already on the register." };
  }
  const role: Role = data.users.some((person) => person.role === "manager") ? "client" : "manager";
  const user: User = {
    id: crypto.randomUUID(),
    username,
    name: input.name.trim(),
    role,
    team: roleLabel(role),
    job: input.job.trim() || "Accounts",
    updatedAt: new Date().toISOString(),
  };
  data.users.push(user);
  data.activity.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    actorId: user.id,
    message: role === "manager" ? `${user.name} joined as the manager.` : `${user.name} joined the desk.`,
  });
  session = { master, wraps: { ...envelope.wraps, [username]: await wrapMaster(master, input.password) } };
  await persist(data, "manual");
  return { user, data };
}

export async function addColleague(input: {
  actor: User;
  name: string;
  username: string;
  password: string;
  role: Role;
  job: string;
  team: string;
  data: DeskData;
}): Promise<{ data: DeskData } | { error: string }> {
  if (!session) return { error: "Sign in again before adding someone." };
  const username = cleanUsername(input.username);
  const invalid = usernameError(username);
  if (invalid) return { error: invalid };
  if (input.password.length < 8) return { error: "Use a temporary password of at least 8 characters." };
  if (!input.name.trim()) return { error: "Enter their name." };
  if (input.data.users.some((user) => user.username === username)) {
    return { error: "That username is already on the register." };
  }
  let role: Role = "client";
  if (input.role === "office" || input.role === "client") role = input.role;
  if (input.actor.role === "manager" && input.role === "manager") role = "manager";
  const user: User = {
    id: crypto.randomUUID(),
    username,
    name: input.name.trim(),
    role,
    team: roleLabel(role),
    job: input.job.trim() || "Accounts",
    updatedAt: new Date().toISOString(),
  };
  const data: DeskData = {
    ...input.data,
    users: [...input.data.users, user],
    activity: [
      {
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        actorId: input.actor.id,
        message: `${input.actor.name} added ${user.name} to the register.`,
      },
      ...input.data.activity,
    ].slice(0, 200),
  };
  session = { ...session, wraps: { ...session.wraps, [username]: await wrapMaster(session.master, input.password) } };
  return { data };
}

export async function changePassword(username: string, password: string): Promise<string | null> {
  if (!session) return "Sign in again.";
  if (password.length < 8) return "Use a password of at least 8 characters.";
  session = { ...session, wraps: { ...session.wraps, [username]: await wrapMaster(session.master, password) } };
  return null;
}

export async function publishViews(data: DeskData): Promise<void> {
  const savedAt = new Date().toISOString();
  try {
    await deskDisk().writeTools(JSON.stringify({ savedAt, tools: data.tools }, null, 2));
  } catch {
    /* The vault is already saved. The tools file is written on the next save. */
  }
  for (const user of data.users) {
    const tasks = data.tasks.filter((task) => task.assigneeId === user.id || task.ownerId === user.id || task.doerId === user.id);
    const ids = new Set(tasks.map((task) => task.id));
    const body = {
      savedAt,
      tasks,
      notes: data.notes.filter((note) => ids.has(note.taskId)),
      files: data.attachments
        .filter((file) => ids.has(file.taskId))
        .map((file) => ({ id: file.id, taskId: file.taskId, name: file.name, size: file.size, addedAt: file.addedAt })),
    };
    try {
      await deskDisk().writeUserTasks(user.username, JSON.stringify(body, null, 2));
    } catch {
      /* This person's task file is written on the next save. */
    }
  }
}

export async function publishTask(data: DeskData, taskId: string): Promise<string | null> {
  const task = data.tasks.find((item) => item.id === taskId);
  if (!task) return null;
  const notes = data.notes.filter((item) => item.taskId === taskId);
  const notice = (data.notices ?? []).find((item) => item.taskId === taskId && !item.read && (item.userId === task.assigneeId || item.userId === task.doerId)) ?? null;
  const body = JSON.stringify({ savedAt: new Date().toISOString(), task, notes, notice });
  try {
    await deskDisk().writeTeamTask(task.id, body);
    if (task.assigneeId.startsWith("group:")) {
      const named = task.doerId ? data.users.find((item) => item.id === task.doerId) : undefined;
      if (named) await deskDisk().writeInbox(named.username, task.id, body);
      return null;
    }
    const person = data.users.find((item) => item.id === task.assigneeId);
    if (!person) return "That person is not on the register.";
    if (task.assigneeId === task.assignerId && !notice && !task.doerId) return null;
    await deskDisk().writeInbox(person.username, task.id, body);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Their desk could not be updated on the shared drive.";
  }
}

export async function withdrawTask(taskId: string): Promise<void> {
  await deskDisk().deleteTaskCopy(taskId).catch(() => undefined);
  const body = JSON.stringify({ removed: true, taskId, updatedAt: new Date().toISOString() });
  await deskDisk().writeTeamTask(taskId, body).catch(() => undefined);
}

export async function readIncoming(user: User): Promise<{ tasks: Task[]; notes: Note[]; notices: Notice[]; removed: { id: string; updatedAt: string }[] }> {
  const [personal, team] = await Promise.all([
    deskDisk().readInbox(user.username).catch(() => [] as string[]),
    deskDisk().readTeamTasks().catch(() => [] as string[]),
  ]);
  const tasks: Task[] = [];
  const notes: Note[] = [];
  const notices: Notice[] = [];
  const removed = new Map<string, string>();
  const seen = new Map<string, string>();
  for (const json of [...personal, ...team]) {
    try {
      const value = JSON.parse(json) as { removed?: boolean; taskId?: string; updatedAt?: string; task?: Task; notes?: Note[]; notice?: Notice | null };
      if (value.removed && value.taskId) {
        const at = String(value.updatedAt || "");
        if (!removed.has(value.taskId) || at > (removed.get(value.taskId) || "")) removed.set(value.taskId, at);
        continue;
      }
      if (!value.task?.id || !value.task.assigneeId) continue;
      const at = value.task.updatedAt || "";
      if (seen.has(value.task.id) && at <= (seen.get(value.task.id) || "")) continue;
      seen.set(value.task.id, at);
      const index = tasks.findIndex((item) => item.id === value.task?.id);
      if (index >= 0) tasks.splice(index, 1);
      if (value.task.assigneeId !== user.id && value.task.doerId !== user.id && !seesTeamTask(value.task.assigneeId, user.role)) {
        tasks.push(value.task);
        continue;
      }
      tasks.push(value.task);
      if (value.notes) notes.push(...value.notes.filter((note) => note.taskId === value.task?.id));
      if (value.notice && value.notice.userId === user.id) notices.push(value.notice);
    } catch {
      /* Ignore a file that is not a task. */
    }
  }
  return { tasks, notes, notices, removed: [...removed.entries()].map(([id, updatedAt]) => ({ id, updatedAt })) };
}

export async function persist(
  data: DeskData,
  reason: "auto" | "manual" | "checkpoint" | "close",
): Promise<{ ok: boolean; savedAt: string | null; message: string; inSync: boolean }> {
  if (!session) return { ok: false, savedAt: null, message: "Not signed in.", inSync: false };
  if (!pathsDirty) {
    const shared = await readSharedDesk();
    if (shared) {
      applySharedPaths(data, shared);
      adoptIncoming(data, shared);
    }
    const tools = await readSharedTools();
    if (tools) applySharedPaths(data, tools);
  } else {
    const shared = await readSharedDesk();
    if (shared) adoptIncoming(data, shared);
  }
  await adoptProfileFolders(data);
  const snapshot = JSON.stringify(data);
  if (snapshot === lastSnapshot && reason === "auto") {
    return { ok: true, savedAt: null, message: "Both copies match.", inSync: true };
  }
  try {
    const json = await seal(data);
    const written = await writeSinks(json, data);
    lastSnapshot = snapshot;
    pathsDirty = false;
    rememberTasks(data);
    await publishViews(data);
    const savedAt = new Date().toISOString();
    return { ok: true, savedAt, message: written.message, inSync: written.inSync };
  } catch {
    return { ok: false, savedAt: null, message: "The save did not finish.", inSync: false };
  }
}

let vaultBoot: Promise<Unlocked | null> | null = null;

export function bootVault(): Promise<Unlocked | null> {
  if (!vaultBoot) {
    vaultBoot = loadVault().catch((error) => {
      vaultBoot = null;
      throw error;
    });
  }
  return vaultBoot;
}

export function exportEnvelope(): string {
  return latestJson;
}

export function dropWrap(username: string) {
  if (!session) return;
  const wraps = { ...session.wraps };
  delete wraps[username];
  session = { ...session, wraps };
}

export function wrapFor(username: string): Wrap | undefined {
  return session?.wraps[username];
}

export function restoreWrap(username: string, wrap: Wrap) {
  if (!session) return;
  session = { ...session, wraps: { ...session.wraps, [username]: wrap } };
}

export async function deleteProfileFolders(username: string): Promise<string | null> {
  try {
    await deskDisk().deleteProfile(username);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "That profile folder could not be deleted.";
  }
}

export async function discardAttachment(id: string): Promise<void> {
  memoryBlobs.delete(id);
  try {
    await deskDisk().deleteAttachment(id);
  } catch {
    /* The task is already gone. A later save will not bring the file back. */
  }
}

async function blobGet(id: string): Promise<StoredBlob | null> {
  const cached = memoryBlobs.get(id);
  if (cached) return cached;
  const packed = await deskDisk().readAttachment(id);
  if (!packed) return null;
  const stored = unpackBlob(packed);
  if (stored) memoryBlobs.set(id, stored);
  return stored;
}

export async function storeFile(file: File, username: string): Promise<{ id: string } | { error: string }> {
  if (!session) return { error: "Sign in again before attaching a file." };
  if (file.size > 40 * 1024 * 1024) return { error: `${file.name} is over 40 MB.` };
  const id = crypto.randomUUID();
  const sealed = await encryptBlob(session.master, await file.arrayBuffer());
  try {
    const status = await deskDisk().writeAttachment(username, id, packBlob(sealed));
    if (!status.application && !status.backup) return { error: "That file could not be saved to the shared drive." };
  } catch {
    return { error: "That file could not be saved to the shared drive." };
  }
  memoryBlobs.set(id, sealed);
  return { id };
}

export async function copyStoredFile(fromId: string, toId: string, username: string): Promise<void> {
  const stored = await blobGet(fromId);
  if (!stored || !session) return;
  memoryBlobs.set(toId, stored);
  try {
    await deskDisk().writeAttachment(username, toId, packBlob(stored));
  } catch {
    /* The task copy is saved. The file can be opened from the original task. */
  }
}

export async function readAttachmentBytes(id: string): Promise<Uint8Array | null> {
  if (!session) return null;
  const stored = await blobGet(id);
  if (!stored) return null;
  const plain = await decryptBlob(session.master, stored.iv, stored.data);
  return new Uint8Array(plain);
}

export async function readFile(id: string, name: string, mime: string, username: string, mail = false): Promise<boolean> {
  if (!session) return false;
  const stored = await blobGet(id);
  if (!stored) return false;
  try {
    await deskDisk().claimAttachment(username, id);
  } catch {
    /* Opening still works if the old copy is the one that was read. */
  }
  const plain = await decryptBlob(session.master, stored.iv, stored.data);
  const packed = toB64(plain);
  if (mail && window.trueDesk?.openMail) {
    await window.trueDesk.openMail(username, name, packed);
    return true;
  }
  if (window.trueDesk?.openFile) {
    await window.trueDesk.openFile(username, name, packed);
    return true;
  }
  const blob = new Blob([plain], { type: mime || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const opened = window.open(url, "_blank", "noopener");
  if (!opened) {
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

const RELEASE_TYPES: Record<string, string> = {
  html: "text/html",
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  txt: "text/plain",
  map: "application/json",
  webmanifest: "application/manifest+json",
};

export type DeskRelease = { version: string; notes: string };

function releaseType(path: string, fallback: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return RELEASE_TYPES[ext] || fallback || "application/octet-stream";
}

async function collectReleaseFiles(dir: FileSystemDirectoryHandle, prefix: string, out: { path: string; file: File }[]) {
  for await (const [name, handle] of dir.entries()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === "directory") await collectReleaseFiles(handle as FileSystemDirectoryHandle, path, out);
    else if (handle.kind === "file") out.push({ path, file: await (handle as FileSystemFileHandle).getFile() });
  }
}

export async function readDeskRelease(): Promise<DeskRelease | null> {
  const text = await deskDisk().readRelease();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { version?: string; notes?: string };
    const version = parsed.version?.trim() ?? "";
    if (!version || !isNewerVersion(version, APP_VERSION)) return null;
    return { version, notes: (parsed.notes ?? "").trim() };
  } catch {
    return null;
  }
}

export async function installDeskRelease(): Promise<string | null> {
  if (!("caches" in window) || !("serviceWorker" in navigator)) {
    return "This browser cannot update itself. Open the desk in Chrome or Edge.";
  }
  const root = await readableHandle("application");
  if (!root) return "Link the application folder first, then try the update again.";
  try {
    const update = await root.getDirectoryHandle("update");
    const app = await update.getDirectoryHandle("app");
    const files: { path: string; file: File }[] = [];
    await collectReleaseFiles(app, "", files);
    if (!files.some((item) => item.path === "index.html")) {
      return "The update folder needs an app folder with index.html.";
    }
    const cache = await caches.open("truedesk-shell");
    const stale = await cache.keys();
    await Promise.all(stale.map((key) => cache.delete(key)));
    for (const item of files) {
      const bytes = await item.file.arrayBuffer();
      const type = releaseType(item.path, item.file.type);
      const headers = { "Content-Type": type };
      await cache.put(`/${item.path}`, new Response(bytes, { headers }));
      if (item.path === "index.html") await cache.put("/", new Response(bytes, { headers }));
    }
    await navigator.serviceWorker.register("/truedesk-sw.js");
    const ready = await navigator.serviceWorker.ready;
    ready.waiting?.postMessage("skip-waiting");
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
        window.setTimeout(resolve, 4000);
      });
    }
    window.location.reload();
    return null;
  } catch {
    return "The update on the Y drive could not be read.";
  }
}

export async function linkFolder(_slot: Slot): Promise<string | null> {
  return "The desk already saves to the shared drive. Nothing is stored on this computer.";
}

const SHEET_FILE = /\.(xlsx|xlsm|xlsb|xls|csv)$/i;

export async function linkSourceFolder(toolId: string, sourceId: string): Promise<{ name: string } | { error: string } | null> {
  const picker = window.showDirectoryPicker;
  if (!picker) return { error: "This browser cannot attach a folder." };
  try {
    const handle = await picker({ mode: "read", id: `truedesk-${toolId}-${sourceId}` });
    await handleSet(`source:${toolId}:${sourceId}`, handle);
    return { name: handle.name };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    return { error: "That folder could not be linked." };
  }
}

export async function sourceFolderName(toolId: string, sourceId: string): Promise<string | null> {
  const handle = await handleGet(`source:${toolId}:${sourceId}`);
  if (!handle) return null;
  return handle.name;
}

export async function sourceFolderFiles(toolId: string, sourceId: string): Promise<File[]> {
  const handle = await handleGet(`source:${toolId}:${sourceId}`);
  if (!handle) return [];
  if (!(await allowMacroFolder(handle))) return [];
  const files: File[] = [];
  for await (const [name, entry] of handle.entries()) {
    if (entry.kind !== "file" || !SHEET_FILE.test(name)) continue;
    files.push(await (entry as FileSystemFileHandle).getFile());
  }
  return files;
}

async function allowMacroFolder(handle: FileSystemDirectoryHandle, ask = true): Promise<boolean> {
  try {
    let state = await handle.queryPermission?.({ mode: "read" });
    if (state !== "granted" && ask) state = await handle.requestPermission?.({ mode: "read" });
    return state === "granted";
  } catch {
    return false;
  }
}

export async function resetPilot(): Promise<void> {
  session = null;
  latestJson = "";
  lastSnapshot = "";
  memoryBlobs.clear();
}

export function signOutVault() {
  session = null;
  lastSnapshot = "";
}
