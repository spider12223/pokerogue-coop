/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
  CELEBRATION_ENDS,
  CELEBRATION_GIFT_ID,
  celebrationGiftDue,
  giveCelebrationGift,
} from "#coop/save/celebration-gift";
import { VoucherType } from "#enums/voucher-type";
import { GameManager } from "#test/framework/game-manager";
import type { AppliedMigrators } from "#types/save-data";
import Phaser from "phaser";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** The celebration gift (D54): 3 Egg Vouchers and a Golden Egg Voucher, once per local account, until the end of 2026 */
describe("Co-op: the celebration gift", () => {
  let phaserGame: Phaser.Game;
  let game: GameManager;
  let shown: string[];
  const DURING = Date.UTC(2026, 11, 6);

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  beforeEach(() => {
    game = new GameManager(phaserGame);
    const { ui, gameData } = game.scene;
    shown = [];
    vi.spyOn(ui, "showText").mockImplementation((text, { callback } = {}) => {
      shown.push(text);
      callback?.();
    });
    vi.spyOn(ui, "setMode").mockResolvedValue();
    vi.spyOn(gameData, "saveSystem").mockResolvedValue(true);
    gameData.appliedMigrators = {};
  });

  it("is due once per account, until the end of 2026", () => {
    expect(celebrationGiftDue({}, DURING)).toBe(true);
    // (the gift's note shares the migrators' record, under a key of its own)
    expect(celebrationGiftDue({ [CELEBRATION_GIFT_ID]: DURING } as AppliedMigrators, DURING)).toBe(false);
    expect(celebrationGiftDue({}, CELEBRATION_ENDS - 1)).toBe(true);
    expect(celebrationGiftDue({}, CELEBRATION_ENDS)).toBe(false);
  });

  it("gives a local account 3 Egg Vouchers and a Golden one, says thanks, and keeps that it got them", async () => {
    const { gameData } = game.scene;
    const before = { ...gameData.voucherCounts };
    await giveCelebrationGift(true, DURING);
    expect(gameData.voucherCounts[VoucherType.REGULAR]).toBe(before[VoucherType.REGULAR] + 3);
    expect(gameData.voucherCounts[VoucherType.GOLDEN]).toBe(before[VoucherType.GOLDEN] + 1);
    expect(gameData.voucherCounts[VoucherType.PLUS]).toBe(before[VoucherType.PLUS]);
    expect(gameData.appliedMigrators[CELEBRATION_GIFT_ID]).toBe(DURING);
    expect(gameData.saveSystem).toHaveBeenCalledOnce();
    expect(shown).toEqual([
      "So many of you play co-op: thank you! A gift for you: 3 Egg Vouchers and a Golden Egg Voucher.",
    ]);

    // the next visit: nothing more
    await giveCelebrationGift(true, DURING + 1000);
    expect(gameData.voucherCounts[VoucherType.REGULAR]).toBe(before[VoucherType.REGULAR] + 3);
    expect(shown).toHaveLength(1);
  });

  it("gives nothing to a pokerogue.net account, nor after 2026", async () => {
    const { gameData } = game.scene;
    const before = { ...gameData.voucherCounts };
    await giveCelebrationGift(false, DURING);
    await giveCelebrationGift(true, CELEBRATION_ENDS);
    expect(gameData.voucherCounts).toEqual(before);
    expect(gameData.appliedMigrators[CELEBRATION_GIFT_ID]).toBeUndefined();
    expect(shown).toEqual([]);
  });
});
