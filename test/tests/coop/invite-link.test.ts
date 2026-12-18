/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { takeInvite, takeInviteFromAddress } from "#coop/link/invite";
import { showJoinCode } from "#coop/link/lobby";
import { UiMode } from "#enums/ui-mode";
import { GameManager } from "#test/framework/game-manager";
import Phaser from "phaser";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** Invite links (D51): a page opened from one lands on the Join form with the code filled in, once */
describe("Co-op: opening an invite link (D51)", () => {
  let phaserGame: Phaser.Game;

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  afterEach(() => {
    takeInvite();
    window.history.replaceState(null, "", "/");
  });

  it("takes the code off the address and opens the Join form with it at the title screen, only the first time", async () => {
    window.history.replaceState(null, "", "/?coop=abc234&x=1");
    takeInviteFromAddress();
    // a reload does not ask again: the code is off the address, the rest stays
    expect(window.location.search).toBe("?x=1");

    const game = new GameManager(phaserGame);
    const { ui } = game.scene;
    await game.runToTitle();
    await vi.waitUntil(() => ui.mode === UiMode.COOP_JOIN_FORM, { timeout: 5000, interval: 10 });
    const form = ui.getHandler() as unknown as { inputs: { text: string }[] };
    expect(form.inputs[0].text).toBe("ABC234");
    // the next title screen (after a cancel, say) opens no form by itself
    expect(takeInvite()).toBeNull();
  });

  it("leaves no title menu drawn under the Join form, so none stays over the starter select after joining", async () => {
    window.history.replaceState(null, "", "/?coop=abc234");
    takeInviteFromAddress();
    const game = new GameManager(phaserGame);
    const { ui } = game.scene;
    await game.runToTitle();
    await vi.waitUntil(() => ui.mode === UiMode.COOP_JOIN_FORM, { timeout: 5000, interval: 10 });
    // as when the player picks Co-op: the title menu has cleared itself
    expect(ui.handlers[UiMode.TITLE].active).toBe(false);
    // joining switches the screen (`joinGame`); nothing of the title is left drawn
    await ui.setMode(UiMode.MESSAGE);
    expect(ui.handlers[UiMode.TITLE].active).toBe(false);
  });

  it("starts the run with no screen of the title left, drawn or in the chain", async () => {
    window.history.replaceState(null, "", "/?coop=abc234");
    takeInviteFromAddress();
    const game = new GameManager(phaserGame);
    const { ui } = game.scene;
    await game.runToTitle();
    await vi.waitUntil(() => ui.mode === UiMode.COOP_JOIN_FORM, { timeout: 5000, interval: 10 });
    const title = game.scene.phaseManager.getCurrentPhase() as unknown as {
      coopCallbacks(): { onConnected(): void };
      end(): void;
    };
    vi.spyOn(title, "end").mockImplementation(() => {});
    // the lobby connected: the title phase hands over to the run
    title.coopCallbacks().onConnected();
    await vi.waitUntil(() => ui.mode === UiMode.MESSAGE, { timeout: 5000, interval: 10 });
    expect(ui.modeChain).toEqual([]);
    const drawn = [...ui.handlers.entries()].filter(([mode, handler]) => mode !== UiMode.MESSAGE && handler?.active);
    expect(drawn.map(([mode]) => UiMode[mode])).toEqual([]);
  });

  describe("the host's waiting screen", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    /** The labels of the menu the waiting screen opens, and the menu's options */
    function waitingMenu(game: GameManager): { label: string; handler: () => boolean }[] {
      const overlay = vi.spyOn(game.scene.ui, "setOverlayMode");
      showJoinCode("ABC234", () => {});
      const config = overlay.mock.calls.find(([mode]) => mode === UiMode.OPTION_SELECT)?.[1] as
        | { options: { label: string; handler: () => boolean }[] }
        | undefined;
      expect(config, "the waiting screen opens its menu").toBeDefined();
      return config?.options ?? [];
    }

    it("offers the invite link on a page a friend can open, and copies it", async () => {
      const game = new GameManager(phaserGame);
      vi.stubGlobal("location", {
        protocol: "https:",
        hostname: "spider12223.github.io",
        origin: "https://spider12223.github.io",
        pathname: "/pokerogue-coop/",
      });
      const writeText = vi.fn(async (_text: string) => {});
      vi.stubGlobal("navigator", { clipboard: { writeText } });

      const options = waitingMenu(game);
      expect(options.map(option => option.label)).toEqual(["Copy invite link", "Copy code", "Cancel"]);
      options[0].handler();
      await vi.waitUntil(() => writeText.mock.calls.length > 0, { timeout: 2000, interval: 10 });
      expect(writeText).toHaveBeenCalledWith("https://spider12223.github.io/pokerogue-coop/?coop=ABC234");
    });

    it("offers only the code where the page is this computer's (the Windows pack, a dev server)", () => {
      const game = new GameManager(phaserGame);
      expect(waitingMenu(game).map(option => option.label)).toEqual(["Copy code", "Cancel"]);
    });
  });
});
