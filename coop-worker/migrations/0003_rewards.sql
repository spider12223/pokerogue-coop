-- SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
--
-- SPDX-License-Identifier: AGPL-3.0-only

-- Rewards for bug reports (DECISIONS D58). `ticket`: the SHA-256 of the secret the reporter's browser keeps (private,
-- like the log; NULL for reports sent before, or without one). `reward`: 'small' or 'big' once the owner's private tool
-- rewards the report (`tools/bug_board.py reward ID [big]`), NULL before.
-- Apply: pnpm exec wrangler d1 migrations apply pokerogue-coop-bugs --remote
ALTER TABLE reports ADD COLUMN ticket TEXT;
ALTER TABLE reports ADD COLUMN reward TEXT;
CREATE INDEX IF NOT EXISTS reports_of_ticket ON reports (ticket);
