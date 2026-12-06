/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Battle } from "#app/battle";
import { createCoopGameMode, getGameMode } from "#app/game-mode";
import { hardcoreOn, hardcoreToggles } from "#coop/rules/hardcore";
import { HARDCORE_EXTRAS } from "#coop/rules/hardcore-extras";
import { coopTitleNews } from "#coop/ui/title-news";
import { AbilityId } from "#enums/ability-id";
import { BattleType } from "#enums/battle-type";
import { Challenges } from "#enums/challenges";
import { GameModes } from "#enums/game-modes";
import { MoveId } from "#enums/move-id";
import { SpeciesId } from "#enums/species-id";
import type { Pokemon } from "#field/pokemon";
import { MoneyRewardPhase } from "#phases/money-reward-phase";
import { SelectModifierPhase } from "#phases/select-modifier-phase";
import { GameManager } from "#test/framework/game-manager";
import Phaser from "phaser";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Hardcore mode's toggles (DECISIONS D55): a co-op challenge run whose game mode also has co-op's three toggles, and what each
 * of those does in the battle.
 */

const on = (...ids: Challenges[]) => ids.map(id => ({ id, value: 1, severity: 0 }));

describe("Co-op Hardcore mode (D55)", () => {
  let phaserGame: Phaser.Game;
  let game: GameManager;

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  beforeEach(() => {
    game = new GameManager(phaserGame);
  });

  it("is a challenge run with co-op's three toggles beside the game's; only a Hardcore run has them", () => {
    const hardcore = createCoopGameMode(
      GameModes.CHALLENGE,
      on(Challenges.HARDER_HITS, Challenges.INVERSE_BATTLE),
      true,
    );
    expect(hardcore.isChallenge).toBe(true);
    for (const id of HARDCORE_EXTRAS) {
      expect(hardcore.challenges.some(challenge => challenge.id === id)).toBe(true);
    }
    expect(hardcoreOn(Challenges.HARDER_HITS, hardcore)).toBe(true);
    expect(hardcoreOn(Challenges.STRONGER_ENEMIES, hardcore)).toBe(false);
    expect(hardcoreToggles(hardcore)).toBe(2);

    // a challenge run (D41) has none of them, even if one comes over the wire
    const challenge = createCoopGameMode(GameModes.CHALLENGE, on(Challenges.HARDER_HITS, Challenges.INVERSE_BATTLE));
    expect(challenge.challenges.some(c => HARDCORE_EXTRAS.includes(c.id))).toBe(false);
    expect(hardcoreOn(Challenges.HARDER_HITS, challenge)).toBe(false);
    // and solo play never reads them
    expect(hardcoreOn(Challenges.HARDER_HITS, getGameMode(GameModes.CHALLENGE))).toBe(false);
  });

  it("Stronger Enemies: every enemy of a wave 5 levels higher, and a boss one more shield", () => {
    const strong = createCoopGameMode(GameModes.CHALLENGE, on(Challenges.STRONGER_ENEMIES), true);
    const plain = createCoopGameMode(GameModes.CHALLENGE, on(Challenges.INVERSE_BATTLE), true);
    vi.spyOn(Battle.prototype, "getLevelForWave").mockReturnValue(30);
    const wave = { waveIndex: 12, battleType: BattleType.WILD as const, double: true };
    expect(new Battle(plain, wave).enemyLevels).toEqual([30, 30]);
    expect(new Battle(strong, wave).enemyLevels).toEqual([35, 35]);

    const { scene } = game;
    scene.gameMode = plain;
    const shields = scene.getEncounterBossSegments(30, 40, undefined, true);
    expect(scene.getEncounterBossSegments(31, 40)).toBe(0);
    scene.gameMode = strong;
    expect(scene.getEncounterBossSegments(30, 40, undefined, true)).toBe(shields + 1);
    // an enemy that is not a boss stays one
    expect(scene.getEncounterBossSegments(31, 40)).toBe(0);
  });

  it("Leaner Rewards: one reward choice fewer, and half the money of a wave", async () => {
    game.override.battleStyle("double").enemySpecies(SpeciesId.MAGIKARP).enemyAbility(AbilityId.BALL_FETCH);
    await game.classicMode.startBattle(SpeciesId.FEEBAS, SpeciesId.MILOTIC);
    const { scene } = game;
    const count = () => (new SelectModifierPhase() as unknown as { getModifierCount(): number }).getModifierCount();
    const money = () => {
      const before = scene.money;
      new MoneyRewardPhase(1).start();
      return scene.money - before;
    };
    vi.spyOn(scene.ui, "showText").mockImplementation(() => {});
    vi.spyOn(scene, "getWaveMoneyAmount").mockReturnValue(1001);

    scene.gameMode = createCoopGameMode(GameModes.CHALLENGE, on(Challenges.INVERSE_BATTLE), true);
    expect(count()).toBe(3);
    expect(money()).toBe(1001);
    scene.gameMode = createCoopGameMode(GameModes.CHALLENGE, on(Challenges.LEANER_REWARDS), true);
    expect(count()).toBe(2);
    expect(money()).toBe(500);
  });

  it("Enemies Hit Harder: our Pokémon take a quarter more from an enemy, nothing else changes", async () => {
    game.override
      .battleStyle("double")
      .startingLevel(100)
      .enemyLevel(100)
      .enemySpecies(SpeciesId.MAGIKARP)
      .enemyAbility(AbilityId.BALL_FETCH)
      .enemyMoveset(MoveId.SPLASH);
    await game.classicMode.startBattle(SpeciesId.SNORLAX, SpeciesId.BLISSEY);
    const { scene } = game;
    const [ours, partner] = scene.getPlayerField();
    const enemy = scene.getEnemyField()[0];
    const taken = (target: Pokemon, source: Pokemon) => {
      const before = target.hp;
      target.damageAndUpdate(40, { source, ignoreFaintPhase: true });
      return before - target.hp;
    };

    scene.gameMode = createCoopGameMode(GameModes.CHALLENGE, on(Challenges.INVERSE_BATTLE), true);
    expect(taken(ours, enemy)).toBe(40);
    scene.gameMode = createCoopGameMode(GameModes.CHALLENGE, on(Challenges.HARDER_HITS), true);
    expect(taken(ours, enemy)).toBe(50);
    // what our own side does, and what the enemy takes, stay as they were
    expect(taken(ours, partner)).toBe(40);
    expect(taken(enemy, ours)).toBe(40);
  });

  it("says it is new on the title screen until the end of 2026", () => {
    expect(coopTitleNews(Date.UTC(2026, 11, 6))).toBe("New: Hardcore Mode!");
    expect(coopTitleNews(Date.UTC(2027, 0, 1))).toBeNull();
  });
});
