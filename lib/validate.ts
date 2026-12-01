import * as XLSX from "xlsx";

export type CreatorRow = {
  creatorId: string; name: string; email: string; niche: string; standardFee: number; maxFee: number;
};
export type InviteRow = {
  inviteId: string; creatorId: string; campaign: string; product: string; deliverables: string;
  postDeadline: string; managerEmail: string; position: number; copyOf: string | null;
};
export type Parsed = { creators: CreatorRow[]; invites: InviteRow[]; managerEmails: string[] };
export type Result =
  | ({ ok: true } & Parsed)
  | { ok: false; errors: string[]; managerEmails: string[] };

const CREATOR_COLS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const INVITE_COLS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const text = (v: unknown) => (v == null ? "" : String(v).trim());
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Today's date (YYYY-MM-DD) in India time. */
export function todayIST(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

const iso = (y: number, m: number, d: number): string | null => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};

/** Excel serial number, YYYY-MM-DD, or DD/MM/YYYY (India order). Anything else → null. */
export function parseDate(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    if (v < 1 || v > 2958465) return null;
    return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const s = text(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  return null;
}

function parseFee(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = text(v).replace(/[₹,\s]/g, "");
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

type Sheet = { rows: Record<string, unknown>[]; rowNums: number[] };

/** Find sheet by name, check required columns, return rows keyed by canonical column name. */
function readSheet(wb: XLSX.WorkBook, name: string, cols: string[], errors: string[]): Sheet | null {
  const real = wb.SheetNames.find((n) => norm(n) === norm(name));
  if (!real) { errors.push(`The "${name}" sheet is missing from the file.`); return null; }
  const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[real], { header: 1, raw: true, defval: "" });
  const header = (grid[0] ?? []).map(norm);
  const idx: Record<string, number> = {};
  const missing: string[] = [];
  for (const c of cols) {
    const i = header.indexOf(norm(c));
    if (i < 0) missing.push(c); else idx[c] = i;
  }
  if (missing.length) {
    errors.push(`${name} sheet: required column(s) missing: ${missing.join(", ")}.`);
    return null;
  }
  const optional = name === "Invitations" ? header.indexOf("product") : -1;
  const rows: Record<string, unknown>[] = [];
  const rowNums: number[] = [];
  grid.slice(1).forEach((r, i) => {
    if (r.every((c) => text(c) === "")) return; // skip blank rows
    const o: Record<string, unknown> = {};
    for (const c of cols) o[c] = r[idx[c]];
    if (optional >= 0) o.product = r[optional];
    rows.push(o); rowNums.push(i + 2); // +2: header is row 1
  });
  return { rows, rowNums };
}

export function validateUpload(buf: Uint8Array | null, campaignDate?: string | null, now = new Date()): Result {
  const errors: string[] = [];
  const today = todayIST(now);
  let managerEmails: string[] = [];

  if (!buf || buf.length === 0) return { ok: false, errors: ["No file was uploaded."], managerEmails };
  let wb: XLSX.WorkBook;
  try {
    // .xlsx files are zip archives ("PK"); reject anything else before SheetJS guesses (it accepts CSV/text).
    if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error("not zip");
    wb = XLSX.read(buf, { type: "array" });
  } catch {
    return { ok: false, errors: ["The uploaded file is not a readable .xlsx Excel file."], managerEmails };
  }

  if (campaignDate && campaignDate.trim()) {
    const cd = parseDate(campaignDate.trim());
    if (!cd) errors.push(`The campaign date "${campaignDate}" is not a valid date. Use YYYY-MM-DD.`);
    else if (cd < today)
      errors.push(
        `This campaign date has already passed.\nYou entered ${campaignDate.trim()}, which is in the past, so this looks like a campaign that has already happened. We haven't contacted any creators. Please check the date and enter the correct campaign date to continue.`,
      );
  }

  const cs = readSheet(wb, "Creators", CREATOR_COLS, errors);
  const is = readSheet(wb, "Invitations", INVITE_COLS, errors);

  // Manager emails for the error email: any non-blank address that contains "@".
  if (is) {
    managerEmails = [...new Set(is.rows.map((r) => text(r.manager_email)).filter((e) => EMAIL.test(e)))];
  }
  if (!cs || !is) return { ok: false, errors, managerEmails };

  const creators = new Map<string, CreatorRow>();
  cs.rows.forEach((r, i) => {
    const n = cs.rowNums[i];
    const id = text(r.creator_id);
    const label = `Creators row ${n}${id ? ` (${id})` : ""}`;
    if (!id) { errors.push(`${label}: creator_id is blank.`); return; }
    if (creators.has(id)) errors.push(`${label}: creator_id ${id} appears more than once on the Creators sheet.`);
    // Every field in the template must be filled (manager's rule, 2026-12-01).
    if (!text(r.name)) errors.push(`${label}: name is blank.`);
    const email = text(r.email);
    if (!email) errors.push(`${label}: email is blank.`);
    else if (!EMAIL.test(email)) errors.push(`${label}: email "${email}" is not a valid email address.`);
    if (!text(r.niche)) errors.push(`${label}: niche is blank.`);
    const std = parseFee(r.standard_fee), max = parseFee(r.max_fee);
    if (std === null || std < 0) errors.push(`${label}: standard_fee must be a number that is not negative.`);
    if (max === null || max < 0) errors.push(`${label}: max_fee must be a number that is not negative.`);
    if (std !== null && max !== null && std >= 0 && max >= 0 && max < std)
      errors.push(`${label}: max_fee (${max}) is lower than standard_fee (${std}).`);
    if (!creators.has(id))
      creators.set(id, { creatorId: id, name: text(r.name), email: text(r.email), niche: text(r.niche), standardFee: std ?? 0, maxFee: max ?? 0 });
  });

  if (is.rows.length === 0) errors.push("The Invitations sheet has no rows.");

  const seen = new Set<string>();
  const invites: InviteRow[] = [];
  const firstByKey = new Map<string, string>();
  is.rows.forEach((r, i) => {
    const n = is.rowNums[i];
    const id = text(r.invite_id);
    const label = `Invitations row ${n}${id ? ` (${id})` : ""}`;
    if (!id) errors.push(`${label}: invite_id is blank.`);
    else if (seen.has(id)) errors.push(`${label}: invite_id ${id} is used more than once.`);
    seen.add(id);

    const cid = text(r.creator_id);
    const creator = creators.get(cid);
    if (!cid) errors.push(`${label}: creator_id is blank.`);
    else if (!creator) errors.push(`${label}: creator ${cid} is not on the Creators sheet.`);

    if (!text(r.campaign)) errors.push(`${label}: campaign is blank.`);
    if (!text(r.deliverables)) errors.push(`${label}: deliverables is blank.`);

    const mgr = text(r.manager_email);
    if (!mgr) errors.push(`${label}: manager_email is blank.`);
    else if (!EMAIL.test(mgr)) errors.push(`${label}: manager_email "${mgr}" is not a valid email address.`);

    const dl = parseDate(r.post_deadline);
    if (text(r.post_deadline) === "") errors.push(`${label}: post_deadline is blank.`);
    else if (!dl) errors.push(`${label}: post_deadline is not a valid date.`);
    else if (dl < today) errors.push(`${label}: post_deadline ${dl} has already passed.`);

    const campaign = text(r.campaign), deliverables = text(r.deliverables);
    const key = [cid, campaign, deliverables].map((s) => s.toLowerCase().replace(/\s+/g, " ")).join("|");
    const copyOf = firstByKey.get(key) ?? null;
    if (!copyOf && id) firstByKey.set(key, id);
    invites.push({
      inviteId: id, creatorId: cid, campaign, product: text(r.product) || campaign, deliverables,
      postDeadline: dl ?? "", managerEmail: mgr, position: invites.length + 1, copyOf,
    });
  });

  if (errors.length) return { ok: false, errors, managerEmails };
  const used = new Set(invites.map((i) => i.creatorId));
  return { ok: true, creators: [...creators.values()].filter((c) => used.has(c.creatorId)), invites, managerEmails };
}
