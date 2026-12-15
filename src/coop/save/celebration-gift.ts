/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { globalScene } from "#app/global-scene";
import { bypassLogin, IS_TEST } from "#constants/app-constants";
import { coopText } from "#coop/ui/text";
import { UiMode } from "#enums/ui-mode";
import { VoucherType } from "#enums/voucher-type";
import type { AppliedMigrators } from "#types/save-data";

/**
 * The celebration gift (D54; Sam, 2026-12-06: "a lot of players have been playing"): every account that opens the game
 * before 2027 gets 3 Egg Vouchers and a Golden Egg Voucher, once. The account notes that it got it with its one-time
 * changes (`appliedMigrators`, as upstream's migrator that gave vouchers in 1.12.0.3), so the note goes with its file.
 * Local accounts only (the co-op website and pack): a deploy with pokerogue.net's accounts gives nothing.
 * @module
 */

/** The account's note that it got the gift */
export const CELEBRATION_GIFT_ID = "coop-celebration-2026-12";
/** The gift is given until the end of 2026 (UTC) */
export const CELEBRATION_ENDS = Date.UTC(2027, 0, 1);
const GIFT: readonly (readonly [VoucherType, number])[] = [
  [VoucherType.REGULAR, 3],
  [VoucherType.GOLDEN, 1],
];

/** When the gift is given: the account's own record, never read by a run */
function clock(): number {
  return Date.now();
}

/** @returns Whether an account with these one-time changes gets the gift at this time */
export function celebrationGiftDue(applied: AppliedMigrators, now: number): boolean {
  return now < CELEBRATION_ENDS && applied[CELEBRATION_GIFT_ID] === undefined;
}

/**
 * Give the gift before the title menu, when it is due, and thank the player
 * @param localAccount - Whether the account lives in this browser (default: `bypassLogin`; not in the game's tests, whose
 *   local accounts would each get it at their title)
 * @returns Resolves once the player read the thanks; at once when nothing is given
 */
export function giveCelebrationGift(localAccount = bypassLogin && !IS_TEST, now = clock()): Promise<void> {
  const { gameData, ui } = globalScene;
  if (!localAccount || !celebrationGiftDue(gameData.appliedMigrators, now)) {
    return Promise.resolve();
  }
  for (const [type, count] of GIFT) {
    gameData.voucherCounts[type] += count;
  }
  gameData.appliedMigrators[CELEBRATION_GIFT_ID] = now;
  void gameData.saveSystem();
  return new Promise<void>(resolve => {
    void ui.setMode(UiMode.MESSAGE).then(() =>
      ui.showText(
        coopText(
          "celebrationGift",
          "So many of you play co-op: thank you! A gift for you: 3 Egg Vouchers and a Golden Egg Voucher.",
        ),
        {
          callback: () => {
            ui.clearText();
            resolve();
          },
          prompt: true,
        },
      ),
    );
  });
}
