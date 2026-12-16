/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * The bug board's limits (DECISIONS D56), shared by its page (`bugs-page.ts`) and the relay that keeps it
 * (`coop-worker/src/bug-board.ts`). No imports: it runs in the Worker too.
 * @module
 */

/** The longest of each field, in characters */
export const BUG_NAME_MAX = 20;
export const BUG_TITLE_MAX = 80;
export const BUG_BODY_MAX = 2000;
export const BUG_REPLY_MAX = 1000;
/** The longest game log a report may carry, in characters of its JSON */
export const BUG_LOG_MAX = 1_000_000;
/** One report per address in this many hours (Sam, 2026-12-10: against spammers); replies are not held to it */
export const BUG_REPORT_HOURS = 6;
/** Reports on one page of the list */
export const BUG_PAGE = 30;
/** A reporter's ticket (D58): 32 random bytes as hex */
export const BUG_TICKET_PATTERN = /^[0-9a-f]{64}$/;
