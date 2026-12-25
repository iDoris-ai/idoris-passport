// The counting rules of src/rate-limit.ts, on an in-memory SQLite database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { URL } from "node:url";
import { codeSendBlocked, consume } from "../src/rate-limit.ts";

function fixture(t: TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0000_better_auth.sql", import.meta.url), "utf8"));
  t.after(() => sqlite.close());
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: (string | number)[]) => {
        const named = Object.fromEntries(args.map((value, i) => [String(i + 1), value]));
        return {
          first: async () => sqlite.prepare(sql).get(named) ?? null,
          run: async () => sqlite.prepare(sql).run(named),
        };
      },
    }),
  } as unknown as D1Database;
  return { sqlite, db, pass: (seconds: number) => t.mock.timers.tick(seconds * 1000) };
}

test("a window ends on time even when requests never stop", async (t) => {
  const { db, pass } = fixture(t);
  const rule = { window: 60, max: 3 };
  // One request every 25 seconds never exceeds 3 a minute. Better Auth's own
  // counter would keep adding these up and block the 4th.
  for (let i = 0; i < 12; i++) {
    assert.equal((await consume(db, "steady", rule)).allowed, true, `request ${i + 1}`);
    pass(25);
  }
});

test("over the limit is refused with the time left, and allowed in the next window", async (t) => {
  const { db, pass } = fixture(t);
  const rule = { window: 60, max: 2 };
  await consume(db, "k", rule);
  pass(10);
  assert.equal((await consume(db, "k", rule)).allowed, true);
  assert.deepEqual(await consume(db, "k", rule), { allowed: false, retryAfter: 50 });
  assert.equal((await consume(db, "other", rule)).allowed, true, "keys are counted separately");
  pass(49);
  assert.equal((await consume(db, "k", rule)).allowed, false, "refused requests do not extend or shorten the window");
  pass(1);
  assert.equal((await consume(db, "k", rule)).allowed, true);
});

test("one address gets at most 3 codes a minute and 10 an hour, from any IP address", async (t) => {
  const { sqlite, db, pass } = fixture(t);
  let ip = 0;
  const send = (email = "teacher@example.com") => codeSendBlocked(db, email, `203.0.113.${ip++}`);
  for (let i = 0; i < 3; i++) assert.equal(await send(), null);
  assert.equal(await send(), 60);
  assert.equal(await send("other@example.com"), null, "other addresses are not affected");
  let sent = 3;
  for (let minute = 0; minute < 10; minute++) {
    pass(60);
    for (let i = 0; i < 3; i++) if (await send() === null) sent++;
  }
  assert.equal(sent, 10);
  pass(50 * 60);
  assert.equal(await send(), null, "allowed again after the hour");
  const keys = sqlite.prepare(`select "key" from "rateLimit"`).all().map((row) => String(row.key));
  assert.ok(keys.every((key) => !key.includes("@")), "addresses are stored hashed");
});

test("one IP address can request at most 1000 codes an hour", async (t) => {
  const { db, pass } = fixture(t);
  for (let i = 0; i < 1000; i++) assert.equal(await codeSendBlocked(db, `u${i}@example.com`, "203.0.113.9"), null);
  assert.equal(await codeSendBlocked(db, "next@example.com", "203.0.113.9"), 3600);
  pass(3600);
  assert.equal(await codeSendBlocked(db, "next@example.com", "203.0.113.9"), null);
});

test("changing address inside one IPv6 /64 does not avoid the hourly limit", async (t) => {
  const { db } = fixture(t);
  for (let i = 0; i < 1000; i++) assert.equal(await codeSendBlocked(db, `u${i}@example.com`, `2001:db8:1:2::${(i + 1).toString(16)}`), null);
  assert.equal(await codeSendBlocked(db, "next@example.com", "2001:db8:1:2:ffff::1"), 3600);
  assert.equal(await codeSendBlocked(db, "next@example.com", "2001:db8:1:3::1"), null, "another /64 is counted separately");
});

test("rows older than the longest window are dropped", async (t) => {
  const { sqlite, db, pass } = fixture(t);
  await consume(db, "old", { window: 60, max: 3 });
  pass(3601);
  await consume(db, "new", { window: 60, max: 3 });
  assert.deepEqual(sqlite.prepare(`select "key" from "rateLimit"`).all().map((row) => row.key), ["new"]);
});
