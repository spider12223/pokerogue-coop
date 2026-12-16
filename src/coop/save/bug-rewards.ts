/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { globalScene } from "#app/global-scene";
import { bypassLogin, IS_TEST } from "#constants/app-constants";
import { bugTicket } from "#coop/bugs/bug-ticket";
import { bugsUrlFor, relayUrlFor } from "#coop/transport/relay-url";
import { coopText } from "#coop/ui/text";
import { Egg } from "#data/egg";
import { EggSourceType } from "#enums/egg-source-types";
import { UiMode } from "#enums/ui-mode";
import { VoucherType } from "#enums/voucher-type";

/**
 * Rewards for bug reports (DECISIONS D58). The owner's private tool rewards a report; at the title, the game of the
 * browser that sent it asks the board with its ticket, gives each reward once and keeps that it did in the account
 * (`appliedMigrators`, as the celebration gift: D54).
 */

/** The account's record of a report's reward: `coop-bug-reward-<id>` → when it was given */
export const BUG_REWARD_PREFIX = "coop-bug-reward-";

/** A full egg list (as the egg machine and the candy shop count it) */
const EGGS_MAX = 99;
/** How long the title waits for the board */
const BOARD_WAIT_MS = 3000;

/** A report's reward, as the board sends it */
export interface BugReward {
  id: number;
  reward: string;
}

/** The rewards of this ticket's reports, from the board; none where the game has no board (the pack, a dev server) */
async function askBoard(ticket: string): Promise<readonly BugReward[]> {
  const relay = import.meta.env.VITE_COOP_RELAY_URL;
  if (relay === undefined || relay.trim() === "") {
    return [];
  }
  const response = await fetch(`${bugsUrlFor(relayUrlFor(relay, window.location))}/rewards`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // (in the body: a ticket in a URL could end up in logs)
    body: JSON.stringify({ ticket }),
    signal: AbortSignal.timeout(BOARD_WAIT_MS),
  });
  const answer: unknown = response.ok ? await response.json() : null;
  const rewards = (answer as { rewards?: unknown } | null)?.rewards;
  return Array.isArray(rewards) ? rewards : [];
}

/** Say one line and wait for the player to read it */
function say(text: string): Promise<void> {
  const { ui } = globalScene;
  return new Promise<void>(resolve => {
    void ui.setMode(UiMode.MESSAGE).then(() =>
      ui.showText(text, {
        callback: () => {
          ui.clearText();
          resolve();
        },
        prompt: true,
      }),
    );
  });
}

/**
 * Give the rewards of this browser's bug reports that the account has not had yet, at the title
 * @param fetchRewards - Asks the board (the tests give their own)
 * @param localAccount - Whether the account lives in this browser (default: `bypassLogin`; not in the game's tests)
 * @returns Resolves once the player read the thanks; at once when there is nothing to give, or no answer
 */
export async function giveBugRewards(
  fetchRewards: (ticket: string) => Promise<readonly BugReward[]> = askBoard,
  localAccount = bypassLogin && !IS_TEST,
  now = Date.now(),
): Promise<void> {
  const ticket = localAccount ? bugTicket(localStorage, false) : null;
  if (ticket === null) {
    return;
  }
  let rewards: readonly BugReward[];
  try {
    rewards = await fetchRewards(ticket);
  } catch {
    // The board is away: the rewards wait for the next title
    return;
  }
  const { gameData } = globalScene;
  const given: string[] = [];
  const waiting: string[] = [];
  for (const { id, reward } of rewards) {
    const key = `${BUG_REWARD_PREFIX}${id}` as keyof typeof gameData.appliedMigrators;
    if (!Number.isSafeInteger(id) || id < 1 || (reward !== "small" && reward !== "big")) {
      continue;
    }
    if (gameData.appliedMigrators[key] !== undefined) {
      continue;
    }
    if (reward === "big" && gameData.eggs.length >= EGGS_MAX) {
      waiting.push(
        coopText(
          "bugRewardRoom",
          "Your reward for bug report #{{id}} includes an egg: make room in your egg list to get it.",
          { id },
        ),
      );
      continue;
    }
    if (reward === "big") {
      gameData.voucherCounts[VoucherType.GOLDEN]++;
      new Egg({ sourceType: EggSourceType.EVENT, isShiny: true }).addEggToGameData();
    } else {
      gameData.voucherCounts[VoucherType.PREMIUM]++;
    }
    gameData.appliedMigrators[key] = now;
    given.push(
      reward === "big"
        ? coopText(
            "bugRewardBig",
            "Thanks for bug report #{{id}}! It's fixed: here is an Egg Voucher Gold and an egg that will hatch shiny.",
            { id },
          )
        : coopText("bugReward", "Thanks for bug report #{{id}}! It's fixed: here is an Egg Voucher Premium.", { id }),
    );
  }
  if (given.length > 0) {
    void gameData.saveSystem();
  }
  for (const line of [...given, ...waiting]) {
    await say(line);
  }
}
