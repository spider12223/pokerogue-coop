/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { globalScene } from "#app/global-scene";
import { isDebugBatch } from "#coop/debug/actions";
import { isCatchReleasePayload } from "#coop/decisions/prompt-payloads";
import { isSidePickPayload } from "#coop/decisions/turn-commands";
import type { DecisionKey, Seat } from "#coop/protocol";
import { isCashOutPayload } from "#coop/rules/hardcore";
import { isMeChoice } from "#coop/rules/me-choice";
import { isPartyEdit, pokemonOfEdit } from "#coop/rules/party-edit";
import { isRetryPayload } from "#coop/rules/retry";
import { isValidRewardProposal } from "#coop/rules/reward-actions";
import { checkTradeProposal, isTradeDonePayload, isTradeProposePayload } from "#coop/rules/trade";
import { getCoopSession } from "#coop/session";

/**
 * The host's check of what a proposal carries (the sequencer's `validatePayload`). A proposal that fails is never
 * sequenced; its author is told it was `invalid`.
 * - the reward screen: an action of the key's kind, and an item moved only from the author's own Pokémon (D9)
 * - a release for a catch: only one of the author's own Pokémon (D10)
 * - a trade (D11): a proposal gives one of the author's own Pokémon, wants one of the partner's, and a gift makes the
 *   counts more equal; the answers carry nothing; "done" says which
 * - a party edit (D28): only of the author's own Pokémon
 * - the retry after a wipe (D4a): a yes or a no
 * - a Hardcore milestone (D55): cash out or go on
 *
 * @module
 */
/** @returns Whether a party member is on the field now (no game: none is) */
function isOnField(pokemonId: number): boolean {
  try {
    return globalScene?.getPlayerField().some(pokemon => pokemon?.id === pokemonId) ?? false;
  } catch {
    return false;
  }
}

export function validateProposal(key: DecisionKey, payload: unknown, author: Seat): boolean {
  const ownership = getCoopSession()?.ownership;
  const ownerOf = (pokemonId: number): Seat | undefined => ownership?.get(pokemonId);
  if (key.kind === "CATCH_RELEASE") {
    if (!isCatchReleasePayload(payload)) {
      return false;
    }
    if (payload.release === null) {
      return true;
    }
    // One of the author's own, or one of a partner's that is not in the battle (D10, amended)
    const owner = ownerOf(payload.release);
    return owner !== undefined && (owner === author || !isOnField(payload.release));
  }
  switch (key.kind) {
    case "TRADE_REQUEST":
    case "TRADE_ACCEPT":
    case "TRADE_DECLINE":
    case "TRADE_CANCEL":
    case "EGG_SUMMARY":
      return payload === null;
    case "TRADE_PROPOSE":
      return (
        ownership !== undefined
        && isTradeProposePayload(payload)
        && checkTradeProposal(author, payload, ownership, getCoopSession()?.players ?? 2) === null
      );
    case "TRADE_DONE":
      return isTradeDonePayload(payload);
    case "PARTY_EDIT":
      // a release may be of a partner's Pokémon too (D28, amended): the legality check keeps one for each player
      return (
        isPartyEdit(payload)
        && pokemonOfEdit(payload).every(id =>
          payload.k === "release" ? ownerOf(id) !== undefined : ownerOf(id) === author,
        )
      );
    case "ME_CHOICE":
      // what it may be is the open question's, which both clients check before they apply it (D24)
      return isMeChoice(payload);
    case "SIDE_PICK":
      // which Pokémon may be picked is the turn's, which both clients check before they apply it (D24)
      return isSidePickPayload(payload);
    case "RETRY":
      return isRetryPayload(payload);
    case "CASH_OUT":
      return isCashOutPayload(payload);
    case "DEBUG":
      // only the host's, and only with its menu on (D42)
      return author === "host" && getCoopSession()?.debug === true && isDebugBatch(payload);
    default:
      break;
  }
  return isValidRewardProposal(key, payload, author, ownerOf);
}
