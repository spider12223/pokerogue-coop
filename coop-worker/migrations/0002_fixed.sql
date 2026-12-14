-- SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
--
-- SPDX-License-Identifier: AGPL-3.0-only

-- A report the owner marked fixed (DECISIONS D56): when, or NULL while it is open. Only the owner's private tool sets it
-- (`tools/bug_board.py fix ID`); the board shows a Fixed mark.
-- Apply: pnpm exec wrangler d1 migrations apply pokerogue-coop-bugs --remote
ALTER TABLE reports ADD COLUMN fixed INTEGER;
