import { format } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { TaskActions } from "@/components/desk/task-actions";
import { cx } from "@/lib/cx";
import { coverTasks, absencePart, absenceWhen, bookedRanges, rangeLabel } from "@/lib/desk/absence";
import { addDays, parseISODate, todayISO, toISODate } from "@/lib/desk/dates";
import { useDesk } from "@/lib/desk/store";
import { assigneeLabel, canMarkSick, seesColleague, type Absence, type AbsenceKind, type AbsencePart } from "@/lib/desk/types";

function DeleteHoliday({ open, onAsk, onCancel, onDelete }: { open: boolean; onAsk: () => void; onCancel: () => void; onDelete: () => void }) {
  if (!open) {
    return <button type="button" className="btn btn-ghost h-9 min-h-9 shrink-0 px-3" onClick={onAsk}>Delete</button>;
  }
  return (
    <span className="flex shrink-0 gap-1">
      <button type="button" className="btn btn-navy h-9 min-h-9 px-3" onClick={onDelete}>Are you sure?</button>
      <button type="button" className="btn btn-ghost h-9 min-h-9 px-3" onClick={onCancel}>Cancel</button>
    </span>
  );
}

export function HolidaysView({ onBack }: { onBack: () => void }) {
  const data = useDesk((s) => s.data);
  const user = useDesk((s) => s.user);
  const setAbsence = useDesk((s) => s.setAbsence);
  const clearAbsenceDates = useDesk((s) => s.clearAbsenceDates);
  const [cursor, setCursor] = useState(() => new Date());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pickingEnd, setPickingEnd] = useState(false);
  const [who, setWho] = useState(user?.id ?? "");
  const [part, setPart] = useState<AbsencePart>("full");
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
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

  if (!data || !user) return null;
  const today = todayISO();
  const people = data.users.filter((person) => canMarkSick(user, person));
  const visible = (personId: string) => {
    const person = data.users.find((item) => item.id === personId);
    return Boolean(person && seesColleague(user, person));
  };
  const awayOn = (iso: string) => (data.absences ?? []).filter((item) => item.date === iso && visible(item.userId));
  const inRange = (iso: string) => {
    if (!from) return false;
    const end = to || from;
    const start = from <= end ? from : end;
    const last = from <= end ? end : from;
    return iso >= start && iso <= last;
  };
  const offToday = awayOn(today);
  const tomorrow = addDays(today, 1);
  const offTomorrow = awayOn(tomorrow);
  const span = !from
    ? "Choose a day"
    : from === (to || from)
      ? format(parseISODate(from), "EEE d MMM")
      : `${format(parseISODate(from <= to ? from : to), "d MMM")} – ${format(parseISODate(from <= to ? to : from), "d MMM")}`;

  function pick(iso: string) {
    if (!pickingEnd) {
      setFrom(iso);
      setTo(iso);
      setPickingEnd(true);
      return;
    }
    setTo(iso);
    setPickingEnd(false);
  }

  function save(kind: AbsenceKind) {
    if (!from) return;
    const end = to || from;
    setAbsence(who || user!.id, from <= end ? from : end, from <= end ? end : from, kind, part);
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="btn btn-ghost h-9 min-h-9 w-fit px-3" onClick={onBack}>Back</button>
        <p className="text-sm text-muted">A manager, or anyone on the team, can book a holiday or mark someone off sick.</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,0.8fr)]">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <button type="button" className="btn btn-ghost min-w-11 px-3" aria-label="Previous month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <h2 className="text-xl font-semibold text-navy">{format(cursor, "MMMM yyyy")}</h2>
            <button type="button" className="btn btn-ghost min-w-11 px-3" aria-label="Next month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-7 border-b border-line bg-paper text-center text-xs font-semibold tracking-wide text-muted uppercase">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
              <div key={day} className="px-1 py-2">{day}</div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((day) => {
              const iso = toISODate(day);
              const inMonth = day.getMonth() === cursor.getMonth();
              const away = awayOn(iso);
              return (
                <button
                  key={iso}
                  type="button"
                  className={cx("cal-cell border-r border-b border-line p-1 text-left", !inMonth && "bg-paper", inRange(iso) && "bg-gold/25")}
                  onClick={() => pick(iso)}
                >
                  <span className={cx("grid size-7 place-items-center rounded-full text-sm tabular-nums", iso === today && "bg-navy text-paper")}>{day.getDate()}</span>
                  <span className="mt-1 grid gap-0.5">
                    {away.slice(0, 2).map((item) => {
                      const person = data.users.find((entry) => entry.id === item.userId);
                      return (
                        <span key={item.id} className={cx("truncate text-[10px] font-semibold leading-tight", item.kind === "sick" ? "text-coral" : "text-[#9a6b00]")} title={person?.name}>
                          {person?.name.split(" ")[0] ?? "Off"}{absencePart(item.part) === "morning" ? " am" : absencePart(item.part) === "afternoon" ? " pm" : ""}
                        </span>
                      );
                    })}
                    {away.length > 2 ? <span className="text-[10px] text-muted">+{away.length - 2}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
        <section className="card grid h-fit gap-4 p-4">
          <div>
            <h2 className="text-lg font-semibold text-navy">{span}</h2>
            <p className="text-sm text-muted">{!from ? "Click the day. For more than one day, click the first day, then the last." : pickingEnd ? "Click the last day, or book this day." : "Click another day to change the end."}</p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(["full", "morning", "afternoon"] as AbsencePart[]).map((choice) => (
              <button key={choice} type="button" className={part === choice ? "btn btn-navy" : "btn btn-ghost"} onClick={() => setPart(choice)}>
                {choice === "full" ? "Full day" : choice === "morning" ? "Morning" : "Afternoon"}
              </button>
            ))}
          </div>
          <label className="grid gap-1">
            <span className="label">Who</span>
            <select className="input" value={who} onChange={(event) => setWho(event.target.value)}>
              {people.map((person) => (
                <option key={person.id} value={person.id}>{person.id === user.id ? `${person.name} (you)` : person.name}</option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn-navy" disabled={!from} onClick={() => save("holiday")}>Book holiday · {span}</button>
          <button type="button" className="btn btn-ghost" disabled={!from} onClick={() => save("sick")}>Mark sick · {span}</button>
          <div>
            <h3 className="text-sm font-semibold text-navy">Your holidays</h3>
            {bookedRanges((data.absences ?? []).filter((item) => item.userId === user.id)).filter((range) => range.to >= today).length === 0 ? (
              <p className="mt-2 text-sm text-muted">Nothing booked.</p>
            ) : (
              <ul className="mt-2 grid gap-2">
                {bookedRanges((data.absences ?? []).filter((item) => item.userId === user.id)).filter((range) => range.to >= today).map((range) => (
                  <li key={`${range.kind}:${range.part}:${range.from}`} className="flex items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2">
                    <span>
                      <span className="block font-medium text-navy">{rangeLabel(range.from, range.to, range.part)}</span>
                      <span className={cx("text-sm", range.kind === "sick" ? "text-coral" : "text-[#9a6b00]")}>{range.kind === "sick" ? "Sick" : "Holiday"}</span>
                    </span>
                    <DeleteHoliday
                      open={confirmKey === `you:${range.kind}:${range.part}:${range.from}`}
                      onAsk={() => setConfirmKey(`you:${range.kind}:${range.part}:${range.from}`)}
                      onCancel={() => setConfirmKey(null)}
                      onDelete={() => {
                        clearAbsenceDates(user.id, range.dates);
                        setConfirmKey(null);
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
          {user.role === "manager" ? (
            <div>
              <h3 className="text-sm font-semibold text-navy">Team holidays</h3>
              {data.users.filter((person) => person.id !== user.id).flatMap((person) => bookedRanges((data.absences ?? []).filter((item) => item.userId === person.id)).filter((range) => range.to >= today).map((range) => ({ person, range }))).length === 0 ? (
                <p className="mt-2 text-sm text-muted">Nobody else is booked off.</p>
              ) : (
                <ul className="mt-2 grid gap-2">
                  {data.users.filter((person) => person.id !== user.id).flatMap((person) => bookedRanges((data.absences ?? []).filter((item) => item.userId === person.id)).filter((range) => range.to >= today).map((range) => ({ person, range }))).map(({ person, range }) => (
                    <li key={`${person.id}:${range.kind}:${range.part}:${range.from}`} className="flex items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2">
                      <span>
                        <span className="block font-medium text-navy">{person.name}</span>
                        <span className={cx("text-sm", range.kind === "sick" ? "text-coral" : "text-[#9a6b00]")}>{rangeLabel(range.from, range.to, range.part)}</span>
                      </span>
                      <DeleteHoliday
                        open={confirmKey === `${person.id}:${range.kind}:${range.part}:${range.from}`}
                        onAsk={() => setConfirmKey(`${person.id}:${range.kind}:${range.part}:${range.from}`)}
                        onCancel={() => setConfirmKey(null)}
                        onDelete={() => {
                          clearAbsenceDates(person.id, range.dates);
                          setConfirmKey(null);
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </section>
      </div>
      <section className="grid gap-4">
        <DayOff title={`To deal with today · ${format(parseISODate(today), "EEEE d MMMM")}`} people={offToday} empty="Nobody on the team is off today." when={today} />
        <DayOff title={`Tomorrow · ${format(parseISODate(tomorrow), "EEEE d MMMM")}`} people={offTomorrow} empty="Nobody on the team is off tomorrow." when={tomorrow} />
      </section>
    </div>
  );
}

function DayOff({ title, people, empty, when }: { title: string; people: Absence[]; empty: string; when: string }) {
  const data = useDesk((s) => s.data);
  const openTask = useDesk((s) => s.openTask);
  if (!data) return null;
  return (
    <div className="grid gap-3">
      <h2 className="px-1 text-2xl font-semibold text-navy">{title}</h2>
      {people.length === 0 ? (
        <p className="card px-5 py-8 text-muted">{empty}</p>
      ) : (
        people.map((item) => {
          const person = data.users.find((entry) => entry.id === item.userId);
          const tasks = coverTasks(data.tasks, item.userId, when);
          return (
            <div key={item.id}>
              <h3 className="mb-2 px-1 font-semibold text-navy">
                {person?.name ?? "Someone"} is {item.kind === "sick" ? "off sick" : "on holiday"} {absenceWhen(when, absencePart(item.part))}
                {tasks.length ? ` · ${tasks.length} task${tasks.length === 1 ? "" : "s"}` : " · nothing due"}
              </h3>
              {tasks.length === 0 ? (
                <p className="card px-5 py-6 text-sm text-muted">No tasks on their desk for that day.</p>
              ) : (
                <ul className="grid gap-2">
                  {tasks.map((task) => (
                    <li key={task.id} className="card flex flex-wrap items-center gap-3 px-3 py-2">
                      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => openTask(task.id)}>
                        <span className="block truncate font-semibold text-navy">{task.title}</span>
                        <span className="text-sm text-muted">{task.time || "Any time"} · {assigneeLabel(task.assigneeId, data.users)}</span>
                      </button>
                      <TaskActions taskId={task.id} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
