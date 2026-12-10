/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { BUG_LOG_MAX, BUG_REPORT_HOURS } from "../../src/coop/bugs/bug-limits.ts";
import { BUG_RATES, BugBoard, cleanText, handleBugRequest, LOG_MS, type SqlValue } from "../src/bug-board.ts";

/** The bug board (D56): what anyone may post and read over the web, and that nothing more is there */

const ORIGIN = "https://spider12223.github.io";
const NOW = Date.UTC(2026, 11, 10);
const HOUR = 60 * 60_000;
const LOG = JSON.stringify({ v: 1, entries: [{ n: 1, msg: "the game did something" }] });
const REPORT = {
  name: "Ash",
  title: "Black screen after a catch",
  body: "I threw a ball and the screen went black.",
  log: LOG,
};
const SCHEMA = readFileSync(new URL("../migrations/0001_bug_board.sql", import.meta.url), "utf8");

/** A board over its own database, as D1's, with the migration applied; `db` is the owner's own view of it */
function newBoard(): { board: BugBoard; db: DatabaseSync } {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  return {
    board: new BugBoard(async (query, ...params) => db.prepare(query).all(...params) as Record<string, SqlValue>[]),
    db,
  };
}

interface Call {
  body?: unknown;
  originOk?: boolean;
  ip?: string;
  now?: number;
  headers?: Record<string, string>;
}

async function call(board: BugBoard, method: string, path: string, options: Call = {}) {
  const headers = new Headers({ origin: ORIGIN, ...options.headers });
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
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
    now: options.now ?? NOW,
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: text === "" ? null : JSON.parse(text) };
}

describe("The bug board (D56)", () => {
  it("shows reports and replies to everyone, and keeps the log only in the database", async () => {
    const { board, db } = newBoard();
    const made = await call(board, "POST", "", { body: REPORT });
    expect(made.status).toBe(201);
    const { id } = made.json;
    expect((await call(board, "POST", `/${id}/replies`, { body: { name: "Misty", body: "Same here!" } })).status).toBe(
      201,
    );

    const list = await call(board, "GET", "");
    expect(list.json.reports).toEqual([
      expect.objectContaining({ id, name: "Ash", title: REPORT.title, replies: 1, dev: false }),
    ]);
    const thread = await call(board, "GET", `/${id}`);
    expect(thread.json.report.body).toBe(REPORT.body);
    expect(thread.json.replies.map((reply: { name: string }) => reply.name)).toEqual(["Misty"]);
    expect(list.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    // nothing public carries the log or an address; the owner's database has the log
    const shown = JSON.stringify(list.json) + JSON.stringify(thread.json);
    expect(shown).not.toContain("the game did something");
    expect(shown).not.toMatch(/who|"log"|203\.0\.113/);
    expect(db.prepare("SELECT log FROM reports WHERE id = ?").get(id)).toEqual({ log: LOG });
  });

  it("has no way in over the web to a log, a delete or a ban, whatever the request carries", async () => {
    const { board } = newBoard();
    const { id } = (await call(board, "POST", "", { body: REPORT })).json;
    const key = { authorization: "Bearer anything-at-all-of-thirty-two-chars" };
    for (const [method, path] of [
      ["GET", `/${id}/log`],
      ["GET", "/admin"],
      ["POST", `/${id}/ban`],
      ["POST", `/${id}/replies/1/ban`],
    ] as const) {
      expect((await call(board, method, path, { headers: key, body: method === "POST" ? {} : undefined })).status).toBe(
        404,
      );
    }
    expect((await call(board, "DELETE", `/${id}`, { headers: key })).status).toBe(405);
    expect((await call(board, "GET", `/${id}`)).status).toBe(200);
  });

  it("keeps text plain: no hidden or reversing characters, no swear words, links or contacts", async () => {
    expect(cleanText("Hi‮evil​ there\u0000!", 80, false)).toBe("Hievil there !");
    expect(cleanText("line one\r\n\n\n\nline two  \t x", 80, true)).toBe("line one\n\nline two x");
    expect(cleanText("x".repeat(100), 20, false)).toBe("x".repeat(20));

    const { board } = newBoard();
    const { json } = await call(board, "POST", "", {
      body: { ...REPORT, body: "This shit broke, see https://evil.example/x or mail me at kid@example.com" },
    });
    const { report } = (await call(board, "GET", `/${json.id}`)).json;
    expect(report.body).not.toMatch(/shit|evil\.example|kid@example/);
    expect(report.body).toContain("[link]");
  });

  it("keeps the owner's names for the owner, whose posts (made in the database) carry the badge", async () => {
    const { board, db } = newBoard();
    for (const name of ["Sam", "s.a.m", "Admin", "Developer Tom", "spider12223"]) {
      expect((await call(board, "POST", "", { body: { ...REPORT, name } })).status, name).toBe(400);
    }
    const { id } = (await call(board, "POST", "", { body: REPORT })).json;
    db.prepare(
      "INSERT INTO replies (report, at, name, body, dev, who) VALUES (?, ?, 'Sam', 'Fixed, thanks!', 1, 'dev')",
    ).run(id, NOW);
    const { replies } = (await call(board, "GET", `/${id}`)).json;
    expect(replies).toEqual([expect.objectContaining({ name: "Sam", dev: true })]);
  });

  it("takes one report per address every 6 hours, and limits every address together", async () => {
    const { board } = newBoard();
    const hours = BUG_REPORT_HOURS * HOUR;
    const first = await call(board, "POST", "", { body: REPORT });
    expect(first.status).toBe(201);
    const again = await call(board, "POST", "", { body: REPORT, now: NOW + hours - 1 });
    expect(again.status).toBe(429);
    expect(again.json.error).toContain("one report every 6 hours");
    // a reply under one's own report still goes; another address may post; the first may again after 6 hours
    const more = await call(board, "POST", `/${first.json.id}/replies`, {
      body: { name: "Ash", body: "More details" },
    });
    expect(more.status).toBe(201);
    expect((await call(board, "POST", "", { body: REPORT, ip: "198.51.100.1" })).status).toBe(201);
    expect((await call(board, "POST", "", { body: REPORT, now: NOW + hours })).status).toBe(201);

    // a flood from many addresses stops at the board's own limit
    const flood = newBoard().board;
    const [{ max: all }] = BUG_RATES.all;
    for (let i = 0; i < all; i++) {
      await call(flood, "POST", "", { body: REPORT, ip: `192.0.2.${i}` });
    }
    expect((await call(flood, "POST", "", { body: REPORT, ip: "192.0.2.250" })).status).toBe(429);
  });

  it("refuses a banned address, posts from other sites, unreadable posts and logs that are too big", async () => {
    const { board, db } = newBoard();
    const griefer = "198.51.100.66";
    const { id } = (await call(board, "POST", "", { body: REPORT, ip: griefer })).json;
    // the owner bans whoever wrote it, in the database
    db.prepare("INSERT INTO bans (who, at) SELECT who, ? FROM reports WHERE id = ?").run(NOW, id);
    expect((await call(board, "POST", "", { body: REPORT, ip: griefer, now: NOW + 7 * HOUR })).status).toBe(403);
    const reply = { body: { name: "x", body: "again" }, ip: griefer };
    expect((await call(board, "POST", `/${id}/replies`, reply)).status).toBe(403);
    expect((await call(board, "POST", `/${id}/replies`, { body: { name: "Brock", body: "Still here" } })).status).toBe(
      201,
    );

    const other = "198.51.100.2";
    expect((await call(board, "POST", "", { body: REPORT, originOk: false })).status).toBe(403);
    expect((await call(board, "OPTIONS", "", { originOk: false })).status).toBe(403);
    expect((await call(board, "OPTIONS", "")).status).toBe(204);
    expect((await call(board, "POST", "", { body: [REPORT], ip: other })).status).toBe(400);
    expect((await call(board, "POST", "", { body: { ...REPORT, body: "short" }, ip: other })).status).toBe(400);
    expect((await call(board, "POST", "", { body: { ...REPORT, log: "not json" }, ip: other })).status).toBe(400);
    const big = JSON.stringify({ entries: ["x".repeat(BUG_LOG_MAX)] });
    expect((await call(board, "POST", "", { body: { ...REPORT, log: big }, ip: other })).status).toBe(400);
  });

  it("drops old logs, keeping the reports", async () => {
    const { board, db } = newBoard();
    const old = (await call(board, "POST", "", { body: REPORT, now: NOW - LOG_MS - 1 })).json.id;
    await call(board, "POST", "", { body: REPORT, ip: "198.51.100.2" });
    expect(db.prepare("SELECT log FROM reports WHERE id = ?").get(old)).toEqual({ log: null });
    expect((await call(board, "GET", `/${old}`)).status).toBe(200);
  });
});
