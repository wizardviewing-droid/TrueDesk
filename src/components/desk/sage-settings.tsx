import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "@/lib/cx";
import { useSageDesk } from "@/lib/desk/sage-client";
import { daysFromStatusName, sageName, suggestSageId, type SageEmployee, type SageMapping, type SageStatusDay } from "@/lib/desk/sage";
import type { User } from "@/lib/desk/types";

const DRAFT_KEY = "truedesk-sage-mapping-draft";

function readDraft(): Record<string, string> {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function sameMappings(left: SageMapping[], right: SageMapping[]): boolean {
  if (left.length !== right.length) return false;
  const byId = new Map(right.map((item) => [item.userId, item]));
  return left.every((item) => {
    const other = byId.get(item.userId);
    return Boolean(other && other.sageEmployeeId === item.sageEmployeeId && Boolean(other.duplicateOk) === Boolean(item.duplicateOk));
  });
}

function mergedMappings(users: User[], saved: SageMapping[], employees: SageEmployee[], current: SageMapping[], touched: Set<string>): SageMapping[] {
  const savedByUser = new Map(saved.filter((item) => item.sageEmployeeId).map((item) => [item.userId, item]));
  const suggestions = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const person of users) {
    if (savedByUser.has(person.id) || touched.has(person.id)) continue;
    const id = suggestSageId(person, employees);
    if (!id) continue;
    suggestions.set(person.id, id);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const used = new Set([...savedByUser.values()].map((item) => item.sageEmployeeId));
  return users.flatMap((person) => {
    if (touched.has(person.id)) {
      const mine = current.find((item) => item.userId === person.id);
      return mine?.sageEmployeeId ? [mine] : [];
    }
    const savedRow = savedByUser.get(person.id);
    if (savedRow) return [savedRow];
    const id = suggestions.get(person.id) ?? "";
    if (!id || used.has(id) || (counts.get(id) ?? 0) > 1) return [];
    return [{ userId: person.id, sageEmployeeId: id }];
  });
}

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function SageSettings({ username, users }: { username: string; users: User[] }) {
  const { pack, setPack } = useSageDesk();
  const [enabled, setEnabled] = useState(false);
  const [site, setSite] = useState("");
  const [times, setTimes] = useState("08:00, 10:00, 13:30");
  const [apiKey, setApiKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [mappings, setMappings] = useState<SageMapping[]>(() =>
    Object.entries(readDraft()).filter(([, id]) => id).map(([userId, sageEmployeeId]) => ({ userId, sageEmployeeId })),
  );
  const [query, setQuery] = useState("");
  const [statusDays, setStatusDays] = useState<SageStatusDay[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const touched = useRef(new Set(mappings.map((item) => item.userId)));
  const settingsDirty = useRef(false);
  const statusDirty = useRef(false);
  const packRef = useRef(pack);
  packRef.current = pack;
  const savedKey = (pack?.mappings ?? []).map((item) => `${item.userId}:${item.sageEmployeeId}:${item.duplicateOk ? 1 : 0}`).join("|");
  const employeeKey = (pack?.employees ?? []).map((person) => person.id).join("|");
  const userKey = users.map((person) => person.id).join("|");
  const timesKey = (pack?.times ?? []).join("|");
  const statusKey = (pack?.employmentStatuses ?? []).map((item) => `${item.id}:${item.name}:${item.workingDays.join(",")}`).join("|");

  useEffect(() => {
    const current = packRef.current;
    if (!current || settingsDirty.current) return;
    setEnabled(current.enabled);
    setSite(current.site);
    setTimes(current.times.join(", "));
  }, [pack?.enabled, pack?.site, timesKey]);

  useEffect(() => {
    const current = packRef.current;
    if (!current) return;
    setMappings((list) => {
      const next = mergedMappings(users, current.mappings, current.employees, list, touched.current);
      return sameMappings(list, next) ? list : next;
    });
  }, [savedKey, employeeKey, userKey, users]);

  useEffect(() => {
    if (touched.current.size === 0) return;
    const draft: Record<string, string> = {};
    for (const id of touched.current) draft[id] = mappings.find((item) => item.userId === id)?.sageEmployeeId ?? "";
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [mappings]);

  useEffect(() => {
    if (statusDirty.current) return;
    setStatusDays((packRef.current?.employmentStatuses ?? []).map((status) => {
      const parsed = daysFromStatusName(status.name);
      if (status.custom || !parsed) return status;
      const untouched = status.workingDays.length === 5 && [1, 2, 3, 4, 5].every((day) => status.workingDays.includes(day));
      return untouched ? { ...status, workingDays: parsed } : status;
    }));
  }, [statusKey]);

  const employees = pack?.employees ?? [];
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return employees;
    return employees.filter((person) => `${sageName(person)} ${person.email} ${person.team}`.toLowerCase().includes(needle));
  }, [employees, query]);

  function choose(userId: string, sageEmployeeId: string, duplicateOk?: boolean) {
    touched.current.add(userId);
    setMappings((list) => {
      const rest = list.filter((item) => item.userId !== userId);
      return sageEmployeeId ? [...rest, { userId, sageEmployeeId, duplicateOk }] : rest;
    });
  }

  async function run(label: string, action: () => Promise<typeof pack>) {
    setBusy(label);
    setMessage("");
    try {
      const next = await action();
      if (label === "Mappings") {
        touched.current.clear();
        sessionStorage.removeItem(DRAFT_KEY);
      }
      if (label === "Save") settingsDirty.current = false;
      if (next) setPack(next);
      setApiKey("");
      setReplacing(false);
      if (label !== "Test") setMessage(label === "Mappings" ? "Mapping saved." : "Saved.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Sage HR could not be updated.");
    } finally {
      setBusy("");
    }
  }

  const parsedTimes = times.split(",").map((item) => item.trim()).filter(Boolean);

  return (
    <section className="card grid gap-4 p-5">
      <div>
        <h2 className="text-lg font-semibold text-navy">Sage HR integration</h2>
        <p className="mt-1 text-sm text-muted">Read-only. The desk never creates or changes anything in Sage HR. The API key is protected by Windows on this remote desktop and is not shown again after it is saved.</p>
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold text-navy">
        <input type="checkbox" checked={enabled} onChange={(event) => { settingsDirty.current = true; setEnabled(event.target.checked); }} />
        Enable Sage HR
      </label>
      <label className="grid gap-1">
        <span className="label">Company Sage HR address</span>
        <input className="input" placeholder="https://yourcompany.sage.hr" value={site} onChange={(event) => { settingsDirty.current = true; setSite(event.target.value); }} />
      </label>
      <label className="grid gap-1">
        <span className="label">API key</span>
        {pack?.keySaved && !replacing ? (
          <span className="flex flex-wrap items-center gap-2">
            <input className="input max-w-xs" value="••••••••••••••••" readOnly aria-label="Saved API key" />
            <button type="button" className="btn btn-ghost" onClick={() => setReplacing(true)}>Replace API key</button>
          </span>
        ) : (
          <input className="input" type="password" autoComplete="off" placeholder="Paste the API key" value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
        )}
      </label>
      <label className="grid gap-1">
        <span className="label">Synchronise on working days</span>
        <input className="input" value={times} onChange={(event) => { settingsDirty.current = true; setTimes(event.target.value); }} />
        <span className="text-sm text-muted">Comma-separated times, for example 08:00, 10:00, 13:30. Any open desk can run the update. Only one does.</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-navy" disabled={Boolean(busy)} onClick={() => void run("Save", () => window.trueDesk!.sageSave!({ username, enabled, site, apiKey, times: parsedTimes }))}>Save settings</button>
        <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => void run("Test", async () => { const result = await window.trueDesk!.sageTest!({ username, site, apiKey }); setMessage(result.message); return pack; })}>Test connection</button>
        <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => void run("Sync", () => window.trueDesk!.sageSync!({ username }))}>Synchronise now</button>
        <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => void run("Sample", () => window.trueDesk!.sageSample!({ username }))}>Load sample data</button>
      </div>
      <dl className="grid gap-1 text-sm text-navy sm:grid-cols-2">
        <div>Connection <span className="font-semibold">{pack?.lastError ? "Failed" : pack?.keySaved || pack?.sample ? "Ready" : "Not connected"}</span></div>
        <div>Last success <span className="font-semibold">{pack?.lastSuccess ? new Date(pack.lastSuccess).toLocaleString("en-GB") : "Never"}</span></div>
        <div>Next update <span className="font-semibold">{pack?.overdue ? "Due now" : pack?.nextDue ? new Date(pack.nextDue).toLocaleString("en-GB") : "Not scheduled"}</span></div>
        <div>Employees <span className="font-semibold">{pack?.employeeCount ?? 0}</span> · Holidays and absences <span className="font-semibold">{pack?.absenceCount ?? 0}</span></div>
      </dl>
      {pack?.stale || pack?.lastError ? <p className="text-sm font-semibold text-coral">{pack.lastError || "The last copy may be out of date."}</p> : null}
      {message ? <p className="text-sm text-navy">{message}</p> : null}
      {busy ? <p className="text-sm text-muted">{busy}…</p> : null}

      <div>
        <h3 className="font-semibold text-navy">Employee mapping</h3>
        <p className="mt-1 text-sm text-muted">Each person is matched by name where that is obvious. Change any row from the list, then Save mapping. Choices stay while you work.</p>
        <input className="input mt-3" placeholder="Search Sage HR employees" value={query} onChange={(event) => setQuery(event.target.value)} />
        {employees.length === 0 ? <p className="mt-3 text-sm text-muted">Synchronise Sage HR first. The lists fill once employees have been read.</p> : null}
        <ul className="mt-3 grid gap-2">
          {users.map((person) => {
            const current = mappings.find((item) => item.userId === person.id);
            const chosen = current?.sageEmployeeId || "";
            const saved = Boolean(chosen && pack?.mappings.some((item) => item.userId === person.id && item.sageEmployeeId === chosen));
            const clash = chosen ? mappings.filter((item) => item.sageEmployeeId === chosen).length > 1 : false;
            const options = chosen && !filtered.some((item) => item.id === chosen) ? employees.filter((item) => item.id === chosen).concat(filtered) : filtered;
            const edited = touched.current.has(person.id);
                const status = saved ? "Linked" : !chosen ? "Not linked" : edited ? "Selected" : "Suggested";
                return (
              <li key={person.id} className="grid items-center gap-2 rounded-lg bg-paper px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]">
                <span className="font-medium text-navy">{person.name}</span>
                <select className="input" value={chosen} onChange={(event) => choose(person.id, event.target.value, current?.duplicateOk)}>
                  <option value="">Select employee</option>
                  {options.map((item) => (
                    <option key={item.id} value={item.id}>{sageName(item)}{item.email ? ` · ${item.email}` : ""}</option>
                  ))}
                </select>
                <span className={cx("text-sm font-semibold", saved ? "text-sage" : chosen ? "text-navy" : "text-coral")}>{status}</span>
                {chosen && clash ? (
                  <label className="flex items-center gap-2 text-sm text-navy sm:col-span-3">
                    <input
                      type="checkbox"
                      checked={Boolean(current?.duplicateOk)}
                      onChange={(event) => choose(person.id, chosen, event.target.checked)}
                    />
                    Allow this Sage employee to be linked to more than one profile
                  </label>
                ) : null}
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          className="btn btn-navy mt-3"
          disabled={Boolean(busy)}
          onClick={() => void run("Mappings", () => window.trueDesk!.sageMap!({ username, mappings }))}
        >
          Save mapping
        </button>
      </div>

      <div>
        <h3 className="font-semibold text-navy">Employment status working days</h3>
        <p className="mt-1 text-sm text-muted">If the status name lists the days, such as Mon Wed Fri, those are the working days. Tick the boxes to override a status that does not name its days.</p>
        {statusDays.length === 0 ? <p className="mt-3 text-sm text-muted">Synchronise Sage HR first. Each employment status will appear here.</p> : null}
        <ul className="mt-3 grid gap-2">
          {statusDays.map((status) => (
            <li key={status.id} className="rounded-lg bg-paper px-3 py-2">
              <span className="font-medium text-navy">{status.name || status.id}</span>
              <span className="ml-2 text-sm text-muted">{status.custom ? "Saved" : daysFromStatusName(status.name) ? "Read from the status name" : "Monday to Friday until you change it"}</span>
              <span className="mt-2 flex flex-wrap gap-3">
                {WEEK.map((label, index) => {
                  const day = index + 1;
                  const on = status.workingDays.includes(day);
                  return (
                    <label key={label} className="flex items-center gap-1 text-sm text-navy">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          statusDirty.current = true;
                          setStatusDays((list) => list.map((item) => {
                            if (item.id !== status.id) return item;
                            const workingDays = on ? item.workingDays.filter((value) => value !== day) : [...item.workingDays, day].sort((left, right) => left - right);
                            return { ...item, workingDays };
                          }));
                        }}
                      />
                      {label}
                    </label>
                  );
                })}
              </span>
            </li>
          ))}
        </ul>
        {statusDays.length ? (
          <button
            type="button"
            className="btn btn-navy mt-3"
            disabled={Boolean(busy)}
            onClick={() => void run("Working days", async () => {
              const next = await window.trueDesk!.sageStatus!({ username, statuses: statusDays });
              statusDirty.current = false;
              return next;
            })}
          >
            Save working days
          </button>
        ) : null}
      </div>
    </section>
  );
}