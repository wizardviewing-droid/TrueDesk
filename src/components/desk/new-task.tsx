import { useEffect, useState } from "react";
import { dateForWeekday, todayISO, weekdayInWeek } from "@/lib/desk/dates";
import { assignmentWarnings, linkedSageEmployee, withAvailability } from "@/lib/desk/sage";
import { useSageDesk } from "@/lib/desk/sage-client";
import { useDesk, takeCreatedIds } from "@/lib/desk/store";
import { ASSIGN_GROUPS, groupRole, REPEAT_CHOICES, roleLabel, teamMembers, WEEKDAY_CHOICES, type Priority, type Remind, type Repeat, type Weekday } from "@/lib/desk/types";

export function NewTaskDialog() {
  const data = useDesk((s) => s.data);
  const user = useDesk((s) => s.user);
  const composer = useDesk((s) => s.composer);
  const closeCompose = useDesk((s) => s.closeCompose);
  const createTask = useDesk((s) => s.createTask);
  const addNote = useDesk((s) => s.addNote);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(composer.date || todayISO());
  const [time, setTime] = useState("");
  const [remind, setRemind] = useState<Remind>(0);
  const [priority, setPriority] = useState<Priority>("normal");
  const [repeat, setRepeat] = useState<Repeat>("once");
  const [when, setWhen] = useState<"date" | "day">("date");
  const [weekday, setWeekday] = useState<Weekday>("monday");
  const [assigneeId, setAssigneeId] = useState(user?.id ?? "");
  const [doerId, setDoerId] = useState("");
  const [note, setNote] = useState("");
  const [acceptWarning, setAcceptWarning] = useState(false);
  const sage = useSageDesk();
  useEffect(() => {
    setAcceptWarning(false);
  }, [assigneeId, doerId, date, weekday, when]);

  if (!data || !user) return null;
  const today = todayISO();
  const statuses = sage.pack?.employmentStatuses ?? [];
  const taskDate = when === "day" ? weekdayInWeek(weekday, date || today) : date;
  const focusId = doerId || (assigneeId.startsWith("group:") ? "" : assigneeId);
  const linkedFocus = Boolean(focusId && sage.pack?.mappings.some((item) => item.userId === focusId && item.sageEmployeeId));
  const warnings = assignmentWarnings(linkedFocus ? linkedSageEmployee(sage.pack, focusId) : undefined, taskDate, today, statuses);
  const assignee = data.users.find((person) => person.id === assigneeId);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || (warnings.length && !acceptWarning)) return;
    const id = createTask(
      {
        title: trimmed,
        date: when === "day" ? weekdayInWeek(weekday, date || todayISO()) : date,
        time,
        remind,
        priority,
        repeat: when === "day" && (repeat === "once" || repeat === "daily") ? "weekly" : repeat,
        weekday: when === "day" ? weekday : "",
        assigneeId: assigneeId || user!.id,
        doerId,
      },
      false,
    );
    const created = takeCreatedIds();
    const targets = created.length ? created : id ? [id] : [];
    if (note.trim()) {
      for (const item of targets) addNote(item, note.trim());
    }
    closeCompose();
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-navy/70 p-4" onClick={closeCompose}>
      <form
        className="card grid max-h-[calc(100dvh-2rem)] w-full max-w-lg grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden shadow-2xl"
        role="dialog"
        aria-label="Add a task"
        onClick={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <div className="px-6 pt-6">
          <h2 className="text-2xl font-semibold text-navy">Add a task</h2>
          <p className="mt-1 text-sm text-muted">Nothing is added until you press Add task.</p>
        </div>
        <div className="grid min-h-0 content-start gap-4 overflow-y-auto px-6 py-4">
        <label>
          <span className="label">Title</span>
          <input className="input" value={title} autoFocus onChange={(event) => setTitle(event.target.value)} required />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="label">When</span>
            <span className="mt-1 grid grid-cols-2 gap-2">
              <button type="button" className={when === "date" ? "btn btn-navy h-9 min-h-9 px-3" : "btn btn-ghost h-9 min-h-9 px-3"} onClick={() => setWhen("date")}>A date</button>
              <button
                type="button"
                className={when === "day" ? "btn btn-navy h-9 min-h-9 px-3" : "btn btn-ghost h-9 min-h-9 px-3"}
                onClick={() => {
                  setWhen("day");
                  if (repeat === "once" || repeat === "daily") setRepeat("weekly");
                  setDate(dateForWeekday(weekday, date || todayISO()));
                }}
              >
                A weekday
              </button>
            </span>
          </label>
          {when === "date" ? (
            <label>
              <span className="label">Date</span>
              <input className="input" type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
            </label>
          ) : (
            <label>
              <span className="label">Day</span>
              <select className="input" value={weekday} onChange={(event) => {
                const day = event.target.value as Weekday;
                setWeekday(day);
                setDate(weekdayInWeek(day, date || todayISO()));
              }}>
                {WEEKDAY_CHOICES.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            <span className="label">Repeats</span>
            <select
              className="input"
              value={repeat}
              onChange={(event) => {
                const next = event.target.value as Repeat;
                setRepeat(next);
                if (next === "once" || next === "daily") setWhen("date");
              }}
            >
              {(when === "day" ? REPEAT_CHOICES.filter((item) => item.id !== "once" && item.id !== "daily") : REPEAT_CHOICES).map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          {when === "day" ? (
            <label className="sm:col-span-2">
              <span className="label">Starts</span>
              <input
                className="input"
                type="date"
                value={weekdayInWeek(weekday, date || todayISO())}
                onChange={(event) => setDate(weekdayInWeek(weekday, event.target.value || todayISO()))}
                required
              />
              {repeat === "biweekly" ? (
                <span className="mt-2 block text-sm text-muted">Pick the {WEEKDAY_CHOICES.find((item) => item.id === weekday)?.label ?? "day"} it first happens. Set the other task to start the week after, and they fall on different weeks.</span>
              ) : null}
            </label>
          ) : null}
          <label>
            <span className="label">Time</span>
            <input className="input" type="time" value={time} onChange={(event) => setTime(event.target.value)} />
          </label>
          <label>
            <span className="label">Reminder</span>
            <select className="input" value={String(remind)} onChange={(event) => setRemind(event.target.value === "ontime" ? "ontime" : Number(event.target.value) as Remind)}>
              <option value="0">No reminder</option>
              <option value="ontime">0 minutes before</option>
              <option value="5">5 minutes before</option>
              <option value="10">10 minutes before</option>
              <option value="15">15 minutes before</option>
              <option value="30">30 minutes before</option>
            </select>
          </label>
          <label>
            <span className="label">Priority</span>
            <select className="input" value={priority} onChange={(event) => setPriority(event.target.value as Priority)}>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </label>
        </div>
        <label>
          <span className="label">Assign to</span>
          <select className="input" value={assigneeId} onChange={(event) => { setAssigneeId(event.target.value); setDoerId(""); }}>
            {ASSIGN_GROUPS.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
            {data.users.map((person) => {
              const linked = Boolean(sage.pack?.mappings.some((item) => item.userId === person.id && item.sageEmployeeId));
              return (
                <option key={person.id} value={person.id}>{withAvailability(person.name, linked, linkedSageEmployee(sage.pack, person.id), today, statuses)}</option>
              );
            })}
          </select>
          <span className="mt-2 block text-sm text-muted">
            {assigneeId === "group:all"
              ? "Everyone will see this in Team tasks."
              : groupRole(assigneeId)
              ? `The ${roleLabel(groupRole(assigneeId)!).toLowerCase()} will see this in Team tasks.`
              : assigneeId === user.id
                ? "This will sit on your own desk."
                : user.role === "manager"
                  ? `${assignee?.name ?? "They"} will be told it is on their desk.`
                  : `${assignee?.name ?? "They"} will be asked to accept it.`}
          </span>
        </label>
        {teamMembers(data.users, assigneeId).length ? (
          <label>
            <span className="label">Who will do it</span>
            <select className="input" value={doerId} onChange={(event) => setDoerId(event.target.value)}>
              <option value="">Not named yet</option>
              {teamMembers(data.users, assigneeId).map((person) => {
                const linked = Boolean(sage.pack?.mappings.some((item) => item.userId === person.id && item.sageEmployeeId));
                return (
                  <option key={person.id} value={person.id}>{withAvailability(person.name, linked, linkedSageEmployee(sage.pack, person.id), today, statuses)}</option>
                );
              })}
            </select>
            <span className="mt-2 block text-sm text-muted">It stays on Team tasks, and it also goes on their own list. Their name shows on the team task.</span>
          </label>
        ) : null}
        {warnings.length ? (
          <div className="rounded-md bg-gold-soft px-3 py-2 text-sm text-navy">
            {warnings.map((note) => <p key={note}>{note}</p>)}
            <label className="mt-2 flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={acceptWarning} onChange={(event) => setAcceptWarning(event.target.checked)} />
              I still want to assign this
            </label>
          </div>
        ) : null}
        <label>
          <span className="label">Note</span>
          <textarea className="input min-h-20 py-2" value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
          <button type="button" className="btn btn-ghost" onClick={closeCompose}>Cancel</button>
          <button type="submit" className="btn btn-gold" disabled={!title.trim() || (warnings.length > 0 && !acceptWarning)}>Add task</button>
        </div>
      </form>
    </div>
  );
}
