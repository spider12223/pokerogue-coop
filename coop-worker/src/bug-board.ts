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
  BUG_TICKET_PATTERN,
  BUG_TITLE_MAX,
} from "../../src/coop/bugs/bug-limits.ts";
import { filterChat } from "../../src/coop/ui/chat-text.ts";

/**
 * The bug board (DECISIONS D56): players' bug reports and the replies under them, in a D1 database of their own
 * (`migrations/0001_bug_board.sql`). This is its public side and all of it: read the reports, post a report, post a reply.
 * There is no way in over the web to a log, an address, a delete or a ban: the owner reads and moderates the database with
 * their Cloudflare login (`wrangler d1`), which nothing here can reach.
 *
 * Everything players write is public and goes through the chat's filter (no swear words, no links, emails or phone
 * numbers). An address is kept only as a salted hash: for the rate limits (forgotten after a day), with each post (so the
 * owner can ban whoever wrote it), and in the bans.
 * @module
 */

export type SqlValue = string | number | null;
/** Run one statement; its rows (none for a write without `RETURNING`) */
export type Sql = (query: string, ...params: SqlValue[]) => Promise<Record<string, SqlValue>[]>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How often one address may post (`all`: every address together, against a flood from many) */
export const BUG_RATES = {
  report: [{ max: 1, ms: BUG_REPORT_HOURS * 60 * MINUTE }],
  reply: [
    { max: 12, ms: 10 * MINUTE },
    { max: 60, ms: DAY },
  ],
  all: [{ max: 60, ms: 10 * MINUTE }],
} as const;
type RateKind = keyof typeof BUG_RATES;
/** A log is kept this long, and only the newest this many (the board stays small) */
export const LOG_MS = 60 * DAY;
export const LOGS_KEPT = 500;
/** A request is read up to this many bytes */
const REQUEST_MAX_BYTES = 3 * BUG_LOG_MAX;
/** Names only the owner's posts may wear (their badge is what tells, but a look-alike name should not even try) */
const RESERVED_PARTS = ["admin", "moderator", "developer", "spider12223", "official"];
const RESERVED_NAMES = ["sam", "dev", "mod", "staff", "owner", "spider", "pokerogue"];

export interface ReportSummary {
  id: number;
  at: number;
  name: string;
  title: string;
  /** The start of the report's text */
  excerpt: string;
  /** Written by the owner */
  dev: boolean;
  replies: number;
  /** When the owner marked it fixed (`tools/bug_board.py fix`), or `null` while it is open */
  fixed: number | null;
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

/** A report row's fixed mark: its time, or `null` */
function fixedOf(row: Record<string, SqlValue>): number | null {
  return row["fixed"] === null || row["fixed"] === undefined ? null : Number(row["fixed"]);
}

/** A D1 database as the board's `Sql` */
export function d1Sql(db: D1Database): Sql {
  return async (query, ...params) =>
    (
      await db
        .prepare(query)
        .bind(...params)
        .all<Record<string, SqlValue>>()
    ).results;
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

/**
 * Whether a name looks like the owner's own. Letters and digits other than A to Z and 0 to 9 (accents aside) are refused
 * whatever they spell: "Ѕаm" in Cyrillic passes for "Sam"
 */
export function isReservedName(name: string): boolean {
  const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  if (/[^\P{L}a-z]|[^\P{N}0-9]/u.test(plain)) {
    return true;
  }
  const letters = plain.replace(/[^a-z0-9]/g, "");
  return RESERVED_NAMES.includes(letters) || RESERVED_PARTS.some(part => letters.includes(part));
}

export class BugBoard {
  private readonly sql: Sql;
  private saltMemo: Promise<string> | undefined;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  /** Mixed into every address before it is hashed, so a hash says nothing outside this board; made on first use */
  salt(): Promise<string> {
    this.saltMemo ??= (async () => {
      await this.sql("INSERT OR IGNORE INTO meta (key, value) VALUES ('salt', ?)", crypto.randomUUID());
      const [row] = await this.sql("SELECT value FROM meta WHERE key = 'salt'");
      return String(row?.["value"]);
    })();
    return this.saltMemo;
  }

  /** The newest reports first, `BUG_PAGE` at a time; `before`: the reports older than that one */
  async list(before: number | null): Promise<{ reports: ReportSummary[]; more: boolean }> {
    const rows = await this.sql(
      `SELECT id, at, name, title, substr(body, 1, 160) AS excerpt, dev, replies, fixed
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
        fixed: fixedOf(row),
      })),
      more: rows.length > BUG_PAGE,
    };
  }

  /** A report and its replies, oldest reply first; `null`: no such report */
  async thread(id: number): Promise<{ report: Report; replies: Reply[] } | null> {
    const [row] = await this.sql("SELECT id, at, name, title, body, dev, replies, fixed FROM reports WHERE id = ?", id);
    if (row === undefined) {
      return null;
    }
    const replies = await this.sql("SELECT id, at, name, body, dev FROM replies WHERE report = ? ORDER BY id", id);
    return {
      report: {
        id,
        at: Number(row["at"]),
        name: String(row["name"]),
        title: String(row["title"]),
        body: String(row["body"]),
        dev: row["dev"] === 1,
        replies: Number(row["replies"]),
        fixed: fixedOf(row),
      },
      replies: replies.map(reply => ({
        id: Number(reply["id"]),
        at: Number(reply["at"]),
        name: String(reply["name"]),
        body: String(reply["body"]),
        dev: reply["dev"] === 1,
      })),
    };
  }

  /** @returns The new report's id */
  async addReport(
    post: { name: string; title: string; body: string; log: string | null; ticket: string | null },
    who: string,
    now: number,
  ): Promise<number> {
    const [row] = await this.sql(
      "INSERT INTO reports (at, name, title, body, log, who, ticket) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
      now,
      post.name,
      post.title,
      post.body,
      post.log,
      who,
      // (only its hash: the ticket itself claims the rewards, D58)
      post.ticket === null ? null : await sha256Hex(post.ticket),
    );
    // Old logs go, and all but the newest few hundred
    await this.sql(
      `UPDATE reports SET log = NULL WHERE log IS NOT NULL
       AND (at < ? OR id NOT IN (SELECT id FROM reports WHERE log IS NOT NULL ORDER BY id DESC LIMIT ?))`,
      now - LOG_MS,
      LOGS_KEPT,
    );
    return Number(row?.["id"]);
  }

  /** @returns The new reply's id, or `null` if there is no such report */
  async addReply(
    report: number,
    post: { name: string; body: string },
    who: string,
    now: number,
  ): Promise<number | null> {
    const [updated] = await this.sql("UPDATE reports SET replies = replies + 1 WHERE id = ? RETURNING id", report);
    if (updated === undefined) {
      return null;
    }
    const [row] = await this.sql(
      "INSERT INTO replies (report, at, name, body, who) VALUES (?, ?, ?, ?, ?) RETURNING id",
      report,
      now,
      post.name,
      post.body,
      who,
    );
    return Number(row?.["id"]);
  }

  /** The rewarded reports of a reporter's ticket (D58), oldest first */
  async rewardsOf(ticket: string): Promise<{ id: number; reward: string }[]> {
    const rows = await this.sql(
      "SELECT id, reward FROM reports WHERE ticket = ? AND reward IS NOT NULL ORDER BY id",
      await sha256Hex(ticket),
    );
    return rows.map(row => ({ id: Number(row["id"]), reward: String(row["reward"]) }));
  }

  async isBanned(who: string): Promise<boolean> {
    return (await this.sql("SELECT 1 FROM bans WHERE who = ?", who)).length > 0;
  }

  async hasReport(id: number): Promise<boolean> {
    return (await this.sql("SELECT 1 FROM reports WHERE id = ?", id)).length > 0;
  }

  /**
   * Count a post towards `who`'s limits of `kind`, unless it is over one. The check and the count are one statement, so posts
   * sent at the same moment cannot all see room. Counts older than a day go here.
   * @returns The count, to take back with {@linkcode unclaim} if the post is not written; `null`: over a limit
   */
  async claim(who: string, kind: RateKind, now: number): Promise<number | null> {
    await this.sql("DELETE FROM hits WHERE at < ?", now - DAY);
    const rates: readonly { max: number; ms: number }[] = BUG_RATES[kind];
    const [row] = await this.sql(
      `INSERT INTO hits (who, kind, at) SELECT ?, ?, ?
       WHERE ${rates.map(() => "(SELECT COUNT(*) FROM hits WHERE who = ? AND kind = ? AND at > ?) < ?").join(" AND ")}
       RETURNING rowid AS hit`,
      who,
      kind,
      now,
      ...rates.flatMap(({ max, ms }) => [who, kind, now - ms, max]),
    );
    return row === undefined ? null : Number(row["hit"]);
  }

  /** Take back the counts of a post that was not written */
  async unclaim(...hits: (number | null)[]): Promise<void> {
    await this.sql(`DELETE FROM hits WHERE rowid IN (${hits.map(() => "?").join(", ")})`, ...hits);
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
  now: number;
}

/**
 * The board's HTTP side, under `/coop/bugs`, all of it: `GET /` the list (`?before=id` the next page), `GET /:id` a report
 * with its replies, `POST /` a report `{name, title, body, log?, ticket?}`, `POST /:id/replies` a reply `{name, body}`,
 * `POST /rewards` the rewards of a reporter's ticket `{ticket}` (D58; in the body, never the URL)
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
    headers.set("access-control-allow-methods", "GET, POST");
    headers.set("access-control-allow-headers", "content-type");
    headers.set("access-control-max-age", "600");
    return answer(info.originOk ? 204 : 403);
  }

  const url = new URL(request.url);
  // `/coop/bugs/12/replies` → ["12", "replies"]
  const parts = url.pathname
    .split("/")
    .filter(part => part !== "")
    .slice(2);
  const [first, second] = parts;
  const id = first !== undefined && /^\d{1,10}$/.test(first) ? Number(first) : null;
  const { now } = info;

  if (request.method === "GET") {
    if (parts.length === 0) {
      const before = url.searchParams.get("before");
      return answer(200, await board.list(before !== null && /^\d{1,10}$/.test(before) ? Number(before) : null));
    }
    if (id !== null && parts.length === 1) {
      const thread = await board.thread(id);
      return thread === null ? fail(404, "There is no such report.") : answer(200, thread);
    }
    return fail(404, "Nothing here.");
  }

  if (request.method === "POST") {
    if (!info.originOk) {
      return fail(403, "This page may not post here.");
    }
    if (parts.length === 1 && first === "rewards") {
      const ticket = (await readJson(request))?.["ticket"];
      if (typeof ticket !== "string" || !BUG_TICKET_PATTERN.test(ticket)) {
        return fail(400, "That could not be read.");
      }
      return answer(200, { rewards: await board.rewardsOf(ticket) });
    }
    const isReport = parts.length === 0;
    if (!isReport && !(id !== null && parts.length === 2 && second === "replies")) {
      return fail(404, "Nothing here.");
    }
    const input = await readJson(request);
    if (input === null) {
      return fail(400, "That could not be read.");
    }
    const who = await hashOf(await board.salt(), info.ip);
    if (await board.isBanned(who)) {
      return fail(403, "You can't post on this board.");
    }
    if (isReport) {
      const post = readReport(input);
      if (typeof post === "string") {
        return fail(400, post);
      }
      const mine = await board.claim(who, "report", now);
      if (mine === null) {
        return fail(
          429,
          `You can send one report every ${BUG_REPORT_HOURS} hours. To add to yours, reply under it, or try again later.`,
        );
      }
      if ((await board.claim("*", "all", now)) === null) {
        // Nothing was posted: the writer keeps their report for later
        await board.unclaim(mine);
        return fail(429, "The board is busy: please try again in a few minutes.");
      }
      return answer(201, { id: await board.addReport(post, who, now) });
    }
    const post = readReply(input);
    if (typeof post === "string") {
      return fail(400, post);
    }
    // A reply to no report counts for nobody (a flood of them would close the board to all)
    if (!(await board.hasReport(id as number))) {
      return fail(404, "There is no such report.");
    }
    const mine = await board.claim(who, "reply", now);
    const all = mine === null ? null : await board.claim("*", "all", now);
    const reply = all === null ? null : await board.addReply(id as number, post, who, now);
    if (reply === null) {
      // Nothing was posted, so nothing counts (the report can go between the check above and the write)
      if (mine !== null) {
        await board.unclaim(mine, all);
      }
      return all === null
        ? fail(429, "Too many replies for now: please try again later.")
        : fail(404, "There is no such report.");
    }
    return answer(201, { id: reply });
  }

  headers.set("allow", "GET, POST, OPTIONS");
  return answer(405);
}

/** A name as posted: "Anonymous" when none; an error when it looks like the owner's */
function readName(raw: unknown): string | { error: string } {
  const name = cleanText(raw, BUG_NAME_MAX, false);
  if (isReservedName(name)) {
    return { error: "That name is kept for the developer, or has letters other than A to Z: please pick another." };
  }
  return name === "" ? "Anonymous" : filterChat(name);
}

/** @returns The report to keep, or what is wrong with it */
function readReport(
  input: Record<string, unknown>,
): { name: string; title: string; body: string; log: string | null; ticket: string | null } | string {
  const name = readName(input["name"]);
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
  // A ticket that is not one is left out: the report goes without a reward to claim (D58)
  const ticket =
    typeof input["ticket"] === "string" && BUG_TICKET_PATTERN.test(input["ticket"]) ? input["ticket"] : null;
  return { name, title: filterChat(title), body: filterChat(body), log, ticket };
}

/** @returns The reply to keep, or what is wrong with it */
function readReply(input: Record<string, unknown>): { name: string; body: string } | string {
  const name = readName(input["name"]);
  if (typeof name !== "string") {
    return name.error;
  }
  const body = cleanText(input["body"], BUG_REPLY_MAX, true);
  if ([...body].length < 2) {
    return "Write a reply first.";
  }
  return { name, body: filterChat(body) };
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
  while (true) {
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

/** An address as the board keeps it: a salted hash, no use outside the board */
async function hashOf(salt: string, ip: string): Promise<string> {
  return (await sha256Hex(`${salt}:${ip}`)).slice(0, 24);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
