// Builds samples/*.xlsx. Run: node scripts/make-samples.mjs
import * as XLSX from "xlsx";
import fs from "node:fs";

const CH = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const IH = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];
const M = "manager@example.com";
const D = "2027-06-30";
const creators = [
  ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000],
  ["C002", "Aman Verma", "aman.verma@example.com", "Beauty", 8000, 11000],
  ["C003", "Sana Sheikh", "sana.sheikh@example.com", "Lifestyle", 12000, 15000],
  ["C004", "Kabir Singh", "kabir.singh@example.com", "Wellness", 9000, 12000],
  ["C005", "Meera Nair", "meera.nair@example.com", "Skincare", 7000, 9000],
  ["C006", "Dev Patel", "dev.patel@example.com", "Fitness", 6000, 8000],
  ["C007", "Isha Rao", "isha.rao@example.com", "Beauty", 11000, 14000],
  ["C008", "Tara Joshi", "tara.joshi@example.com", "Lifestyle", 10000, 13000],
  ["C009", "Nikhil Das", "nikhil.das@example.com", "Skincare", 9500, 12500],
  ["C010", "Pooja Iyer", "pooja.iyer@example.com", "Wellness", 8500, 11000],
  ["C011", "Rohan Mehta", "rohan.mehta@example.com", "Beauty", 7500, 10000],
  ["C012", "Zoya Khan", "zoya.khan@example.com", "Skincare", 13000, 16000],
];
const inv = (n, c, camp, del) => [`INV-${String(n).padStart(3, "0")}`, c, camp, del, D, M];
const invites = [
  inv(1, "C001", "Glow Serum Launch", "1 Reel and 2 Stories"),
  inv(2, "C002", "Glow Serum Launch", "1 Reel and 2 Stories"),
  inv(3, "C003", "Glow Serum Launch", "1 Reel"),
  inv(4, "C004", "Glow Serum Launch", "2 Stories"),
  inv(5, "C005", "Glow Serum Launch", "1 Reel and 2 Stories"),
  inv(6, "C006", "Glow Serum Launch", "1 Reel"),
  inv(7, "C007", "Glow Serum Launch", "1 Reel and 2 Stories"),
  inv(8, "C008", "Glow Serum Launch", "1 Reel"),
  inv(9, "C009", "Glow Serum Launch", "1 Reel and 2 Stories"),
  inv(10, "C010", "Glow Serum Launch", "2 Stories"),
  inv(11, "C011", "Glow Serum Launch", "1 Reel"),
  inv(12, "C001", "Glow Serum Launch", "1 Reel and 2 Stories"), // true duplicate of INV-001
  inv(13, "C002", "Sunscreen Drop", "1 Reel"),                  // same creator, different campaign
  inv(14, "C012", "Glow Serum Launch", "1 Reel and 2 Stories"),
];

function write(name, { c = creators, i = invites, noCreators = false, ch = CH, ih = IH } = {}) {
  const wb = XLSX.utils.book_new();
  if (!noCreators) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ch, ...c]), "Creators");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ih, ...i]), "Invitations");
  XLSX.writeFile(wb, `samples/${name}.xlsx`);
}
const withInv = (idx, col, val) => invites.map((r, k) => { if (k !== idx) return r; const c = [...r]; c[col] = val; return c; });
const withCre = (idx, col, val) => creators.map((r, k) => { if (k !== idx) return r; const c = [...r]; c[col] = val; return c; });

fs.mkdirSync("samples", { recursive: true });
write("valid");
write("err_missing_creators_sheet", { noCreators: true });
write("err_missing_column", { ch: CH.filter((h) => h !== "email"), c: creators.map((r) => r.filter((_, k) => k !== 2)) });
write("err_unknown_creator", { i: withInv(2, 1, "C999") });
write("err_blank_creator_email", { c: withCre(0, 2, "") });
write("err_blank_manager_email", { i: withInv(1, 5, "") });
write("err_duplicate_invite_id", { i: withInv(1, 0, "INV-001") });
write("err_negative_fee", { c: withCre(0, 4, -5) });
write("err_blank_fee", { c: withCre(1, 5, "") });
write("err_max_below_standard", { c: withCre(0, 5, 9000) });
write("err_past_deadline", { i: withInv(0, 4, "2020-01-01") });
write("err_bad_deadline", { i: withInv(0, 4, "next friday") });
write("err_no_invitations", { i: [] });
// several problems at once: all must be reported
write("err_multiple", { c: withCre(0, 4, -5), i: withInv(2, 1, "C999").map((r, k) => (k === 1 ? [...r.slice(0, 5), ""] : r)) });
fs.writeFileSync("samples/err_not_excel.xlsx", "this is not an excel file");
// Every template field must be filled, emails must be valid, creator IDs unique (manager's rule, 2026-12-01)
write("err_blank_name", { c: withCre(1, 1, "") });
write("err_blank_niche", { c: withCre(2, 3, "") });
write("err_invalid_email", { c: withCre(3, 2, "kabir.singh at example") });
write("err_duplicate_creator_id", { c: [...creators, ["C001", "Riya Again", "riya2@example.com", "Skincare", 10000, 14000]] });
write("err_blank_campaign", { i: withInv(3, 2, "") });
write("err_blank_deliverables", { i: withInv(4, 3, "") });
write("err_invalid_manager_email", { i: withInv(5, 5, "manager@") });
