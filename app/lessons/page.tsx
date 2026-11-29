import { LessonRow } from "@/components/LessonRow";
import { DbProblem, Empty, Screen } from "@/components/Screen";
import { listLessons } from "@/lib/manager";
import { dbProblem } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function Lessons() {
  const problem = await dbProblem();
  if (problem) return <Screen title="Agent R lessons"><DbProblem missing={problem} /></Screen>;
  const lessons = await listLessons();
  return (
    <Screen title="Agent R lessons"
      sub="What Agent R learned from your edits in review mode. Lessons only change wording, tone and layout, and only for the same email type.">
      {lessons.length === 0 ? (
        <Empty title="No lessons yet">In review mode, edit an email or redraft it with notes, tick “Remember this”, and the change is saved here.</Empty>
      ) : <div className="stack">{lessons.map((l, i) => <LessonRow key={l.id as number} l={l as never} i={i} />)}</div>}
    </Screen>
  );
}
