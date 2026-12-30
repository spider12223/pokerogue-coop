/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test } from "@playwright/test";
import { linkClients, newClientContext, openClient, ui, useRelay, waitForTitle } from "./coop-client.ts";

/**
 * Co-op's own buttons on a phone: "Report a problem", the chat, the emote wheel and the ping never lie over a button of the
 * on-screen pad or over each other (bug board #17: a press low on the D-pad's Down arrow opened the bug page).
 */

useRelay();

/** Phones and tablets, upright and sideways */
const SCREENS: readonly [width: number, height: number][] = [
  [412, 780],
  [360, 640],
  [860, 390],
  [667, 375],
  [768, 1024],
  [1024, 690],
];

/** The screens that place the buttons, and whether the emote and ping buttons are up (a run is linked) */
const MODES: readonly [mode: string, linked: boolean][] = [
  ["STARTER_SELECT", false],
  ["COMMAND", true],
  ["MODIFIER_SELECT", true],
  ["PARTY", true],
];

test("co-op's page buttons leave the touch controls free", async ({ browser }) => {
  test.setTimeout(180_000);
  const phone = await newClientContext(browser, true, {
    viewport: { width: 412, height: 780 },
    hasTouch: true,
    isMobile: true,
  });
  const desktop = await newClientContext(browser, true);
  const [host, guest] = await Promise.all([openClient(phone, "host"), openClient(desktop, "guest")]);
  await Promise.all([waitForTitle(host), waitForTitle(guest)]);
  await linkClients(host, guest);
  await expect.poll(() => ui(host), { timeout: 60_000 }).toBe("STARTER_SELECT");
  await expect(host.page.locator("#coopReport")).toBeVisible();
  await expect(host.page.locator(".coop-chat-toggle")).toBeVisible();

  const overlaps: string[] = [];
  for (const [width, height] of SCREENS) {
    await host.page.setViewportSize({ width, height });
    // two frames: the new size is laid out
    await host.page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const found = await host.page.evaluate(modes => {
      const pad = document.getElementById("touchControls")!;
      const list: string[] = [];
      const shown = (e: Element): boolean => e.getBoundingClientRect().width > 0;
      const name = (e: Element): string => e.getAttribute("data-key") ?? (e.id || e.className);
      const before = { mode: pad.dataset["uiMode"], linked: pad.classList.contains("coop-linked") };
      for (const [mode, linked] of modes) {
        pad.dataset["uiMode"] = mode;
        pad.classList.toggle("coop-linked", linked);
        const ours = [
          ...document.querySelectorAll("#coopReport, .coop-chat-toggle, #coopEmoteTouch, #coopPingTouch"),
        ].filter(shown);
        const keys = [...pad.querySelectorAll("[data-key]")].filter(shown);
        for (const button of ours) {
          const a = button.getBoundingClientRect();
          if (a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight) {
            list.push(`${mode}: ${name(button)} is off the screen`);
          }
          for (const other of new Set([...keys, ...ours])) {
            const b = other.getBoundingClientRect();
            if (other !== button && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
              list.push(`${mode}: ${name(button)} is over ${name(other)}`);
            }
          }
        }
      }
      pad.dataset["uiMode"] = before.mode;
      pad.classList.toggle("coop-linked", before.linked);
      return list;
    }, MODES);
    overlaps.push(...found.map(line => `${width}x${height} ${line}`));
  }
  expect(overlaps).toEqual([]);
  await Promise.all([phone.close(), desktop.close()]);
});
