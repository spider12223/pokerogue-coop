/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CoopStarter } from "#coop/protocol";
import { starterFloor } from "#coop/rules/starter-floor";
import { SpeciesId } from "#enums/species-id";
import { GameManager } from "#test/framework/game-manager";
import Phaser from "phaser";
import { beforeAll, describe, expect, it } from "vitest";

const starter = (speciesId: number, extra: Partial<CoopStarter> = {}): CoopStarter => ({
  speciesId,
  shiny: false,
  variant: 0,
  formIndex: 0,
  abilityIndex: 0,
  passive: false,
  nature: 0,
  pokerus: false,
  ivs: [31, 31, 31, 31, 31, 31],
  ...extra,
});

describe("Co-op: the least a partner's party can cost", () => {
  beforeAll(() => {
    new GameManager(new Phaser.Game({ type: Phaser.HEADLESS }));
  });

  it("is each starter's cost with every candy reduction bought: three legendaries are far from free", () => {
    // even with every reduction, more than the 15 points two players share
    const floor = starterFloor([starter(SpeciesId.MEWTWO), starter(SpeciesId.LUGIA), starter(SpeciesId.RAYQUAZA)]);
    expect(floor).toBeGreaterThan(15);
    expect(starterFloor([starter(SpeciesId.BULBASAUR)])).toBeGreaterThan(0);
  });

  it("is null for what the game cannot start with: no such species, a non-starter, a form or move that does not exist", () => {
    expect(starterFloor([starter(99_999)])).toBeNull();
    expect(starterFloor([starter(SpeciesId.IVYSAUR)])).toBeNull();
    expect(starterFloor([starter(SpeciesId.BULBASAUR, { formIndex: 5 })])).toBeNull();
    expect(starterFloor([starter(SpeciesId.BULBASAUR, { moveset: [99_999] })])).toBeNull();
  });
});
