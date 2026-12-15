const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const path = require("path");

const APPLICATION = "Y:\\accounts\\Tools\\Task application";
const BACKUP = "Y:\\accounts\\Task app backup";

function folder(root) {
  return path.join(root, "sage-hr");
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

function writeShared(name, value) {
  let wrote = false;
  for (const root of [APPLICATION, BACKUP]) {
    try {
      writeAtomic(path.join(folder(root), name), value);
      wrote = true;
    } catch {
      // The backup copy can fail without dropping the application copy.
    }
  }
  if (!wrote) throw new Error("Sage HR could not be saved on the shared drive.");
}

function readShared(name, fallback) {
  return readJson(path.join(folder(APPLICATION), name), readJson(path.join(folder(BACKUP), name), fallback));
}

function emptyConfig() {
  return {
    enabled: false,
    site: "",
    keyProtected: "",
    times: ["08:00", "10:00", "13:30"],
    savedAt: "",
  };
}

function emptyStatus() {
  return {
    lastSuccess: "",
    lastAttempt: "",
    lastError: "",
    nextDue: "",
    overdue: false,
    employeeCount: 0,
    absenceCount: 0,
    stale: false,
    sample: false,
  };
}

function publicConfig() {
  const config = { ...emptyConfig(), ...readShared("config.json", {}) };
  const status = { ...emptyStatus(), ...readShared("sync-status.json", {}) };
  const employees = readShared("employees.json", { employees: [] }).employees || [];
  const mappings = readShared("mappings.json", { mappings: [] }).mappings || [];
  const availability = readShared("availability.json", null);
  return {
    enabled: Boolean(config.enabled),
    site: String(config.site || ""),
    keySaved: Boolean(config.keyProtected),
    times: Array.isArray(config.times) && config.times.length ? config.times : ["08:00", "10:00", "13:30"],
    lastSuccess: status.lastSuccess || "",
    lastAttempt: status.lastAttempt || "",
    lastError: status.lastError || "",
    nextDue: status.nextDue || "",
    overdue: Boolean(status.overdue),
    employeeCount: Number(status.employeeCount) || employees.length || 0,
    absenceCount: Number(status.absenceCount) || 0,
    stale: Boolean(status.stale),
    sample: Boolean(status.sample),
    employees: employees.map(publicEmployee),
    mappings: mappings.map((item) => ({
      userId: String(item.userId || ""),
      sageEmployeeId: String(item.sageEmployeeId || ""),
      duplicateOk: Boolean(item.duplicateOk),
    })),
    employmentStatuses: readStatusConfig(),
    availability: publicAvailability(availability),
  };
}

function dedupeAbsences(items) {
  const seen = new Set();
  const unique = [];
  for (const item of items) {
    const logical = [item.employeeId, item.start, item.end, item.kind, item.part, item.policy || "", item.timeFrom || "", item.timeTo || ""].join("|");
    const idKey = item.id ? `id:${item.employeeId}:${item.id}` : "";
    if ((idKey && seen.has(idKey)) || seen.has(logical)) continue;
    if (idKey) seen.add(idKey);
    seen.add(logical);
    unique.push(item);
  }
  return unique;
}

function publicEmployee(person) {
  return {
    id: String(person.id || ""),
    firstName: String(person.firstName || ""),
    lastName: String(person.lastName || ""),
    email: String(person.email || ""),
    team: String(person.team || ""),
    department: String(person.department || ""),
    employmentStatusId: String(person.employmentStatusId || ""),
    employmentStatus: String(person.employmentStatus || ""),
    statusHistory: (Array.isArray(person.statusHistory) ? person.statusHistory : []).map((item) => ({
      id: String(item.id || ""),
      name: String(item.name || ""),
      start: String(item.start || ""),
      end: String(item.end || ""),
    })).filter((item) => item.id),
  };
}

function publicAvailability(file) {
  if (!file || !Array.isArray(file.employees)) return null;
  return {
    schema: "truedesk.availability.v1",
    source: "sage-hr",
    updatedAt: String(file.updatedAt || ""),
    stale: Boolean(file.stale),
    warning: String(file.warning || ""),
    sample: Boolean(file.sample),
    employmentStatuses: readStatusConfig(),
    employees: file.employees.map((person) => ({
      ...publicEmployee(person),
      absences: dedupeAbsences((Array.isArray(person.absences) ? person.absences : []).map((item) => {
        const part = item.part === "morning" || item.part === "afternoon" || item.part === "part" ? item.part : "full";
        const absence = {
          id: String(item.id || ""),
          employeeId: String(item.employeeId || person.id || ""),
          kind: item.kind === "holiday" ? "holiday" : "unavailable",
          policy: String(item.policy || "").slice(0, 80),
          start: String(item.start || ""),
          end: String(item.end || item.start || ""),
          part,
        };
        const hours = Number(item.hours);
        if (part !== "full" && Number.isFinite(hours) && hours > 0) absence.hours = hours;
        if (item.timeFrom) absence.timeFrom = String(item.timeFrom);
        if (item.timeTo) absence.timeTo = String(item.timeTo);
        return absence;
      })),
    })),
  };
}

function safeUser(value) {
  const name = String(value || "").trim();
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(name)) throw new Error("That user is not valid.");
  return name;
}

function isManager(username) {
  const name = safeUser(username);
  const file = path.join(APPLICATION, name, "profile.json");
  const profile = readJson(file, null);
  if (!profile || profile.role !== "manager" || profile.username !== name) {
    throw new Error("Only a manager can change Sage HR.");
  }
}

function sageBase(site) {
  const trimmed = String(site || "").trim();
  if (!trimmed) throw new Error("Enter the company Sage HR address.");
  let url;
  try {
    url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error("That Sage HR address is not valid.");
  }
  if (url.protocol !== "https:") throw new Error("Sage HR must use HTTPS.");
  if (!/^[a-z0-9-]+\.sage\.hr$/i.test(url.hostname)) {
    throw new Error("Use the company address, for example https://yourcompany.sage.hr.");
  }
  if (url.username || url.password || (url.pathname && url.pathname !== "/") || url.search || url.hash) {
    throw new Error("That Sage HR address is not valid.");
  }
  return `https://${url.hostname.toLowerCase()}/api`;
}

function portableKey() {
  return crypto.createHash("sha256").update("TrueDesk sage-hr office key v1").digest();
}

function protectKey(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", portableKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  return `td1:${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64")}`;
}

function unprotectPortable(blob) {
  const raw = Buffer.from(String(blob).slice(4), "base64");
  if (raw.length < 29) throw new Error("The saved API key is damaged. Paste it again and press Save settings.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", portableKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

function powershell(script, env) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Windows could not read the saved API key."));
    }, 20000);
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error(err || "Windows could not read the saved API key."));
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0 || !String(out).trim()) reject(new Error("Windows could not read the saved API key."));
      else resolve(String(out).trim());
    });
  });
}

async function unprotectWindows(blob) {
  if (process.platform !== "win32") throw new Error("Windows could not read the saved API key.");
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    "$blob = [Convert]::FromBase64String($env:TD_SAGE_BLOB)",
    "$bytes = [Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'LocalMachine')",
    "[Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes))",
  ].join("; ");
  return powershell(script, { TD_SAGE_BLOB: blob });
}

async function readKey(blob) {
  const value = String(blob || "");
  if (!value) throw new Error("Save an API key first.");
  if (value.startsWith("td1:")) return { token: unprotectPortable(value), legacy: false };
  try {
    return { token: await unprotectWindows(value), legacy: true };
  } catch {
    throw new Error("This remote desktop cannot read the API key saved on another PC. Paste the API key and press Save settings.");
  }
}

function storePortableKey(config, token) {
  const next = { ...emptyConfig(), ...config, keyProtected: protectKey(token), savedAt: new Date().toISOString() };
  writeShared("config.json", next);
  return next;
}

function getJson(url, token) {
  return new Promise((resolve, reject) => {
    const request = https.request(url, { method: "GET", timeout: 20000, headers: { "X-Auth-Token": token, Accept: "application/json" } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if ((response.statusCode || 500) === 401 || (response.statusCode || 500) === 403) {
          reject(new Error("Sage HR refused the API key."));
          return;
        }
        if ((response.statusCode || 500) < 200 || (response.statusCode || 500) >= 300) {
          reject(new Error(`Sage HR replied ${response.statusCode}.`));
          return;
        }
        try {
          resolve(JSON.parse(text));
        } catch {
          reject(new Error("Sage HR did not return the expected information."));
        }
      });
    });
    request.on("timeout", () => {
      request.destroy();
      reject(new Error("Sage HR did not reply."));
    });
    request.on("error", () => reject(new Error("Sage HR could not be reached.")));
    request.end();
  });
}

async function getPages(base, pathname, token, query) {
  const rows = [];
  let page = 1;
  for (let guard = 0; guard < 40; guard += 1) {
    const url = new URL(base + pathname);
    for (const [key, value] of Object.entries(query || {})) url.searchParams.set(key, String(value));
    url.searchParams.set("page", String(page));
    const body = await getJson(url, token);
    const data = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
    rows.push(...data);
    const next = body?.meta?.next_page;
    if (!next || !data.length) break;
    const nextPage = Number(next);
    page = Number.isFinite(nextPage) && nextPage > page ? nextPage : page + 1;
  }
  return rows;
}

function text(value) {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    if (typeof value.title === "string") return value.title.trim();
    if (typeof value.name === "string") return value.name.trim();
  }
  return "";
}

function keepEmployee(row, teamName) {
  const department = typeof row.department === "string" ? row.department.trim() : text(row.department);
  const history = settleHistory(statusRows(row), text(row.employment_status));
  const today = iso(new Date());
  const covering = history.filter((item) => item.start && item.start <= today && (!item.end || today <= item.end));
  covering.sort((left, right) => right.start.localeCompare(left.start));
  const current = covering[0] || [...history].reverse().find((item) => !item.end) || history[history.length - 1];
  const name = text(row.employment_status) || current?.name || "";
  return {
    id: String(row.id ?? ""),
    firstName: text(row.first_name),
    lastName: text(row.last_name),
    email: text(row.email),
    team: teamName || text(row.team),
    department,
    employmentStatusId: statusKey(current?.id || "", name),
    employmentStatus: name,
    statusHistory: history,
  };
}

function statusRows(row) {
  const history = Array.isArray(row.employment_status_history) ? row.employment_status_history : [];
  return history.map((item) => {
    const name = text(item.employment_statu_name || item.employment_status_name || item.employment_status || item.name || "");
    const id = statusKey(item.employment_status_id ?? item.id ?? "", name);
    return {
      id,
      name,
      start: dayOnly(item.start_date || item.starts_on || item.from),
      end: dayOnly(item.end_date || item.ends_on || item.to),
    };
  }).filter((item) => item.id);
}

function statusKey(id, name) {
  if (id != null && String(id) !== "") return String(id);
  const compact = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return compact ? `name:${compact}` : "";
}

function dayNumber(word) {
  const value = String(word || "").toLowerCase();
  if (value.startsWith("mo")) return 1;
  if (value.startsWith("tu")) return 2;
  if (value.startsWith("we")) return 3;
  if (value.startsWith("th")) return 4;
  if (value.startsWith("fr")) return 5;
  if (value.startsWith("sa")) return 6;
  if (value.startsWith("su")) return 7;
  return 0;
}

function daysFromName(name) {
  const text = String(name || "").toLowerCase();
  const found = [];
  const pattern = /\b(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)\b/g;
  let match = pattern.exec(text);
  while (match) {
    const day = dayNumber(match[1]);
    if (day) found.push(day);
    match = pattern.exec(text);
  }
  if (!found.length) return null;
  const unique = [...new Set(found)];
  if (unique.length === 2 && /(?:\bto\b|[-–—])/.test(text)) {
    const start = Math.min(found[0], found[1]);
    const end = Math.max(found[0], found[1]);
    const span = [];
    for (let day = start; day <= end; day += 1) span.push(day);
    return span;
  }
  unique.sort((left, right) => left - right);
  return unique;
}

function defaultWeek(days) {
  return days.length === 5 && [1, 2, 3, 4, 5].every((day) => days.includes(day));
}

function chosenDays(name, previous) {
  const parsed = daysFromName(name);
  if (previous?.custom) return normalDays(previous.workingDays);
  if (parsed && (!previous || defaultWeek(normalDays(previous.workingDays)))) return parsed;
  if (previous) return normalDays(previous.workingDays);
  return parsed || [1, 2, 3, 4, 5];
}

function normalDays(value) {
  const days = [...new Set((Array.isArray(value) ? value : [1, 2, 3, 4, 5]).map((day) => Number(day)).filter((day) => day >= 1 && day <= 7))];
  days.sort((left, right) => left - right);
  return days.length ? days : [1, 2, 3, 4, 5];
}

function readStatusConfig() {
  const file = readShared("employment-status.json", { statuses: [] });
  const statuses = Array.isArray(file.statuses) ? file.statuses : [];
  return statuses.map((item) => ({
    id: String(item.id || ""),
    name: text(item.name),
    workingDays: normalDays(item.workingDays),
    custom: Boolean(item.custom),
  })).filter((item) => item.id);
}

function collectStatuses(employees) {
  const names = new Map();
  for (const person of employees) {
    if (person.employmentStatusId) names.set(person.employmentStatusId, person.employmentStatus || names.get(person.employmentStatusId) || "");
    for (const row of person.statusHistory || []) {
      if (row.id) names.set(row.id, row.name || names.get(row.id) || "");
    }
  }
  return [...names.entries()].map(([id, name]) => ({ id, name: name || id }));
}

function mergeStatusConfig(employees) {
  const saved = new Map(readStatusConfig().map((item) => [item.id, item]));
  const next = collectStatuses(employees).map((item) => {
    const previous = saved.get(item.id);
    return { id: item.id, name: item.name || previous?.name || item.id, workingDays: chosenDays(item.name || previous?.name || "", previous), custom: Boolean(previous?.custom) };
  });
  writeShared("employment-status.json", { version: 1, updatedAt: new Date().toISOString(), statuses: next });
  return next;
}

function kindOf(name) {
  const value = name.toLowerCase();
  if (/holiday|vacation|annual|pto/.test(value)) return "holiday";
  return "unavailable";
}

function clock(value) {
  const match = String(value || "").match(/(\d{1,2}):(\d{2})/);
  if (!match) return "";
  const hour = Number(match[1]);
  if (hour > 23) return "";
  return `${String(hour).padStart(2, "0")}:${match[2]}`;
}

function timesOf(row) {
  const bags = [row, row.specific_timespan, row.timespan, row.time].filter((item) => item && typeof item === "object");
  let from = "";
  let to = "";
  for (const bag of bags) {
    from = from || clock(bag.time_from || bag.specific_time_from || bag.start_time || bag.hours_from || bag.from);
    to = to || clock(bag.time_to || bag.specific_time_to || bag.end_time || bag.hours_to || bag.to);
  }
  return { from, to };
}

function partOf(row) {
  const hours = Number(row.hours);
  const knownHours = Number.isFinite(hours) && hours > 0;
  const times = timesOf(row);
  if (times.from && times.to) return "part";
  if (row.first_part_of_day && !row.second_part_of_day) return "morning";
  if (row.second_part_of_day && !row.first_part_of_day) return "afternoon";
  // 09:00–13:00 is 4 hours. That is not a full day off.
  if (knownHours && hours < 7) return "part";
  if (!row.is_part_of_day) return "full";
  return "part";
}

function dayOnly(value) {
  const text = String(value || "").trim();
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDate) return `${isoDate[1]}-${isoDate[2]}-${isoDate[3]}`;
  const uk = text.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
  if (!uk) return "";
  return `${uk[3]}-${uk[2].padStart(2, "0")}-${uk[1].padStart(2, "0")}`;
}

function shiftIso(value, count) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  date.setDate(date.getDate() + count);
  return iso(date);
}

function settleHistory(rows, currentName) {
  const parsed = rows.map((row) => ({ ...row }));
  parsed.sort((left, right) => (left.start || "9999-99-99").localeCompare(right.start || "9999-99-99"));
  for (let index = 0; index < parsed.length - 1; index += 1) {
    const next = parsed[index + 1];
    if (!next.start) continue;
    const before = shiftIso(next.start, -1);
    if (!parsed[index].end || parsed[index].end >= next.start) parsed[index].end = before;
  }
  const current = text(currentName);
  if (!current) return parsed;
  const today = iso(new Date());
  const open = parsed.filter((row) => (!row.start || row.start <= today) && (!row.end || today <= row.end));
  open.sort((left, right) => (right.start || "").localeCompare(left.start || ""));
  const active = open[0];
  if (active?.name === current) return parsed;
  if (active && !active.end) active.end = shiftIso(today, -1);
  parsed.push({ id: statusKey("", current), name: current, start: today, end: "" });
  return parsed;
}

function iso(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dateChunks() {
  const start = new Date();
  start.setDate(start.getDate() - 14);
  const end = new Date();
  end.setDate(end.getDate() + 200);
  const chunks = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    const from = new Date(cursor);
    const to = new Date(cursor);
    to.setDate(to.getDate() + 59);
    if (to > end) to.setTime(end.getTime());
    chunks.push([iso(from), iso(to)]);
    cursor.setTime(to.getTime());
    cursor.setDate(cursor.getDate() + 1);
  }
  return chunks;
}

function normaliseTimes(times) {
  const clean = (Array.isArray(times) ? times : []).map((item) => String(item || "").trim()).filter((item) => /^([01]\d|2[0-3]):[0-5]\d$/.test(item));
  return clean.length ? clean : ["08:00", "10:00", "13:30"];
}

async function saveSettings(input) {
  isManager(input.username);
  const current = { ...emptyConfig(), ...readShared("config.json", {}) };
  const site = String(input.site || "").trim();
  if (site) sageBase(site);
  const next = {
    enabled: Boolean(input.enabled),
    site,
    keyProtected: current.keyProtected || "",
    times: normaliseTimes(input.times || current.times),
    savedAt: new Date().toISOString(),
  };
  const apiKey = String(input.apiKey || "");
  if (apiKey) {
    if (apiKey.length < 8 || apiKey.length > 300) throw new Error("That API key does not look valid.");
    next.keyProtected = protectKey(apiKey);
  }
  writeShared("config.json", next);
  await refreshSchedule();
  return publicConfig();
}

async function testConnection(input) {
  isManager(input.username);
  const config = { ...emptyConfig(), ...readShared("config.json", {}) };
  const site = String(input.site || config.site || "");
  const base = sageBase(site);
  let token = String(input.apiKey || "");
  if (!token) {
    const read = await readKey(config.keyProtected);
    token = read.token;
    if (read.legacy) storePortableKey(config, token);
  }
  const body = await getJson(new URL(`${base}/employees?page=1`), token);
  const count = Array.isArray(body?.data) ? body.data.length : 0;
  const total = Number(body?.meta?.total_entries);
  return { ok: true, message: `Connected. Sage HR reports ${Number.isFinite(total) ? total : count} employees.` };
}

function teamByEmployee(teams) {
  const map = new Map();
  for (const team of teams) {
    const name = text(team.name);
    const ids = team.employee_ids || team.employeeIds || [];
    for (const id of ids) {
      const value = id && typeof id === "object" ? id.id : id;
      if (value != null && value !== "") map.set(String(value), name);
    }
  }
  return map;
}

async function pullSage(token, base) {
  const [people, teams, policies] = await Promise.all([
    getPages(base, "/employees", token, { employment_status_history: "true" }),
    getPages(base, "/teams", token, {}),
    getPages(base, "/leave-management/policies", token, {}),
  ]);
  const teamsById = teamByEmployee(teams);
  const employees = people
    .map((row) => keepEmployee(row, teamsById.get(String(row.id)) || ""))
    .filter((person) => person.id);
  const policyName = new Map(policies.map((item) => [String(item.id), text(item.name)]));
  const absences = [];
  for (const [from, to] of dateChunks()) {
    const rows = await getPages(base, "/leave-management/requests", token, { from, to });
    for (const row of rows) {
      const status = String(row.status_code || row.status || "").toLowerCase().replace(/\s+/g, "_");
      if (status !== "approved") continue;
      const start = dayOnly(row.start_date);
      const end = dayOnly(row.end_date) || start;
      const name = policyName.get(String(row.policy_id)) || "";
      const times = timesOf(row);
      const part = partOf(row);
      const item = {
        id: String(row.id ?? ""),
        employeeId: String(row.employee_id ?? ""),
        kind: kindOf(name),
        policy: name.slice(0, 80),
        start,
        end,
        part,
      };
      const hours = Number(row.hours);
      if (part !== "full" && Number.isFinite(hours) && hours > 0) item.hours = hours;
      if (times.from) item.timeFrom = times.from;
      if (times.to) item.timeTo = times.to;
      if (item.id && item.employeeId && item.start) absences.push(item);
    }
  }
  return { employees, absences: dedupeAbsences(absences) };
}

function availabilityFrom(employees, absences, updatedAt, employmentStatuses) {
  const byEmployee = new Map();
  for (const item of absences) {
    const list = byEmployee.get(item.employeeId) || [];
    list.push(item);
    byEmployee.set(item.employeeId, list);
  }
  return {
    schema: "truedesk.availability.v1",
    source: "sage-hr",
    updatedAt,
    stale: false,
    warning: "",
    employmentStatuses: employmentStatuses || readStatusConfig(),
    employees: employees.map((person) => ({ ...person, absences: byEmployee.get(person.id) || [] })),
  };
}

function lockPath() {
  return path.join(folder(APPLICATION), "sync.lock");
}

function takeLock() {
  fs.mkdirSync(folder(APPLICATION), { recursive: true });
  const file = lockPath();
  const payload = JSON.stringify({ until: Date.now() + 8 * 60 * 1000 });
  try {
    fs.writeFileSync(file, payload, { flag: "wx" });
    return true;
  } catch {
    const current = readJson(file, null);
    if (!current || Number(current.until) < Date.now()) {
      try {
        fs.rmSync(file, { force: true });
        fs.writeFileSync(file, payload, { flag: "wx" });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

function releaseLock() {
  fs.rmSync(lockPath(), { force: true });
}

async function manualSync(input) {
  isManager(input.username);
  return synchronise(true);
}

async function synchronise(force) {
  const config = { ...emptyConfig(), ...readShared("config.json", {}) };
  if (!force && !config.enabled) return publicConfig();
  if (!config.keyProtected) throw new Error("Save an API key first.");
  if (!takeLock()) return publicConfig();
  const started = new Date().toISOString();
  try {
    const read = await readKey(config.keyProtected);
    if (read.legacy) storePortableKey(config, read.token);
    const token = read.token;
    const pulled = await pullSage(token, sageBase(config.site));
    if (!pulled.employees.length) throw new Error("Sage HR returned no employees. The previous information was kept.");
    const updatedAt = new Date().toISOString();
    const employmentStatuses = mergeStatusConfig(pulled.employees);
    writeShared("employees.json", { updatedAt, employees: pulled.employees });
    writeShared("availability.json", availabilityFrom(pulled.employees, pulled.absences, updatedAt, employmentStatuses));
    const status = {
      ...emptyStatus(),
      lastSuccess: updatedAt,
      lastAttempt: started,
      lastError: "",
      employeeCount: pulled.employees.length,
      absenceCount: pulled.absences.length,
      stale: false,
      sample: false,
    };
    status.nextDue = nextDue(config.times, new Date());
    status.overdue = false;
    writeShared("sync-status.json", status);
    return publicConfig();
  } catch (error) {
    const previous = { ...emptyStatus(), ...readShared("sync-status.json", {}) };
    const message = error instanceof Error ? error.message : "Sage HR could not be updated.";
    writeShared("sync-status.json", {
      ...previous,
      lastAttempt: started,
      lastError: message.slice(0, 300),
      stale: Boolean(previous.lastSuccess),
      nextRetry: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      overdue: true,
    });
    const availability = readShared("availability.json", null);
    if (availability && availability.employees) {
      availability.stale = true;
      availability.warning = "Sage HR could not be updated. This is the last successful copy.";
      try {
        writeShared("availability.json", availability);
      } catch {
        // Keep the previous file if the warning cannot be written.
      }
    }
    throw new Error(message);
  } finally {
    releaseLock();
  }
}

function slotDate(day, time) {
  const [hour, minute] = time.split(":").map((part) => Number(part));
  const date = new Date(day);
  date.setHours(hour, minute, 0, 0);
  return date;
}

function workingDaysBack(now, count) {
  const days = [];
  const cursor = new Date(now);
  cursor.setHours(12, 0, 0, 0);
  while (days.length < count) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) days.push(new Date(cursor));
    cursor.setDate(cursor.getDate() - 1);
  }
  return days;
}

function recentSlot(times, now) {
  const slots = [];
  for (const day of workingDaysBack(now, 6)) {
    for (const time of normaliseTimes(times)) slots.push(slotDate(day, time));
  }
  return slots.filter((slot) => slot.getTime() <= now.getTime()).sort((a, b) => b - a)[0] || null;
}

function nextDue(times, now) {
  const upcoming = [];
  const cursor = new Date(now);
  for (let index = 0; index < 10; index += 1) {
    const day = new Date(cursor);
    if (day.getDay() !== 0 && day.getDay() !== 6) {
      for (const time of normaliseTimes(times)) {
        const slot = slotDate(day, time);
        if (slot.getTime() > now.getTime()) upcoming.push(slot);
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  upcoming.sort((a, b) => a - b);
  return upcoming[0] ? upcoming[0].toISOString() : "";
}

async function refreshSchedule() {
  const config = { ...emptyConfig(), ...readShared("config.json", {}) };
  const status = { ...emptyStatus(), ...readShared("sync-status.json", {}) };
  const due = recentSlot(config.times, new Date());
  status.nextDue = nextDue(config.times, new Date());
  status.overdue = Boolean(config.enabled && due && (!status.lastSuccess || Date.parse(status.lastSuccess) < due.getTime()));
  writeShared("sync-status.json", status);
}

async function syncIfDue() {
  const config = { ...emptyConfig(), ...readShared("config.json", {}) };
  if (!config.enabled || !config.keyProtected) return;
  const status = { ...emptyStatus(), ...readShared("sync-status.json", {}) };
  const due = recentSlot(config.times, new Date());
  if (!due) return;
  const success = status.lastSuccess ? Date.parse(status.lastSuccess) : 0;
  if (success >= due.getTime()) return;
  if (status.lastError && status.nextRetry && Date.parse(status.nextRetry) > Date.now()) return;
  await synchronise(false);
}

function saveMappings(input) {
  isManager(input.username);
  const employees = new Set((readShared("employees.json", { employees: [] }).employees || []).map((person) => String(person.id)));
  const next = [];
  const used = new Map();
  for (const item of input.mappings || []) {
    const userId = String(item.userId || "");
    const sageEmployeeId = String(item.sageEmployeeId || "");
    if (!userId || !sageEmployeeId) continue;
    if (employees.size && !employees.has(sageEmployeeId)) throw new Error("That Sage HR employee is not in the latest list.");
    const row = { userId, sageEmployeeId, duplicateOk: Boolean(item.duplicateOk) };
    const prior = used.get(sageEmployeeId) || [];
    prior.push(row);
    used.set(sageEmployeeId, prior);
    next.push(row);
  }
  for (const group of used.values()) {
    if (group.length > 1 && group.some((item) => !item.duplicateOk)) {
      throw new Error("That Sage HR employee is already linked. Tick allow duplicate on each profile that should share them.");
    }
  }
  writeShared("mappings.json", { updatedAt: new Date().toISOString(), mappings: next });
  return publicConfig();
}

function saveStatusDays(input) {
  isManager(input.username);
  const current = new Map(readStatusConfig().map((item) => [item.id, item]));
  for (const item of input.statuses || []) {
    const id = String(item.id || "");
    const existing = current.get(id);
    if (!existing) continue;
    existing.workingDays = normalDays(item.workingDays);
    existing.custom = true;
    if (text(item.name)) existing.name = text(item.name);
  }
  const statuses = [...current.values()];
  writeShared("employment-status.json", { version: 1, updatedAt: new Date().toISOString(), statuses });
  const availability = readShared("availability.json", null);
  if (availability && Array.isArray(availability.employees)) {
    availability.employmentStatuses = statuses;
    writeShared("availability.json", availability);
  }
  return publicConfig();
}

function loadSample(input) {
  isManager(input.username);
  const today = new Date();
  const day = (offset) => {
    const date = new Date(today);
    date.setDate(date.getDate() + offset);
    return iso(date);
  };
  const employees = [
    { id: "sample-1", firstName: "Lee", lastName: "McDermott", email: "lee.mcdermott@example.com", team: "Accounts", department: "Accounts", employmentStatusId: "sample-full", employmentStatus: "Full-time", statusHistory: [{ id: "sample-full", name: "Full-time", start: "2020-01-01", end: "" }] },
    { id: "sample-2", firstName: "Carol", lastName: "Bennett", email: "carol.bennett@example.com", team: "Accounts", department: "Accounts", employmentStatusId: "sample-full", employmentStatus: "Full-time", statusHistory: [{ id: "sample-full", name: "Full-time", start: "2020-01-01", end: "" }] },
    { id: "sample-3", firstName: "Amir", lastName: "Khan", email: "amir.khan@example.com", team: "Accounts", department: "Accounts", employmentStatusId: "sample-full", employmentStatus: "Full-time", statusHistory: [{ id: "sample-full", name: "Full-time", start: "2020-01-01", end: "" }] },
    { id: "sample-4", firstName: "Priya", lastName: "Shah", email: "priya.shah@example.com", team: "Conveyancing", department: "Legal", employmentStatusId: "sample-4day", employmentStatus: "4 day week", statusHistory: [{ id: "sample-4day", name: "4 day week", start: "2020-01-01", end: "" }] },
  ];
  const absences = [
    { id: "sample-a", employeeId: "sample-2", kind: "holiday", start: day(1), end: day(2), part: "full" },
    { id: "sample-b", employeeId: "sample-3", kind: "unavailable", start: day(0), end: day(0), part: "afternoon" },
    { id: "sample-c", employeeId: "sample-4", kind: "holiday", start: day(7), end: day(9), part: "full" },
  ];
  const updatedAt = new Date().toISOString();
  const employmentStatuses = mergeStatusConfig(employees).map((item) => item.id === "sample-4day" ? { ...item, workingDays: [1, 2, 3, 4] } : item);
  writeShared("employment-status.json", { version: 1, updatedAt, statuses: employmentStatuses });
  writeShared("employees.json", { updatedAt, sample: true, employees });
  writeShared("availability.json", { ...availabilityFrom(employees, absences, updatedAt, employmentStatuses), sample: true, warning: "Sample data. A real synchronisation will replace it." });
  writeShared("sync-status.json", {
    ...emptyStatus(),
    lastSuccess: updatedAt,
    lastAttempt: updatedAt,
    employeeCount: employees.length,
    absenceCount: absences.length,
    sample: true,
    nextDue: nextDue(["08:00", "10:00", "13:30"], new Date()),
  });
  return publicConfig();
}

function startSchedule() {
  const tick = () => {
    syncIfDue().catch(() => {});
  };
  setTimeout(tick, 20000);
  setInterval(tick, 5 * 60 * 1000);
}

module.exports = {
  publicConfig,
  saveSettings,
  testConnection,
  manualSync,
  saveMappings,
  saveStatusDays,
  loadSample,
  startSchedule,
};
