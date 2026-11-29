// Small stroke icon set (24px grid, 1.8 stroke), so we don't add an icon dependency.
const P: Record<string, string> = {
  upload: "M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
  layers: "M12 3 3 8l9 5 9-5-9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5",
  inbox: "M4 13h4l2 3h4l2-3h4M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5l2.5-8Z",
  send: "M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z",
  replies: "M4 5h16v11H8l-4 4V5Zm4 5h8M8 8h5",
  book: "M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5v-15ZM5 19.5A1.5 1.5 0 0 0 6.5 21H19M9 7h6",
  simulate: "M4 5h12v9H8l-4 4V5Zm16 4v9l-3-2h-5",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z",
  refresh: "M20 11a8 8 0 0 0-14.6-4.4L4 8m0-5v5h5m-5 5a8 8 0 0 0 14.6 4.4L20 16m0 5v-5h-5",
  back: "M15 5l-7 7 7 7",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  check: "M5 12.5 10 17 19 7",
  x: "M6 6l12 12M18 6 6 18",
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 13h6M9 17h4",
  mail: "M4 6h16v12H4V6Zm0 0 8 7 8-7",
  alert: "M12 8v5m0 3.5v.5M10.3 3.9 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z",
};

export function Icon({ name, size = 20 }: { name: keyof typeof P | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] ?? ""} />
    </svg>
  );
}

/** Glowleaf mark: a leaf with a glowing vein. */
export function Logo() {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="20" fill="#1a1a1c" />
      <path d="M12 27c0-9 6-15 16-15 0 10-6 16-15 16" fill="none" stroke="#5ccf6a" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M13 27 22 18" stroke="#5ccf6a" strokeWidth="2.2" strokeLinecap="round" style={{ filter: "drop-shadow(0 0 4px #5ccf6a)" }} />
    </svg>
  );
}
