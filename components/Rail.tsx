"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, Logo } from "./icons";

export const NAV = [
  { href: "/", label: "Upload", icon: "upload" },
  { href: "/campaigns", label: "Campaigns", icon: "layers" },
  { href: "/review", label: "Review queue", icon: "inbox" },
  { href: "/outbox", label: "Outbox", icon: "send" },
  { href: "/replies", label: "Replies", icon: "replies" },
  { href: "/lessons", label: "Agent R lessons", icon: "book" },
  { href: "/simulate", label: "Simulate reply", icon: "simulate" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

export function Rail() {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <aside className="rail">
      <Link href="/" className="logo" aria-label="Glowleaf home" transitionTypes={["screen"]}><Logo /></Link>
      <nav aria-label="Main">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="iconbtn" aria-label={n.label}
            aria-current={active(n.href) ? "page" : undefined} transitionTypes={["screen"]}>
            <Icon name={n.icon} />
            <span className="tip">{n.label}</span>
          </Link>
        ))}
      </nav>
      <div className="spacer" />
    </aside>
  );
}
