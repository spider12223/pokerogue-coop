/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Button } from "#enums/buttons";
import { UiMode } from "#enums/ui-mode";
import { defaultSettings } from "#system/default-settings";
import { GameManager } from "#test/framework/game-manager";
import { experimentalSettingsUiItems } from "#ui/settings-ui-items";
import Phaser from "phaser";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** The Experimental tab (D53): new fun things start there, each off; the tab buttons reach it and leave it like any other */
describe("Settings: the Experimental tab (D53)", () => {
  let phaserGame: Phaser.Game;
  let game: GameManager;

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  beforeEach(() => {
    game = new GameManager(phaserGame);
  });

  it("holds Infinite Fusion Sprites and Always Double Battles, both off at first", () => {
    expect(experimentalSettingsUiItems.map(item => item.key)).toEqual(["infiniteFusionSprites", "alwaysDoubles"]);
    expect(defaultSettings.experimental).toEqual({ infiniteFusionSprites: false, alwaysDoubles: false });
  });

  it("is reached and left with the next and previous tab buttons, from the Co-op tab too", async () => {
    const { ui, uiInputs } = game.scene;
    const cycle = async (button: Button, to: UiMode): Promise<void> => {
      uiInputs.buttonCycleOption(button);
      await vi.waitFor(() => expect(UiMode[ui.mode]).toBe(UiMode[to]));
    };
    await ui.setMode(UiMode.SETTINGS_COOP);
    await cycle(Button.CYCLE_SHINY, UiMode.SETTINGS_EXPERIMENTAL);
    await cycle(Button.CYCLE_SHINY, UiMode.SETTINGS_GENERAL);
    await cycle(Button.CYCLE_FORM, UiMode.SETTINGS_EXPERIMENTAL);
    await cycle(Button.CYCLE_FORM, UiMode.SETTINGS_COOP);
  });
});
