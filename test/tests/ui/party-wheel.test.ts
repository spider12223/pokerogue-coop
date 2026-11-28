/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { settings } from "#app/global-settings-manager";
import { Button } from "#enums/buttons";
import { PartyUiMode } from "#enums/party-ui-mode";
import { SpeciesId } from "#enums/species-id";
import { UiMode } from "#enums/ui-mode";
import { GameManager } from "#test/framework/game-manager";
import type { PartyUiHandler } from "#ui/party-ui-handler";
import { PointerHitAreaManager } from "#ui/pointer-hit-areas";
import Phaser from "phaser";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** Click & Tap Controls (D49): the mouse wheel scrolls the party's long lists (more than 9 options), as the option menus do */
describe("UI - Party: the mouse wheel", () => {
  let phaserGame: Phaser.Game;

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  afterEach(() => {
    settings.update("general", "pointerControls", false);
    vi.restoreAllMocks();
  });

  it("moves through a list of moves to remember, scrolling it, a notch an option", async () => {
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
    game.override.battleStyle("single").startingLevel(100);
    await game.classicMode.startBattle(SpeciesId.MEW);
    expect(game.field.getPlayerPokemon().getLearnableLevelMoves().length).toBeGreaterThan(9);

    const { ui } = game.scene;
    await ui.setMode(UiMode.PARTY, PartyUiMode.REMEMBER_MOVE_MODIFIER, -1, () => {});
    const handler = ui.getHandler() as PartyUiHandler;
    handler.setCursor(0);
    // (a loaded machine may take a moment before the screen takes the press: wait for the list)
    await vi.waitUntil(
      () => {
        if (!handler["optionsMode"]) {
          handler.processInput(Button.ACTION);
        }
        return handler["optionsMode"];
      },
      { interval: 20, timeout: 4000 },
    );
    expect(handler["optionsScroll"]).toBe(true);

    const wheel = wheels.get(handler["optionsPointerHitAreas"]!);
    expect(wheel, "the long list takes the wheel").toBeDefined();
    wheel?.(1);
    expect(handler["optionsCursor"]).toBe(1);
    wheel?.(-1);
    expect(handler["optionsCursor"]).toBe(0);
    // down past the window: the list scrolls (as the down key does on its last row)
    for (let notch = 0; notch < 10; notch++) {
      wheels.get(handler["optionsPointerHitAreas"]!)?.(1);
    }
    expect(handler["optionsScrollCursor"]).toBeGreaterThan(0);
  });
});
