/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { GameMode } from "#app/game-mode";
import * as buildInfo from "#coop/link/build-info";
import { openCoopChallengePick, takeCoopChallengePick } from "#coop/link/challenge-pick";
import { localAccountId, matchBuild, showCoopTitleMenu } from "#coop/link/lobby";
import { COOP_SLOT_FILES, COOP_SLOT_VERSION, readCoopSlot, writeCoopSlot } from "#coop/save/coop-slot";
import { removeCoopSlot } from "#coop/save/wave-save";
import { endCoopSession } from "#coop/session";
import { Button } from "#enums/buttons";
import { GameModes } from "#enums/game-modes";
import { UiMode } from "#enums/ui-mode";
import { GameManager } from "#test/framework/game-manager";
import type { OptionSelectUiHandler } from "#ui/option-select-ui-handler";
import i18next from "i18next";
import Phaser from "phaser";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Choosing the kind of run (DECISIONS D39): Host a game and Find a partner ask Classic or Endless; the queue of Find a
 * partner is the mode's; Continue says which kind the saved run is.
 */

const CALLBACKS = { onConnected: () => undefined, onCancel: () => undefined };
/** What the relay takes as a queue's key (`MATCH_BUILD` in `coop-server/src/relay-protocol.ts`) */
const MATCH_BUILD = /^[A-Za-z0-9._+-]{1,64}$/;

describe("Co-op: Classic or Endless (D39)", () => {
  let phaserGame: Phaser.Game;
  let game: GameManager;
  let texts: string[];

  const tick = () => new Promise(resolve => setTimeout(resolve, 20));

  function labels(): string[] {
    const handler = game.scene.ui.getHandler() as unknown as { config: { options: { label: string }[] } | null };
    return handler.config?.options.map(option => option.label) ?? [];
  }

  /** Wait for the menu to show this entry (the mode changes in between are asynchronous) */
  async function until(label: string): Promise<void> {
    for (let i = 0; i < 50 && !labels().includes(label); i++) {
      await tick();
    }
  }

  async function choose(label: string): Promise<void> {
    await until(label);
    const shown = labels();
    const index = shown.indexOf(label);
    expect(index, shown.join(" | ")).toBeGreaterThanOrEqual(0);
    const menu = game.scene.ui.getHandler() as OptionSelectUiHandler;
    menu.setCursor(index);
    (menu as unknown as { unblockInput(): void }).unblockInput();
    menu.processInput(Button.ACTION);
    await tick();
  }

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  beforeEach(() => {
    game = new GameManager(phaserGame);
    texts = [];
    vi.spyOn(game.scene.ui, "showText").mockImplementation((text, { callback } = {}) => {
      texts.push(text);
      callback?.();
    });
  });

  afterEach(() => {
    endCoopSession();
    for (let file = 1; file <= COOP_SLOT_FILES; file++) {
      removeCoopSlot(file);
    }
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("Host a game asks Classic or Endless; Cancel goes back to the co-op menu", async () => {
    showCoopTitleMenu(CALLBACKS);
    await tick();
    await choose("Host a game");
    expect(texts.at(-1)).toBe(i18next.t("menu:selectGameMode"));
    // and Challenge (D41) and Hardcore (D55) when hosting
    expect(labels()).toEqual([
      i18next.t("gameMode:classic"),
      i18next.t("gameMode:endless"),
      GameMode.getModeName(GameModes.CHALLENGE),
      "Hardcore",
      i18next.t("menu:cancel"),
    ]);

    await choose(i18next.t("menu:cancel"));
    await tick();
    expect(game.scene.ui.mode).toBe(UiMode.OPTION_SELECT);
    expect(labels()).toContain("Host a game");
  });

  it("hosts a challenge run only once the challenge screen has gone (bug board report #1, Challenge)", async () => {
    const started: unknown[] = [];
    openCoopChallengePick(
      challenges => started.push(challenges),
      () => undefined,
    );
    for (let i = 0; i < 50 && game.scene.ui.mode !== UiMode.CHALLENGE_SELECT; i++) {
      await tick();
    }
    expect(game.scene.ui.mode).toBe(UiMode.CHALLENGE_SELECT);
    // the switch to the message window: a fade, held open until the test lets it end. Hosting opens the join code's menu
    // once the room is made; opened before the fade ends, the menu is swept away with the challenge screen
    const { ui } = game.scene;
    let shown = (): void => undefined;
    const setMode = ui.setMode.bind(ui);
    vi.spyOn(ui, "setMode").mockImplementation((mode, ...args) =>
      mode === UiMode.MESSAGE
        ? new Promise<void>(resolve => {
            shown = () => void setMode(mode, ...args).then(resolve);
          })
        : setMode(mode, ...args),
    );
    takeCoopChallengePick()?.start();
    await tick();
    expect(started, "before the challenge screen has gone").toEqual([]);
    shown();
    for (let i = 0; i < 50 && started.length === 0; i++) {
      await tick();
    }
    expect(started).toHaveLength(1);
  });

  it("Find a partner asks too, and waits in the queue of the kind chosen", async () => {
    vi.stubEnv("VITE_COOP_RELAY_URL", "ws://relay.test/coop");
    // the test game has its overrides on, which keep a real game from starting (D1)
    vi.spyOn(buildInfo, "overridesAreDefaults").mockReturnValue(true);
    const opened: string[] = [];
    vi.stubGlobal(
      "WebSocket",
      class {
        readyState = 0;
        constructor(url: string) {
          opened.push(url);
        }
        addEventListener(): void {}
        removeEventListener(): void {}
        send(): void {}
        close(): void {}
      },
    );
    showCoopTitleMenu(CALLBACKS);
    await tick();
    await choose("Find a partner");
    expect(labels()).toContain(i18next.t("gameMode:endless"));
    await choose(i18next.t("gameMode:endless"));
    await tick();

    expect(opened).toHaveLength(1);
    expect(new URL(opened[0]).searchParams.get("match")).toBe(matchBuild("endless"));
    // the two kinds never meet in the queue, and both keys are ones the relay takes
    expect(matchBuild("endless")).not.toBe(matchBuild("classic"));
    for (const key of [matchBuild("classic"), matchBuild("endless")]) {
      expect(key).toMatch(MATCH_BUILD);
    }
    // stop looking
    await choose(i18next.t("menu:cancel"));
  });

  it("Continue says when the saved run is Endless; a slot from before is Classic", async () => {
    const slot = {
      version: COOP_SLOT_VERSION,
      savedAt: 1,
      wave: 340,
      epoch: 0,
      seq: 0,
      names: { host: "Sam", guest: "Alex" },
      accountIds: { host: localAccountId(), guest: "1:2" },
      session: "{}",
    } as const;
    writeCoopSlot(localStorage, { ...slot, runMode: "endless" }, 1);
    expect(readCoopSlot(localStorage, 1)?.runMode).toBe("endless");
    showCoopTitleMenu(CALLBACKS);
    await tick();
    expect(labels()[0]).toBe("Continue (Endless, wave 340)");

    writeCoopSlot(localStorage, slot, 1);
    expect(readCoopSlot(localStorage, 1)).not.toBeNull();
    game.scene.ui.getHandler().clear();
    showCoopTitleMenu(CALLBACKS);
    await tick();
    expect(labels()[0]).toBe("Continue (wave 340)");

    // a damaged kind is a damaged slot
    writeCoopSlot(localStorage, { ...slot, runMode: "daily" as never }, 1);
    expect(readCoopSlot(localStorage, 1)).toBeNull();

    // a challenge run (D41) says so, and keeps its challenges for the partner's handshake
    writeCoopSlot(localStorage, { ...slot, runMode: "challenge", challenges: [{ id: 3, value: 1, severity: 0 }] }, 1);
    game.scene.ui.getHandler().clear();
    showCoopTitleMenu(CALLBACKS);
    await tick();
    expect(labels()[0]).toBe("Continue (Challenge, wave 340)");
    expect(readCoopSlot(localStorage, 1)?.challenges).toEqual([{ id: 3, value: 1, severity: 0 }]);
    // without them it is damaged
    writeCoopSlot(localStorage, { ...slot, runMode: "challenge" }, 1);
    expect(readCoopSlot(localStorage, 1)).toBeNull();
  });
});
