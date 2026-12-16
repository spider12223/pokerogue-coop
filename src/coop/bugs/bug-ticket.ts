/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { BUG_TICKET_PATTERN } from "#coop/bugs/bug-limits";

/**
 * A reporter's ticket (DECISIONS D58): a secret this browser keeps and sends with its bug reports. The board keeps only
 * its hash; the game shows it at the title to claim the rewards of its reports. The bug page and the game share the
 * site, so they share it.
 */
export const BUG_TICKET_KEY = "coopBugTicket";

/**
 * @param create - Make one if there is none (a report is being sent)
 * @returns This browser's ticket, or `null` when it has none
 */
export function bugTicket(storage: Storage, create: boolean): string | null {
  const kept = storage.getItem(BUG_TICKET_KEY);
  if (kept !== null && BUG_TICKET_PATTERN.test(kept)) {
    return kept;
  }
  if (!create) {
    return null;
  }
  const ticket = [...crypto.getRandomValues(new Uint8Array(32))]
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
  storage.setItem(BUG_TICKET_KEY, ticket);
  return ticket;
}
