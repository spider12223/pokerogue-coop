/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { settings } from "#app/global-settings-manager";
import {
  cellOf,
  drawnBox,
  dropFusionFolder,
  filesFolder,
  infiniteFusionSprite,
  infiniteFusionSpriteOf,
  parseCredits,
  restoreFusionFolder,
  useFusionFolder,
} from "#coop/ui/infinite-fusion-sprites";
import { SpeciesId } from "#enums/species-id";
import type { Pokemon } from "#field/pokemon";
import { GameManager } from "#test/framework/game-manager";
import Phaser from "phaser";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Infinite Fusion sprites (D52): read from the player's own copy of that game, for fused Pokémon of the first two generations */
describe("Co-op: Infinite Fusion sprites (D52)", () => {
  const CSV = [
    "1,xillo,main,", // a Pokémon's own sprite: not a pair
    "1.4,zoroark73,main,",
    "1.4a,someone,alt,", // an alternate: the game shows the plain one
    "25.6, spaced artist ,temp,",
    "6.25,,main,", // no artist: left out
    "",
  ].join("\r\n");

  /** The player's folder, as an `<input webkitdirectory>` gives it (each path starts with the folder's name) */
  const folderOf = (files: Record<string, string>) =>
    filesFolder(
      Object.entries(files).map(
        ([path, text]) => ({ webkitRelativePath: `InfiniteFusion/${path}`, text: async () => text }) as unknown as File,
      ),
    );

  afterEach(() => {
    dropFusionFolder();
    vi.restoreAllMocks();
  });

  it("takes each pair that has a sprite of its own, with its artist", () => {
    expect([...parseCredits(CSV)]).toEqual([
      ["1.4", "zoroark73"],
      ["25.6", "spaced artist"],
    ]);
  });

  it("finds a body's cell on its head's sheet: 96 pixels, 20 to a row, at the body's number", () => {
    expect(cellOf(0)).toEqual([0, 0]);
    expect(cellOf(1)).toEqual([96, 0]);
    expect(cellOf(19)).toEqual([1824, 0]);
    expect(cellOf(20)).toEqual([0, 96]);
    expect(cellOf(251)).toEqual([11 * 96, 12 * 96]);
  });

  it("trims a sprite to what is drawn, and finds nothing in an empty cell", () => {
    // 4 x 3 pixels, two of them drawn: (1, 0) and (2, 2)
    const data = new Uint8ClampedArray(4 * 3 * 4);
    data[(0 * 4 + 1) * 4 + 3] = 255;
    data[(2 * 4 + 2) * 4 + 3] = 40;
    expect(drawnBox({ width: 4, height: 3, data })).toEqual({ x: 1, y: 0, width: 2, height: 3 });
    expect(drawnBox({ width: 4, height: 3, data: new Uint8ClampedArray(48) })).toBeNull();
  });

  it("takes only Infinite Fusion's folder: the one with its sprite credits", async () => {
    expect(await useFusionFolder(folderOf({ "Graphics/x.png": "" }))).toBe(false);
    expect(await useFusionFolder(folderOf({ "Data/Sprite Credits.csv": CSV }))).toBe(true);
    // a pair with no sprite of its own is not looked for on a sheet
    expect(await infiniteFusionSprite(4, 1)).toBeNull();
  });

  it("turns the option off as the game starts when the folder cannot be read again (another browser, none kept)", async () => {
    vi.spyOn(settings, "display", "get").mockReturnValue({ ...settings.display, infiniteFusionSprites: true });
    const update = vi.spyOn(settings, "update").mockImplementation(() => {});
    await restoreFusionFolder();
    expect(update).toHaveBeenCalledWith("display", "infiniteFusionSprites", false);
  });

  describe("which fused Pokémon get one", () => {
    let phaserGame: Phaser.Game;
    let game: GameManager;

    beforeAll(() => {
      phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
    });

    beforeEach(() => {
      // (the game's textures: a sprite already made is not cut again)
      game = new GameManager(phaserGame);
    });

    it("an unspliced Pokémon drops its sprite and is drawn as itself again", async () => {
      game.override.battleStyle("single").enableStarterFusion().starterFusionSpecies(SpeciesId.SQUIRTLE);
      await game.classicMode.startBattle(SpeciesId.BULBASAUR);
      const pokemon = game.field.getPlayerPokemon();
      pokemon.infiniteFusion = { key: "infinite_fusion__1_7", artist: "someone" };
      await pokemon.unfuse();
      await vi.waitFor(() => expect(pokemon.infiniteFusion).toBeNull());
    });

    const fused = (overrides: Record<string, unknown> = {}): Pokemon =>
      ({
        species: { speciesId: 1 },
        fusionSpecies: { speciesId: 4 },
        summonData: {},
        formIndex: 0,
        fusionFormIndex: 0,
        isShiny: () => false,
        ...overrides,
      }) as unknown as Pokemon;
    /** The option on, without the folder picker its turning on opens */
    const optionOn = (on = true) =>
      vi.spyOn(settings, "display", "get").mockReturnValue({ ...settings.display, infiniteFusionSprites: on });
    /** Whether the pair would be looked for (it is, when it reaches the folder's sheets) */
    const looksFor = async (pokemon: Pokemon): Promise<boolean> => {
      const sheets = vi.fn(async () => null);
      await useFusionFolder(async path => (path[0] === "Data" ? ({ text: async () => CSV } as Blob) : sheets()));
      await infiniteFusionSpriteOf(pokemon);
      return sheets.mock.calls.length > 0;
    };

    it("a fused pair of the first two generations that has a sprite, with the option on", async () => {
      optionOn();
      expect(await looksFor(fused())).toBe(true);
    });

    it("not with the option off, nor unfused, shiny, in another form, past the second generation or shown as another", async () => {
      optionOn(false);
      expect(await looksFor(fused())).toBe(false);
      optionOn();
      for (const pokemon of [
        fused({ fusionSpecies: null }),
        fused({ isShiny: () => true }),
        fused({ formIndex: 1 }),
        fused({ fusionSpecies: { speciesId: 252 } }),
        fused({ summonData: { illusion: {} } }),
        fused({ summonData: { speciesForm: {} } }),
      ]) {
        expect(await looksFor(pokemon)).toBe(false);
      }
    });
  });
});
