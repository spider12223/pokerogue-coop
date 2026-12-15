/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { deciderOf } from "#coop/decisions/control";
import { cashOutKey } from "#coop/decisions/decision-keys";
import { keyId } from "#coop/protocol";
import { Button } from "#enums/buttons";
import { Challenges } from "#enums/challenges";
import { MoveId } from "#enums/move-id";
import { SpeciesId } from "#enums/species-id";
import { UiMode } from "#enums/ui-mode";
import { VoucherType } from "#enums/voucher-type";
import { GameOverModifierRewardPhase } from "#phases/game-over-modifier-reward-phase";
import { advanceTo, queueTurnCommands } from "#test/helpers/coop-harness";
import {
  attackCommand,
  type LinkedRun,
  type LinkedScenario,
  openLinkedRun,
  playToRunEnd,
  restorePp,
} from "#test/helpers/coop-linked";
import type { OptionSelectUiHandler } from "#ui/option-select-ui-handler";
import Phaser from "phaser";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A Hardcore run's milestone and end (DECISIONS D55): after wave 50 is won the host cashes out (the run ends, each player
 * gets the vouchers on their own account) or goes on; a wipe ends the run with nothing, and there is no retry. One real
 * client, a scripted partner at the other end of the link.
 */

const SIX = [
  SpeciesId.BULBASAUR,
  SpeciesId.SQUIRTLE,
  SpeciesId.CHARMANDER,
  SpeciesId.PIKACHU,
  SpeciesId.MACHOP,
  SpeciesId.GEODUDE,
];
const ALTERNATING = ["host", "guest", "host", "guest", "host", "guest"] as const;
/** Two toggles: one voucher each at wave 50 */
const TOGGLES = [Challenges.HARDER_HITS, Challenges.LEANER_REWARDS].map(id => ({ id, value: 1, severity: 0 }));

describe("Co-op: a Hardcore run's cash out (D55)", () => {
  let phaserGame: Phaser.Game;
  let run: LinkedRun | null = null;

  beforeAll(() => {
    phaserGame = new Phaser.Game({ type: Phaser.HEADLESS });
  });

  afterEach(() => {
    run?.close();
    run = null;
    vi.restoreAllMocks();
  });

  /** A Hardcore run at wave 50, whose weak boss falls to a few Bites */
  async function start(overrides: Partial<LinkedScenario> = {}): Promise<LinkedRun> {
    run = await openLinkedRun(phaserGame, {
      seat: "host",
      species: SIX,
      starterOwners: [...ALTERNATING],
      configure: game =>
        game.override.startingWave(50).startingLevel(100).enemyLevel(5).enemySpecies(SpeciesId.RATTATA),
      names: { mine: "Sam", theirs: "Alex" },
      retry: "menu",
      scenario: { hardcore: true, challenges: TOGGLES },
      ...overrides,
      policy: {
        auto: ["TURN_COMMANDS", "FAINT_SWITCH", "LEARN_MOVE", "EVOLUTION_CANCEL"],
        commands: (_pokemon, slot) => attackCommand(run!.ctx.game, slot, MoveId.BITE),
        ...overrides.policy,
      },
    });
    return run;
  }

  /** Play wave 50 until it is won and its cash out is next */
  async function winMilestone(r: LinkedRun): Promise<void> {
    const { ctx } = r;
    for (let turn = 0; turn < 10; turn++) {
      if ((await advanceTo(ctx, ["CommandPhase", "CoopCashOutPhase"])) === "CoopCashOutPhase") {
        return;
      }
      restorePp(ctx.game);
      queueTurnCommands(ctx);
      if ((await advanceTo(ctx, ["TurnInitPhase", "CoopCashOutPhase"])) === "CoopCashOutPhase") {
        return;
      }
    }
    throw new Error("wave 50 was not won in 10 turns");
  }

  /** The texts the real client shows from now on */
  function spyOnTexts(r: LinkedRun): string[] {
    const { ui } = r.ctx.game.scene;
    const shown: string[] = [];
    const showText = ui.showText.bind(ui);
    vi.spyOn(ui, "showText").mockImplementation((text, ...rest) => {
      shown.push(text);
      return showText(text, ...rest);
    });
    return shown;
  }

  it("(a) the host cashes out: the run ends, and each player gets the milestone's vouchers", async () => {
    const r = await start();
    const { game } = r.ctx;
    const vouchers = game.scene.gameData.voucherCounts[VoucherType.REGULAR];
    const shown = spyOnTexts(r);
    expect(deciderOf({ kind: "CASH_OUT" })).toBe("host");

    await winMilestone(r);
    const next = advanceTo(r.ctx, ["CommandPhase", "PostGameOverPhase"]);
    next.catch(() => undefined);
    const { scene } = game;
    await vi.waitUntil(
      () => scene.phaseManager.getCurrentPhase().is("CoopCashOutPhase") && scene.ui.mode === UiMode.OPTION_SELECT,
      { interval: 5, timeout: 6000 },
    );
    expect(shown).toContain(
      "Wave 50 cleared! Cash out now for 1× Egg Voucher each, or continue for double at the next milestone? A wipe gives nothing.",
    );
    const handler = scene.ui.getHandler() as OptionSelectUiHandler;
    const internals = handler as unknown as { blockInput: boolean; config: { options: { label: string }[] } };
    expect(internals.config.options.map(option => option.label)).toEqual(["Cash out", "Continue"]);
    await vi.waitUntil(() => !internals.blockInput, { interval: 10, timeout: 4000 });
    // what each account save had, and which saves came before the line that tells the vouchers
    const { gameData } = scene;
    const saves: number[] = [];
    const saveSystem = gameData.saveSystem.bind(gameData);
    vi.spyOn(gameData, "saveSystem").mockImplementation(() => {
      saves.push(gameData.voucherCounts[VoucherType.REGULAR]);
      return saveSystem();
    });
    let savedBeforeLine: number[] | null = null;
    const lineStart = GameOverModifierRewardPhase.prototype.start;
    vi.spyOn(GameOverModifierRewardPhase.prototype, "start").mockImplementation(function (
      this: GameOverModifierRewardPhase,
    ) {
      savedBeforeLine ??= [...saves];
      return lineStart.call(this);
    });
    handler.setCursor(0);
    handler.processInput(Button.ACTION);

    expect(await next).toBe("PostGameOverPhase");
    expect(game.scene.gameData.voucherCounts[VoucherType.REGULAR]).toBe(vouchers + 1);
    // saved with the account before the line waits for a press: a tab closed there keeps them (the run's file is gone)
    expect(savedBeforeLine).toContain(vouchers + 1);
    expect(game.scene.currentBattle.waveIndex).toBe(50);
    expect(r.session.desyncMessage).toBeNull();
  });

  it("(b) the guest waits for the host, who goes on: the run goes on to the wave's end", async () => {
    const r = await start({
      seat: "guest",
      names: { mine: "Alex", theirs: "Sam" },
      policy: { other: key => (key.kind === "CASH_OUT" ? { cashOut: false } : undefined) },
    });
    const { game } = r.ctx;
    const vouchers = game.scene.gameData.voucherCounts[VoucherType.REGULAR];
    const shown = spyOnTexts(r);

    await winMilestone(r);
    expect(await advanceTo(r.ctx, ["EggLapsePhase", "GameOverPhase"])).toBe("EggLapsePhase");
    expect(shown).toContain("Sam is deciding whether to cash out (1× Egg Voucher each)…");
    expect(r.partner.answeredKeys).toContain(keyId(cashOutKey(50)));
    expect(game.scene.gameData.voucherCounts[VoucherType.REGULAR]).toBe(vouchers);
    expect(r.session.desyncMessage).toBeNull();
  });

  it("(c) a wipe ends the run with nothing: the host is not asked to retry", async () => {
    const r = await start({
      configure: game => game.override.startingWave(12).startingLevel(40),
      faints: [1, 2, 3].map(turn => ({ wave: 12, turn, slots: [0, 1] as (0 | 1)[] })),
      policy: { commands: (_pokemon, slot) => attackCommand(run!.ctx.game, slot, MoveId.MEMENTO) },
    });
    const { game } = r.ctx;
    const vouchers = game.scene.gameData.voucherCounts[VoucherType.REGULAR];

    expect(await playToRunEnd(r)).toBe(false);
    // with `retry: "menu"` a retry question would wait for an answer here, and the run would not end
    expect(await advanceTo(r.ctx, ["CommandPhase", "PostGameOverPhase"])).toBe("PostGameOverPhase");
    expect(r.partner.resyncs).toHaveLength(0);
    expect(game.scene.gameData.voucherCounts[VoucherType.REGULAR]).toBe(vouchers);
  });
});
