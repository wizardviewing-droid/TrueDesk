import { format } from "date-fns";
import { Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { dateForWeekday, parseISODate, todayISO, weekdayInWeek } from "@/lib/desk/dates";
import { assignmentWarnings, linkedSageEmployee, withAvailability } from "@/lib/desk/sage";
import { useSageDesk } from "@/lib/desk/sage-client";
import { useDesk } from "@/lib/desk/store";
import { ASSIGN_GROUPS, assigneeLabel, canDeleteTask, groupRole, remindMinutes, REPEAT_CHOICES, roleLabel, taskRepeat, taskWeekday, teamMembers, WEEKDAY_CHOICES, type Priority, type Remind, type Repeat, type Weekday } from "@/lib/desk/types";

export function TaskDrawer() {
  const data = useDesk((s) => s.data);
  const user = useDesk((s) => s.user);
  const editorId = useDesk((s) => s.editorId);
  const openTask = useDesk((s) => s.openTask);
  const updateTask = useDesk((s) => s.updateTask);
  const assignTask = useDesk((s) => s.assignTask);
  const moveTask = useDesk((s) => s.moveTask);
  const addNote = useDesk((s) => s.addNote);
  const openViewer = useDesk((s) => s.openViewer);
  const attachFiles = useDesk((s) => s.attachFiles);
  const removeTask = useDesk((s) => s.removeTask);
  const task = data?.tasks.find((item) => item.id === editorId);
  const [note, setNote] = useState("");
  const [choice, setChoice] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [acceptWarning, setAcceptWarning] = useState(false);
  const sage = useSageDesk();
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (task) setChoice(task.assigneeId);
  }, [task?.assigneeId]);
  if (!data || !user || !editorId || !task) return null;
  const today = todayISO();
  const statuses = sage.pack?.employmentStatuses ?? [];
  const notes = data.notes.filter((item) => item.taskId === task.id);
  const files = data.attachments.filter((item) => item.taskId === task.id);
  const assignee = data.users.find((item) => item.id === (choice || task.assigneeId));
  const moving = choice !== "" && choice !== task.assigneeId;
  const movingId = choice || task.assigneeId;
  const linkedMoving = Boolean(!movingId.startsWith("group:") && sage.pack?.mappings.some((item) => item.userId === movingId && item.sageEmployeeId));
  const assignNotes = moving ? assignmentWarnings(linkedMoving ? linkedSageEmployee(sage.pack, movingId) : undefined, task.date || today, today, statuses) : [];
  const grouped = groupRole(choice);
  const hint = choice === "group:all"
    ? "Everyone will see this in Team tasks."
    : grouped
    ? `The ${roleLabel(grouped).toLowerCase()} will see this in Team tasks.`
    : moving
      ? `Press confirm before this moves to ${assignee?.name ?? "them"}.`
      : task.assigneeId === user.id
        ? "This sits on your own desk."
        : task.assigneeId.startsWith("group:")
          ? "This is on Team tasks."
        : user.role === "manager"
          ? `${assignee?.name ?? "They"} will be told it is on their desk. They cannot send it back.`
          : `${assignee?.name ?? "They"} will be asked to accept it. If they reject it, it comes back to you.`;
  const handed = user.role === "manager" && task.assigneeId !== user.id && (task.assignerId === user.id || task.ownerId === user.id);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-navy/35" onClick={() => openTask(null)}>
      <aside
        data-drop-task={task.id}
        className="drawer flex h-full flex-col overflow-y-auto bg-card shadow-2xl"
        role="dialog"
        aria-label={task.title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="text-xl font-semibold text-navy">Task</h2>
          <button type="button" className="btn btn-ghost min-w-11 px-3" aria-label="Close task" onClick={() => openTask(null)}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="grid gap-4 px-5 py-5">
          {handed ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#fff8e8] px-3 py-3">
              <p className="text-sm font-semibold text-navy">You set this for {assigneeLabel(task.assigneeId, data.users)}.</p>
              <button
                type="button"
                className="btn btn-ghost h-9 min-h-9 rounded-lg bg-card px-3 text-sm"
                onClick={() => {
                  if (!confirming) {
                    setConfirming(true);
                    return;
                  }
                  removeTask(task.id);
                }}
              >
                {confirming ? "Confirm delete" : "Delete"}
              </button>
            </div>
          ) : task.assigneeId.startsWith("group:") && canDeleteTask(task, user) ? (
            <div className="flex justify-end">
              <button
                type="button"
                className="btn btn-ghost h-9 min-h-9 rounded-lg bg-paper px-3 text-sm"
                onClick={() => {
                  if (!confirming) {
                    setConfirming(true);
                    return;
                  }
                  removeTask(task.id);
                }}
              >
                {confirming ? "Confirm delete" : "Delete"}
              </button>
            </div>
          ) : null}
          <label>
            <span className="label">Title</span>
            <input className="input" value={task.title} autoFocus={task.title === "New task"} onChange={(event) => updateTask(task.id, { title: event.target.value })} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>
              <span className="label">Priority</span>
              <select className="input" value={task.priority} onChange={(event) => updateTask(task.id, { priority: event.target.value as Priority })}>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </select>
            </label>
            <div className="sm:col-span-2">
              <span className="label">When</span>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <button type="button" className={taskWeekday(task) ? "btn btn-ghost h-9 min-h-9 px-3" : "btn btn-navy h-9 min-h-9 px-3"} onClick={() => updateTask(task.id, { weekday: "" })}>A date</button>
                <button
                  type="button"
                  className={taskWeekday(task) ? "btn btn-navy h-9 min-h-9 px-3" : "btn btn-ghost h-9 min-h-9 px-3"}
                  onClick={() => {
                    const day = taskWeekday(task) || "monday";
                    const repeat = taskRepeat(task);
                    updateTask(task.id, {
                      weekday: day,
                      date: dateForWeekday(day, task.date || todayISO()),
                      repeat: repeat === "once" || repeat === "daily" ? "weekly" : repeat,
                    });
                  }}
                >
                  A weekday
                </button>
              </div>
            </div>
            {taskWeekday(task) ? (
              <label>
                <span className="label">Day</span>
                <select
                  className="input"
                  value={taskWeekday(task)}
                  onChange={(event) => {
                    const day = event.target.value as Weekday;
                    updateTask(task.id, { weekday: day, date: weekdayInWeek(day, task.date || todayISO()) });
                  }}
                >
                  {WEEKDAY_CHOICES.map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </select>
              </label>
            ) : (
              <label>
                <span className="label">Date</span>
                <input className="input" type="date" value={task.date} onChange={(event) => moveTask(task.id, event.target.value)} />
              </label>
            )}
            <label>
              <span className="label">Repeats</span>
              <select
                className="input"
                value={taskRepeat(task)}
                onChange={(event) => {
                  const repeat = event.target.value as Repeat;
                  updateTask(task.id, repeat === "once" || repeat === "daily" ? { repeat, weekday: "" } : { repeat });
                }}
              >
                {(taskWeekday(task) ? REPEAT_CHOICES.filter((item) => item.id !== "once" && item.id !== "daily") : REPEAT_CHOICES).map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
            {taskWeekday(task) ? (
              <label className="sm:col-span-2">
                <span className="label">Starts</span>
                <input
                  className="input"
                  type="date"
                  value={weekdayInWeek(taskWeekday(task), task.date || todayISO())}
                  onChange={(event) => updateTask(task.id, { date: weekdayInWeek(taskWeekday(task), event.target.value || todayISO()) })}
                />
                {taskRepeat(task) === "biweekly" ? (
                  <span className="mt-2 block text-sm text-muted">This is the week it falls on. Set the other task to start the week after.</span>
                ) : null}
              </label>
            ) : null}
            <label>
              <span className="label">Time (optional)</span>
              <input className="input" type="time" value={task.time} onChange={(event) => updateTask(task.id, { time: event.target.value })} />
            </label>
            <label>
              <span className="label">Reminder</span>
              <select className="input" value={task.remind === "ontime" ? "ontime" : String(remindMinutes(task.remind))} onChange={(event) => updateTask(task.id, { remind: event.target.value === "ontime" ? "ontime" : Number(event.target.value) as Remind })}>
                <option value="0">No reminder</option>
                <option value="ontime">0 minutes before</option>
                <option value="5">5 minutes before</option>
                <option value="10">10 minutes before</option>
                <option value="15">15 minutes before</option>
                <option value="30">30 minutes before</option>
              </select>
            </label>
          </div>
          <label>
            <span className="label">Assign to</span>
            <select className="input" value={choice || task.assigneeId} onChange={(event) => { setChoice(event.target.value); setAcceptWarning(false); }}>
              {ASSIGN_GROUPS.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
              {data.users.map((person) => {
                const linked = Boolean(sage.pack?.mappings.some((item) => item.userId === person.id && item.sageEmployeeId));
                return <option key={person.id} value={person.id}>{withAvailability(person.name, linked, linkedSageEmployee(sage.pack, person.id), today, statuses)}</option>;
              })}
            </select>
            <span className="mt-2 block text-sm text-muted">{hint}</span>
            {moving && assignNotes.length ? (
              <div className="mt-2 rounded-md bg-gold-soft px-3 py-2 text-sm text-navy">
                {assignNotes.map((note) => <p key={note}>{note}</p>)}
                <label className="mt-2 flex items-center gap-2 font-semibold">
                  <input type="checkbox" checked={acceptWarning} onChange={(event) => setAcceptWarning(event.target.checked)} />
                  I still want to assign this
                </label>
              </div>
            ) : null}
            {moving ? (
              <span className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="btn btn-gold px-3" disabled={assignNotes.length > 0 && !acceptWarning} onClick={() => { if (assignNotes.length && !acceptWarning) return; assignTask(task.id, choice); setAcceptWarning(false); }}>Confirm</button>
                <button type="button" className="btn btn-ghost px-3" onClick={() => { setChoice(task.assigneeId); setAcceptWarning(false); }}>Cancel</button>
              </span>
            ) : null}
          </label>
          {!moving && teamMembers(data.users, task.assigneeId).length ? (
            <label>
              <span className="label">Who will do it</span>
              <select className="input" value={task.doerId || ""} onChange={(event) => {
                const next = event.target.value;
                const linked = Boolean(sage.pack?.mappings.some((item) => item.userId === next && item.sageEmployeeId));
                const notesForDoer = assignmentWarnings(linked ? linkedSageEmployee(sage.pack, next) : undefined, task.date || today, today, statuses);
                if (notesForDoer.length && !window.confirm(`${notesForDoer.join("\n\n")}\n\nAssign anyway?`)) return;
                updateTask(task.id, { doerId: next });
              }}>
                <option value="">Not named yet</option>
                {teamMembers(data.users, task.assigneeId).map((person) => {
                  const linked = Boolean(sage.pack?.mappings.some((item) => item.userId === person.id && item.sageEmployeeId));
                  return <option key={person.id} value={person.id}>{withAvailability(person.name, linked, linkedSageEmployee(sage.pack, person.id), today, statuses)}</option>;
                })}
              </select>
              <span className="mt-2 block text-sm text-muted">Their name shows on Team tasks, and the task is also on their own list. Completing it clears both.</span>
            </label>
          ) : null}
          {task.returnNote ? <p className="rounded-md bg-paper px-3 py-2 text-sm text-navy">Returned: {task.returnNote}</p> : null}
          <section>
            <h3 className="label">Notes</h3>
            <ul className="grid gap-2">
              {notes.map((item) => (
                <li key={item.id} className="rounded-md bg-paper px-3 py-2">
                  <p className="text-sm">{item.body}</p>
                  <p className="mt-1 text-xs text-muted">
                    {data.users.find((person) => person.id === item.authorId)?.name} · {format(new Date(item.createdAt), "d MMM, HH:mm")}
                  </p>
                </li>
              ))}
            </ul>
            <form
              className="mt-3 grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                addNote(task.id, note);
                setNote("");
              }}
            >
              <textarea className="input min-h-24 py-2" placeholder="Add a note" value={note} onChange={(event) => setNote(event.target.value)} />
              <button className="btn btn-ghost justify-self-start" type="submit">Add note</button>
            </form>
          </section>
          <section>
            <div className="flex items-center justify-between gap-3">
              <h3 className="label">Files</h3>
              <button type="button" className="btn btn-ghost" onClick={() => fileRef.current?.click()}>
                <Paperclip className="size-4" aria-hidden="true" />
                Attach a file
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                className="sr-only"
                aria-label="Attach a file"
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = "";
                  if (files.length) void attachFiles(task.id, files);
                }}
              />
            </div>
            {files.length === 0 ? <p className="text-sm text-muted">Optional. Any file type, or drop one here.</p> : (
              <ul className="grid gap-2">
                {files.map((file) => (
                  <li key={file.id}>
                    <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border border-line px-3 text-left" onClick={() => openViewer(file.id)}>
                      <span className="truncate font-medium">{file.name}</span>
                      <span className="shrink-0 text-sm font-semibold text-navy">View</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="text-xs text-muted">Opened {task.date ? format(parseISODate(task.date), "d MMMM yyyy") : "without a date"}.</p>
        </div>
      </aside>
    </div>
  );
}
