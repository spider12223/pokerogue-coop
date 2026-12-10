/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { BUG_LOG_MAX, BUG_REPORT_HOURS } from "../../src/coop/bugs/bug-limits.ts";
import { BUG_RATES, BugBoard, cleanText, handleBugRequest, LOG_MS, type SqlValue } from "../src/bug-board.ts";

/** The bug board (D56): what players may post and read, and what only the developer may */

const KEY = "a-developer-key-of-32-characters";
const ORIGIN = "https://spider12223.github.io";
const NOW = Date.UTC(2026, 11, 10);
const LOG = JSON.stringify({ v: 1, entries: [{ n: 1, msg: "the game did something" }] });
const REPORT = {
  name: "Ash",
  title: "Black screen after a catch",
  body: "I threw a ball and the screen went black.",
  log: LOG,
};

/** A board in an SQLite of its own, as the Durable Object's */
function newBoard(): BugBoard {
  const db = new DatabaseSync(":memory:");
  return new BugBoard((query, ...params) => db.prepare(query).all(...params) as Record<string, SqlValue>[]);
}

interface Call {
  body?: unknown;
  key?: string;
  originOk?: boolean;
  ip?: string;
  now?: number;
}

async function call(board: BugBoard, method: string, path: string, options: Call = {}) {
  const headers = new Headers({ origin: ORIGIN });
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (options.key !== undefined) {
    headers.set("authorization", `Bearer ${options.key}`);
  }
  const request = new Request(`https://relay.example/coop/bugs${path}`, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const response = await handleBugRequest(request, board, {
    ip: options.ip ?? "203.0.113.7",
    origin: ORIGIN,
    originOk: options.originOk ?? true,
    key: KEY,
    now: options.now ?? NOW,
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: text === "" ? null : JSON.parse(text) };
}

describe("The bug board (D56)", () => {
  it("shows a report and its replies to everyone, and its log only to the developer", async () => {
    const board = newBoard();
    const made = await call(board, "POST", "", { body: REPORT });
    expect(made.status).toBe(201);
    const { id } = made.json;
    expect((await call(board, "POST", `/${id}/replies`, { body: { name: "Misty", body: "Same here!" } })).status).toBe(
      201,
    );

    const list = await call(board, "GET", "");
    expect(list.json.reports).toEqual([
      expect.objectContaining({ id, name: "Ash", title: REPORT.title, replies: 1, hasLog: true, dev: false }),
    ]);
    const thread = await call(board, "GET", `/${id}`);
    expect(thread.json.report.body).toBe(REPORT.body);
    expect(thread.json.replies.map((reply: { name: string }) => reply.name)).toEqual(["Misty"]);
    // nothing public carries the log
    expect(JSON.stringify(list.json) + JSON.stringify(thread.json)).not.toContain("the game did something");
    expect(list.headers.get("access-control-allow-origin")).toBe(ORIGIN);

    expect((await call(board, "GET", `/${id}/log`)).status).toBe(401);
    expect((await call(board, "GET", `/${id}/log`, { key: "x".repeat(KEY.length) })).status).toBe(401);
    const log = await call(board, "GET", `/${id}/log`, { key: KEY });
    expect(log.status).toBe(200);
    expect(log.json.entries[0].msg).toBe("the game did something");
  });

  it("keeps text plain: no hidden or reversing characters, no swear words, links or contacts", async () => {
    expect(cleanText("Hi‮evil​ there\u0000!", 80, false)).toBe("Hievil there !");
    expect(cleanText("line one\r\n\n\n\nline two  \t x", 80, true)).toBe("line one\n\nline two x");
    expect(cleanText("x".repeat(100), 20, false)).toBe("x".repeat(20));

    const board = newBoard();
    const { json } = await call(board, "POST", "", {
      body: { ...REPORT, body: "This shit broke, see https://evil.example/x or mail me at kid@example.com" },
    });
    const { report } = (await call(board, "GET", `/${json.id}`)).json;
    expect(report.body).not.toMatch(/shit|evil\.example|kid@example/);
    expect(report.body).toContain("[link]");
  });

  it("keeps the developer's names for the developer, whose posts carry the badge", async () => {
    const board = newBoard();
    for (const name of ["Sam", "s.a.m", "Admin", "Developer Tom", "spider12223"]) {
      const refused = await call(board, "POST", "", { body: { ...REPORT, name } });
      expect(refused.status, name).toBe(400);
    }
    const { json } = await call(board, "POST", "", { body: REPORT });
    expect(
      (await call(board, "POST", `/${json.id}/replies`, { body: { name: "Sam", body: "Fixed, thanks!" }, key: KEY }))
        .status,
    ).toBe(201);
    const { replies } = (await call(board, "GET", `/${json.id}`)).json;
    expect(replies).toEqual([expect.objectContaining({ name: "Sam", dev: true })]);
  });

  it("takes one report per address every 6 hours, and limits every address together", async () => {
    const board = newBoard();
    const hours = BUG_REPORT_HOURS * 60 * 60_000;
    const first = await call(board, "POST", "", { body: REPORT });
    expect(first.status).toBe(201);
    const again = await call(board, "POST", "", { body: REPORT, now: NOW + hours - 1 });
    expect(again.status).toBe(429);
    expect(again.json.error).toContain("one report every 6 hours");
    // a reply under one's own report still goes; another address may post; the first may again after 6 hours
    expect(
      (await call(board, "POST", `/${first.json.id}/replies`, { body: { name: "Ash", body: "More details" } })).status,
    ).toBe(201);
    expect((await call(board, "POST", "", { body: REPORT, ip: "198.51.100.1" })).status).toBe(201);
    expect((await call(board, "POST", "", { body: REPORT, now: NOW + hours })).status).toBe(201);

    // a flood from many addresses stops at the board's own limit
    const flood = newBoard();
    const [{ max: all }] = BUG_RATES.all;
    for (let i = 0; i < all; i++) {
      await call(flood, "POST", "", { body: REPORT, ip: `192.0.2.${i}` });
    }
    expect((await call(flood, "POST", "", { body: REPORT, ip: "192.0.2.250" })).status).toBe(429);

    // so does guessing the key
    const guessed = newBoard();
    const [{ max: tries }] = BUG_RATES.key;
    for (let i = 0; i < tries; i++) {
      expect((await call(guessed, "GET", "/admin", { key: `${"y".repeat(31)}${i}` })).status).toBe(401);
    }
    expect((await call(guessed, "GET", "/admin", { key: KEY })).status).toBe(429);
  });

  it("refuses posts from other sites, unreadable posts and logs that are too big", async () => {
    const board = newBoard();
    expect((await call(board, "POST", "", { body: REPORT, originOk: false })).status).toBe(403);
    expect((await call(board, "OPTIONS", "", { originOk: false })).status).toBe(403);
    expect((await call(board, "OPTIONS", "")).status).toBe(204);
    expect((await call(board, "POST", "", { body: [REPORT] })).status).toBe(400);
    expect((await call(board, "POST", "", { body: { ...REPORT, body: "short" } })).status).toBe(400);
    expect((await call(board, "POST", "", { body: { ...REPORT, log: "not json" } })).status).toBe(400);
    const big = JSON.stringify({ entries: ["x".repeat(BUG_LOG_MAX)] });
    expect((await call(board, "POST", "", { body: { ...REPORT, log: big } })).status).toBe(400);
    expect((await call(board, "GET", "")).json.reports).toEqual([]);
  });

  it("lets only the developer delete, and drops old logs", async () => {
    const board = newBoard();
    const old = (await call(board, "POST", "", { body: REPORT, now: NOW - LOG_MS - 1 })).json.id;
    const { id } = (await call(board, "POST", "", { body: REPORT, ip: "198.51.100.2" })).json;
    // the old report's log went when the new one came; the report itself stays
    expect((await call(board, "GET", `/${old}/log`, { key: KEY })).status).toBe(404);
    expect((await call(board, "GET", `/${old}`)).json.report.hasLog).toBe(false);

    const reply = (await call(board, "POST", `/${id}/replies`, { body: { name: "Brock", body: "Me too" } })).json.id;
    expect((await call(board, "DELETE", `/${id}/replies/${reply}`)).status).toBe(401);
    expect((await call(board, "DELETE", `/${id}/replies/${reply}`, { key: KEY })).status).toBe(204);
    expect((await call(board, "GET", `/${id}`)).json.report.replies).toBe(0);
    expect((await call(board, "DELETE", `/${id}`, { key: KEY })).status).toBe(204);
    expect((await call(board, "GET", `/${id}`)).status).toBe(404);
  });

  it("bans whoever wrote a post: everything they posted goes, and they post nothing more", async () => {
    const board = newBoard();
    const griefer = "198.51.100.66";
    const theirs = (await call(board, "POST", "", { body: REPORT, ip: griefer })).json.id;
    const mine = (await call(board, "POST", "", { body: REPORT })).json.id;
    await call(board, "POST", `/${mine}/replies`, { body: { name: "Troll", body: "spam spam" }, ip: griefer });
    const reply = (
      await call(board, "POST", `/${mine}/replies`, { body: { name: "Troll", body: "more spam" }, ip: griefer })
    ).json.id;
    // a reply of someone else under the griefer's report goes with that report
    await call(board, "POST", `/${theirs}/replies`, { body: { name: "Kind", body: "Me too" } });

    expect((await call(board, "POST", `/${mine}/replies/${reply}/ban`)).status).toBe(401);
    expect((await call(board, "POST", `/${mine}/replies/${reply}/ban`, { key: KEY })).json).toEqual({ removed: 4 });
    expect((await call(board, "GET", "")).json.reports.map((report: { id: number }) => report.id)).toEqual([mine]);
    expect((await call(board, "GET", `/${mine}`)).json.report.replies).toBe(0);
    // nothing more from that address, the others go on
    const later = NOW + 7 * 60 * 60_000;
    expect((await call(board, "POST", "", { body: REPORT, ip: griefer, now: later })).status).toBe(403);
    expect(
      (await call(board, "POST", `/${mine}/replies`, { body: { name: "x", body: "again" }, ip: griefer })).status,
    ).toBe(403);
    expect(
      (await call(board, "POST", `/${mine}/replies`, { body: { name: "Brock", body: "Still here" } })).status,
    ).toBe(201);
    // a report's own author can be banned too
    const other = (await call(board, "POST", "", { body: REPORT, ip: "198.51.100.67" })).json.id;
    expect((await call(board, "POST", `/${other}/ban`, { key: KEY })).json).toEqual({ removed: 1 });
  });
});
