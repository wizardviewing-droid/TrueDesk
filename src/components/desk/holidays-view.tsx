import { format } from "date-fns";
import { TaskActions } from "@/components/desk/task-actions";
import { coverTasks, absencePart, absenceWhen } from "@/lib/desk/absence";
import { addDays, parseISODate, todayISO } from "@/lib/desk/dates";
import { useSageDesk } from "@/lib/desk/sage-client";
import { dayAbsences, type SageAbsence } from "@/lib/desk/sage";
import { useDesk } from "@/lib/desk/store";
import { assigneeLabel, seesColleague, type AbsencePart, type DeskData, type User } from "@/lib/desk/types";

type Cover = {
  id: string;
  userId: string;
  label: "on holiday" | "unavailable" | "off sick";
  part: AbsencePart;
};

export function HolidaysView({ onBack }: { onBack: () => void }) {
  const data = useDesk((s) => s.data);
  const user = useDesk((s) => s.user);
  const { pack } = useSageDesk();
  if (!data || !user) return null;
  const today = todayISO();
  const tomorrow = addDays(today, 1);
  const covers = (iso: string) => coverPeople(data, user, pack, iso);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="btn btn-ghost h-9 min-h-9 w-fit px-3" onClick={onBack}>Back</button>
        <p className="text-sm text-muted">Holidays come from Sage HR. If someone on your team is off, their tasks for that day are here.</p>
      </div>
      <section className="grid gap-4">
        <DayOff title={`To deal with today · ${format(parseISODate(today), "EEEE d MMMM")}`} people={covers(today)} empty="Nobody on the team is off today." when={today} />
        <DayOff title={`Tomorrow · ${format(parseISODate(tomorrow), "EEEE d MMMM")}`} people={covers(tomorrow)} empty="Nobody on the team is off tomorrow." when={tomorrow} />
      </section>
    </div>
  );
}

function coverPeople(
  data: DeskData,
  user: User,
  pack: ReturnType<typeof useSageDesk>["pack"],
  iso: string,
): Cover[] {
  const seen = new Set<string>();
  const rows: Cover[] = [];
  for (const person of pack?.availability?.employees ?? []) {
    const hits = dayAbsences(person, iso);
    if (!hits.length) continue;
    const link = pack?.mappings.find((item) => item.sageEmployeeId === person.id);
    if (!link || seen.has(link.userId)) continue;
    const colleague = data.users.find((item) => item.id === link.userId);
    if (!colleague || !seesColleague(user, colleague)) continue;
    seen.add(colleague.id);
    const item = hits.find((hit) => hit.part === "full") ?? hits[0];
    rows.push({
      id: `sage:${colleague.id}:${iso}`,
      userId: colleague.id,
      label: item.kind === "holiday" ? "on holiday" : "unavailable",
      part: sagePart(item),
    });
  }
  for (const item of data.absences ?? []) {
    if (item.date !== iso || seen.has(item.userId)) continue;
    const colleague = data.users.find((entry) => entry.id === item.userId);
    if (!colleague || !seesColleague(user, colleague)) continue;
    seen.add(item.userId);
    rows.push({
      id: item.id,
      userId: item.userId,
      label: item.kind === "sick" ? "off sick" : "on holiday",
      part: absencePart(item.part),
    });
  }
  rows.sort((a, b) => (data.users.find((person) => person.id === a.userId)?.name ?? "").localeCompare(data.users.find((person) => person.id === b.userId)?.name ?? "", "en-GB"));
  return rows;
}

function sagePart(item: SageAbsence): AbsencePart {
  return item.part === "morning" || item.part === "afternoon" ? item.part : "full";
}

function DayOff({ title, people, empty, when }: { title: string; people: Cover[]; empty: string; when: string }) {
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
                {person?.name ?? "Someone"} is {item.label} {absenceWhen(when, item.part)}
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
