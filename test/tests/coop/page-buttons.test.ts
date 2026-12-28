/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { setReportButtonVisible } from "#coop/diagnostics/report-button";
import { CoopLink } from "#coop/link/link";
import { ReliableTransport } from "#coop/transport/reliable";
import { chatInfo, startChat, stopChat } from "#coop/ui/chat";
import { createLoopbackPair } from "#test/helpers/loopback";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * The page's own buttons beside the game (Report a problem, the chat's toggle). The game's keys go to the page, so a button
 * that has the focus is pressed by the next Space or Enter as well: neither may keep it, however it came (Tab, a right
 * click, a press let go beside the button).
 */
describe("Co-op: the page's buttons leave the keyboard to the game", () => {
  let link: CoopLink;

  beforeEach(() => {
    const report = document.createElement("button");
    report.id = "coopReport";
    report.hidden = true;
    document.body.append(report);
    link = new CoopLink({
      seat: "host",
      reliable: new ReliableTransport(createLoopbackPair()[0]),
      names: { mine: "Sam", theirs: "Alex" },
    });
    startChat(link, "Sam");
    setReportButtonVisible(true);
  });

  afterEach(() => {
    stopChat();
    link.close();
    document.getElementById("coopReport")?.remove();
  });

  it.each(["#coopReport", ".coop-chat-toggle"])("%s does not keep the focus", selector => {
    const button = document.querySelector<HTMLButtonElement>(selector)!;
    expect(button.closest("[hidden]")).toBeNull();
    button.focus();
    expect(document.activeElement === document.body).toBe(true);
  });

  it("a press still works: the chat opens, and its line has the keyboard", () => {
    document.querySelector<HTMLButtonElement>(".coop-chat-toggle")!.click();
    expect(chatInfo()).toMatchObject({ open: true });
    expect(document.activeElement?.className).toBe("coop-chat-input");
  });
});
