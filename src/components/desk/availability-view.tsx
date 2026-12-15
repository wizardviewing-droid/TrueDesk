import { format } from "date-fns";
import { useMemo, useState } from "react";
import { cx } from "@/lib/cx";
import { parseISODate, todayISO, toISODate, ukDate, ukSpan } from "@/lib/desk/dates";
import { useSageDesk } from "@/lib/desk/sage-client";
import { absenceTitle, addDaysIso, isNonWorkingDay, isSicknessLeave, nextWorkingDay, primaryAbsence, sageName, shownAbsences, type SageAbsence, type SageEmployee, type SageStatusDay } from "@/lib/desk/sage";
import { useDesk } from "@/lib/desk/store";
import { isAndrewMilnes, isMyTeamUser } from "@/lib/desk/types";

type Tab = "mine" | "team" | "company";

export function AvailabilityView() {
  const user = useDesk((s) => s.user);
  const data = useDesk((s) => s.data);
  const { pack } = useSageDesk();
  const [tab, setTab] = useState<Tab>("mine");
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [department, setDepartment] = useState("");
  const [picked, setPicked] = useState<SageAbsence | null>(null);
  const [onDate, setOnDate] = useState("");
  const today = todayISO();
  const tomorrow = addDaysIso(today, 1);
  const following = nextWorkingDay(tomorrow);
  const employees = pack?.availability?.employees ?? [];
  const statuses = pack?.employmentStatuses ?? [];
  const mapping = pack?.mappings.find((item) => item.userId === user?.id);
  const me = employees.find((person) => person.id === mapping?.sageEmployeeId);

  if (!user || !data) return null;
  const myTeamIds = new Set(
    data.users
      .filter((person) => isMyTeamUser(person))
      .map((person) => person.id),
  );
  const teamSage = new Set((pack?.mappings ?? []).filter((item) => myTeamIds.has(item.userId)).map((item) => item.sageEmployeeId));
  const mine = me ? [me] : [];
  const teamPeople = employees.filter((person) => teamSage.has(person.id) || isAndrewMilnes(sageName(person), person.email));
  const company = employees.filter((person) => {
    if (search && !`${sageName(person)} ${person.email}`.toLowerCase().includes(search.trim().toLowerCase())) return false;
    if (team && person.team !== team) return false;
    if (department && person.department !== department) return false;
    return true;
  });
  const shown = tab === "mine" ? mine : tab === "team" ? teamPeople : company;
  const teams = [...new Set(employees.map((person) => person.team).filter(Boolean))].sort();
  const departments = [...new Set(employees.map((person) => person.department).filter(Boolean))].sort();

  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-navy">Holidays and availability</h1>
          <p className="text-sm text-muted">From Sage HR. {pack?.sample ? "Sample data is showing." : pack?.stale ? "The last copy may be out of date." : pack?.availability?.updatedAt ? `Updated ${new Date(pack.availability.updatedAt).toLocaleString("en-GB")}` : "No Sage HR information yet."}</p>
        </div>
        <div className="flex gap-2">
          {([["mine", "My holidays"], ["team", "My team"], ["company", "Company"]] as [Tab, string][]).map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? "btn btn-navy" : "btn btn-ghost"} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
      </header>
      {pack?.availability?.warning ? <p className="rounded-lg bg-gold-soft px-4 py-3 text-sm font-semibold text-navy">{pack.availability.warning}</p> : null}
      {tab === "mine" && !me ? <p className="card px-5 py-8 text-muted">Your profile is not linked to Sage HR yet. A manager can link it in Team.</p> : null}
      {tab === "company" ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <input className="input" placeholder="Search employees" value={search} onChange={(event) => setSearch(event.target.value)} />
          <select className="input" value={team} onChange={(event) => setTeam(event.target.value)}><option value="">All teams</option>{teams.map((item) => <option key={item}>{item}</option>)}</select>
          <select className="input" value={department} onChange={(event) => setDepartment(event.target.value)}><option value="">All departments</option>{departments.map((item) => <option key={item}>{item}</option>)}</select>
          <input className="input" type="date" aria-label="Date" value={onDate} onChange={(event) => setOnDate(event.target.value)} />
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        <OffList title="Off today" people={shown} iso={today} today={today} statuses={statuses} onPick={setPicked} />
        <OffList title="Off tomorrow" people={shown} iso={tomorrow} today={today} statuses={statuses} onPick={setPicked} />
        <OffList title="Next working day" people={shown} iso={following} today={today} statuses={statuses} onPick={setPicked} />
      </div>
      {tab === "company" && onDate ? <OffList title={`Off on ${ukDate(onDate)}`} people={shown} iso={onDate} today={today} statuses={statuses} onPick={setPicked} /> : null}
      <section className="card p-4">
        <h2 className="font-semibold text-navy">Upcoming</h2>
        <ul className="mt-2 grid gap-1">
          {upcoming(shown, today).slice(0, 12).map((item) => (
            <li key={item.absence.id}>
              <button type="button" className="flex w-full items-baseline justify-between gap-3 rounded-md px-2 py-1 text-left hover:bg-paper" onClick={() => setPicked(item.absence)}>
                <span className="font-medium text-navy">{sageName(item.person)}</span>
                <span className="text-sm text-muted">{isSicknessLeave(item.absence) ? "Sickness" : `${ukSpan(item.absence.start, item.absence.end)} · ${absenceTitle(item.absence)}`}</span>
              </button>
            </li>
          ))}
          {upcoming(shown, today).length === 0 ? <li className="text-sm text-muted">Nothing upcoming.</li> : null}
        </ul>
      </section>
      {tab !== "mine" ? <Month people={shown} statuses={statuses} today={today} onPick={setPicked} /> : null}
      {picked ? (
        <button type="button" className="card px-4 py-3 text-left" onClick={() => setPicked(null)}>
          <span className="block font-semibold text-navy">{employeeName(employees, picked.employeeId)}</span>
          <span className="text-sm text-muted">{isSicknessLeave(picked) ? "Sickness" : `${ukSpan(picked.start, picked.end)} · ${absenceTitle(picked)}`}</span>
        </button>
      ) : null}
    </div>
  );
}

function OffList({ title, people, iso, today, statuses, onPick }: { title: string; people: SageEmployee[]; iso: string; today: string; statuses: SageStatusDay[]; onPick: (item: SageAbsence) => void }) {
  const rows: { person: SageEmployee; absence: SageAbsence | null; label: string }[] = [];
  for (const person of people) {
    const absence = primaryAbsence(shownAbsences(person, iso, today));
    if (absence) rows.push({ person, absence, label: absenceTitle(absence) });
    else if (isNonWorkingDay(person, iso, statuses)) rows.push({ person, absence: null, label: "Non-working day" });
  }
  return (
    <section className="card p-4">
      <h2 className="text-sm font-semibold text-navy">{title}</h2>
      <ul className="mt-2 grid gap-1">
        {rows.length === 0 ? <li className="text-sm text-muted">Nobody.</li> : rows.map(({ person, absence, label }) => (
          <li key={`${person.id}:${absence?.id ?? "rest"}`}>
            {absence ? (
              <button type="button" className="text-left text-sm" onClick={() => onPick(absence)}>
                <span className="font-medium text-navy">{sageName(person)}</span>
                <span className="text-muted"> · {label}</span>
              </button>
            ) : (
              <p className="text-sm"><span className="font-medium text-navy">{sageName(person)}</span><span className="text-muted"> · {label}</span></p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function upcoming(people: SageEmployee[], today: string) {
  return people
    .flatMap((person) => (person.absences ?? []).filter((item) => item.end >= today && !isSicknessLeave(item)).map((absence) => ({ person, absence })))
    .sort((a, b) => a.absence.start.localeCompare(b.absence.start));
}

function employeeName(people: SageEmployee[], id: string) {
  const person = people.find((item) => item.id === id);
  return person ? sageName(person) : "Employee";
}

function Month({ people, statuses, today, onPick }: { people: SageEmployee[]; statuses: SageStatusDay[]; today: string; onPick: (item: SageAbsence) => void }) {
  const [cursor, setCursor] = useState(() => new Date());
  const days = useMemo(() => {
    const start = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const grid = new Date(start);
    grid.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return Array.from({ length: 42 }, (_, index) => {
      const day = new Date(grid);
      day.setDate(grid.getDate() + index);
      return day;
    });
  }, [cursor]);
  return (
    <section className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <button type="button" className="btn btn-ghost px-3" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>Previous</button>
        <h2 className="font-semibold text-navy">{format(cursor, "MMMM yyyy")}</h2>
        <button type="button" className="btn btn-ghost px-3" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>Next</button>
      </div>
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const iso = toISODate(day);
          const rows = people.flatMap((person) => {
            const absence = primaryAbsence(shownAbsences(person, iso, today));
            return absence ? [{ person, absence }] : [];
          });
          const resting = people.filter((person) => !rows.some((row) => row.person.id === person.id) && isNonWorkingDay(person, iso, statuses));
          return (
            <div key={iso} className={cx("min-h-16 border-r border-b border-line p-1", day.getMonth() !== cursor.getMonth() && "bg-paper")}>
              <span className="text-xs tabular-nums text-muted">{format(parseISODate(iso), "d")}</span>
              {rows.slice(0, 3).map(({ person, absence }) => (
                <button key={`${person.id}:${absence.id}`} type="button" className={cx("block w-full truncate text-left text-[10px] font-semibold", absence.kind === "holiday" ? "text-[#9a6b00]" : "text-coral")} onClick={() => onPick(absence)}>
                  {sageName(person).split(" ")[0]}
                </button>
              ))}
              {rows.length < 3 ? resting.slice(0, 3 - rows.length).map((person) => (
                <p key={`rest:${person.id}`} className="truncate text-[10px] font-semibold text-muted">{sageName(person).split(" ")[0]} non-working</p>
              )) : null}
              {rows.length > 3 ? <span className="text-[10px] text-muted">+{rows.length - 3}</span> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
