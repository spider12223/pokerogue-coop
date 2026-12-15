/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { GameMode } from "#app/game-mode";
import { globalScene } from "#app/global-scene";
import { type CoopSession, getCoopSession } from "#coop/session";
import { coopText } from "#coop/ui/text";
import { modifierTypes } from "#data/data-lists";
import type { Challenges } from "#enums/challenges";
import { UiMode } from "#enums/ui-mode";

/**
 * Co-op's Hardcore mode (DECISIONS D55): a challenge run whose host flips toggles (the game's challenges and three of
 * co-op's) while the others watch. Every toggle on counts 1; every 2 give a buff, one of the game's items; the run pays Egg
 * Vouchers when the host cashes out at a milestone, or wins.
 * @module
 */

/** The host's Start needs this many toggles on */
export const MIN_HARDCORE_TOGGLES = 2;
/** After these waves are won, the host cashes out or goes on */
export const HARDCORE_MILESTONES: readonly number[] = [50, 100, 150];
/** The last wave of the run (Classic's) */
export const HARDCORE_LAST_WAVE = 200;

/** The buffs: each is one of the game's items (`modifierTypes`), given to the team before the first wave */
export const HARDCORE_BUFFS = [
  "SHINY_CHARM",
  "ABILITY_CHARM",
  "AMULET_COIN",
  "EXP_CHARM",
  "HEALING_CHARM",
  "CATCHING_CHARM",
  "GOLDEN_POKEBALL",
  "LOCK_CAPSULE",
] as const;
export type HardcoreBuff = (typeof HARDCORE_BUFFS)[number];

/** Enemies Hit Harder: what our Pokémon take, times this */
export const DAMAGE_TAKEN_FACTOR = 1.25;
/** Stronger Enemies: levels more for every enemy (a boss also gets one more shield) */
export const ENEMY_LEVEL_BONUS = 5;
/** Leaner Rewards: the money of a wave, times this */
export const MONEY_FACTOR = 0.5;

/** @returns Whether this co-op run is a Hardcore run */
export function isHardcoreRun(): boolean {
  return getCoopSession()?.runMode === "hardcore";
}

/** @returns Whether a toggle of co-op's own is on in this run (only a Hardcore run has them) */
export function hardcoreOn(toggle: Challenges, mode: GameMode = globalScene.gameMode): boolean {
  return mode.isCoop && mode.hasChallenge(toggle);
}

/** @returns How many toggles are on */
export function hardcoreToggles(mode: GameMode = globalScene.gameMode): number {
  return mode.challenges.filter(challenge => challenge.value !== 0).length;
}

/** @returns How many buffs this many toggles give: one for every 2 (at most every buff once) */
export function hardcoreBuffCount(toggles: number): number {
  return Math.min(Math.floor(toggles / 2), HARDCORE_BUFFS.length);
}

/**
 * Draw the buffs of this many toggles, without repeats
 * @param pick - A whole number from 0 to below the number given
 */
export function drawHardcoreBuffs(toggles: number, pick: (below: number) => number): HardcoreBuff[] {
  const pool: HardcoreBuff[] = [...HARDCORE_BUFFS];
  const drawn: HardcoreBuff[] = [];
  for (let i = 0; i < hardcoreBuffCount(toggles); i++) {
    drawn.push(pool.splice(pick(pool.length), 1)[0]);
  }
  return drawn;
}

/** Host only: the buffs of this many toggles, drawn as the host draws the run's seed; they travel to the others (D3) */
export function drawHostBuffs(toggles: number): HardcoreBuff[] {
  return drawHardcoreBuffs(toggles, below => Math.floor(Math.random() * below));
}

/** Host, as the run starts: a Hardcore run's buffs, drawn on the Hardcore screen (or now, for a run played again) */
export function hardcoreBuffsAtStart(session: CoopSession): HardcoreBuff[] {
  if (session.runMode !== "hardcore") {
    return [];
  }
  return isHardcoreBuffs(session.hardcoreBuffs) && session.hardcoreBuffs.length > 0
    ? [...session.hardcoreBuffs]
    : drawHostBuffs(session.challenges.filter(challenge => challenge.value !== 0).length);
}

/** @returns The buff's name: its item's */
export function hardcoreBuffName(buff: HardcoreBuff): string {
  return modifierTypes[buff]().name;
}

/** The run starts: the team gets its buffs' items, in the order drawn (the same on every client) */
export function giveHardcoreBuffs(buffs: readonly unknown[]): void {
  for (const buff of buffs) {
    if ((HARDCORE_BUFFS as readonly unknown[]).includes(buff)) {
      const modifier = modifierTypes[buff as HardcoreBuff]().newModifier();
      if (modifier !== null) {
        globalScene.addModifier(modifier, true, false, false, true);
      }
    }
  }
}

/** Every player, once the host started on the Hardcore screen: the buffs drawn, read before the starter select */
export function showHardcoreBuffs(buffs: readonly HardcoreBuff[], then: () => void): void {
  const { ui } = globalScene;
  void ui.setMode(UiMode.MESSAGE).then(() =>
    ui.showText(
      coopText("hardcoreBuffs", "The run's buffs: {{buffs}}.", { buffs: buffs.map(hardcoreBuffName).join(", ") }),
      {
        callback: () => {
          ui.clearText();
          then();
        },
        prompt: true,
      },
    ),
  );
}

export function isHardcoreBuffs(value: unknown): value is HardcoreBuff[] {
  return (
    Array.isArray(value)
    && value.length <= HARDCORE_BUFFS.length
    && value.every(buff => (HARDCORE_BUFFS as readonly unknown[]).includes(buff))
    && new Set(value).size === value.length
  );
}

/** `CASH_OUT` (D55): after a milestone wave, whether the run ends with its reward (`true`) or goes on (`false`) */
export interface CashOutPayload {
  cashOut: boolean;
}

export function isCashOutPayload(value: unknown): value is CashOutPayload {
  return (
    typeof value === "object" && value !== null && typeof (value as Record<string, unknown>)["cashOut"] === "boolean"
  );
}

/**
 * @returns The Egg Vouchers each player gets for this many toggles: cashing out after a milestone wave (1, 2 or 4 times
 * one for every 2 toggles), or winning the last wave (8 times); 0 for any other wave
 */
export function hardcoreVouchers(toggles: number, wave: number): number {
  const base = Math.floor(toggles / 2);
  const milestone = HARDCORE_MILESTONES.indexOf(wave);
  if (milestone >= 0) {
    return base * 2 ** milestone;
  }
  return wave === HARDCORE_LAST_WAVE ? base * 2 ** HARDCORE_MILESTONES.length : 0;
}
