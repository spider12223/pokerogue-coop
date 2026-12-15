/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { settings } from "#app/global-settings-manager";
import { GameModes } from "#enums/game-modes";
import { UiMode } from "#enums/ui-mode";
import type { TitlePhase } from "#phases/title-phase";
import { GameManager } from "#test/framework/game-manager";
import { PointerHitAreaManager } from "#ui/pointer-hit-areas";
import type { StarterSelectUiHandler } from "#ui/starter-select-ui-handler";
import Phaser from "phaser";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** Click & Tap Controls (D49): the mouse wheel scrolls the starter select's grid, as it does the Pokédex's */
describe("UI - Starter select: the mouse wheel", () => {
  let phaserGame: Phaser.Game;

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  afterEach(() => {
    settings.update("general", "pointerControls", false);
    vi.restoreAllMocks();
  });

  it("moves a row a notch, and stops at the top and the bottom instead of leaving the grid", async () => {
    // (the test scene has no input plugin: the wheel handlers are caught as the screens give them)
    const wheels = new Map<PointerHitAreaManager, (direction: -1 | 1) => void>();
    vi.spyOn(PointerHitAreaManager.prototype, "setWheelHandler").mockImplementation(function (
      this: PointerHitAreaManager,
      onWheel: (direction: -1 | 1) => void,
    ) {
      wheels.set(this, onWheel);
    });
    settings.update("general", "pointerControls", true);
    const game = new GameManager(phaserGame);
    const { ui } = game.scene;
    await game.runToTitle();
    game.onNextPrompt("TitlePhase", UiMode.TITLE, () => {
      const title = game.scene.phaseManager.getCurrentPhase() as TitlePhase;
      (title as unknown as { gameMode: GameModes }).gameMode = GameModes.CLASSIC;
      title.end();
    });
    game.onNextPrompt("SelectStarterPhase", UiMode.STARTER_SELECT, () => {});
    await game.phaseInterceptor.to("SelectStarterPhase");
    await vi.waitUntil(() => ui.mode === UiMode.STARTER_SELECT, { timeout: 5000, interval: 10 });

    const handler = ui.getHandler() as StarterSelectUiHandler;
    const wheel = wheels.get(handler["gridPointerHitAreas"]!);
    expect(wheel, "the grid takes the wheel").toBeDefined();
    // (the test scene cannot draw the grid's icons, so it gets 3 rows, all on screen, and its cursor sprites keep no
    // visibility: the focus is set here, on the grid, as the screen opens)
    handler["filteredStarterIds"] = handler["filteredStarterIds"].slice(0, 25);
    handler["filterMode"] = false;
    Object.assign(handler["cursorObj"], { visible: true });
    for (const other of ["partyCursorObj", "startCursorObj", "randomCursorObj"] as const) {
      Object.assign(handler[other], { visible: false });
    }
    const rows = Math.ceil(handler["filteredStarterIds"].length / 9);
    expect(rows).toBeGreaterThan(1);
    const at = (): number => handler["scrollCursor"] * 9 + handler.getCursor();

    wheel?.(1);
    expect(at()).toBe(9);
    wheel?.(-1);
    expect(at()).toBe(0);
    // the top row stays (the up key would go on to the filters)
    wheel?.(-1);
    expect(at()).toBe(0);
    expect(handler["filterMode"]).toBe(false);
    // the last row stays (the down key would wrap to the top)
    for (let notch = 0; notch < rows + 2; notch++) {
      wheel?.(1);
    }
    expect(Math.floor(at() / 9)).toBe(rows - 1);
  });
});
