import Link from "next/link";
import { ReviewItem } from "@/components/ReviewItem";
import { DbProblem, Empty, Screen } from "@/components/Screen";
import { reviewQueue } from "@/lib/manager";
import { dbProblem } from "@/lib/queries";
import { neonStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function Review() {
  const problem = await dbProblem();
  if (problem) return <Screen title="Review queue"><DbProblem missing={problem} /></Screen>;
  const [emails, mode] = await Promise.all([reviewQueue(), neonStore.getMode()]);
  return (
    <Screen title="Review queue" sub="In review mode every email waits here until you press Send.">
      {mode === "auto" && (
        <div className="alert warn" style={{ marginBottom: 16 }}>
          Auto-send is on, so new emails go out without waiting here. <Link href="/settings" style={{ color: "var(--amber)", fontWeight: 700 }}>Switch to review mode</Link>
        </div>
      )}
      {emails.length === 0 ? <Empty title="Nothing waiting">New drafts appear here in review mode.</Empty>
        : <div className="stack">{emails.map((e, i) => <ReviewItem key={e.id as number} e={e as never} i={i} />)}</div>}
    </Screen>
  );
}
