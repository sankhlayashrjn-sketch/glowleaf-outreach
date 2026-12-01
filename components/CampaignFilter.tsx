import Link from "next/link";
import type { ReactNode } from "react";

type C = { id: number; name: string };

/** Pills to show one campaign or all. Keeps the page's other query params (e.g. the Replies tab). */
export function CampaignFilter({ base, campaigns, current, extra = {}, counts }: {
  base: string; campaigns: C[]; current: number | null; extra?: Record<string, string>; counts?: Map<number | null, number>;
}) {
  if (campaigns.length === 0) return null;
  const href = (id: number | null) => {
    const q = new URLSearchParams(extra);
    if (id) q.set("campaign", String(id));
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  return (
    <nav className="tabs campaign-filter" aria-label="Campaign">
      <Link href={href(null)} aria-current={current === null ? "page" : undefined}>All campaigns</Link>
      {campaigns.map((c) => (
        <Link key={c.id} href={href(c.id)} aria-current={current === c.id ? "page" : undefined}>
          #{c.id} {c.name}{counts && <span className="count">{counts.get(c.id) ?? 0}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** A section heading for one campaign's items. */
export function CampaignGroup({ id, name, count, children }: { id: number | null; name?: string; count: number; children: ReactNode }) {
  return (
    <section className="campaign-group">
      <h2 className="group-head">
        {id ? <Link href={`/campaigns/${id}`} transitionTypes={["screen"]}>Campaign #{id} · {name ?? "Campaign"}</Link> : "Not tied to a campaign"}
        <span className="count">{count}</span>
      </h2>
      <div className="stack">{children}</div>
    </section>
  );
}
