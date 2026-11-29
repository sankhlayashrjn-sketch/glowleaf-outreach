import { ViewTransition, type ReactNode } from "react";
import Link from "next/link";
import { Icon } from "./icons";

/**
 * Every page is wrapped in this, so moving between screens slides and fades (navigation links carry the "screen" type).
 * router.refresh() and other updates carry no type, so they do not animate the whole page.
 */
export function Screen({ title, sub, back, actions, children }: {
  title: string; sub?: ReactNode; back?: string; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <ViewTransition enter={{ screen: "screen", default: "none" }} exit={{ screen: "screen", default: "none" }} default="none">
      <div className="content">
        <header className="pagehead">
          {back && (
            <Link href={back} className="iconbtn back" aria-label="Back" transitionTypes={["screen"]}><Icon name="back" /></Link>
          )}
          <div>
            <h1>{title}</h1>
            {sub && <p>{sub}</p>}
          </div>
          {actions && <div className="actions">{actions}</div>}
        </header>
        {children}
      </div>
    </ViewTransition>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="card empty"><strong>{title}</strong>{children}</div>;
}

/** Shown instead of a crash when the database is not set up. */
export function DbProblem({ missing }: { missing: string[] }) {
  return (
    <div className="alert warn">
      <strong>The app is running, but it can&apos;t reach its database.</strong>
      {missing.length > 0 && <> Missing settings: {missing.join(", ")}.</>}
    </div>
  );
}
