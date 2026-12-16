/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { BUG_TICKET_KEY, bugTicket } from "#coop/bugs/bug-ticket";
import { describe, expect, it } from "vitest";

/** The browser's storage, in memory */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: key => items.get(key) ?? null,
    key: index => [...items.keys()][index] ?? null,
    removeItem: key => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

describe("a reporter's ticket (D58)", () => {
  it("is made at the first report, kept, and the same after", () => {
    const storage = memoryStorage();
    expect(bugTicket(storage, false)).toBeNull();
    expect(storage.length).toBe(0);

    const ticket = bugTicket(storage, true);
    expect(ticket).toMatch(/^[0-9a-f]{64}$/);
    expect(storage.getItem(BUG_TICKET_KEY)).toBe(ticket);
    expect(bugTicket(storage, true)).toBe(ticket);
    expect(bugTicket(storage, false)).toBe(ticket);
    expect(bugTicket(memoryStorage(), true)).not.toBe(ticket);
  });

  it("is not one when what is stored is not a ticket: ignored, and replaced at the next report", () => {
    const storage = memoryStorage();
    storage.setItem(BUG_TICKET_KEY, "not a ticket");
    expect(bugTicket(storage, false)).toBeNull();
    expect(bugTicket(storage, true)).toMatch(/^[0-9a-f]{64}$/);
  });
});
