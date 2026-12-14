/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * Co-op wire protocol: envelope, decision keys and the HELLO handshake payload (DECISIONS D1, D2).
 *
 * Independent of `globalScene` and of Phaser: everything in `src/coop/protocol.ts`, `transport/` and `sequencer.ts`
 * must run in plain Node so the tests can drive both clients in one process.
 *
 * @module
 */

import { type CollectionData, isCollectionData } from "#coop/link/collection-data";
import {
  type AccountSnapshot,
  type CoopAccountSnapshot,
  isAccountSnapshot,
  isCoopAccountSnapshot,
} from "#coop/sync/account-snapshot";
import { filterChat } from "#coop/ui/chat-text";

/** Bumped whenever a message shape changes incompatibly. Peers with different versions refuse to connect. */
export const COOP_PROTOCOL_VERSION = 14;

/** The players. The host is the sequencer (D2); a game of three has a second guest (D40). */
export type Seat = "host" | "guest" | "guest2";

/** How many players a game has (D40) */
export type PlayerCount = 2 | 3;

/** One value per seat; the second guest's only in a game of three (D40) */
export type SeatRecord<T> = { host: T; guest: T; guest2?: T };

/** The seats of a game of two, host first */
export const SEATS: readonly Seat[] = ["host", "guest"];

/** The seats of a game of three, host first (D40) */
const SEATS_OF_THREE: readonly Seat[] = ["host", "guest", "guest2"];

/** The seats of a game of this many players, host first (D40) */
export function seatsFor(players: PlayerCount): readonly Seat[] {
  return players === 3 ? SEATS_OF_THREE : SEATS;
}

/** A seat's peers in a game of this many players, in seat order (D40) */
export function peers(seat: Seat, players: PlayerCount): readonly Seat[] {
  return seatsFor(players).filter(other => other !== seat);
}

/**
 * The value a seat must have: the second guest's exists only in a game of three (D40)
 * @throws {@linkcode RangeError} If the seat has none
 */
export function ofSeat<T>(record: SeatRecord<T>, seat: Seat): T {
  const value = record[seat];
  if (value === undefined) {
    throw new RangeError(`no ${seat} in this game`);
  }
  return value;
}

export function isSeat(value: unknown): value is Seat {
  return (SEATS_OF_THREE as readonly unknown[]).includes(value);
}

/**
 * The other seat of a game of two
 * @throws {@linkcode RangeError} For the second guest, who has two peers ({@linkcode peers})
 */
export function otherSeat(seat: Seat): Seat {
  if (seat === "guest2") {
    throw new RangeError("the second guest has two peers");
  }
  return seat === "host" ? "guest" : "host";
}

/**
 * Every state-changing decision that goes through the sequencer (D2).
 * Prompts are decisions too: nothing that changes the simulation may bypass the sequencer.
 */
export const DECISION_KINDS = [
  "TURN_COMMANDS",
  "FAINT_SWITCH",
  "PIVOT_SWITCH",
  "SIDE_ACTION",
  "REWARD_PICK",
  "SHOP_BUY",
  "REROLL",
  "REWARD_LOCK",
  "REWARD_TRANSFER",
  "LEARN_MOVE",
  "EVOLUTION_CANCEL",
  "BIOME",
  "CATCH_RELEASE",
  "TRADE_REQUEST",
  "TRADE_PROPOSE",
  "TRADE_ACCEPT",
  "TRADE_DECLINE",
  "TRADE_CANCEL",
  "TRADE_DONE",
  "PARTY_EDIT",
  "ME_CHOICE",
  "SIDE_PICK",
  "RETRY",
  "DEBUG",
  "EGG_SUMMARY",
  "CASH_OUT",
] as const;

export type DecisionKind = (typeof DECISION_KINDS)[number];

/** `ref` of decisions that do not concern a slot or a Pokémon. */
export const NO_REF = -1;

/**
 * The asserted identity of a decision. Both clients derive it from their own simulation; a mismatch with the
 * sequenced decision is a desync (D2).
 *
 * Never build `wave`/`turn` from a local counter: `wave` is `currentBattle.waveIndex` and `turn` is
 * `currentBattle.turn` *at the moment the decision is opened*, and the key is only ever compared, never used to
 * order anything (ordering is `seq`).
 */
export interface DecisionKey {
  wave: number;
  /** `battle.turn` for `TURN_COMMANDS` and `FAINT_SWITCH`; `0` for every prompt decision (D2) */
  turn: number;
  kind: DecisionKind;
  /**
   * What the decision is about, unique within the wave: a field slot (0 or 1) or a `pokemon.id`, or a composite string
   * such as `"${pokemonId}:${moveId}"` (learn-move) or `"${rewardPickCount}"` (reward screen), see D2.
   * {@linkcode NO_REF} if it is about nothing in particular.
   */
  ref: DecisionRef;
}

export type DecisionRef = number | string;

export function keyId(key: DecisionKey): string {
  // A string ref is quoted, so `"1"` and `1` are different keys
  const ref = typeof key.ref === "string" ? JSON.stringify(key.ref) : key.ref;
  return `${key.wave}:${key.turn}:${key.kind}:${ref}`;
}

export function keysEqual(a: DecisionKey, b: DecisionKey): boolean {
  return a.wave === b.wave && a.turn === b.turn && a.kind === b.kind && a.ref === b.ref;
}

/** Waves and turns of a key are below this: far more than any run reaches, so a forged key cannot be anything */
export const MAX_KEY_WAVE = 1_000_000;
/** The longest string `ref` of a key (the longest the game makes is about 30 characters) */
export const MAX_REF_LENGTH = 64;

const isKeyNumber = (value: unknown): boolean =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_KEY_WAVE;

export function isDecisionKey(value: unknown): value is DecisionKey {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const key = value as Record<string, unknown>;
  const ref = key["ref"];
  return (
    isKeyNumber(key["wave"])
    && isKeyNumber(key["turn"])
    && (Number.isSafeInteger(ref) || (typeof ref === "string" && ref.length > 0 && ref.length <= MAX_REF_LENGTH))
    && typeof key["kind"] === "string"
    && (DECISION_KINDS as readonly string[]).includes(key["kind"])
  );
}

/**
 * Message kinds on the wire.
 * - `HELLO` (host), `HELLO_ACK` (guest), `HELLO_OK` (host), `REFUSE` (either): the asymmetric handshake (D1)
 * - `START`: host to guest, carries the run seed, the starters of both seats, both account snapshots and the timed events
 *   of the run (D3, D4, D33)
 * - `LOBBY`: either way, before the run: the starter select (live picks, ready), see {@linkcode LobbyMessage}
 * - `CHECKPOINT`: either way, a state-hash checkpoint the sender passed (D13), see {@linkcode CheckpointMessage}
 * - `PROPOSE`: guest to host, a decision the guest wants sequenced
 * - `SEQUENCED`: host to guest, a decision with its `seq`; the host applies it locally at the same moment
 * - `REJECT`: host to guest, a `PROPOSE` that was not sequenced
 * - `COSMETIC`: either way, an unsequenced message that only changes what the partner sees (D16); it is sent without
 *   numbering or resend, so it may be lost
 * - `RESYNC_REQUEST`: guest to host, the clients disagree and the guest asks for a reload (D13)
 * - `RESYNC`: host to guest, sequenced (it takes a `seq`) but without a key: both clients reload the wave start in its save
 *   under its epoch (D13, D18), or stop (the third desync of a wave)
 * - `REPORT`: either way, after a stop: this client's phase trace and checkpoints for the report (D13)
 * - `BYE`: no longer sent, and ignored: only the relay says who left (a partner could end the session of all with it)
 * - `CHAT`: either way, a line of the chat box (D38), see {@linkcode ChatPayload}; outside the simulation and its epochs
 */
export const MESSAGE_KINDS = [
  "HELLO",
  "HELLO_ACK",
  "HELLO_OK",
  "REFUSE",
  "START",
  "LOBBY",
  "CHECKPOINT",
  "PROPOSE",
  "SEQUENCED",
  "REJECT",
  "COSMETIC",
  "RESYNC_REQUEST",
  "RESYNC",
  "REPORT",
  "BYE",
  "CHAT",
  "ROSTER",
] as const;

export type MessageKind = (typeof MESSAGE_KINDS)[number];

/**
 * The message envelope.
 * - `seq`: only on `SEQUENCED`; assigned by the host, strictly increasing from 1 (or `firstSeq`)
 * - `key`: the decision key for `PROPOSE`/`SEQUENCED`/`REJECT`, `null` otherwise
 * - `author`: the player that made the decision (for `SEQUENCED`, the original author, relayed by the host) or
 *   that sent the message
 * - `takeover`: on `PROPOSE` and `SEQUENCED`: the author decided for a partner who did not answer (D17)
 * - `epoch`: the epoch of the sender (D18); a message without one is epoch 0
 */
export interface Envelope<P = unknown> {
  seq?: number;
  key: DecisionKey | null;
  author: Seat;
  kind: MessageKind;
  payload: P;
  takeover?: true;
  epoch?: number;
  /**
   * The guest the host got it from, in a game of three (D40): set by the host's fan-out from the relay's stamp, over whatever
   * arrived in it, so it is never trusted from the wire
   */
  from?: Seat;
}

export function isEnvelope(value: unknown): value is Envelope {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const env = value as Record<string, unknown>;
  if (!isSeat(env["author"])) {
    return false;
  }
  if (typeof env["kind"] !== "string" || !(MESSAGE_KINDS as readonly string[]).includes(env["kind"])) {
    return false;
  }
  if (env["key"] !== null && !isDecisionKey(env["key"])) {
    return false;
  }
  if (env["seq"] !== undefined && !(Number.isInteger(env["seq"]) && (env["seq"] as number) >= 1)) {
    return false;
  }
  if (env["takeover"] !== undefined && env["takeover"] !== true) {
    return false;
  }
  if (env["epoch"] !== undefined && !(Number.isInteger(env["epoch"]) && (env["epoch"] as number) >= 0)) {
    return false;
  }
  if (env["kind"] === "SEQUENCED" && (env["seq"] === undefined || env["key"] === null)) {
    return false;
  }
  // a RESYNC takes a seq (D18) but has no key
  if (env["kind"] === "RESYNC" && (env["seq"] === undefined || env["key"] !== null)) {
    return false;
  }
  if ((env["kind"] === "PROPOSE" || env["kind"] === "REJECT") && env["key"] === null) {
    return false;
  }
  return true;
}

// #region HELLO (D1)

/** Settings that D5 pins to the host's values. Plain values only: they are compared and hashed. */
export type PinnedSettings = Readonly<Record<string, string | number | boolean | null>>;

/**
 * Which build a client runs. Both clients must be identical on every field (D1):
 * - `protocolVersion`: {@linkcode COOP_PROTOCOL_VERSION}
 * - `gitSha` and `dirtyHash`: the commit, plus a hash of `git diff HEAD` at build time (`"clean"` if there was none)
 * - `buildMode`: Vite mode plus `VITE_BYPASS_LOGIN`, e.g. `"development+bypass"`
 * - `overridesHash`: {@linkcode hashCanonical} of `activeOverrides`, which must equal the defaults
 */
export interface BuildIdentity {
  protocolVersion: number;
  gitSha: string;
  dirtyHash: string;
  buildMode: string;
  overridesHash: string;
}

/**
 * The asymmetric handshake (D1):
 * 1. host -> guest `HELLO` ({@linkcode HelloPayload}: the host's build and the settings D5 pins)
 * 2. the guest verifies the build and applies the pinned settings as an in-memory overlay (never saved)
 * 3. guest -> host `HELLO_ACK` ({@linkcode HelloAckPayload}); the host verifies it, then answers `HELLO_OK`
 * Either side answers a mismatch with `REFUSE`.
 */
export interface HelloPayload {
  build: BuildIdentity;
  pinnedSettings: PinnedSettings;
  /** The host's display name (D1): cosmetic */
  name: string;
  /** `resume`: the host continues a saved run, so the guest waits for its save instead of the lobby (D21) */
  mode: "new" | "resume";
  /** The kind of run the host chose (D39): the guest plays it */
  runMode: CoopRunMode;
  /** How many players the game has (D40) */
  players: PlayerCount;
  /** A challenge run's challenges (D41), and only a challenge run's: at least one is on */
  challenges?: CoopChallenge[];
  /** The host's debug menu is on (D42): every turn has a `DEBUG` decision of the host's */
  debug?: boolean;
}

/**
 * The kind of a co-op run (D39); a challenge run is a classic run with challenges (D41); a Hardcore run is a challenge run
 * whose host picks the toggles once everyone has joined (D55)
 */
export type CoopRunMode = "classic" | "endless" | "challenge" | "hardcore";

export function isCoopRunMode(value: unknown): value is CoopRunMode {
  return value === "classic" || value === "endless" || value === "challenge" || value === "hardcore";
}

/**
 * Whether these are the challenges a run kind may carry: a challenge run's (at least one on, D41); a Hardcore run's once
 * picked (none before the host started, D55); no other run has any
 */
export function runChallengesFit(runMode: unknown, challenges: unknown): boolean {
  if (runMode === "challenge") {
    return isCoopChallenges(challenges);
  }
  if (runMode === "hardcore") {
    return challenges === undefined || isCoopChallenges(challenges);
  }
  return challenges === undefined;
}

/**
 * A challenge of a co-op challenge run as it goes over the wire (D41): the game's `ChallengeData` fields. Each client clamps
 * the value and severity to the challenge's range when it applies them.
 */
export interface CoopChallenge {
  id: number;
  value: number;
  severity: number;
}

/** More than the game has challenges */
const MAX_CHALLENGES = 32;

/** @returns Whether this is a list of challenges of a challenge run: at least one, at most {@linkcode MAX_CHALLENGES}, one on */
export function isCoopChallenges(value: unknown): value is CoopChallenge[] {
  const small = (n: unknown): boolean => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 255;
  return (
    Array.isArray(value)
    && value.length > 0
    && value.length <= MAX_CHALLENGES
    && value.every(
      c => typeof c === "object" && c !== null && small(c["id"]) && small(c["value"]) && small(c["severity"]),
    )
    && value.some(c => c.value > 0)
  );
}

export interface HelloAckPayload {
  build: BuildIdentity;
  /** {@linkcode hashCanonical} of the pinned settings as the guest reads them back after applying the overlay */
  effectiveSettingsHash: string;
  /** The guest's display name (D1): cosmetic */
  name: string;
  /** `"trainerId:secretId"` of the guest's account: a resumed run takes only the guest it was saved with (D21) */
  accountId: string;
}

/** The longest display name */
export const MAX_NAME_LENGTH = 16;
/** The name of a player who set none */
export const DEFAULT_NAME = "Player";

/**
 * `ROSTER`, host to the guests of a game of three (D40), each time a guest's handshake is through or a guest left before the
 * game began: the name of every player in the room by seat. The room is full when every seat has one.
 */
export interface RosterPayload {
  names: Partial<Record<Seat, string>>;
}

export function isRosterPayload(value: unknown): value is RosterPayload {
  const names = (value as { names?: unknown } | null)?.names;
  return (
    typeof names === "object"
    && names !== null
    && Object.entries(names as Record<string, unknown>).every(
      ([seat, name]) => isSeat(seat) && typeof name === "string" && name.length <= 64,
    )
  );
}

/**
 * Make a display name safe to show (D1): control characters out, invisible format characters (`\p{Cf}`: bidi overrides,
 * zero-width joiners) out, the characters of the game's text markup out (`@x{...}` codes and the page break `$` of the
 * message box), whitespace collapsed, at most {@linkcode MAX_NAME_LENGTH} characters. Both the name sent and the name
 * received go through it.
 * @returns The name, or {@linkcode DEFAULT_NAME} if nothing printable is left
 */
export function cleanName(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_NAME;
  }
  const cleaned = value
    .replace(/\p{Cc}/gu, " ")
    .replace(/[\p{Cf}@{}$]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, MAX_NAME_LENGTH).trim() || DEFAULT_NAME;
}

/**
 * @returns How to call the partner: their name, or with " (2)" if both players chose the same one. A partner found by
 * matchmaking is a stranger: their name goes through the chat's filter (D38) wherever it is shown.
 */
export function partnerDisplayName(mine: string, theirs: string): string {
  const shown = filterChat(theirs);
  return shown === mine ? `${shown} (2)` : shown;
}

export interface HelloMismatch {
  /** `protocolVersion`, `gitSha`, `dirtyHash`, `buildMode`, `overridesHash` or `effectiveSettingsHash` */
  field: string;
  local: unknown;
  remote: unknown;
}

const BUILD_FIELDS = ["protocolVersion", "gitSha", "dirtyHash", "buildMode", "overridesHash"] as const;

export function isBuildIdentity(value: unknown): value is BuildIdentity {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const build = value as Record<string, unknown>;
  return (
    typeof build["protocolVersion"] === "number"
    && typeof build["gitSha"] === "string"
    && typeof build["dirtyHash"] === "string"
    && typeof build["buildMode"] === "string"
    && typeof build["overridesHash"] === "string"
  );
}

export function isHelloPayload(value: unknown): value is HelloPayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const hello = value as Record<string, unknown>;
  const settings = hello["pinnedSettings"];
  return (
    isBuildIdentity(hello["build"])
    && typeof settings === "object"
    && settings !== null
    && !Array.isArray(settings)
    && typeof hello["name"] === "string"
    && (hello["mode"] === "new" || hello["mode"] === "resume")
    && isCoopRunMode(hello["runMode"])
    && (hello["players"] === 2 || hello["players"] === 3)
    // A challenge run has its challenges, a Hardcore run once picked, and no other run has any (D41, D55)
    && runChallengesFit(hello["runMode"], hello["challenges"])
    && (hello["debug"] === undefined || typeof hello["debug"] === "boolean")
  );
}

export function isHelloAckPayload(value: unknown): value is HelloAckPayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const ack = value as Record<string, unknown>;
  return (
    isBuildIdentity(ack["build"])
    && typeof ack["effectiveSettingsHash"] === "string"
    && typeof ack["name"] === "string"
    && typeof ack["accountId"] === "string"
  );
}

/** @returns Every build field on which the two builds differ; empty if the clients run the same build */
export function compareBuild(local: BuildIdentity, remote: BuildIdentity): HelloMismatch[] {
  const mismatches: HelloMismatch[] = [];
  for (const field of BUILD_FIELDS) {
    if (local[field] !== remote[field]) {
      mismatches.push({ field, local: local[field], remote: remote[field] });
    }
  }
  return mismatches;
}

// #endregion

// #region START and the lobby (D3, D4)

/**
 * One starter as the starter select produced it. Plain JSON: it mirrors `Starter` in `@types/save-data`, which this module
 * cannot import. The owner generated all of it from their own account (IVs, nature, shininess, ...), so both clients
 * create the same Pokémon from it.
 */
export interface CoopStarter {
  speciesId: number;
  shiny: boolean;
  variant: number;
  formIndex: number;
  female?: boolean | undefined;
  abilityIndex: number;
  passive: boolean;
  nature: number;
  moveset?: number[] | undefined;
  pokerus: boolean;
  nickname?: string | undefined;
  teraType?: number | undefined;
  ivs: number[];
}

/** The ranges of a starter's fields as the game has them; whether the species and form exist is the game's to check */
const STARTER_LIMITS = {
  variant: 2,
  formIndex: 63,
  abilityIndex: 2,
  /** 25 natures */
  nature: 24,
  moves: 4,
  /** The rename form takes 20 characters, stored base64-encoded */
  nickname: 128,
  /** `PokemonType.UNKNOWN` to `PokemonType.STELLAR` */
  teraType: [-1, 18],
  ivs: 6,
  iv: 31,
} as const;

const intIn = (value: unknown, min: number, max: number): boolean =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

export function isCoopStarter(value: unknown): value is CoopStarter {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const starter = value as Record<string, unknown>;
  const limits = STARTER_LIMITS;
  return (
    intIn(starter["speciesId"], 1, Number.MAX_SAFE_INTEGER)
    && typeof starter["shiny"] === "boolean"
    && intIn(starter["variant"], 0, limits.variant)
    && intIn(starter["formIndex"], 0, limits.formIndex)
    && (starter["female"] === undefined || typeof starter["female"] === "boolean")
    && intIn(starter["abilityIndex"], 0, limits.abilityIndex)
    && typeof starter["passive"] === "boolean"
    && intIn(starter["nature"], 0, limits.nature)
    && (starter["moveset"] === undefined
      || (Array.isArray(starter["moveset"])
        && starter["moveset"].length <= limits.moves
        && starter["moveset"].every(move => intIn(move, 0, Number.MAX_SAFE_INTEGER))))
    && typeof starter["pokerus"] === "boolean"
    && (starter["nickname"] === undefined
      || (typeof starter["nickname"] === "string" && starter["nickname"].length <= limits.nickname))
    && (starter["teraType"] === undefined || intIn(starter["teraType"], ...limits.teraType))
    && Array.isArray(starter["ivs"])
    && starter["ivs"].length === limits.ivs
    && starter["ivs"].every(iv => intIn(iv, 0, limits.iv))
  );
}

/** How many starters a seat brings (D7: an equal share of a party of six). */
export const STARTERS_PER_SEAT_MAX = 3;

/** The starter points both players share (D32): a solo classic run has 10 for one party */
export const COOP_STARTER_POINTS = 15;

/** How many starters a seat brings in a game of three (D40): two each, a party of six */
export const STARTERS_PER_SEAT_THREE = 2;

/** The starter points the three players share (D40) */
export const COOP_STARTER_POINTS_THREE = 20;

/** How many starters a seat brings in a game of this many players */
export function startersPerSeat(players: PlayerCount): number {
  return players === 3 ? STARTERS_PER_SEAT_THREE : STARTERS_PER_SEAT_MAX;
}

/** The starter points the players of a game of this many share */
export function starterPoints(players: PlayerCount): number {
  return players === 3 ? COOP_STARTER_POINTS_THREE : COOP_STARTER_POINTS;
}

/**
 * `START`, host to guest: everything both clients need to build the same run (D3, D4).
 * - `runSeed`: host-generated; both clients assign it to `globalScene.seed`
 * - `starters`: each seat's starters, in the order the owner picked them
 * - `snapshots`: both accounts as of now (D4); the sim never reads live `gameData` in co-op
 * - `timedEvents`: the timed events of the run (D33), those both players' clocks have on
 */
export interface StartPayload {
  runSeed: string;
  starters: SeatRecord<CoopStarter[]>;
  snapshots: CoopAccountSnapshot;
  timedEvents: string[];
  /** A Hardcore run's buffs, as the host drew them (D55) */
  buffs?: string[];
}

/** More than the game has ever had on at once */
const MAX_TIMED_EVENTS = 16;

/** @returns Whether this is a list of timed event names (D33), as `START`, `ready` and the save block carry them */
export function isTimedEventNames(value: unknown): value is string[] {
  return (
    Array.isArray(value)
    && value.length <= MAX_TIMED_EVENTS
    && value.every(name => typeof name === "string" && name.length > 0 && name.length <= 100)
  );
}

/** @param players - The game's players: each of its seats, and no other, brings starters and an account (D40) */
export function isStartPayload(value: unknown, players: PlayerCount = 2): value is StartPayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const start = value as Record<string, unknown>;
  const starters = start["starters"] as Record<string, unknown> | null;
  const seats = seatsFor(players);
  const perSeat = startersPerSeat(players);
  return (
    typeof start["runSeed"] === "string"
    && start["runSeed"].length > 0
    && typeof starters === "object"
    && starters !== null
    && Object.keys(starters).every(seat => (seats as readonly string[]).includes(seat))
    && seats.every(seat => {
      const list = starters[seat];
      return Array.isArray(list) && list.length > 0 && list.length <= perSeat && list.every(isCoopStarter);
    })
    && isCoopAccountSnapshot(start["snapshots"], seats)
    && isTimedEventNames(start["timedEvents"])
    && (start["buffs"] === undefined || isBuffNames(start["buffs"]))
  );
}

/**
 * `LOBBY` payloads: the co-op starter select, before the run exists.
 * - `picks`: the sender's current party, tentatively (the partner shows it faded); `cost` is what it costs of the shared
 *   point budget
 * - `ready`: the sender confirmed these starters, with the account the run will use and the timed events its clock has on;
 *   `gen` counts the sender's readies, so that an answer to an older one can be told apart
 * - `unready`: the sender took the confirmation back
 * - `reset`: host to guest, both parties were confirmed but together cost more than the shared budget: nobody is ready.
 *   `gen` is the guest's ready it answers: a guest that has confirmed again since ignores it
 * - `collection`: the sender's Pokémon, for the starter select of both (D32); `ask` asks for the partner's in return
 */
export type LobbyMessage =
  | { t: "picks"; picks: CoopStarter[]; cost: number; seat?: Seat }
  | {
      t: "ready";
      starters: CoopStarter[];
      cost: number;
      snapshot: AccountSnapshot;
      events: string[];
      gen: number;
      seat?: Seat;
    }
  | { t: "unready"; seat?: Seat }
  | { t: "reset"; gen: number; seat?: Seat }
  | { t: "collection"; collection: CollectionData; ask: boolean; seat?: Seat }
  /** At the end of a run (D35): whether this player wants to play again */
  | { t: "again"; want: boolean }
  /** Host, once both want to play again (D35): the code of the new game's room */
  | { t: "againCode"; code: string }
  /**
   * Host, Hardcore (D55): the Hardcore screen as the host has it now (every challenge with its value, the tab, cursor and
   * scroll, whether Start is chosen); `buffs` once the host started, which ends the screen
   */
  | {
      t: "hardcore";
      challenges: CoopChallenge[];
      tab: number;
      cursor: number;
      scroll: number;
      start: boolean;
      buffs?: string[];
    };

/** A room code as the relays draw them (`coop-server/src/relay-protocol.ts`), with room to spare */
const AGAIN_CODE = /^[A-Z0-9]{4,12}$/;

export function isLobbyMessage(value: unknown): value is LobbyMessage {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const message = value as Record<string, unknown>;
  const isList = (list: unknown): boolean =>
    Array.isArray(list) && list.length <= STARTERS_PER_SEAT_MAX && list.every(isCoopStarter);
  // In a game of three, whose party the host passes on, or whose reset it is (D40)
  if (message["seat"] !== undefined && !isSeat(message["seat"])) {
    return false;
  }
  switch (message["t"]) {
    case "picks":
      return isList(message["picks"]) && typeof message["cost"] === "number";
    case "ready":
      return (
        isList(message["starters"])
        && typeof message["cost"] === "number"
        && isAccountSnapshot(message["snapshot"])
        && isTimedEventNames(message["events"])
        && Number.isSafeInteger(message["gen"])
      );
    case "unready":
      return true;
    case "reset":
      return Number.isSafeInteger(message["gen"]);
    case "collection":
      return isCollectionData(message["collection"]) && typeof message["ask"] === "boolean";
    case "again":
      return typeof message["want"] === "boolean";
    case "againCode":
      return typeof message["code"] === "string" && AGAIN_CODE.test(message["code"]);
    case "hardcore": {
      const small = (n: unknown): boolean => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 255;
      const challenges = message["challenges"];
      return (
        Array.isArray(challenges)
        && challenges.length <= MAX_CHALLENGES
        && challenges.every(
          c => typeof c === "object" && c !== null && small(c["id"]) && small(c["value"]) && small(c["severity"]),
        )
        && small(message["tab"])
        && small(message["cursor"])
        && small(message["scroll"])
        && typeof message["start"] === "boolean"
        && (message["buffs"] === undefined || isBuffNames(message["buffs"]))
      );
    }
    default:
      return false;
  }
}

/** A Hardcore run's buffs as they cross the wire (D55): the receiver keeps the ones it knows */
function isBuffNames(value: unknown): value is string[] {
  return (
    Array.isArray(value)
    && value.length <= MAX_CHALLENGES
    && value.every(name => typeof name === "string" && name.length > 0 && name.length <= 32)
  );
}

/**
 * `CHAT` payload (D38): a line of the chat box as the partner typed it. The receiver cleans and filters it before it shows it
 * (`chat-text.ts`): this is only the bound on what crosses the wire.
 */
export interface ChatPayload {
  text: string;
  /** Who said it, when the host of three passes a guest's line on to the other guest (D40) */
  seat?: Seat;
}

/** The longest line the wire carries (the chat box itself keeps lines shorter) */
export const CHAT_WIRE_MAX = 500;

export function isChatPayload(value: unknown): value is ChatPayload {
  return (
    typeof value === "object"
    && value !== null
    && typeof (value as { text?: unknown }).text === "string"
    && (value as { text: string }).text.length <= CHAT_WIRE_MAX
    && ((value as { seat?: unknown }).seat === undefined || isSeat((value as { seat?: unknown }).seat))
  );
}

/** `CHECKPOINT` payload: a state-hash checkpoint the sender passed (D13). Compared with the receiver's own. */
export interface CheckpointMessage {
  index: number;
  kind: string;
  wave: number;
  turn: number;
  phaseName: string;
  hash: string;
}

/** The longest phase name a checkpoint may carry */
const MAX_PHASE_NAME_LENGTH = 64;

export function isCheckpointMessage(value: unknown): value is CheckpointMessage {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const checkpoint = value as Record<string, unknown>;
  const index = checkpoint["index"];
  const kind = checkpoint["kind"];
  const phaseName = checkpoint["phaseName"];
  const hash = checkpoint["hash"];
  return (
    Number.isSafeInteger(index)
    && (index as number) >= 0
    && typeof kind === "string"
    && kind.length <= 16
    && isKeyNumber(checkpoint["wave"])
    && isKeyNumber(checkpoint["turn"])
    && typeof phaseName === "string"
    && phaseName.length <= MAX_PHASE_NAME_LENGTH
    // the state hash is `hashCanonical`'s
    && typeof hash === "string"
    && /^[0-9a-f]{14}$/.test(hash)
  );
}

// #endregion

// #region Canonical JSON and hashing

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of [...Object.keys(record)].sort()) {
      out[key] = sortKeys(record[key]);
    }
    return out;
  }
  return value;
}

/** JSON with object keys sorted recursively, so equal data always serializes identically. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/**
 * A fast non-cryptographic 53-bit hash (cyrb53) of the canonical JSON of `value`, as 14 hex digits.
 * For comparing states between two trusted clients (D1 overrides hash, D13 state hash), not for security.
 */
export function hashCanonical(value: unknown): string {
  const text = canonicalJson(value);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const value53 = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return value53.toString(16).padStart(14, "0");
}

// #endregion
