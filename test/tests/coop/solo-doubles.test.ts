/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { settings } from "#app/global-settings-manager";
import { BattleType } from "#enums/battle-type";
import { BiomeId } from "#enums/biome-id";
import { ClassicFixedBossWaves } from "#enums/fixed-boss-waves";
import { GameModes } from "#enums/game-modes";
import { MoveId } from "#enums/move-id";
import { MysteryEncounterType } from "#enums/mystery-encounter-type";
import { SpeciesId } from "#enums/species-id";
import { TrainerType } from "#enums/trainer-type";
import { TrainerVariant } from "#enums/trainer-variant";
import * as MysteryEncounters from "#mystery-encounters/mystery-encounter-biomes";
import { CIVILIZATION_ENCOUNTER_BIOMES } from "#mystery-encounters/mystery-encounter-biomes";
import { GameManager } from "#test/framework/game-manager";
import Phaser from "phaser";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Experimental > Always Double Battles (D57): a single-player run fights every battle as a double, as co-op does (D6) */
describe("Always Double Battles (D57)", () => {
  let phaserGame: Phaser.Game;
  let game: GameManager;

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  beforeEach(() => {
    game = new GameManager(phaserGame);
    game.override.battleStyle(null).enemyMoveset(MoveId.SPLASH).startingLevel(50);
    vi.spyOn(settings, "experimental", "get").mockReturnValue({ ...settings.experimental, alwaysDoubles: true });
  });

  const activeEnemies = () => game.scene.getEnemyField().filter(enemy => enemy.isActive(true));

  it("makes a wild battle a double: two of ours against two", async () => {
    game.override.battleType(BattleType.WILD).enemySpecies(SpeciesId.MAGIKARP);
    await game.classicMode.startBattle(SpeciesId.BULBASAUR, SpeciesId.CHARMANDER);

    expect(game.scene.currentBattle.double).toBe(true);
    expect(activeEnemies()).toHaveLength(2);
    expect(game.scene.getPlayerField()).toHaveLength(2);
  });

  it("gives a trainer that has a double variant that variant", async () => {
    game.override
      .battleType(BattleType.TRAINER)
      .randomTrainer({ trainerType: TrainerType.YOUNGSTER, trainerVariant: TrainerVariant.DEFAULT });
    await game.classicMode.startBattle(SpeciesId.BULBASAUR, SpeciesId.CHARMANDER);

    expect(game.scene.currentBattle.double).toBe(true);
    expect(game.scene.currentBattle.trainer?.variant).toBe(TrainerVariant.DOUBLE);
  });

  it("fights a trainer without a double variant as a double: its first two Pokémon come out", async () => {
    game.override.battleType(BattleType.TRAINER).randomTrainer({ trainerType: TrainerType.HIKER });
    await game.classicMode.startBattle(SpeciesId.BULBASAUR, SpeciesId.CHARMANDER);

    expect(game.scene.currentBattle.double).toBe(true);
    expect(game.scene.currentBattle.trainer?.variant).not.toBe(TrainerVariant.DOUBLE);
    expect(activeEnemies()).toHaveLength(2);
  });

  it("makes the rival battle a double", async () => {
    game.override.startingWave(ClassicFixedBossWaves.RIVAL_1);
    await game.classicMode.startBattle(SpeciesId.BULBASAUR, SpeciesId.CHARMANDER);

    expect(game.scene.currentBattle.trainer?.config.trainerType).toBe(TrainerType.RIVAL);
    expect(game.scene.currentBattle.double).toBe(true);
    expect(activeEnemies()).toHaveLength(Math.min(2, game.scene.getEnemyParty().length));
  });

  it("makes the classic finale two of ours against its one boss", async () => {
    game.override.startingWave(200).startingBiome(BiomeId.END).startingLevel(10000);
    await game.runToFinalBossEncounter([SpeciesId.BIDOOF, SpeciesId.BULBASAUR], GameModes.CLASSIC);

    expect(game.scene.currentBattle.double).toBe(true);
    expect(game.scene.getEnemyParty()).toHaveLength(1);
    expect(game.field.getEnemyPokemon().species.speciesId).toBe(SpeciesId.ETERNATUS);
    expect(game.scene.getPlayerField()).toHaveLength(2);
  });

  it("leaves a Mystery Encounter its own shape", async () => {
    game.override.mysteryEncounterChance(100).startingWave(37).startingBiome(BiomeId.PLAINS).disableTrainerWaves();
    const biomeMap = new Map<BiomeId, MysteryEncounterType[]>(
      CIVILIZATION_ENCOUNTER_BIOMES.map(biome => [biome, [MysteryEncounterType.DEPARTMENT_STORE_SALE]]),
    );
    vi.spyOn(MysteryEncounters, "mysteryEncountersByBiome", "get").mockReturnValue(biomeMap);
    await game.runToMysteryEncounter(MysteryEncounterType.DEPARTMENT_STORE_SALE, [
      SpeciesId.BULBASAUR,
      SpeciesId.CHARMANDER,
    ]);

    expect(game.scene.currentBattle.battleType).toBe(BattleType.MYSTERY_ENCOUNTER);
    expect(game.scene.currentBattle.double).toBe(false);
  });
});
