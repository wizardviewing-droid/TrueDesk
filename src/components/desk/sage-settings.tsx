import { useEffect, useMemo, useState } from "react";
import { cx } from "@/lib/cx";
import { useSageDesk } from "@/lib/desk/sage-client";
import { sageName, suggestSageId, type SageMapping } from "@/lib/desk/sage";
import type { User } from "@/lib/desk/types";

export function SageSettings({ username, users }: { username: string; users: User[] }) {
  const { pack, setPack } = useSageDesk();
  const [enabled, setEnabled] = useState(false);
  const [site, setSite] = useState("");
  const [times, setTimes] = useState("08:00, 10:00, 13:30");
  const [apiKey, setApiKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [mappings, setMappings] = useState<SageMapping[]>([]);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!pack) return;
    setEnabled(pack.enabled);
    setSite(pack.site);
    setTimes(pack.times.join(", "));
    setMappings(pack.mappings);
  }, [pack]);

  const employees = pack?.employees ?? [];
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return employees;
    return employees.filter((person) => `${sageName(person)} ${person.email} ${person.team}`.toLowerCase().includes(needle));
  }, [employees, query]);

  async function run(label: string, action: () => Promise<typeof pack>) {
    setBusy(label);
    setMessage("");
    try {
      const next = await action();
      if (next) setPack(next);
      setApiKey("");
      setReplacing(false);
      if (label !== "Test") setMessage("Saved.");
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
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        Enable Sage HR
      </label>
      <label className="grid gap-1">
        <span className="label">Company Sage HR address</span>
        <input className="input" placeholder="https://yourcompany.sage.hr" value={site} onChange={(event) => setSite(event.target.value)} />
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
        <input className="input" value={times} onChange={(event) => setTimes(event.target.value)} />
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
        <p className="mt-1 text-sm text-muted">Link each Task Manager profile to a Sage HR employee. Later updates use the Sage ID, not the name.</p>
        <input className="input mt-3" placeholder="Search Sage HR employees" value={query} onChange={(event) => setQuery(event.target.value)} />
        <ul className="mt-3 grid gap-2">
          {users.map((person) => {
            const current = mappings.find((item) => item.userId === person.id);
            const suggested = current?.sageEmployeeId || suggestSageId(person, employees);
            const chosen = current?.sageEmployeeId || "";
            const saved = Boolean(chosen && pack?.mappings.some((item) => item.userId === person.id && item.sageEmployeeId === chosen));
            return (
              <li key={person.id} className="grid items-center gap-2 rounded-lg bg-paper px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]">
                <span className="font-medium text-navy">{person.name}</span>
                <select
                  className="input"
                  value={chosen}
                  onChange={(event) => {
                    const sageEmployeeId = event.target.value;
                    setMappings((list) => {
                      const rest = list.filter((item) => item.userId !== person.id);
                      return sageEmployeeId ? [...rest, { userId: person.id, sageEmployeeId, duplicateOk: current?.duplicateOk }] : rest;
                    });
                  }}
                >
                  <option value="">Select employee</option>
                  {(chosen && !filtered.some((item) => item.id === chosen) ? employees.filter((item) => item.id === chosen).concat(filtered) : filtered).map((item) => (
                    <option key={item.id} value={item.id}>{sageName(item)}{item.email ? ` · ${item.email}` : ""}</option>
                  ))}
                </select>
                <span className={cx("text-sm font-semibold", saved ? "text-sage" : chosen ? "text-navy" : suggested ? "text-navy" : "text-coral")}>{saved ? "Linked" : chosen ? "Selected" : suggested ? "Suggested" : "Not linked"}</span>
                {!chosen && suggested ? (
                  <button
                    type="button"
                    className="text-left text-sm font-semibold text-navy sm:col-span-3"
                    onClick={() => setMappings((list) => [...list.filter((item) => item.userId !== person.id), { userId: person.id, sageEmployeeId: suggested }])}
                  >
                    Use suggestion: {sageName(employees.find((item) => item.id === suggested) || { firstName: "employee", lastName: "" })}
                  </button>
                ) : null}
                {chosen ? (
                  <label className="flex items-center gap-2 text-sm text-navy sm:col-span-3">
                    <input
                      type="checkbox"
                      checked={Boolean(current?.duplicateOk)}
                      onChange={(event) => {
                        const duplicateOk = event.target.checked;
                        setMappings((list) => list.map((item) => item.userId === person.id ? { ...item, duplicateOk } : item));
                      }}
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
    </section>
  );
}
