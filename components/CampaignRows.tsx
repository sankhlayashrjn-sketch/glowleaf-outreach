import Link from "next/link";
import { Icon } from "./icons";

type C = { id: number; name: string | null; created_at: string | Date; total: number; closed: number; confirmed: number; summary_sent: boolean };

export function CampaignRows({ rows }: { rows: C[] }) {
  return (
    <div className="rows" style={{ "--cols": "70px 1.6fr 1fr 1fr 1fr 44px" } as React.CSSProperties}>
      <div className="rowhead"><span>#</span><span>Campaign</span><span>Progress</span><span>Confirmed</span><span>Summary</span><span /></div>
      {rows.map((c, i) => (
        <Link key={c.id} href={`/campaigns/${c.id}`} className="row" style={{ "--i": i } as React.CSSProperties} transitionTypes={["screen"]}>
          <span className="id">#{c.id}</span>
          <span><span className="name">{c.name ?? "Empty campaign"}</span><br />
            <span className="meta">{new Date(c.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}</span></span>
          <span className="num hide-sm">{c.closed}/{c.total} closed</span>
          <span className="num hide-sm">{c.confirmed}</span>
          <span className="hide-sm">{c.summary_sent ? <span className="chip sent">Sent</span> : <span className="chip OPEN">Waiting</span>}</span>
          <span className="muted" style={{ justifySelf: "end" }}><Icon name="arrow" size={18} /></span>
        </Link>
      ))}
    </div>
  );
}
