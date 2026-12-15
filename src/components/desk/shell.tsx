import { format } from "date-fns";
import {
  Bell,
  CalendarDays,
  House,
  LayoutGrid,
  LogOut,
  Menu,
  Palmtree,
  Plus,
  RefreshCw,
  Save,
  Search,
  Table,
  Users,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TrueMark } from "@/components/logo";
import { cx } from "@/lib/cx";
import { todayISO, addDays, parseISODate } from "@/lib/desk/dates";
import { useDesk, type SavePhase } from "@/lib/desk/store";
import { useSageDesk } from "@/lib/desk/sage-client";
import { absenceTitle, dayAbsences, primaryAbsence } from "@/lib/desk/sage";
import { sameCoverTeam, type View } from "@/lib/desk/types";
import { APP_VERSION } from "@/lib/desk/version";
import { AvailabilityView } from "@/components/desk/availability-view";
import { AcceptModal, DeskAlert } from "@/components/desk/accept-modal";
import { FileViewer } from "@/components/desk/file-viewer";
import { CalendarView } from "@/components/desk/calendar-view";
import { Dashboard, DeskCalculator } from "@/components/desk/dashboard";
import { PeopleView } from "@/components/desk/people-view";
import { RegisterView } from "@/components/desk/register-view";
import { NewTaskDialog } from "@/components/desk/new-task";
import { Reminders } from "@/components/desk/reminder";
import { TaskDrawer } from "@/components/desk/task-drawer";
import { ToolsView } from "@/components/desk/tools-view";

const NAV: { id: View; label: string; icon: typeof LayoutGrid }[] = [
  { id: "today", label: "My dashboard", icon: LayoutGrid },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "availability", label: "Availability", icon: Palmtree },
  { id: "register", label: "Work list", icon: Table },
  { id: "tools", label: "Tools", icon: Wrench },
  { id: "people", label: "Team", icon: Users },
];

function coverNotice(id: string, kind: string | undefined, user: { id: string; role: "manager" | "office" | "client" | "user" }, users: { id: string; role: "manager" | "office" | "client" | "user" }[]): boolean {
  if (kind !== "absence") return true;
  const parts = id.split(":");
  if (parts[0] !== "off" || parts.length < 4) return true;
  const person = users.find((item) => item.id === parts[2]);
  return Boolean(person && sameCoverTeam(user, person));
}

function shownNotice(id: string, message: string, kind?: string): string {
  if (kind !== "absence") return message;
  const date = id.match(/(\d{4}-\d{2}-\d{2})$/)?.[1];
  const today = todayISO();
  if (!date || date === today) return message;
  const label = date === addDays(today, 1) ? "tomorrow" : `on ${format(parseISODate(date), "EEEE d MMMM")}`;
  return message
    .replace("this morning", label === "tomorrow" ? "tomorrow morning" : `the morning of ${format(parseISODate(date), "EEEE d MMMM")}`)
    .replace("this afternoon", label === "tomorrow" ? "tomorrow afternoon" : `the afternoon of ${format(parseISODate(date), "EEEE d MMMM")}`)
    .replace("today", label);
}

function saveLabel(phase: SavePhase, savedAt: string | null): string {
  if (phase === "saving") return "Saving both copies…";
  if (phase === "dirty") return "Unsaved changes";
  if (phase === "error") return "Save failed";
  if (!savedAt) return "Saved";
  return `Saved ${format(new Date(savedAt), "HH:mm")}`;
}

function SageCover() {
  const { pack } = useSageDesk();
  const data = useDesk((s) => s.data);
  const user = useDesk((s) => s.user);
  const noteSageCover = useDesk((s) => s.noteSageCover);
  const today = todayISO();
  const signature = (pack?.availability?.employees ?? [])
    .map((person) => {
      const hit = primaryAbsence(dayAbsences(person, today));
      return hit ? `${person.id}:${hit.policy}:${hit.part}:${hit.hours ?? ""}:${hit.timeFrom ?? ""}:${hit.timeTo ?? ""}` : "";
    })
    .filter(Boolean)
    .join("|");
  useEffect(() => {
    if (!data || !user || !pack?.availability) return;
    const rows = [];
    for (const person of pack.availability.employees) {
      const hits = dayAbsences(person, today);
      if (!hits.length) continue;
      const link = pack.mappings.find((item) => item.sageEmployeeId === person.id);
      if (!link) continue;
      const colleague = data.users.find((item) => item.id === link.userId);
      if (!colleague || !sameCoverTeam(user, colleague)) continue;
      const item = primaryAbsence(hits);
      if (!item) continue;
      rows.push({
        userId: colleague.id,
        kind: item.kind,
        part: item.part,
        label: absenceTitle(item),
        date: today,
      });
    }
    if (rows.length) noteSageCover(rows);
  }, [signature, data, user, noteSageCover, pack, today]);
  return null;
}

export function Shell() {
  const pins = useDesk((s) => s.pins);
  const user = useDesk((s) => s.user);
  const data = useDesk((s) => s.data);
  const view = useDesk((s) => s.view);
  const setView = useDesk((s) => s.setView);
  const toolId = useDesk((s) => s.toolId);
  const setTool = useDesk((s) => s.setTool);
  const query = useDesk((s) => s.query);
  const setQuery = useDesk((s) => s.setQuery);
  const phase = useDesk((s) => s.phase);
  const savedAt = useDesk((s) => s.savedAt);
  const saveNow = useDesk((s) => s.saveNow);
  const refreshDesk = useDesk((s) => s.refreshDesk);
  const signOut = useDesk((s) => s.signOut);
  const openCompose = useDesk((s) => s.openCompose);
  const composing = useDesk((s) => s.composing);
  const addFilesAsTasks = useDesk((s) => s.addFilesAsTasks);
  const attachFiles = useDesk((s) => s.attachFiles);
  const openTask = useDesk((s) => s.openTask);
  const dismissNotice = useDesk((s) => s.dismissNotice);
  const toast = useDesk((s) => s.toast);
  const release = useDesk((s) => s.release);
  const installRelease = useDesk((s) => s.installRelease);
  const [menu, setMenu] = useState(false);
  const [homeKey, setHomeKey] = useState(0);
  const [hot, setHot] = useState(false);
  const [calculator, setCalculator] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const depth = useRef(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveNow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saveNow]);

  if (!user || !data) return null;
  const today = todayISO();
  const attention = data.tasks.filter(
    (task) => (task.assigneeId === user.id || task.doerId === user.id) && task.status !== "done" && task.status !== "pending" && task.date && task.date <= today,
  ).length;
  const pending = data.tasks.filter((task) => task.assigneeId === user.id && task.status === "pending").length;
  const unread = (data.notices ?? []).filter((notice) => notice.userId === user.id && !notice.read && coverNotice(notice.id, notice.kind, user, data.users));
  const pinned = data.tools.filter((tool) => pins.includes(tool.id));

  function goHome() {
    setTool(null);
    setView("today");
    setHomeKey((value) => value + 1);
    setMenu(false);
  }

  return (
    <div
      className="flex h-dvh bg-paper text-ink"
      onDragEnter={(event) => {
        if (![...event.dataTransfer.types].includes("Files")) return;
        if (view === "tools") return;
        if ((event.target as HTMLElement).closest?.("[data-drop-memo]")) {
          setHot(false);
          return;
        }
        depth.current += 1;
        setHot(true);
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setHot(false);
      }}
      onDragOver={(event) => {
        if ([...event.dataTransfer.types].includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        const files = [...event.dataTransfer.files];
        depth.current = 0;
        setHot(false);
        if (!files.length) return;
        event.preventDefault();
        if ((event.target as HTMLElement).closest?.("[data-drop-memo]")) return;
        if (view === "tools") return;
        const target = event.target as HTMLElement | null;
        const taskId = target?.closest("[data-drop-task]")?.getAttribute("data-drop-task");
        const date = target?.closest("[data-drop-date]")?.getAttribute("data-drop-date");
        if (taskId) {
          void attachFiles(taskId, files);
          openTask(taskId);
        } else void addFilesAsTasks(files, date || undefined);
      }}
    >
      <aside className={cx("fixed inset-y-0 left-0 z-30 flex w-64 flex-col overflow-hidden bg-[#102454] text-paper md:static md:translate-x-0", menu ? "translate-x-0" : "-translate-x-full md:translate-x-0")}>
        <div className="px-5 pt-7">
          <button type="button" className="text-left" aria-label="Home" onClick={goHome}>
            <TrueMark className="h-6 w-auto text-gold" />
          </button>
          <p className="mt-3 text-[11px] font-semibold tracking-[0.18em] text-gold uppercase">Accounts task desk</p>
        </div>
        <nav className="mt-7 grid min-h-0 flex-1 content-start gap-1 overflow-auto px-3">
          {NAV.map((item) => {
            const Icon = item.icon;
            const selected = item.id === "tools" ? view === "tools" && !pinned.some((tool) => tool.id === toolId) : view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={cx("flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold", selected ? "bg-gold text-navy shadow-sm" : "text-paper/85 hover:bg-paper/10")}
                onClick={() => {
                  if (item.id === "today") {
                    goHome();
                    return;
                  }
                  if (item.id === "tools") setTool(null);
                  setView(item.id);
                  setMenu(false);
                }}
              >
                <Icon className="size-4" aria-hidden="true" />
                <span className="flex-1">{item.label}</span>
                {item.id === "today" && attention ? <span className={cx("tabular-nums", selected ? "text-navy" : "text-gold")}>{attention}</span> : null}
              </button>
            );
          })}
          {pinned.map((tool) => {
            const selected = view === "tools" && toolId === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                className={cx("flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold", selected ? "bg-gold text-navy shadow-sm" : "text-paper/85 hover:bg-paper/10")}
                onClick={() => {
                  setTool(tool.id);
                  setView("tools");
                  setMenu(false);
                }}
              >
                <Wrench className="size-4 shrink-0" aria-hidden="true" />
                <span className="flex-1 truncate">{tool.name}</span>
              </button>
            );
          })}
        </nav>
        <div className="relative mt-auto px-5 pt-16 pb-5 text-sm">
          <svg className="pointer-events-none absolute right-0 bottom-0 left-0 h-40 w-full text-gold" viewBox="0 0 260 160" preserveAspectRatio="none" aria-hidden="true">
            <path d="M-10 120 C70 40 150 150 270 70 L270 170 L-10 170 Z" fill="currentColor" opacity="0.18" />
            <path d="M-10 138 C80 70 160 160 270 96" fill="none" stroke="currentColor" strokeWidth="3" opacity="0.55" />
          </svg>
          <div className="relative">
            <p className="font-semibold">{user.name}</p>
            <p className="text-paper/75">{user.job}</p>
            <button type="button" className="btn btn-quiet mt-3 px-0 text-paper" onClick={() => void signOut()}>
              <LogOut className="size-4" aria-hidden="true" />
              Sign out
            </button>
            <p className="mt-2 text-xs text-paper/60">Version {APP_VERSION}</p>
          </div>
        </div>
      </aside>
      {menu ? <button type="button" className="fixed inset-0 z-20 bg-navy/40 md:hidden" aria-label="Close menu" onClick={() => setMenu(false)} /> : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-3 px-4 py-4 md:px-8">
          <button type="button" className="btn btn-ghost min-w-11 rounded-full bg-card px-3 md:hidden" aria-label="Open menu" onClick={() => setMenu(true)}>
            <Menu className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-ghost min-w-11 rounded-full bg-card px-3" aria-label="Home" title="Home" onClick={goHome}>
            <House className="size-4" aria-hidden="true" />
          </button>
          <label className="relative min-w-56 flex-1 md:max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input className="input rounded-full bg-card pl-10 shadow-sm" placeholder="Search tasks" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <p className="px-1 text-sm text-muted tabular-nums" aria-live="polite">{saveLabel(phase, savedAt)}</p>
            <button
              type="button"
              className="btn btn-ghost rounded-full bg-card shadow-sm"
              disabled={refreshing}
              title="Look for colleagues who have just signed up"
              onClick={() => {
                if (refreshing) return;
                setRefreshing(true);
                void refreshDesk().finally(() => setRefreshing(false));
              }}
            >
              <RefreshCw className={cx("size-4", refreshing && "animate-spin")} aria-hidden="true" />
              {refreshing ? "Refreshing" : "Refresh"}
            </button>
            <button type="button" className="btn btn-ghost rounded-full bg-card shadow-sm" onClick={() => void saveNow()}>
              <Save className="size-4" aria-hidden="true" />
              Save
            </button>
            {pending || unread.length ? (
              <button type="button" className="btn btn-navy rounded-full" onClick={() => window.dispatchEvent(new Event("truedesk-wake"))}>
                <Bell className="size-4" aria-hidden="true" />
                {pending + unread.length}
              </button>
            ) : null}
            <button type="button" className="btn btn-gold rounded-full shadow-sm" onClick={() => openCompose()}>
              <Plus className="size-4" aria-hidden="true" />
              Add task
            </button>
          </div>
        </header>
        {release ? (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-gold px-4 py-3 text-navy">
            <p className="font-semibold">
              True Desk {release.version} is ready on the Y drive.{release.notes ? ` ${release.notes}` : ""}
            </p>
            <button type="button" className="btn btn-navy" onClick={() => void installRelease()}>
              Update
            </button>
          </div>
        ) : null}
        {unread.map((notice) => (
          <div key={notice.id} className={cx("flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-navy", notice.kind === "rejected" ? "bg-coral-soft" : "bg-gold")}>
            <p className="font-semibold">{shownNotice(notice.id, notice.message, notice.kind)}</p>
            <span className="flex gap-2">
              {notice.kind === "absence" ? (
                <button type="button" className="btn btn-navy" onClick={() => { setView("today"); window.dispatchEvent(new Event("truedesk-cover")); }}>See the tasks</button>
              ) : notice.taskId ? (
                <button type="button" className="btn btn-navy" onClick={() => openTask(notice.taskId ?? null)}>Open task</button>
              ) : null}
              <button type="button" className="btn btn-ghost" onClick={() => dismissNotice(notice.id)}>OK</button>
            </span>
          </div>
        ))}
        <main className="min-h-0 flex-1 overflow-auto px-4 pb-8 md:px-8">
          {view === "today" ? <Dashboard key={homeKey} onCalculator={() => setCalculator(true)} /> : null}
          {view === "calendar" ? <CalendarView /> : null}
          {view === "availability" ? <AvailabilityView /> : null}
          {view === "register" ? <RegisterView /> : null}
          {view === "tools" ? <ToolsView /> : null}
          {view === "people" ? <PeopleView /> : null}
        </main>
      </div>
      {hot ? (
        <div className="pointer-events-none fixed inset-0 z-30 grid place-items-center bg-navy/50 p-6">
          <p className="rounded-lg bg-card px-6 py-4 text-lg font-semibold text-navy">Drop to add a task</p>
        </div>
      ) : null}
      <TaskDrawer />
      <FileViewer />
      {calculator ? <DeskCalculator onClose={() => setCalculator(false)} /> : null}
      <Reminders />
      <SageCover />
      {composing ? <NewTaskDialog /> : null}
      <AcceptModal />
      <DeskAlert />
      {toast ? <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md bg-navy px-4 py-3 text-sm text-paper shadow-lg">{toast}</div> : null}
    </div>
  );
}
