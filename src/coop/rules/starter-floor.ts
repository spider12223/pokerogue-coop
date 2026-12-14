/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { VALUE_REDUCTION_MAX } from "#app/constants";
import { globalScene } from "#app/global-scene";
import { speciesDataRegistry } from "#app/global-species-data-registry";
import type { CoopStarter } from "#coop/protocol";
import { allMoves } from "#data/data-lists";
import type { PokemonSpeciesData } from "#types/pokemon-species";
import type { StarterSpeciesId } from "#types/starter-species-id";

/**
 * The least a party of starters can cost, on any account: every candy reduction bought (DECISIONS D3). Each player reports
 * the cost of their own party; the host refuses one below this (a modified client).
 * @returns `null` when a starter is not one the game can start with: no such starter species, form or move
 */
export function starterFloor(starters: readonly CoopStarter[]): number | null {
  let floor = 0;
  for (const starter of starters) {
    const data = speciesDataRegistry.getSpeciesData(starter.speciesId) as PokemonSpeciesData | undefined;
    if (data?.starterCost === undefined || starter.formIndex >= Math.max(1, data.species.forms.length)) {
      return null;
    }
    if (starter.moveset?.some(move => allMoves[move] === undefined)) {
      return null;
    }
    floor += globalScene.gameData.getSpeciesStarterValue(starter.speciesId as StarterSpeciesId, VALUE_REDUCTION_MAX);
  }
  return floor;
}
