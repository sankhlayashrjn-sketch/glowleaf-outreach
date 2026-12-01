// Runs before every test file. Live tests must NEVER use the production database: the live app processes every
// active campaign in it (and sends real Gmail), so a test campaign there gets real emails.
// Live tests use TEST_DATABASE_URL (a separate Neon branch); without it, they are skipped.
const live = process.env.DATABASE_URL;
const test = process.env.TEST_DATABASE_URL;

if (test) {
  if (live && new URL(test).hostname === new URL(live).hostname)
    throw new Error("TEST_DATABASE_URL points at the production database. Refusing to run tests.");
  process.env.DATABASE_URL = test;
} else {
  delete process.env.DATABASE_URL; // live tests skip themselves
}
