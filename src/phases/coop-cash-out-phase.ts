/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { globalScene } from "#app/global-scene";
import { Phase } from "#app/phase";
import { coopDecide, coopText, reportBridgeError } from "#coop/decisions/bridge";
import { deciderOf } from "#coop/decisions/control";
import { cashOutKey } from "#coop/decisions/decision-keys";
import type { Seat } from "#coop/protocol";
import { type CashOutPayload, hardcoreToggles, hardcoreVouchers, isCashOutPayload } from "#coop/rules/hardcore";
import { getCoopSession } from "#coop/session";
import { UiMode } from "#enums/ui-mode";
import { VoucherType } from "#enums/voucher-type";
import { AddVoucherModifierType } from "#modifiers/modifier-type";
import type { OptionSelectItem } from "#types/ui-types";

/**
 * A Hardcore run's milestone (DECISIONS D55): the wave was won, and the host cashes out (the run ends, each player gets the
 * milestone's Egg Vouchers) or goes on for a reward twice as big at the next one (`CASH_OUT`). The others wait, and may take
 * the question over (D17). Without a network there is nobody to ask: the run goes on.
 */
export class CoopCashOutPhase extends Phase {
  public readonly phaseName = "CoopCashOutPhase";

  public override start(): void {
    super.start();
    const session = getCoopSession();
    const link = session?.link ?? null;
    if (session == null || link === null || link.isClosed) {
      this.end();
      return;
    }
    const wave = globalScene.currentBattle.waveIndex;
    // The reward as the game names it ("2× Egg Voucher")
    const reward = new AddVoucherModifierType(VoucherType.REGULAR, hardcoreVouchers(hardcoreToggles(), wave)).name;
    const decider = deciderOf({ kind: "CASH_OUT" }) as Seat;
    // A decision of a world that was reloaded meanwhile (a rejoin) belongs to the abandoned phase
    const epoch = link.epoch;
    coopDecide<CashOutPayload>({
      key: cashOutKey(wave),
      decider,
      ask: () => askCashOut(wave, reward),
      wait: () => {
        const { ui } = globalScene;
        ui.setMode(UiMode.MESSAGE);
        ui.showText(
          coopText("cashOutWait", "{{host}} is deciding whether to cash out ({{reward}} each)…", {
            host: session.nameOf(decider),
            reward,
          }),
          null,
          undefined,
          null,
          false,
        );
      },
      isPayload: isCashOutPayload,
    })
      .then(decision => {
        if (link.epoch !== epoch) {
          return;
        }
        globalScene.ui.clearText();
        if (decision.payload.cashOut) {
          globalScene.phaseManager.clearPhaseQueue();
          globalScene.phaseManager.pushNew("GameOverPhase", false, wave);
        }
        this.end();
      })
      .catch(error => reportBridgeError(error));
  }
}

/** The host's question at a milestone: cash out now, or go on for twice the reward */
function askCashOut(wave: number, reward: string): Promise<CashOutPayload> {
  const { ui } = globalScene;
  return new Promise(resolve => {
    const choose =
      (cashOut: boolean): (() => boolean) =>
      () => {
        ui.setMode(UiMode.MESSAGE);
        resolve({ cashOut });
        return true;
      };
    const options: OptionSelectItem[] = [
      { label: coopText("cashOut", "Cash out"), handler: choose(true) },
      { label: coopText("cashOutContinue", "Continue"), handler: choose(false) },
    ];
    ui.setMode(UiMode.MESSAGE);
    ui.showText(
      coopText(
        "cashOutAsk",
        "Wave {{wave}} cleared! Cash out now for {{reward}} each, or continue for double at the next milestone? A wipe gives nothing.",
        { wave, reward },
      ),
      null,
      // (a press meant for the last message does not choose)
      () => ui.setModeWithoutClear(UiMode.OPTION_SELECT, { options, yOffset: 48, inputDelay: 1000 }),
      null,
      false,
    );
  });
}
