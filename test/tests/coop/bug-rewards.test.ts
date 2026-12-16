/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { BUG_TICKET_KEY } from "#coop/bugs/bug-ticket";
import { BUG_REWARD_PREFIX, giveBugRewards } from "#coop/save/bug-rewards";
import { EggSourceType } from "#enums/egg-source-types";
import { VoucherType } from "#enums/voucher-type";
import { GameManager } from "#test/framework/game-manager";
import Phaser from "phaser";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rewards for bug reports (DECISIONS D58): the title gives, once, what the board says this browser's reports earned.
 */

const NOW = Date.UTC(2026, 11, 16);
const TICKET = "a".repeat(64);

describe("Rewards for bug reports (D58)", () => {
  let phaserGame: Phaser.Game;
  let game: GameManager;
  let shown: string[];

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  beforeEach(() => {
    game = new GameManager(phaserGame);
    const { ui, gameData } = game.scene;
    shown = [];
    vi.spyOn(ui, "showText").mockImplementation((text, { callback } = {}) => {
      // (the English text may have typographic apostrophes)
      shown.push(text.replaceAll("’", "'"));
      callback?.();
    });
    vi.spyOn(ui, "setMode").mockResolvedValue();
    vi.spyOn(gameData, "saveSystem").mockResolvedValue(true);
    gameData.appliedMigrators = {};
    gameData.eggs = [];
    localStorage.setItem(BUG_TICKET_KEY, TICKET);
  });

  afterEach(() => {
    localStorage.removeItem(BUG_TICKET_KEY);
  });

  it("gives a normal reward once: an Egg Voucher Premium, and says thanks", async () => {
    const { gameData } = game.scene;
    const before = { ...gameData.voucherCounts };
    const board = vi.fn(async (_ticket: string) => [{ id: 12, reward: "small" }]);

    await giveBugRewards(board, true, NOW);
    expect(board).toHaveBeenCalledWith(TICKET);
    expect(gameData.voucherCounts[VoucherType.PREMIUM]).toBe(before[VoucherType.PREMIUM] + 1);
    expect(gameData.appliedMigrators[`${BUG_REWARD_PREFIX}12` as never]).toBe(NOW);
    expect(gameData.saveSystem).toHaveBeenCalledOnce();
    expect(shown).toEqual(["Thanks for bug report #12! It's fixed: here is an Egg Voucher Premium."]);

    // the next title: nothing more
    await giveBugRewards(board, true, NOW + 1000);
    expect(gameData.voucherCounts[VoucherType.PREMIUM]).toBe(before[VoucherType.PREMIUM] + 1);
    expect(shown).toHaveLength(1);
  });

  it("gives a big one an Egg Voucher Gold and an egg that hatches shiny, and waits while the egg list is full", async () => {
    const { gameData } = game.scene;
    const before = { ...gameData.voucherCounts };
    const board = async () => [{ id: 7, reward: "big" }];
    gameData.eggs = Array.from({ length: 99 }, () => ({}) as never);

    await giveBugRewards(board, true, NOW);
    expect(gameData.voucherCounts).toEqual(before);
    expect(gameData.eggs).toHaveLength(99);
    expect(gameData.appliedMigrators[`${BUG_REWARD_PREFIX}7` as never]).toBeUndefined();
    expect(shown).toEqual(["Your reward for bug report #7 includes an egg: make room in your egg list to get it."]);

    gameData.eggs = [];
    shown = [];
    await giveBugRewards(board, true, NOW);
    expect(gameData.voucherCounts[VoucherType.GOLDEN]).toBe(before[VoucherType.GOLDEN] + 1);
    expect(gameData.eggs).toHaveLength(1);
    expect(gameData.eggs[0].isShiny).toBe(true);
    expect(gameData.eggs[0].sourceType).toBe(EggSourceType.EVENT);
    expect(shown).toEqual([
      "Thanks for bug report #7! It's fixed: here is an Egg Voucher Gold and an egg that will hatch shiny.",
    ]);
  });

  it("asks nothing without a ticket or a local account, and goes on when the board can't answer", async () => {
    const { gameData } = game.scene;
    const before = { ...gameData.voucherCounts };
    const board = vi.fn(async () => [{ id: 3, reward: "small" }]);

    await giveBugRewards(board, false, NOW);
    localStorage.removeItem(BUG_TICKET_KEY);
    await giveBugRewards(board, true, NOW);
    expect(board).not.toHaveBeenCalled();

    localStorage.setItem(BUG_TICKET_KEY, TICKET);
    await giveBugRewards(
      async () => {
        throw new Error("offline");
      },
      true,
      NOW,
    );
    // what the board sends is checked: nothing that is not a reward is given
    await giveBugRewards(
      async () =>
        [
          { id: 4, reward: "huge" },
          { id: -1, reward: "small" },
        ] as never,
      true,
      NOW,
    );
    expect(gameData.voucherCounts).toEqual(before);
    expect(shown).toEqual([]);
  });
});
