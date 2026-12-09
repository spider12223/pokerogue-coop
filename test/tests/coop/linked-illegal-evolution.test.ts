/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ownerOf } from "#coop/decisions/control";
import { AbilityId } from "#enums/ability-id";
import { MoveId } from "#enums/move-id";
import { SpeciesId } from "#enums/species-id";
import { advanceTo, queueTurnCommands } from "#test/helpers/coop-harness";
import { attackCommand, type LinkedRun, openLinkedRun } from "#test/helpers/coop-linked";
import Phaser from "phaser";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A Pokémon on the field that the run's challenge no longer allows (it evolved into a type a Mono Type run forbids) has
 * to leave at the start of the next turn (DECISIONS D7): it is replaced as a fainted one is, from its owner's bench, else
 * the partner's. One real client, a scripted partner at the other end of the link.
 */

const SIX = [
  SpeciesId.BULBASAUR,
  SpeciesId.SQUIRTLE,
  SpeciesId.CHARMANDER,
  SpeciesId.PIKACHU,
  SpeciesId.MACHOP,
  SpeciesId.GEODUDE,
];

describe("Co-op: a Pokémon the challenge no longer allows leaves the field (D7)", () => {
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

  it("with nothing legal on its owner's bench, the partner's bench refills the slot", async () => {
    run = await openLinkedRun(phaserGame, {
      seat: "host",
      species: SIX,
      starterOwners: ["host", "guest", "host", "guest", "host", "guest"],
      configure: game =>
        game.override
          .enemySpecies(SpeciesId.MAGIKARP)
          .enemyAbility(AbilityId.BALL_FETCH)
          .enemyMoveset(MoveId.SPLASH)
          .enemyLevel(100),
      policy: {
        auto: ["TURN_COMMANDS", "FAINT_SWITCH", "PIVOT_SWITCH"],
        commands: (_pokemon, slot) => attackCommand(run!.ctx.game, slot, MoveId.SAND_ATTACK),
      },
    });
    const { ctx, session } = run;
    const { scene } = ctx.game;
    await advanceTo(ctx, ["CommandPhase"]);

    // The host's lead evolved into something the challenge forbids, and nothing on the host's bench is allowed either
    const party = scene.getPlayerParty();
    const [lead] = party;
    for (const pokemon of party.filter(member => ownerOf(member) === "host")) {
      vi.spyOn(pokemon, "isAllowedInBattle").mockReturnValue(false);
    }
    queueTurnCommands(ctx);
    expect(await advanceTo(ctx, ["TurnInitPhase"])).toBe("TurnInitPhase");
    // The switch is settled before the turn's commands: the next command phase already has the new Pokémon
    expect(await advanceTo(ctx, ["CommandPhase"])).toBe("CommandPhase");

    const inSlot = scene.getPlayerField()[0];
    expect(inSlot).not.toBe(lead);
    expect(lead.isOnField()).toBe(false);
    // the guest's first legal bench Pokémon came in
    expect(ownerOf(inSlot)).toBe("guest");
    expect(inSlot.species.speciesId).toBe(SpeciesId.PIKACHU);
    expect(run.partner.answeredKeys.some(key => key.includes("FAINT_SWITCH"))).toBe(true);
    expect(session.desyncMessage).toBeNull();
  });
});
