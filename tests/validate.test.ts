import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDate, validateUpload } from "@/lib/validate";

const NOW = new Date("2026-11-29T10:00:00+05:30");
const load = (n: string) => new Uint8Array(readFileSync(`samples/${n}.xlsx`));
const errs = (n: string, cd?: string) => {
  const r = validateUpload(load(n), cd, NOW);
  if (r.ok) throw new Error(`${n} unexpectedly valid`);
  return r.errors.join("\n");
};

describe("valid sample", () => {
  const r = validateUpload(load("valid"), undefined, NOW);
  it("passes with 14 invites in file order", () => {
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.invites.map((i) => i.inviteId).slice(0, 3)).toEqual(["INV-001", "INV-002", "INV-003"]);
      expect(r.invites).toHaveLength(14);
    }
  });
  it("marks only the true duplicate as a copy", () => {
    if (!r.ok) throw new Error();
    expect(r.invites.find((i) => i.inviteId === "INV-012")?.copyOf).toBe("INV-001");
    expect(r.invites.find((i) => i.inviteId === "INV-013")?.copyOf).toBeNull();
  });
  it("accepts a future campaign date", () => {
    expect(validateUpload(load("valid"), "2027-01-10", NOW).ok).toBe(true);
  });
});

describe("every error case", () => {
  it("no file", () => expect(validateUpload(null, undefined, NOW).ok).toBe(false));
  it("not an xlsx", () => expect(errs("err_not_excel")).toContain("not a readable .xlsx"));
  it("missing sheet", () => expect(errs("err_missing_creators_sheet")).toContain('"Creators" sheet is missing'));
  it("missing column", () => expect(errs("err_missing_column")).toContain("email"));
  it("unknown creator", () => expect(errs("err_unknown_creator")).toContain("Invitations row 4 (INV-003): creator C999 is not on the Creators sheet."));
  it("blank creator email", () => expect(errs("err_blank_creator_email")).toContain("Creators row 2 (C001): email is blank."));
  it("blank manager email", () => expect(errs("err_blank_manager_email")).toContain("manager_email is blank"));
  it("duplicate invite id", () => expect(errs("err_duplicate_invite_id")).toContain("used more than once"));
  it("negative fee", () => expect(errs("err_negative_fee")).toContain("standard_fee"));
  it("blank fee", () => expect(errs("err_blank_fee")).toContain("max_fee"));
  it("max below standard", () => expect(errs("err_max_below_standard")).toContain("lower than standard_fee"));
  it("past deadline", () => expect(errs("err_past_deadline")).toContain("already passed"));
  it("bad deadline", () => expect(errs("err_bad_deadline")).toContain("not a valid date"));
  it("no invitation rows", () => expect(errs("err_no_invitations")).toContain("no rows"));
  it("blank name", () => expect(errs("err_blank_name")).toContain("Creators row 3 (C002): name is blank."));
  it("blank niche", () => expect(errs("err_blank_niche")).toContain("Creators row 4 (C003): niche is blank."));
  it("invalid creator email", () => expect(errs("err_invalid_email")).toContain('Creators row 5 (C004): email "kabir.singh at example" is not a valid email address.'));
  it("duplicate creator_id", () => expect(errs("err_duplicate_creator_id")).toContain("creator_id C001 appears more than once"));
  it("blank campaign", () => expect(errs("err_blank_campaign")).toContain("Invitations row 5 (INV-004): campaign is blank."));
  it("blank deliverables", () => expect(errs("err_blank_deliverables")).toContain("Invitations row 6 (INV-005): deliverables is blank."));
  it("invalid manager email", () => expect(errs("err_invalid_manager_email")).toContain('manager_email "manager@" is not a valid email address.'));
  it("past campaign date uses the exact message", () => {
    expect(errs("valid", "2026-11-01")).toContain(
      "This campaign date has already passed.\nYou entered 2026-11-01, which is in the past, so this looks like a campaign that has already happened. We haven't contacted any creators. Please check the date and enter the correct campaign date to continue.",
    );
  });
  it("reports every problem at once and keeps manager emails", () => {
    const r = validateUpload(load("err_multiple"), undefined, NOW);
    if (r.ok) throw new Error();
    expect(r.errors.length).toBeGreaterThanOrEqual(3);
    expect(r.managerEmails).toEqual(["manager@example.com"]);
  });
});

describe("dates", () => {
  it("handles Excel serials and text", () => {
    expect(parseDate(46387)).toBe("2026-12-31");
    expect(parseDate("2026-12-15")).toBe("2026-12-15");
    expect(parseDate("15/12/2026")).toBe("2026-12-15");
    expect(parseDate("2026-02-31")).toBeNull();
  });
});
