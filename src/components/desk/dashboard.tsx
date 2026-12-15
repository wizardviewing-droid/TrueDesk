import { format } from "date-fns";
import { AlertTriangle, Calculator, CalendarDays, CircleCheck, ClipboardList, Coins, FolderOpen, Paperclip, StickyNote, Umbrella, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TaskActions } from "@/components/desk/task-actions";
import { HolidaysView } from "@/components/desk/holidays-view";
import { CompletionsView, useCompletionPacks } from "@/components/desk/completions-view";
import { cx } from "@/lib/cx";
import { completionsFolder } from "@/lib/desk/completions";
import { occursOn, parseISODate, todayISO, toISODate, addDays } from "@/lib/desk/dates";
import { shownAbsences } from "@/lib/desk/sage";
import { useSageDesk } from "@/lib/desk/sage-client";
import { matchesQuery, priorityRank, useDesk } from "@/lib/desk/store";
import { assigneeLabel, bringsForward, memoTeamFor, onMyDesk, scheduleLabel, seesMemo, seesTeamTask, seesWhoIsOff, taskRepeat, taskWeekday, type Attachment, type MemoTeam, type Role, type Task } from "@/lib/desk/types";

type Lens = "all" | "open" | "overdue" | "done";
type TeamScreen = "menu" | "memos" | "today" | "tomorrow" | "done" | "overdue" | "later";

function notesFor(taskId: string, notes: { taskId: string; body: string }[]) {
  return notes.filter((note) => note.taskId === taskId).map((note) => note.body).join(" ");
}

function doneOn(stamp: string): string {
  const parsed = new Date(stamp);
  if (Number.isNaN(parsed.getTime())) return stamp.slice(0, 10);
  return toISODate(parsed);
}

function listFor(pool: Task[], lens: Lens, today: string, byWhen: (a: Task, b: Task) => number, pendingToo: boolean) {
  const live = pool.filter((task) => task.status === "accepted" || (pendingToo && task.status === "pending")).sort(byWhen);
  const dueToday = (task: Task) => Boolean(task.date) && occursOn(task.date, taskRepeat(task), today, taskWeekday(task), bringsForward(task.assigneeId));
  const overdue = live.filter((task) => task.date && task.date < today && !dueToday(task));
  const todayTasks = live.filter(dueToday);
  const done = pool
    .filter((task) => task.status === "done" && doneOn(task.completedAt || task.updatedAt) === today)
    .sort((a, b) => (b.completedAt || b.updatedAt).localeCompare(a.completedAt || a.updatedAt));
  const todayOpen = todayTasks;
  const tasks = lens === "done" ? done : lens === "overdue" ? overdue : lens === "open" ? todayOpen : [...overdue, ...todayTasks];
  return { live, overdue, done, tasks, todayOpen };
}

export function Dashboard({ onCalculator }: { onCalculator: () => void }) {
  const data = useDesk((s) => s.data);
  const user = useDesk((s) => s.user);
  const query = useDesk((s) => s.query);
  const openTask = useDesk((s) => s.openTask);
  const openViewer = useDesk((s) => s.openViewer);
  const acceptTask = useDesk((s) => s.acceptTask);
  const [lens, setLens] = useState<Lens>("all");
  const [board, setBoard] = useState<"mine" | "team">("mine");
  const [teamScreen, setTeamScreen] = useState<TeamScreen>("menu");
  const [watch, setWatch] = useState<Role>("manager");
  const [holidayOpen, setHolidayOpen] = useState(false);
  const [completionsOpen, setCompletionsOpen] = useState(false);
  const [teamDay, setTeamDay] = useState("");
  const packs = useCompletionPacks(completionsFolder(data?.completionsPath));
  const sage = useSageDesk();
  useEffect(() => {
    const open = () => {
      setCompletionsOpen(false);
      setHolidayOpen(true);
    };
    window.addEventListener("truedesk-cover", open);
    return () => window.removeEventListener("truedesk-cover", open);
  }, []);
  if (!data || !user) return null;

  const today = todayISO();
  const visible = (task: Task) => matchesQuery(task, notesFor(task.id, data.notes), query);
  const byWhen = (a: Task, b: Task) =>
    (a.time || "99:99").localeCompare(b.time || "99:99") || priorityRank(a.priority) - priorityRank(b.priority) || a.title.localeCompare(b.title);
  const mine = listFor(data.tasks.filter((task) => visible(task) && onMyDesk(task, user.id)), lens, today, byWhen, true);
  const groupTasks = (role: Role, includeAll: boolean) => data.tasks.filter((task) => {
    if (!visible(task) || !task.assigneeId.startsWith("group:")) return false;
    if (task.assigneeId === "group:all") return includeAll;
    return seesTeamTask(task.assigneeId, role);
  });
  const watching: Role = user.role === "manager" ? watch : user.role;
  const team = listFor(groupTasks(watching, watching === user.role), lens, today, byWhen, true);
  const ownTeamCount = listFor(groupTasks(user.role, true), "all", today, byWhen, true).live.length;
  const pending = data.tasks.filter((task) => visible(task) && task.assigneeId === user.id && task.status === "pending").sort(byWhen);
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const yourTitle = lens === "done" ? "Today's completed tasks" : lens === "overdue" ? "Your overdue tasks" : lens === "open" ? "Today's outstanding tasks" : "Your tasks – today";
  const teamOpen = team.live;
  const onDay = (task: Task, day: string) => Boolean(task.date) && occursOn(task.date, taskRepeat(task), day, taskWeekday(task), bringsForward(task.assigneeId));
  const tomorrow = addDays(today, 1);
  const teamToday = teamOpen.filter((task) => onDay(task, today));
  const teamTomorrow = teamOpen.filter((task) => onDay(task, tomorrow) && !onDay(task, today));
  const picked = teamDay && teamDay !== today && teamDay !== tomorrow ? teamDay : "";
  const teamPicked = picked ? teamOpen.filter((task) => onDay(task, picked)) : [];
  const placed = new Set([...team.overdue, ...teamToday, ...teamTomorrow, ...teamPicked].map((task) => task.id));
  const teamLater = teamOpen.filter((task) => !placed.has(task.id));
  const teamNote = user.role === "manager"
    ? watching === "client"
      ? "Client team tasks."
      : watching === "office"
        ? "Office team tasks."
        : "Manager and All users only."
    : user.role === "client"
      ? "Client team and All users only."
      : user.role === "office"
        ? "Office team and All users only."
        : "Only tasks sent to All users.";
  const memoCount = (data.memos ?? []).filter((memo) => seesMemo(memo.team, user.role)).length;
  const who = (task: Task) => data.users.find((person) => person.id === task.doerId)?.name || assigneeLabel(task.assigneeId, data.users);
  const filesFor = (id: string) => data.attachments.filter((file) => file.taskId === id);

  const offLine = (iso: string) => {
    const seen = new Set<string>();
    const people = (data.absences ?? []).flatMap((item) => {
      if (item.date !== iso || seen.has(item.userId)) return [];
      const person = data.users.find((entry) => entry.id === item.userId);
      if (!person || !seesWhoIsOff(user, person)) return [];
      seen.add(item.userId);
      return [person];
    });
    for (const employee of sage.pack?.availability?.employees ?? []) {
      if (!shownAbsences(employee, iso, today).length) continue;
      const link = sage.pack?.mappings.find((item) => item.sageEmployeeId === employee.id);
      if (!link || seen.has(link.userId)) continue;
      const person = data.users.find((entry) => entry.id === link.userId);
      if (!person || !seesWhoIsOff(user, person)) continue;
      seen.add(person.id);
      people.push(person);
    }
    people.sort((a, b) => a.name.localeCompare(b.name, "en-GB"));
    if (!people.length) return "Nobody off";
    const firsts = people.map((person) => person.name.trim().split(/\s+/)[0] || person.name);
    const counts = new Map<string, number>();
    for (const name of firsts) counts.set(name, (counts.get(name) ?? 0) + 1);
    const labels = people.map((person, index) => {
      const parts = person.name.trim().split(/\s+/);
      const first = firsts[index] ?? person.name;
      if ((counts.get(first) ?? 0) > 1 && parts.length > 1) return `${first} ${parts[parts.length - 1]}`;
      return first;
    });
    return `${people.length} off ${labels.join(" ")}`;
  };
  const completionsToday = packs.packs.filter((pack) => pack.date === today).length;
  const completionsTomorrow = packs.packs.filter((pack) => pack.date === addDays(today, 1)).length;

  function pick(next: Lens) {
    setLens((current) => (current === next ? "all" : next));
  }

  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-navy">
            {hello}, {user.name.split(" ")[0]}
          </h1>
          <p className="mt-1 text-muted">{user.team}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex items-center gap-2 rounded-full bg-card px-4 py-2 text-sm font-semibold text-navy shadow-sm">
            <CalendarDays className="size-5" aria-hidden="true" />
            {format(new Date(), "EEE d MMMM yyyy")}
          </p>
          <button type="button" className="btn btn-navy rounded-full shadow-sm" onClick={onCalculator}>
            <Calculator className="size-4" aria-hidden="true" />
            Calculator
          </button>
        </div>
      </header>

      <button
        type="button"
        className={cx("flex min-h-20 items-center gap-4 overflow-hidden rounded-2xl bg-linear-to-r from-[#fff6dc] to-[#ffe7a8] px-4 text-left shadow-sm", holidayOpen && "outline-2 outline-offset-2 outline-navy")}
        aria-pressed={holidayOpen}
        onClick={() => { setCompletionsOpen(false); setHolidayOpen(true); }}
      >
        <Umbrella className="size-5 shrink-0 text-navy" aria-hidden="true" />
        <span className="font-semibold text-navy">Holidays</span>
        <span className="ml-auto flex min-w-0 flex-wrap justify-end gap-x-8 gap-y-1">
          <span className="min-w-0 text-right">
            <span className="block text-xs font-semibold text-navy">Today</span>
            <span className="block text-sm font-semibold text-navy">{offLine(today)}</span>
          </span>
          <span className="min-w-0 text-right">
            <span className="block text-xs font-semibold text-navy">Tomorrow</span>
            <span className="block text-sm font-semibold text-navy">{offLine(addDays(today, 1))}</span>
          </span>
        </span>
      </button>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Today's outstanding tasks" value={mine.todayOpen.length} tone="sky" icon={ClipboardList} active={board === "mine" && lens === "open" && !holidayOpen && !completionsOpen} onClick={() => { setHolidayOpen(false); setCompletionsOpen(false); setBoard("mine"); pick("open"); }} />
        <Stat label="Overdue tasks" value={mine.overdue.length} tone="coral" icon={AlertTriangle} active={board === "mine" && lens === "overdue" && !holidayOpen && !completionsOpen} onClick={() => { setHolidayOpen(false); setCompletionsOpen(false); setBoard("mine"); pick("overdue"); }} />
        <Stat label="Today's completed" value={mine.done.length} tone="sage" icon={CircleCheck} active={board === "mine" && lens === "done" && !holidayOpen && !completionsOpen} onClick={() => { setHolidayOpen(false); setCompletionsOpen(false); setBoard("mine"); pick("done"); }} />
        <Stat label="Team tasks" value={ownTeamCount} tone="gold" icon={Users} active={board === "team" && !holidayOpen && !completionsOpen} onClick={() => { setHolidayOpen(false); setCompletionsOpen(false); setLens("all"); if (board !== "team") { setBoard("team"); setTeamScreen("menu"); return; } if (teamScreen !== "menu") { setTeamScreen("menu"); return; } setBoard("mine"); }} />
        <button
          type="button"
          className={cx("relative flex min-h-20 items-center gap-3 overflow-hidden rounded-2xl bg-linear-to-r from-[#e7f3ff] to-[#d5e9fb] px-4 text-left shadow-sm", completionsOpen && "outline-2 outline-offset-2 outline-navy")}
          aria-pressed={completionsOpen}
          onClick={() => { setCompletionsOpen(true); setHolidayOpen(false); }}
        >
          <FolderOpen className="relative size-5 shrink-0 text-sky" aria-hidden="true" />
          <span className="relative font-semibold text-navy">Completions</span>
          <span className="relative ml-auto flex gap-4">
            <span className="text-right">
              <span className="block text-xs font-semibold text-navy">Today</span>
              <span className="block text-3xl font-semibold tabular-nums text-sky">{completionsToday}</span>
            </span>
            <span className="text-right">
              <span className="block text-xs font-semibold text-navy">Tomorrow</span>
              <span className="block text-3xl font-semibold tabular-nums text-sky">{completionsTomorrow}</span>
            </span>
          </span>
        </button>
      </div>

      {pending.length ? (
        <section className="overflow-hidden rounded-lg border border-gold/60 bg-gold-soft">
          <h2 className="px-4 py-3 font-semibold text-navy">Needs your acceptance</h2>
          <ul className="grid gap-2 px-3 pb-3">
            {pending.map((task) => (
              <li key={task.id} className="card flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                <button type="button" className="min-w-0 text-left" onClick={() => openTask(task.id)}>
                  <span className="block font-semibold">{task.title}</span>
                  <span className="text-sm text-muted">{task.time ? `${task.time} · ` : ""}{scheduleLabel(task)}</span>
                </button>
                <button type="button" className="btn btn-gold" onClick={() => acceptTask(task.id)}>Accept</button>
                {data.attachments.filter((file) => file.taskId === task.id).map((file) => (
                  <button key={file.id} type="button" className="flex min-h-9 w-full items-center gap-2 rounded-md bg-paper px-2 text-left text-sm font-medium" onClick={() => openViewer(file.id)}>
                    <Paperclip className="size-3.5" aria-hidden="true" />
                    <span className="truncate">{file.name}</span>
                    <span className="ml-auto text-xs text-muted">View</span>
                  </button>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {completionsOpen ? (
        <CompletionsView onBack={() => setCompletionsOpen(false)} />
      ) : holidayOpen ? (
        <HolidaysView onBack={() => setHolidayOpen(false)} />
      ) : board === "mine" ? (
        <TaskPanel title={yourTitle} tasks={mine.tasks} today={today} files={(id) => data.attachments.filter((file) => file.taskId === id)} empty={lens === "done" ? "Nothing completed today." : "Nothing on your desk."} onOpen={openTask} onFile={openViewer} />
      ) : (
        <div className="grid gap-4">
          {teamScreen === "menu" ? (
            <>
              <div className="px-1">
                <h2 className="text-2xl font-semibold text-navy">Team tasks</h2>
                <p className="text-sm text-muted">{teamNote}</p>
                {user.role === "manager" ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {([
                      ["manager", "Managers"],
                      ["client", "Client team"],
                      ["office", "Office team"],
                    ] as const).map(([role, label]) => (
                      <button key={role} type="button" className={cx("btn h-9 min-h-9 px-3", watching === role ? "btn-navy" : "btn-ghost")} onClick={() => { setWatch(role); setTeamScreen("menu"); }}>{label}</button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {user.role !== "manager" || watching === "manager" ? <Stat label="Memos" value={memoCount} tone="gold" icon={StickyNote} active={false} onClick={() => setTeamScreen("memos")} /> : null}
                <Stat label="Today's team tasks" value={teamToday.length} tone="sky" icon={ClipboardList} active={false} onClick={() => setTeamScreen("today")} />
                <Stat label="Tomorrow" value={teamTomorrow.length} tone="sky" icon={CalendarDays} active={false} onClick={() => setTeamScreen("tomorrow")} />
                <Stat label="Completed today" value={team.done.length} tone="sage" icon={CircleCheck} active={false} onClick={() => setTeamScreen("done")} />
                <Stat label="Overdue" value={team.overdue.length} tone="coral" icon={AlertTriangle} active={false} onClick={() => setTeamScreen("overdue")} />
                <Stat label="Later" value={teamLater.length} tone="gold" icon={CalendarDays} active={false} onClick={() => setTeamScreen("later")} />
              </div>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-ghost h-9 min-h-9 w-fit px-3" onClick={() => setTeamScreen("menu")}>Back to team tasks</button>
              {teamScreen === "memos" ? <TeamMemos /> : null}
              {teamScreen === "today" ? <TaskPanel title="Today's team tasks" tasks={teamToday} today={today} who={who} files={filesFor} empty="Nothing for the team today." onOpen={openTask} onFile={openViewer} /> : null}
              {teamScreen === "tomorrow" ? <TaskPanel title="Tomorrow" tasks={teamTomorrow} today={today} who={who} files={filesFor} empty="Nothing for the team tomorrow." onOpen={openTask} onFile={openViewer} /> : null}
              {teamScreen === "done" ? <TaskPanel title="Completed today" tasks={team.done} today={today} who={who} files={filesFor} empty="No finished team work today." onOpen={openTask} onFile={openViewer} /> : null}
              {teamScreen === "overdue" ? <TaskPanel title="Overdue team tasks" tasks={team.overdue} today={today} who={who} files={filesFor} empty="No overdue team tasks." onOpen={openTask} onFile={openViewer} /> : null}
              {teamScreen === "later" ? (
                <div className="grid gap-6">
                  <div className="flex flex-wrap items-end justify-between gap-3 px-1">
                    <div>
                      <h2 className="text-2xl font-semibold text-navy">Later</h2>
                      <p className="text-sm text-muted">Tasks after tomorrow, or pick another day.</p>
                    </div>
                    <label className="grid gap-1 text-sm font-semibold text-navy">
                      Show a day
                      <input className="input h-9 w-auto" type="date" value={teamDay} onChange={(event) => setTeamDay(event.target.value)} />
                    </label>
                  </div>
                  {picked ? <TaskPanel title={format(parseISODate(picked), "EEE d MMM")} tasks={teamPicked} today={today} who={who} files={filesFor} empty="Nothing on that day." onOpen={openTask} onFile={openViewer} /> : null}
                  <TaskPanel title="Later" tasks={teamLater} today={today} who={who} files={filesFor} empty="Nothing later." onOpen={openTask} onFile={openViewer} />
                </div>
              ) : null}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TeamMemos() {
  const data = useDesk((s) => s.data);
  const user = useDesk((s) => s.user);
  const addTeamMemo = useDesk((s) => s.addTeamMemo);
  const addTeamMemoFiles = useDesk((s) => s.addTeamMemoFiles);
  const setMemoLabel = useDesk((s) => s.setMemoLabel);
  const removeTeamMemo = useDesk((s) => s.removeTeamMemo);
  const openViewer = useDesk((s) => s.openViewer);
  const [draft, setDraft] = useState("");
  const [label, setLabel] = useState("");
  const [audience, setAudience] = useState<MemoTeam>(user ? memoTeamFor(user.role) : "all");
  const [over, setOver] = useState(false);
  if (!data || !user) return null;
  const mine = memoTeamFor(user.role);
  const memos = (data.memos ?? [])
    .filter((memo) => seesMemo(memo.team, user.role))
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  function dropFiles(files: File[]) {
    if (!files.length) return;
    void addTeamMemoFiles(files, label, audience);
    setLabel("");
  }

  return (
    <section
      className={cx("card p-5", over && "ring-2 ring-gold")}
      data-drop-memo
      onDragOver={(event) => {
        if (![...event.dataTransfer.types].includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (![...event.dataTransfer.types].includes("Files")) return;
        event.preventDefault();
        setOver(false);
        dropFiles([...event.dataTransfer.files]);
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-navy">Memos</h2>
          <p className="text-sm text-muted">Add a note, or drop a document and give it a label. The team can see it here.</p>
        </div>
        {mine !== "all" ? (
          <label className="grid gap-1 text-sm font-semibold text-navy">
            Who sees it
            <select className="input h-9 w-auto" value={audience} onChange={(event) => setAudience(event.target.value as MemoTeam)}>
              <option value={mine}>This team</option>
              <option value="all">All users</option>
            </select>
          </label>
        ) : null}
      </div>
      <form
        className="mt-4 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          addTeamMemo(draft, audience);
          setDraft("");
        }}
      >
        <input className="input min-w-56 flex-1" value={draft} placeholder="Add a memo" onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" className="btn btn-navy" disabled={!draft.trim()}>Add memo</button>
      </form>
      <label className="mt-4 grid gap-1">
        <span className="label">Label for a document</span>
        <input className="input" value={label} placeholder="For example, Monday bank upload" onChange={(event) => setLabel(event.target.value)} />
      </label>
      <p className={cx("mt-3 rounded-lg border border-dashed px-4 py-6 text-center text-sm", over ? "border-gold bg-gold/15 text-navy" : "border-line text-muted")}>
        Drop a document here. It keeps its file name, and the label is what the team sees.
      </p>
      {memos.length ? (
        <ul className="mt-4 grid gap-2">
          {memos.map((memo) => {
            const author = data.users.find((person) => person.id === memo.authorId)?.name ?? "Someone";
            const file = memo.fileId ? data.attachments.find((item) => item.id === memo.fileId) : undefined;
            const canRemove = user.role === "manager" || memo.authorId === user.id;
            return (
              <li key={memo.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-paper px-3 py-2">
                {file ? (
                  <>
                    <Paperclip className="size-4 shrink-0 text-navy" aria-hidden="true" />
                    <input
                      className="input h-9 min-w-40 flex-1"
                      aria-label="Document label"
                      defaultValue={memo.label}
                      key={`${memo.id}:${memo.label}`}
                      onBlur={(event) => setMemoLabel(memo.id, event.target.value)}
                    />
                    <span className="max-w-48 truncate text-sm text-muted" title={file.name}>{file.name}</span>
                    <button type="button" className="btn btn-ghost h-9 min-h-9 px-3" onClick={() => openViewer(file.id)}>View</button>
                  </>
                ) : (
                  <p className="min-w-0 flex-1 font-medium text-navy">{memo.body}</p>
                )}
                <span className="text-sm text-muted">{author} · {format(new Date(memo.createdAt), "d MMM HH:mm")}</span>
                {memo.team === "all" && mine !== "all" ? <span className="text-xs font-semibold text-navy">All users</span> : null}
                {canRemove ? (
                  <button type="button" className="btn btn-ghost h-9 min-h-9 px-3" onClick={() => removeTeamMemo(memo.id)}>Remove</button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-muted">No memos yet.</p>
      )}
    </section>
  );
}

function TaskPanel({
  title,
  note,
  tasks,
  today,
  who,
  files,
  empty,
  onOpen,
  onFile,
}: {
  title: string;
  note?: string;
  tasks: Task[];
  today: string;
  who?: (task: Task) => string | undefined;
  files: (id: string) => Attachment[];
  empty: string;
  onOpen: (id: string) => void;
  onFile: (id: string) => void;
}) {
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-3 px-1">
        <div>
          <h2 className="text-2xl font-semibold text-navy">{title}</h2>
          {note ? <p className="text-sm text-muted">{note}</p> : null}
        </div>
        <span className="text-sm font-semibold tabular-nums text-muted">{tasks.length}</span>
      </div>
      {tasks.length === 0 ? (
        <p className="card px-5 py-10 text-muted">{empty}</p>
      ) : (
        <ul className="grid gap-2">
          {tasks.map((task, index) => (
            <TaskRow key={task.id} task={task} index={index} today={today} who={who?.(task)} files={files(task.id)} done={task.status === "done"} onOpen={() => onOpen(task.id)} onFile={onFile} />
          ))}
        </ul>
      )}
    </section>
  );
}

function formatCalc(value: number): string {
  if (!Number.isFinite(value)) return "Error";
  const rounded = Math.round(value * 1e10) / 1e10;
  const text = String(rounded);
  return text.length > 14 ? rounded.toExponential(6) : text;
}

function calculate(left: number, right: number, operator: string): number {
  if (operator === "+") return left + right;
  if (operator === "-") return left - right;
  if (operator === "*") return left * right;
  if (operator === "/") return right === 0 ? Number.NaN : left / right;
  return right;
}

function symbol(operator: string): string {
  if (operator === "*") return "×";
  if (operator === "/") return "÷";
  if (operator === "-") return "−";
  return "+";
}

function isMark(token: string): boolean {
  return token === "+" || token === "−" || token === "×" || token === "÷";
}

function evaluate(parts: string[]): number {
  const numbers: number[] = [];
  const operators: string[] = [];
  for (const part of parts) {
    if (isMark(part)) operators.push(part === "×" ? "*" : part === "÷" ? "/" : part === "−" ? "-" : "+");
    else numbers.push(Number(part));
  }
  if (!numbers.length || numbers.some((value) => !Number.isFinite(value))) return Number.NaN;
  let value = numbers[0];
  for (let index = 0; index < operators.length && index + 1 < numbers.length; index += 1) {
    value = calculate(value, numbers[index + 1], operators[index]);
  }
  return value;
}

export function DeskCalculator({ onClose }: { onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [entry, setEntry] = useState("0");
  const [tokens, setTokens] = useState<string[]>([]);
  const [fresh, setFresh] = useState(true);
  const [tape, setTape] = useState("");

  useEffect(() => {
    panel.current?.focus();
  }, []);

  const sum = [...tokens, fresh ? null : entry].filter((part): part is string => Boolean(part));
  const shown = tape || sum.join(" ") || "0";
  const ready = sum.length > 1 && !isMark(sum[sum.length - 1]);
  const live = ready ? formatCalc(evaluate(sum)) : "";

  function typeDigit(digit: string) {
    setTape("");
    setEntry((current) => {
      const base = fresh ? "" : current;
      if (digit === "." && base.includes(".")) return base || "0";
      if (!base) return digit === "." ? "0." : digit;
      if (base === "-" && digit === ".") return "-0.";
      if (base === "0" && digit !== ".") return digit;
      if (base.replace("-", "").replace(".", "").length >= 12) return base;
      return base + digit;
    });
    setFresh(false);
  }

  function choose(next: string) {
    const mark = symbol(next);
    setTape("");
    if (fresh && !tokens.length && (entry === "0" || entry === "Error") && next === "-") {
      setEntry("-");
      setFresh(false);
      return;
    }
    if (fresh) {
      setTokens((current) => {
        if (!current.length) return [entry === "Error" ? "0" : entry, mark];
        if (isMark(current[current.length - 1])) return [...current.slice(0, -1), mark];
        return [...current, mark];
      });
      return;
    }
    setTokens((current) => [...current, entry, mark]);
    setFresh(true);
  }

  function equals() {
    const parts = [...tokens];
    if (!fresh) parts.push(entry);
    if (parts.length < 2 || isMark(parts[parts.length - 1])) return;
    const text = formatCalc(evaluate(parts));
    setTape(`${parts.join(" ")} = ${text}`);
    setTokens([]);
    setEntry(text === "Error" ? "0" : text);
    setFresh(true);
  }

  function clear() {
    setEntry("0");
    setTokens([]);
    setFresh(true);
    setTape("");
  }

  function backspace() {
    setTape("");
    if (fresh) {
      setTokens((current) => current.slice(0, -1));
      return;
    }
    setEntry((current) => (current.length <= 1 || current === "-0" ? "0" : current.slice(0, -1)));
  }

  function percent() {
    const value = Number(fresh ? entry : entry);
    if (!Number.isFinite(value)) return;
    setTape("");
    setEntry(formatCalc(value / 100));
    setFresh(false);
  }

  function onKey(event: React.KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;
    if (key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (/^[0-9]$/.test(key)) {
      event.preventDefault();
      typeDigit(key);
      return;
    }
    if (key === "." || key === ",") {
      event.preventDefault();
      typeDigit(".");
      return;
    }
    if (key === "+" || key === "-" || key === "*" || key === "/") {
      event.preventDefault();
      choose(key);
      return;
    }
    if (key === "Enter" || key === "=") {
      event.preventDefault();
      equals();
      return;
    }
    if (key === "Backspace") {
      event.preventDefault();
      backspace();
      return;
    }
    if (key === "Delete") {
      event.preventDefault();
      clear();
      return;
    }
    if (key === "%") {
      event.preventDefault();
      percent();
    }
  }

  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    const node = panel.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    drag.current = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    setPos({ left: drag.current.left + event.clientX - drag.current.x, top: drag.current.top + event.clientY - drag.current.y });
  }

  const keys: { label: string; run: () => void; tone?: "gold" | "navy" | "quiet" }[] = [
    { label: "C", run: clear, tone: "quiet" },
    { label: "⌫", run: backspace, tone: "quiet" },
    { label: "%", run: percent, tone: "quiet" },
    { label: "÷", run: () => choose("/"), tone: "gold" },
    { label: "7", run: () => typeDigit("7") },
    { label: "8", run: () => typeDigit("8") },
    { label: "9", run: () => typeDigit("9") },
    { label: "×", run: () => choose("*"), tone: "gold" },
    { label: "4", run: () => typeDigit("4") },
    { label: "5", run: () => typeDigit("5") },
    { label: "6", run: () => typeDigit("6") },
    { label: "−", run: () => choose("-"), tone: "gold" },
    { label: "1", run: () => typeDigit("1") },
    { label: "2", run: () => typeDigit("2") },
    { label: "3", run: () => typeDigit("3") },
    { label: "+", run: () => choose("+"), tone: "gold" },
    { label: "0", run: () => typeDigit("0") },
    { label: ".", run: () => typeDigit(".") },
    { label: "=", run: equals, tone: "navy" },
  ];

  return (
    <div
      ref={panel}
      className="fixed z-40 w-72 rounded-2xl bg-card p-4 shadow-lg"
      style={pos ? { left: pos.left, top: pos.top } : { right: 24, bottom: 24 }}
      role="dialog"
      aria-label="Calculator"
      tabIndex={0}
      onKeyDown={onKey}
    >
      <div className="mb-3 flex cursor-move items-center justify-between gap-3" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => { drag.current = null; }}>
        <h2 className="font-semibold text-navy">Calculator</h2>
        <button type="button" className="btn btn-quiet min-w-11 cursor-pointer px-3" onPointerDown={(event) => event.stopPropagation()} onClick={onClose}>Close</button>
      </div>
      <div className="mb-3 overflow-hidden rounded-xl bg-navy px-4 py-3 text-right text-paper" aria-live="polite">
        <p className="min-h-6 break-all text-sm text-gold">{shown}</p>
        <p className="text-3xl font-semibold tabular-nums">{live ? `= ${live}` : fresh ? entry : ""}</p>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {keys.map((key) => (
          <button
            key={key.label}
            type="button"
            className={cx(
              "min-h-12 rounded-xl text-lg font-semibold",
              key.label === "0" && "col-span-2",
              key.tone === "gold" ? "bg-gold text-navy" : key.tone === "navy" ? "bg-navy text-paper" : key.tone === "quiet" ? "bg-paper text-navy" : "bg-sky-soft text-navy",
            )}
            onClick={key.run}
          >
            {key.label}
          </button>
        ))}
      </div>
      <p className="mt-3 text-center text-xs text-muted">Drag the title. Click here to use the keyboard.</p>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  icon: Icon,
  active,
  onClick,
}: {
  label: string;
  value: number;
  tone: "sky" | "coral" | "sage" | "gold";
  icon: typeof ClipboardList;
  active: boolean;
  onClick: () => void;
}) {
  const toneClass = {
    sky: "from-[#e7f3ff] to-[#d5e9fb] text-sky",
    coral: "from-[#fdeceb] to-[#f8d5d1] text-coral",
    sage: "from-[#e7f7ec] to-[#d3f0dc] text-sage",
    gold: "from-[#fff6dc] to-[#ffe7a8] text-navy",
  }[tone];
  const numberClass = {
    sky: "text-sky",
    coral: "text-coral",
    sage: "text-sage",
    gold: "text-[#c49212]",
  }[tone];
  return (
    <button type="button" className={cx("relative flex min-h-20 items-center gap-3 overflow-hidden rounded-2xl bg-linear-to-r px-4 text-left shadow-sm", toneClass, active && "outline-2 outline-offset-2 outline-navy")} aria-pressed={active} onClick={onClick}>
      <svg className="pointer-events-none absolute inset-x-0 bottom-0 h-10 w-full opacity-50" viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 24 C40 8 80 36 120 18 C150 6 180 28 200 14 L200 40 L0 40 Z" fill="white" />
      </svg>
      <Icon className="relative size-5 shrink-0" aria-hidden="true" />
      <span className="relative font-semibold text-navy">{label}</span>
      <span className={cx("relative ml-auto text-3xl font-semibold tabular-nums", numberClass)}>{value}</span>
    </button>
  );
}

function TaskRow({ task, index, today, who, files, done, onOpen, onFile }: { task: Task; index: number; today: string; who?: string; files: Attachment[]; done: boolean; onOpen: () => void; onFile: (id: string) => void }) {
  const repeat = taskRepeat(task);
  const overdue = !done && Boolean(task.date && task.date < today) && !occursOn(task.date, repeat, today, taskWeekday(task), bringsForward(task.assigneeId));
  const waiting = task.status === "pending";
  const dueToday = !done && occursOn(task.date, repeat, today, taskWeekday(task), bringsForward(task.assigneeId));
  const warm = index % 2 === 1;
  const bits = [
    task.matter,
    who,
    scheduleLabel(task) !== "One-off" ? scheduleLabel(task) : "",
    files.length ? `${files.length} file${files.length === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  const due = done ? "Done" : waiting ? "To accept" : overdue ? "Overdue" : dueToday ? "Due today" : task.date ? format(parseISODate(task.date), "d MMM") : "No date";
  return (
    <li className={cx("relative overflow-hidden rounded-xl border border-white shadow-sm", warm ? "bg-linear-to-r from-[#fff8e8] to-[#fff3d4]" : "bg-linear-to-r from-[#eef6ff] to-[#e4f1ff]", done && "opacity-75")}>
      <span className={cx("absolute inset-y-0 left-0 w-1.5", done ? "bg-sage" : overdue ? "bg-coral" : warm ? "bg-gold" : "bg-sky")} />
      <div className="flex flex-wrap items-center gap-3 py-2 pr-3 pl-4">
        <button type="button" className="flex min-w-48 flex-1 items-center gap-3 text-left" onClick={onOpen}>
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-card/80 text-navy">
            {warm ? <Coins className="size-4" aria-hidden="true" /> : <ClipboardList className="size-4" aria-hidden="true" />}
          </span>
          <span className="min-w-0">
            <span className={cx("block truncate font-semibold text-navy", done && "text-muted line-through")}>{task.title}</span>
            {bits.length ? <span className="block truncate text-sm text-muted">{bits.join(" · ")}</span> : null}
          </span>
        </button>
        {task.time ? (
          <span className="shrink-0 rounded-full bg-navy px-3 py-1 text-sm font-semibold text-white tabular-nums">{task.time}</span>
        ) : null}
        <span className={cx("shrink-0 rounded-full bg-[#d9e8f8] px-3 py-1 text-sm font-semibold text-navy", overdue && "bg-coral-soft text-coral", done && "bg-sage-soft text-sage", warm && !overdue && !done && "bg-[#f3e2a4]")}>
          {due}
        </span>
        <TaskActions taskId={task.id} />
      </div>
      {files.length ? (
        <ul className="grid gap-1 px-4 pb-2">
          {files.map((file) => (
            <li key={file.id}>
              <button type="button" className="flex h-8 w-full items-center gap-2 rounded-lg bg-card/70 px-3 text-left text-sm font-medium text-navy" onClick={() => onFile(file.id)}>
                <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{file.name}</span>
                <span className="ml-auto text-xs text-muted">View</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
