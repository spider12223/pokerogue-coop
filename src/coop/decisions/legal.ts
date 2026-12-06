/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isDebugBatch } from "#coop/debug/actions";
import {
  isBiomePayload,
  isCatchReleasePayload,
  isEvolutionCancelPayload,
  isEvolutionPausePayload,
  isLearnMovePayload,
} from "#coop/decisions/prompt-payloads";
import {
  isSideActionPayload,
  isSidePickPayload,
  isTurnCommandsPayload,
  type WireTurnCommand,
  type WireTurnMove,
} from "#coop/decisions/turn-commands";
import type { DecisionKey, PlayerCount, Seat } from "#coop/protocol";
import { isCashOutPayload } from "#coop/rules/hardcore";
import { checkMeChoice, type MeQuestion } from "#coop/rules/me-choice";
import type { OwnerMap } from "#coop/rules/ownership";
import { checkPartyEdit, type PartyMemberView } from "#coop/rules/party-edit";
import { isRetryPayload } from "#coop/rules/retry";
import { isRewardAction, isRewardKind, kindOfAction, type RewardAction } from "#coop/rules/reward-actions";
import { checkTradeProposal, isTradeDonePayload, isTradeProposePayload } from "#coop/rules/trade";
import { MoveUseMode } from "#enums/move-use-mode";

/**
 * Is a sequenced decision legal? (DECISIONS D24)
 *
 * Both clients ask this of every decision just before they apply it, against the state they have at that moment (the
 * simulation waits for the decision, so the state is the same on both). A decision that is not legal is not applied by
 * either: the sequencer raises a `DesyncError` ("illegal decision: ...") and the run goes through the resync path of D13. The
 * host asks it of its own and of the guest's decisions alike, so a forged or corrupted payload cannot make the two clients
 * differ. The host also asks it of a proposal of the guest just before it sequences it, and refuses an illegal one
 * (`invalid`) instead of making both clients reload.
 *
 * These are pure functions of the decision and a {@linkcode LegalityView}, a small read-only picture of the state that the
 * game fills in (`legal-view.ts`). Nothing here imports the game, so Node tests feed it illegal payloads of every kind. A check
 * never throws: whatever the payload looks like, the answer is a reason or `null`.
 *
 * @module
 */

/** Command numbers on the wire (`Command` of the game) */
const FIGHT = 0;
const BALL = 1;
const POKEMON = 2;
const RUN = 3;
const TERA = 4;

/** `MoveId.NONE` and `MoveId.STRUGGLE` */
const MOVE_NONE = 0;
const MOVE_STRUGGLE = 165;

/** The move a Pokémon is made to use next (a two-turn move, a rampage): what `CommandPhase` turns into its command */
export interface QueuedMoveView {
  move: number;
  targets: readonly number[];
  /** `MoveUseMode` */
  useMode: number;
}

/** What a Pokémon of the player's side that is on the field can do this turn */
export interface FighterView {
  fieldIndex: number;
  /** The seat that chooses its commands */
  controller: Seat;
  /** The moveset, in order: the move and whether it can be selected now (PP, disabled, locked) */
  moves: readonly { id: number; usable: boolean }[];
  /** The move it is made to use next, if any */
  queued: QueuedMoveView | null;
  /** Whether it can be switched out of the field */
  trapped: boolean;
  /** Whether it can Terastallize this turn */
  canTera: boolean;
  /** The party indices it may switch to by its own choice */
  switchTargets: readonly number[];
  /** Where a move can go: the candidates, and whether the move hits all of them */
  targetsOf(moveId: number): { targets: readonly number[]; multiple: boolean };
}

/** One entry of the reward screen: what it asks of its player, and what it costs */
export interface RewardOptionView {
  /** `none`: a plain item; `pokemon`: for one Pokémon; `fuse`: for two; `move`: for one Pokémon and one of its moves */
  target: "none" | "pokemon" | "fuse" | "move";
  /** The price in the shop; `0` for a free pick */
  cost: number;
}

export interface RewardView {
  options: readonly RewardOptionView[];
  shop: readonly RewardOptionView[];
  money: number;
  /** Rerolls (and the Lock Capsule) are off when this is below 0 */
  rerollCost: number;
  /** A test override makes everything free */
  waived: boolean;
}

/** A read-only picture of the state a decision is checked against. Every query answers `undefined` or `null` for "no such thing". */
export interface LegalityView {
  /** The seat that owns a Pokémon of the party, by `pokemon.id` */
  ownerOf(pokemonId: number): Seat | undefined;
  /** A Pokémon of the player's side that fights now */
  fighter(pokemonId: number): FighterView | null;
  /**
   * Whether a Ball may be thrown, and a Run attempted, as `CommandPhase` allows them: not in a trainer battle, not where an
   * encounter forbids it, not in the End biome's battles that cannot be caught or fled
   */
  canCatch: boolean;
  canRun: boolean;
  /** Balls left, by type (`PokeballType`) */
  ballCount(type: number): number;
  /** The battler indices of the enemies on the field: a Ball is only thrown when there is one */
  catchTargets(): readonly number[];
  /** Whether a Ball of this type can be thrown at that enemy (a boss with shields left takes a Master Ball, or none) */
  ballWorks(type: number): boolean;
  /**
   * What lets a Pokémon of the party pass the baton when it leaves: a held Baton (a switch of the command screen), or a
   * Baton Pass that just worked (the switch it causes)
   */
  baton(pokemonId: number): { item: boolean; move: boolean };
  /** The party indices that may replace the Pokémon that left (a faint or a pivot) */
  replacements(leavingId: number, reason: "faint" | "voluntary"): readonly number[];
  /** The reward screen that is open, if one is */
  reward(): RewardView | null;
  /** How many items of a Pokémon can be moved, and how many of each there are */
  transferable(pokemonId: number): readonly number[];
  /** How many moves a Pokémon knows (the learn-move prompt asks which to forget) */
  moveCount(pokemonId: number): number | null;
  /** The biomes the picker may choose from, while the Map is open */
  biomeChoices(): readonly number[] | null;
  /** Who owns what, for the trade rules */
  ownership(): OwnerMap | undefined;
  /** How many players the game has (D40): a trade of three names who it is with */
  players?(): PlayerCount;
  /** The party in order, as a party edit is checked against it (D28) */
  partyMembers(): readonly PartyMemberView[];
  /** The choice an encounter asks now, if one does (D29) */
  meQuestion(): MeQuestion | null;
  /** The Pokémon whose Ball or Run may be picked, while both players chose one this turn (D8) */
  sidePick(): readonly number[] | null;
}

const reasonOf = (text: string): string => text;

/** `"12"` or `"12:3"`: the Pokémon of a key whose ref starts with its id */
function pokemonOfRef(ref: DecisionKey["ref"]): number | null {
  const id = typeof ref === "number" ? ref : Number(String(ref).split(":")[0]);
  return Number.isInteger(id) ? id : null;
}

const isIndex = (value: unknown, below: number): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < below;

// #region Turn commands

/** @returns Whether two lists of battlers name the same battlers, each once */
function sameBattlers(chosen: readonly number[], expected: readonly number[]): boolean {
  return (
    chosen.length === expected.length
    && new Set(chosen).size === chosen.length
    && chosen.every(target => expected.includes(target))
  );
}

/** Where a move the player chose goes: the target the player picked, or every battler of a move that hits several */
function checkMoveTargets(fighter: FighterView, moveId: number, chosen: readonly number[]): string | null {
  const where = fighter.targetsOf(moveId);
  if (where.multiple) {
    // `TurnStartPhase` hands the targets to the move as they are: a move that hits several must name every one it hits, as
    // the command phase and the target screen do, or it hits only some of them, at full power
    return sameBattlers(chosen, where.targets)
      ? null
      : reasonOf(`targets [${chosen}] that are not every target of move ${moveId} ([${where.targets}])`);
  }
  const fits =
    where.targets.length === 0 ? chosen.length === 0 : chosen.length === 1 && where.targets.includes(chosen[0]!);
  return fits
    ? null
    : reasonOf(`targets [${chosen}] that move ${moveId} cannot have (it can go to one of [${where.targets}])`);
}

/**
 * A move the Pokémon is bound to (`CommandPhase.tryExecuteQueuedMove`): the queued move, with its use mode and its targets.
 * The cursor is the slot of the move, or -1 for one that is not in the moveset (a move called by another).
 */
function checkQueuedMove(
  fighter: FighterView,
  queued: QueuedMoveView,
  command: WireTurnCommand,
  move: WireTurnMove,
): string | null {
  if (move.useMode !== queued.useMode) {
    return reasonOf(`a queued move with use mode ${move.useMode}, not ${queued.useMode}`);
  }
  const cursor = command.cursor ?? -1;
  if (cursor !== -1 && fighter.moves[cursor]?.id !== move.move) {
    return reasonOf(`slot ${cursor} does not hold the queued move ${move.move}`);
  }
  if (!sameBattlers(move.targets, queued.targets)) {
    return reasonOf(`a queued move at [${move.targets}], not at [${queued.targets}]`);
  }
  // The target screen opens for a queued move that hits several: it names the battlers the move has now
  const chosen = command.targets;
  if (
    chosen !== undefined
    && !sameBattlers(chosen, queued.targets)
    && !(fighter.targetsOf(move.move).multiple && sameBattlers(chosen, fighter.targetsOf(move.move).targets))
  ) {
    return reasonOf(`a queued move at [${chosen}], not at [${queued.targets}]`);
  }
  return null;
}

/** A move the player chose on the fight screen: one of the moveset that can be used (or Struggle), used as normal */
function checkChosenMove(fighter: FighterView, command: WireTurnCommand, move: WireTurnMove): string | null {
  if (move.useMode !== MoveUseMode.NORMAL) {
    return reasonOf(`a move with use mode ${move.useMode}, which the player cannot choose`);
  }
  const cursor = command.cursor ?? -1;
  if (cursor === -1) {
    // No move at all (a Pokémon that cannot act): it has no targets that matter
    return move.move === MOVE_NONE ? null : reasonOf("a move that is not in its moveset or its queue");
  }
  if (!isIndex(cursor, fighter.moves.length)) {
    return reasonOf(`move slot ${cursor} does not exist`);
  }
  const known = fighter.moves[cursor]!;
  const struggling = move.move === MOVE_STRUGGLE && fighter.moves.every(entry => !entry.usable);
  if (!struggling && known.id !== move.move) {
    return reasonOf(`slot ${cursor} holds move ${known.id}, not ${move.move}`);
  }
  if (!struggling && !known.usable) {
    return reasonOf("a move that cannot be selected");
  }
  // The target the player picked (`SelectTargetPhase` stores it on the command), else the ones the move has by itself:
  // `TurnStartPhase` takes them in that order
  return checkMoveTargets(fighter, move.move, command.targets ?? move.targets);
}

function checkFight(fighter: FighterView, command: WireTurnCommand): string | null {
  const move = command.move;
  if (command.skip === true) {
    // A command that is not carried out (a Pokémon commanding its ally): it must not carry a move to make
    return move === undefined || move.move === MOVE_NONE
      ? null
      : reasonOf("a command that is skipped but makes a move");
  }
  if (move === undefined) {
    return command.cursor === -1 ? null : reasonOf("a fight without a move");
  }
  const queued = fighter.queued;
  if (queued === null || queued.move !== move.move) {
    return checkChosenMove(fighter, command, move);
  }
  // The move it is bound to; or the same move chosen anew (a take over's menu, D17)
  const asQueued = checkQueuedMove(fighter, queued, command, move);
  return asQueued === null || checkChosenMove(fighter, command, move) === null ? null : asQueued;
}

/** A Ball, as `CommandPhase.handleBallCommand` allows it: one that is in the bag, at the one enemy on the field */
function checkBall(view: LegalityView, command: WireTurnCommand): string | null {
  if (!view.canCatch) {
    return reasonOf("a Ball where nothing can be caught");
  }
  const type = command.cursor;
  // The ball screen has the five kinds of Ball (`PokeballType` up to the Master Ball)
  if (!isIndex(type, 5) || view.ballCount(type) <= 0) {
    return reasonOf("a Ball that is not in the bag");
  }
  const enemies = view.catchTargets();
  const targets = command.targets;
  if (enemies.length !== 1 || targets === undefined || targets.length !== 1 || targets[0] !== enemies[0]) {
    return reasonOf(`a Ball at [${targets ?? []}], not at the one enemy there is ([${enemies}])`);
  }
  return view.ballWorks(type) ? null : reasonOf("a Ball that cannot catch this Pokémon");
}

function checkCommand(
  view: LegalityView,
  pokemonId: number,
  fighter: FighterView,
  command: WireTurnCommand,
  pre: boolean,
): string | null {
  switch (command.command) {
    case FIGHT:
      return pre ? null : checkFight(fighter, command);
    case TERA:
      return pre && fighter.canTera ? null : reasonOf("a Terastallization that is not possible");
    case BALL:
      return pre ? reasonOf("a Ball before the turn") : checkBall(view, command);
    case POKEMON: {
      if (pre) {
        return reasonOf("a switch before the turn");
      }
      // A switch that passes the baton is the held Baton's (the party screen offers it then), and gets out of a trap
      const baton = command.baton === true;
      if (baton && !view.baton(pokemonId).item) {
        return reasonOf("a switch that passes the baton without a Baton");
      }
      if (!baton && fighter.trapped) {
        return reasonOf("a switch of a Pokémon that is trapped");
      }
      return typeof command.cursor === "number" && fighter.switchTargets.includes(command.cursor)
        ? null
        : reasonOf("a switch to a Pokémon that cannot come in");
    }
    case RUN:
      if (pre || !view.canRun) {
        return reasonOf("a Run where it is not allowed");
      }
      return fighter.trapped ? reasonOf("a Run of a Pokémon that is trapped") : null;
    default:
      return reasonOf("an unknown command");
  }
}

function checkTurnCommands(view: LegalityView, key: DecisionKey, payload: unknown): string | null {
  if (!isTurnCommandsPayload(payload)) {
    return reasonOf("commands that cannot be read");
  }
  const id = pokemonOfRef(key.ref);
  const fighter = id === null ? null : view.fighter(id);
  if (id === null || fighter === null) {
    return reasonOf("commands for a Pokémon that is not on the field");
  }
  if (payload.command !== null) {
    const problem = checkCommand(view, id, fighter, payload.command, false);
    if (problem !== null) {
      return problem;
    }
  }
  if (payload.pre !== null && payload.pre.command !== FIGHT) {
    return checkCommand(view, id, fighter, payload.pre, true);
  }
  return null;
}

// #endregion

// #region The reward screen

function checkTargets(
  option: RewardOptionView,
  action: Extract<RewardAction, { t: "pick" | "buy" }>,
  view: LegalityView,
  author: Seat,
): string | null {
  const known = (id: number | undefined): boolean => id !== undefined && view.ownerOf(id) !== undefined;
  switch (option.target) {
    case "none":
      return null;
    case "pokemon":
      return known(action.target) ? null : reasonOf("an item for a Pokémon that is not in the party");
    case "move":
      return known(action.target) && (action.option === undefined || isIndex(action.option, 100))
        ? null
        : reasonOf("an item for a move that does not exist");
    case "fuse":
      if (!known(action.target) || !known(action.target2) || action.target === action.target2) {
        return reasonOf("a fusion that does not name two Pokémon of the party");
      }
      // Two of the author's own: the partner's are not theirs to give up
      return view.ownerOf(action.target!) === author && view.ownerOf(action.target2!) === author
        ? null
        : reasonOf("a fusion of a Pokémon that is not the user's");
  }
}

function checkRewardAction(view: LegalityView, key: DecisionKey, payload: unknown, author: Seat): string | null {
  if (!isRewardAction(payload) || !isRewardKind(key.kind) || kindOfAction(payload) !== key.kind) {
    return reasonOf("a reward action that does not fit its key");
  }
  const screen = view.reward();
  if (screen === null) {
    return reasonOf("a reward action while no reward screen is open");
  }
  switch (payload.t) {
    case "skip":
      return null;
    case "pick": {
      const option = screen.options[payload.index];
      return option === undefined
        ? reasonOf(`reward ${payload.index} is not on the screen`)
        : checkTargets(option, payload, view, author);
    }
    case "buy": {
      const option = screen.shop[payload.index];
      if (option === undefined) {
        return reasonOf(`shop item ${payload.index} is not for sale`);
      }
      if (!screen.waived && screen.money < option.cost) {
        return reasonOf("a purchase that costs more than the money there is");
      }
      return checkTargets(option, payload, view, author);
    }
    case "reroll":
      return screen.rerollCost >= 0 && (screen.waived || screen.money >= screen.rerollCost)
        ? null
        : reasonOf("a reroll that is not possible or not affordable");
    case "lock":
      return screen.rerollCost >= 0 ? null : reasonOf("a Lock Capsule that is not possible");
    case "transfer": {
      if (
        view.ownerOf(payload.from) !== author
        || view.ownerOf(payload.to) === undefined
        || payload.from === payload.to
      ) {
        return reasonOf("a transfer between Pokémon that it may not join");
      }
      const stacks = view.transferable(payload.from);
      const taken = new Set<number>();
      for (const { index, quantity } of payload.items) {
        const have = stacks[index];
        if (have === undefined || taken.has(index) || quantity > have) {
          return reasonOf("a transfer of items that are not there");
        }
        taken.add(index);
      }
      return null;
    }
  }
}

// #endregion

function checkSwitch(view: LegalityView, key: DecisionKey, payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return reasonOf("a switch that cannot be read");
  }
  const { partyIndex, baton } = payload as Record<string, unknown>;
  if (typeof baton !== "boolean" || !(partyIndex === null || Number.isInteger(partyIndex))) {
    return reasonOf("a switch that cannot be read");
  }
  const leaving = pokemonOfRef(key.ref);
  if (partyIndex === null || leaving === null) {
    return null;
  }
  if (baton) {
    // The party screen offers to pass the baton after a Baton Pass, or to a Pokémon that holds a Baton
    const source = view.baton(leaving);
    if (!source.item && !source.move) {
      return reasonOf("a replacement that is passed a baton nobody has");
    }
  }
  return view.replacements(leaving, key.kind === "FAINT_SWITCH" ? "faint" : "voluntary").includes(partyIndex as number)
    ? null
    : reasonOf("a replacement that may not come in");
}

/**
 * Whether a sequenced decision is legal in the state `view` shows.
 * @param author - The seat that made it
 * @returns The reason it is not, or `null` if it is
 */
export function checkDecisionLegal(
  view: LegalityView,
  key: DecisionKey,
  payload: unknown,
  author: Seat,
): string | null {
  switch (key.kind) {
    case "TURN_COMMANDS":
      return checkTurnCommands(view, key, payload);
    case "SIDE_ACTION":
      return isSideActionPayload(payload) ? null : reasonOf("an answer that cannot be read");
    case "SIDE_PICK": {
      if (!isSidePickPayload(payload)) {
        return reasonOf("an answer that cannot be read");
      }
      const picks = view.sidePick();
      if (picks === null) {
        return reasonOf("nobody has two side actions to pick from");
      }
      return picks.includes(payload.pokemonId) ? null : reasonOf("a Pokémon that chose no Ball or Run this turn");
    }
    case "FAINT_SWITCH":
    case "PIVOT_SWITCH":
      return checkSwitch(view, key, payload);
    case "REWARD_TARGET":
      return reasonOf("a decision of a kind that this version does not make");
    case "REWARD_PICK":
    case "SHOP_BUY":
    case "REROLL":
    case "REWARD_LOCK":
    case "REWARD_TRANSFER":
      return checkRewardAction(view, key, payload, author);
    case "LEARN_MOVE": {
      if (!isLearnMovePayload(payload)) {
        return reasonOf("an answer that cannot be read");
      }
      const known = view.moveCount(pokemonOfRef(key.ref) ?? -1);
      if (known === null) {
        return reasonOf("a move for a Pokémon that is not in the party");
      }
      return payload.replaceIndex === null || payload.replaceIndex < known
        ? null
        : reasonOf("a move to forget that it does not know");
    }
    case "EVOLUTION_CANCEL": {
      const ok = String(key.ref).endsWith(":pause")
        ? isEvolutionPausePayload(payload)
        : isEvolutionCancelPayload(payload);
      if (!ok) {
        return reasonOf("an answer that cannot be read");
      }
      return view.ownerOf(pokemonOfRef(key.ref) ?? -1) === undefined
        ? reasonOf("an evolution of a Pokémon that is not in the party")
        : null;
    }
    case "BIOME": {
      if (!isBiomePayload(payload)) {
        return reasonOf("a biome that cannot be read");
      }
      const choices = view.biomeChoices();
      return choices === null || choices.includes(payload.biome) ? null : reasonOf("a biome that was not offered");
    }
    case "CATCH_RELEASE": {
      if (!isCatchReleasePayload(payload)) {
        return reasonOf("an answer that cannot be read");
      }
      if (payload.release === null) {
        return null;
      }
      return view.ownerOf(payload.release) !== undefined && payload.release !== pokemonOfRef(key.ref)
        ? null
        : reasonOf("a release of a Pokémon that is not in the party");
    }
    case "TRADE_REQUEST":
    case "TRADE_ACCEPT":
    case "TRADE_DECLINE":
    case "TRADE_CANCEL":
      return payload === null ? null : reasonOf("an answer that should carry nothing");
    case "TRADE_PROPOSE": {
      const ownership = view.ownership();
      if (!isTradeProposePayload(payload) || ownership === undefined) {
        return reasonOf("a trade that cannot be read");
      }
      const problem = checkTradeProposal(author, payload, ownership, view.players?.() ?? 2);
      return problem === null ? null : reasonOf(`a trade that breaks the rules (${problem})`);
    }
    case "TRADE_DONE":
      return isTradeDonePayload(payload) ? null : reasonOf("an answer that cannot be read");
    case "PARTY_EDIT":
      return checkPartyEdit(payload, author, view.partyMembers());
    case "ME_CHOICE":
      return checkMeChoice(payload, view.meQuestion());
    case "RETRY":
      // the game over phase is what asks it: a retry or an end is legal whenever it is asked (D4a)
      return isRetryPayload(payload) ? null : reasonOf("an answer that cannot be read");
    case "CASH_OUT":
      // the milestone wave's end is what asks it: cashing out or going on is legal whenever it is asked (D55)
      return isCashOutPayload(payload) ? null : reasonOf("an answer that cannot be read");
    case "EGG_SUMMARY":
      // a guest closed their summary (D30): it carries nothing
      return payload === null ? null : reasonOf("an answer that cannot be read");
    case "DEBUG":
      // the host's cheats (D42): what each does is checked as it is carried out, the same on every client
      if (author !== "host") {
        return reasonOf("a debug batch that is not the host's");
      }
      return isDebugBatch(payload) ? null : reasonOf("a debug batch that cannot be read");
    default:
      return reasonOf("a decision of a kind that does not exist");
  }
}

/**
 * {@linkcode checkDecisionLegal} for the sequencer: it never throws. A check that fails for its own reasons (the state could not
 * be read) lets the decision through, because the legality layer must not be what breaks a run; the shape guards of every
 * kind run first and do not throw.
 * @returns The reason, or `null`
 */
export function safeLegality(view: () => LegalityView, onError: (error: unknown) => void) {
  return (key: DecisionKey, payload: unknown, author: Seat): string | null => {
    try {
      return checkDecisionLegal(view(), key, payload, author);
    } catch (error) {
      onError(error);
      return null;
    }
  };
}
