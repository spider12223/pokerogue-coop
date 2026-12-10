/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
  BUG_BODY_MAX,
  BUG_LOG_MAX,
  BUG_NAME_MAX,
  BUG_PAGE,
  BUG_REPLY_MAX,
  BUG_REPORT_HOURS,
  BUG_TITLE_MAX,
} from "../../src/coop/bugs/bug-limits.ts";
import { filterChat } from "../../src/coop/ui/chat-text.ts";

/**
 * The bug board (DECISIONS D56): players' bug reports and the replies under them, kept in one Durable Object's SQLite.
 * Everything players write is public and goes through the chat's filter (no swear words, no links, emails or phone
 * numbers); a report's game log is never public, only the developer reads it, with the key that is a Worker secret. An
 * address is kept only as a salted hash: for the rate limits (forgotten after a day), with each post (so the developer can
 * ban whoever wrote it, and everything they wrote goes), and in the bans.
 * @module
 */

export type SqlValue = string | number | null;
/** Run one statement; its rows (none for a write without `RETURNING`) */
export type Sql = (query: string, ...params: SqlValue[]) => Record<string, SqlValue>[];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How often one address may post (`all`: every address together, against a flood from many); `key`: wrong keys */
export const BUG_RATES = {
  report: [{ max: 1, ms: BUG_REPORT_HOURS * 60 * MINUTE }],
  reply: [
    { max: 12, ms: 10 * MINUTE },
    { max: 60, ms: DAY },
  ],
  all: [{ max: 60, ms: 10 * MINUTE }],
  key: [{ max: 10, ms: 10 * MINUTE }],
} as const;
type RateKind = keyof typeof BUG_RATES;
/** A log is kept this long, and only the newest this many (the board stays small) */
export const LOG_MS = 60 * DAY;
export const LOGS_KEPT = 500;
/** A request is read up to this many bytes */
const REQUEST_MAX_BYTES = 3 * BUG_LOG_MAX;
/** A developer key shorter than this turns the developer's side off */
const KEY_MIN = 24;
/** Names only the developer may wear (their badge is what tells, but a look-alike name should not even try) */
const RESERVED_PARTS = ["admin", "moderator", "developer", "spider12223", "official"];
const RESERVED_NAMES = ["sam", "dev", "mod", "staff", "owner", "spider", "pokerogue"];

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  `CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, name TEXT NOT NULL,
    title TEXT NOT NULL, body TEXT NOT NULL, dev INTEGER NOT NULL, log TEXT, replies INTEGER NOT NULL DEFAULT 0,
    who TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS replies (id INTEGER PRIMARY KEY AUTOINCREMENT, report INTEGER NOT NULL, at INTEGER NOT NULL,
    name TEXT NOT NULL, body TEXT NOT NULL, dev INTEGER NOT NULL, who TEXT NOT NULL)`,
  "CREATE TABLE IF NOT EXISTS bans (who TEXT PRIMARY KEY, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS replies_of_report ON replies (report)",
  "CREATE TABLE IF NOT EXISTS hits (who TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS hits_of_who ON hits (who, kind, at)",
];

export interface ReportSummary {
  id: number;
  at: number;
  name: string;
  title: string;
  /** The start of the report's text */
  excerpt: string;
  /** Written by the developer */
  dev: boolean;
  replies: number;
  /** A game log came with it (only the developer can read it) */
  hasLog: boolean;
}

export interface Report extends Omit<ReportSummary, "excerpt"> {
  body: string;
}

export interface Reply {
  id: number;
  at: number;
  name: string;
  body: string;
  dev: boolean;
}

/**
 * Text as the board keeps it: no invisible or control characters (they could hide or reverse words), at most two accent
 * marks on a letter, spaces collapsed, at most `max` characters; `lines`: line breaks kept, at most one empty line in a row
 */
export function cleanText(raw: unknown, max: number, lines: boolean): string {
  if (typeof raw !== "string") {
    return "";
  }
  let text = raw
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Cc}\p{Co}\p{Cn}]/gu, c => (lines && c === "\n" ? "\n" : " "))
    .replace(/(\p{M}{2})\p{M}+/gu, "$1");
  text = lines
    ? text
        .split("\n")
        .map(line => line.replace(/\s+/gu, " ").trim())
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
    : text.replace(/\s+/gu, " ");
  const characters = [...text.trim()];
  return (characters.length > max ? characters.slice(0, max).join("") : characters.join("")).trim();
}

/** Whether a name looks like the developer's own */
export function isReservedName(name: string): boolean {
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return RESERVED_NAMES.includes(plain) || RESERVED_PARTS.some(part => plain.includes(part));
}

export class BugBoard {
  /** Mixed into every address before it is hashed, so a hash says nothing outside this board */
  readonly salt: string;
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
    for (const statement of SCHEMA) {
      sql(statement);
    }
    const [row] = sql("SELECT value FROM meta WHERE key = 'salt'");
    if (row === undefined) {
      this.salt = crypto.randomUUID();
      sql("INSERT INTO meta (key, value) VALUES ('salt', ?)", this.salt);
    } else {
      this.salt = String(row["value"]);
    }
  }

  /** The newest reports first, `BUG_PAGE` at a time; `before`: the reports older than that one */
  list(before: number | null): { reports: ReportSummary[]; more: boolean } {
    const rows = this.sql(
      `SELECT id, at, name, title, substr(body, 1, 160) AS excerpt, dev, replies, log IS NOT NULL AS hasLog
       FROM reports WHERE id < ? ORDER BY id DESC LIMIT ?`,
      before ?? Number.MAX_SAFE_INTEGER,
      BUG_PAGE + 1,
    );
    return {
      reports: rows.slice(0, BUG_PAGE).map(row => ({
        id: Number(row["id"]),
        at: Number(row["at"]),
        name: String(row["name"]),
        title: String(row["title"]),
        excerpt: String(row["excerpt"]),
        dev: row["dev"] === 1,
        replies: Number(row["replies"]),
        hasLog: row["hasLog"] === 1,
      })),
      more: rows.length > BUG_PAGE,
    };
  }

  /** A report and its replies, oldest reply first; `null`: no such report */
  thread(id: number): { report: Report; replies: Reply[] } | null {
    const [row] = this.sql(
      "SELECT id, at, name, title, body, dev, replies, log IS NOT NULL AS hasLog FROM reports WHERE id = ?",
      id,
    );
    if (row === undefined) {
      return null;
    }
    return {
      report: {
        id,
        at: Number(row["at"]),
        name: String(row["name"]),
        title: String(row["title"]),
        body: String(row["body"]),
        dev: row["dev"] === 1,
        replies: Number(row["replies"]),
        hasLog: row["hasLog"] === 1,
      },
      replies: this.sql("SELECT id, at, name, body, dev FROM replies WHERE report = ? ORDER BY id", id).map(reply => ({
        id: Number(reply["id"]),
        at: Number(reply["at"]),
        name: String(reply["name"]),
        body: String(reply["body"]),
        dev: reply["dev"] === 1,
      })),
    };
  }

  /** @returns The new report's id */
  addReport(
    post: { name: string; title: string; body: string; log: string | null },
    who: string,
    dev: boolean,
    now: number,
  ): number {
    const [row] = this.sql(
      "INSERT INTO reports (at, name, title, body, dev, log, who) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
      now,
      post.name,
      post.title,
      post.body,
      dev ? 1 : 0,
      post.log,
      who,
    );
    // Old logs go, and all but the newest few hundred
    this.sql(
      `UPDATE reports SET log = NULL WHERE log IS NOT NULL
       AND (at < ? OR id NOT IN (SELECT id FROM reports WHERE log IS NOT NULL ORDER BY id DESC LIMIT ?))`,
      now - LOG_MS,
      LOGS_KEPT,
    );
    return Number(row?.["id"]);
  }

  /** @returns The new reply's id, or `null` if there is no such report */
  addReply(
    report: number,
    post: { name: string; body: string },
    who: string,
    dev: boolean,
    now: number,
  ): number | null {
    const [updated] = this.sql("UPDATE reports SET replies = replies + 1 WHERE id = ? RETURNING id", report);
    if (updated === undefined) {
      return null;
    }
    const [row] = this.sql(
      "INSERT INTO replies (report, at, name, body, dev, who) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
      report,
      now,
      post.name,
      post.body,
      dev ? 1 : 0,
      who,
    );
    return Number(row?.["id"]);
  }

  /** A report's game log; `null`: it has none (or it was dropped); `undefined`: no such report */
  log(id: number): string | null | undefined {
    const [row] = this.sql("SELECT log FROM reports WHERE id = ?", id);
    return row === undefined ? undefined : (row["log"] as string | null);
  }

  /** @returns Whether there was such a report (it and its replies are gone) */
  removeReport(id: number): boolean {
    this.sql("DELETE FROM replies WHERE report = ?", id);
    return this.sql("DELETE FROM reports WHERE id = ? RETURNING id", id).length > 0;
  }

  /** @returns Whether there was such a reply under that report */
  removeReply(report: number, id: number): boolean {
    if (this.sql("DELETE FROM replies WHERE id = ? AND report = ? RETURNING id", id, report).length === 0) {
      return false;
    }
    this.sql("UPDATE reports SET replies = replies - 1 WHERE id = ?", report);
    return true;
  }

  /**
   * Ban whoever wrote a report (`reply` null) or a reply: everything they posted goes, and they post nothing more
   * @returns How many posts went, or `null` if there is no such post
   */
  ban(report: number, reply: number | null, now: number): number | null {
    const [row] =
      reply === null
        ? this.sql("SELECT who FROM reports WHERE id = ?", report)
        : this.sql("SELECT who FROM replies WHERE id = ? AND report = ?", reply, report);
    if (row === undefined) {
      return null;
    }
    const who = String(row["who"]);
    this.sql("INSERT OR IGNORE INTO bans (who, at) VALUES (?, ?)", who, now);
    const theirs = this.sql("SELECT id FROM reports WHERE who = ?", who).map(own => Number(own["id"]));
    let removed = theirs.length;
    for (const id of theirs) {
      removed += this.sql("DELETE FROM replies WHERE report = ? RETURNING id", id).length;
    }
    this.sql("DELETE FROM reports WHERE who = ?", who);
    removed += this.sql("DELETE FROM replies WHERE who = ? RETURNING id", who).length;
    this.sql("UPDATE reports SET replies = (SELECT COUNT(*) FROM replies WHERE replies.report = reports.id)");
    return removed;
  }

  isBanned(who: string): boolean {
    return this.sql("SELECT 1 FROM bans WHERE who = ?", who).length > 0;
  }

  /**
   * Whether `who` is over a limit of `kind`; `count`: if not, this attempt counts towards it. Attempts older than a day are
   * forgotten here.
   */
  overLimit(who: string, kind: RateKind, now: number, count = true): boolean {
    this.sql("DELETE FROM hits WHERE at < ?", now - DAY);
    for (const { max, ms } of BUG_RATES[kind]) {
      const [row] = this.sql(
        "SELECT COUNT(*) AS n FROM hits WHERE who = ? AND kind = ? AND at > ?",
        who,
        kind,
        now - ms,
      );
      if (Number(row?.["n"] ?? 0) >= max) {
        return true;
      }
    }
    if (count) {
      this.sql("INSERT INTO hits (who, kind, at) VALUES (?, ?, ?)", who, kind, now);
    }
    return false;
  }
}

/** What the board needs to know of a request besides the request itself */
export interface BugRequestInfo {
  /** The caller's address (an IPv6 client's /64) */
  ip: string;
  /** The page's origin, as the browser sent it */
  origin: string | null;
  /** Whether that origin may use the board (or there is none: not a browser) */
  originOk: boolean;
  /** The developer's key (the Worker secret `BUGS_KEY`); unset or short: nobody is the developer */
  key: string | undefined;
  now: number;
}

/**
 * The board's HTTP side, under `/coop/bugs`:
 * - `GET /` the list (`?before=id` the next page), `GET /:id` a report with its replies
 * - `POST /` a report `{name, title, body, log?}`, `POST /:id/replies` a reply `{name, body}`
 * - with the developer's key (`Authorization: Bearer <key>`): `GET /admin` (is the key right), `GET /:id/log`,
 *   `DELETE /:id`, `DELETE /:id/replies/:reply`, and `POST /:id/ban`, `POST /:id/replies/:reply/ban` (whoever wrote it
 *   is banned, everything they posted goes); what the developer posts carries their badge
 */
export async function handleBugRequest(request: Request, board: BugBoard, info: BugRequestInfo): Promise<Response> {
  const headers = new Headers({ vary: "Origin", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  if (info.origin && info.originOk) {
    headers.set("access-control-allow-origin", info.origin);
  }
  const answer = (status: number, body?: unknown): Response =>
    body === undefined ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
  const fail = (status: number, error: string): Response => answer(status, { error });

  if (request.method === "OPTIONS") {
    headers.set("access-control-allow-methods", "GET, POST, DELETE");
    headers.set("access-control-allow-headers", "content-type, authorization");
    headers.set("access-control-max-age", "600");
    return answer(info.originOk ? 204 : 403);
  }
  const { now } = info;
  const who = await hashOf(board.salt, info.ip);

  let dev = false;
  const authorization = request.headers.get("authorization");
  if (authorization !== null) {
    if (board.overLimit(who, "key", now, false)) {
      return fail(429, "Too many tries with a wrong key: wait a few minutes.");
    }
    dev = keyMatches(authorization, info.key);
    if (!dev) {
      board.overLimit(who, "key", now);
      return fail(401, "That key is not right.");
    }
  }

  const url = new URL(request.url);
  // `/coop/bugs/12/replies` → ["12", "replies"]
  const parts = url.pathname
    .split("/")
    .filter(part => part !== "")
    .slice(2);
  const [first, second, third] = parts;
  const id = first !== undefined && /^\d{1,10}$/.test(first) ? Number(first) : null;
  const method = request.method;

  if (method === "GET") {
    if (parts.length === 0) {
      const before = url.searchParams.get("before");
      return answer(200, board.list(before !== null && /^\d{1,10}$/.test(before) ? Number(before) : null));
    }
    if (parts.length === 1 && first === "admin") {
      return dev ? answer(200, { dev: true }) : fail(401, "No key.");
    }
    if (id !== null && parts.length === 1) {
      const thread = board.thread(id);
      return thread === null ? fail(404, "There is no such report.") : answer(200, thread);
    }
    if (id !== null && parts.length === 2 && second === "log") {
      if (!dev) {
        return fail(401, "Only the developer can read logs.");
      }
      const log = board.log(id);
      if (log == null) {
        return fail(404, "This report has no log.");
      }
      headers.set("content-type", "application/json; charset=utf-8");
      return new Response(log, { status: 200, headers });
    }
    return fail(404, "Nothing here.");
  }

  if (method === "POST") {
    if (!info.originOk) {
      return fail(403, "This page may not post here.");
    }
    if (id !== null && parts.at(-1) === "ban" && (parts.length === 2 || (parts.length === 4 && second === "replies"))) {
      if (!dev) {
        return fail(401, "Only the developer can ban.");
      }
      const reply = third !== undefined && /^\d{1,10}$/.test(third) ? Number(third) : null;
      const removed = parts.length === 4 && reply === null ? null : board.ban(id, reply, now);
      return removed === null ? fail(404, "There is no such post.") : answer(200, { removed });
    }
    if (!dev && board.isBanned(who)) {
      return fail(403, "You can't post on this board.");
    }
    const input = await readJson(request);
    if (input === null) {
      return fail(400, "That could not be read.");
    }
    if (parts.length === 0) {
      const post = readReport(input, dev);
      if (typeof post === "string") {
        return fail(400, post);
      }
      if (!dev && board.overLimit(who, "report", now)) {
        return fail(
          429,
          `You can send one report every ${BUG_REPORT_HOURS} hours. To add to yours, reply under it, or try again later.`,
        );
      }
      if (!dev && board.overLimit("*", "all", now)) {
        return fail(429, "The board is busy: please try again in a few minutes.");
      }
      return answer(201, { id: board.addReport(post, who, dev, now) });
    }
    if (id !== null && parts.length === 2 && second === "replies") {
      const post = readReply(input, dev);
      if (typeof post === "string") {
        return fail(400, post);
      }
      if (!dev && (board.overLimit(who, "reply", now) || board.overLimit("*", "all", now))) {
        return fail(429, "Too many replies for now: please try again later.");
      }
      const reply = board.addReply(id, post, who, dev, now);
      return reply === null ? fail(404, "There is no such report.") : answer(201, { id: reply });
    }
    return fail(404, "Nothing here.");
  }

  if (method === "DELETE") {
    if (!dev) {
      return fail(401, "Only the developer can delete.");
    }
    if (id !== null && parts.length === 1) {
      return board.removeReport(id) ? answer(204) : fail(404, "There is no such report.");
    }
    if (id !== null && parts.length === 3 && second === "replies" && third !== undefined && /^\d{1,10}$/.test(third)) {
      return board.removeReply(id, Number(third)) ? answer(204) : fail(404, "There is no such reply.");
    }
    return fail(404, "Nothing here.");
  }

  headers.set("allow", "GET, POST, DELETE, OPTIONS");
  return answer(405);
}

/** A name as posted: "Anonymous" when none; an error when it looks like the developer's */
function readName(raw: unknown, dev: boolean): string | { error: string } {
  const name = cleanText(raw, BUG_NAME_MAX, false);
  if (dev) {
    return name === "" ? "Developer" : name;
  }
  if (isReservedName(name)) {
    return { error: "That name is kept for the developer: please pick another." };
  }
  return name === "" ? "Anonymous" : filterChat(name);
}

/** @returns The report to keep, or what is wrong with it */
function readReport(
  input: Record<string, unknown>,
  dev: boolean,
): { name: string; title: string; body: string; log: string | null } | string {
  const name = readName(input["name"], dev);
  if (typeof name !== "string") {
    return name.error;
  }
  const title = cleanText(input["title"], BUG_TITLE_MAX, false);
  if ([...title].length < 3) {
    return "Give the report a short title.";
  }
  const body = cleanText(input["body"], BUG_BODY_MAX, true);
  if ([...body].length < 10) {
    return "Say what happened, in a sentence or two.";
  }
  const log = input["log"] ?? null;
  if (log !== null && (typeof log !== "string" || log.length > BUG_LOG_MAX || !isJsonObject(log))) {
    return "The game log could not be attached: send the report without it.";
  }
  return {
    name,
    title: dev ? title : filterChat(title),
    body: dev ? body : filterChat(body),
    log,
  };
}

/** @returns The reply to keep, or what is wrong with it */
function readReply(input: Record<string, unknown>, dev: boolean): { name: string; body: string } | string {
  const name = readName(input["name"], dev);
  if (typeof name !== "string") {
    return name.error;
  }
  const body = cleanText(input["body"], BUG_REPLY_MAX, true);
  if ([...body].length < 2) {
    return "Write a reply first.";
  }
  return { name, body: dev ? body : filterChat(body) };
}

function isJsonObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/** A JSON object in the request's body, read up to a limit; `null`: none, too long, or not one */
async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader();
  if (reader === undefined) {
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > REQUEST_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The developer's key, checked without telling by its timing how much of it was right */
function keyMatches(authorization: string, key: string | undefined): boolean {
  if (key === undefined || key.length < KEY_MIN) {
    return false;
  }
  const given = authorization.replace(/^Bearer\s+/i, "");
  if (given.length !== key.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < key.length; i++) {
    diff |= given.charCodeAt(i) ^ key.charCodeAt(i);
  }
  return diff === 0;
}

/** An address as the board keeps it: a salted hash, no use outside the board */
async function hashOf(salt: string, ip: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${ip}`));
  return [...new Uint8Array(digest).slice(0, 12)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
