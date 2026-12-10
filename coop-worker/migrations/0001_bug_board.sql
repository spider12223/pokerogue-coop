-- SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
--
-- SPDX-License-Identifier: AGPL-3.0-only

-- The bug board (DECISIONS D56) in its own D1 database, which only the owner's Cloudflare login reads in full: the public
-- Worker shows reports and replies, never a log, an address hash or a ban (`src/bug-board.ts`).
-- Apply: pnpm exec wrangler d1 migrations apply pokerogue-coop-bugs --remote

-- The address salt, made on first use
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- `who`: the poster's address as a salted hash ("dev" for the owner's own posts); `log`: the game's log, private
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  dev INTEGER NOT NULL DEFAULT 0,
  log TEXT,
  replies INTEGER NOT NULL DEFAULT 0,
  who TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report INTEGER NOT NULL,
  at INTEGER NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  dev INTEGER NOT NULL DEFAULT 0,
  who TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS replies_of_report ON replies (report);

-- Attempts, for the rate limits; forgotten after a day
CREATE TABLE IF NOT EXISTS hits (who TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS hits_of_who ON hits (who, kind, at);

-- Addresses that post nothing more (the owner's private tool bans)
CREATE TABLE IF NOT EXISTS bans (who TEXT PRIMARY KEY, at INTEGER NOT NULL);
