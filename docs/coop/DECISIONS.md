<!--
SPDX-FileCopyrightText: 2026 pokerogue-coop contributors

SPDX-License-Identifier: AGPL-3.0-only
-->

# Design decisions

PokeRogue Co-op adds a two-player online mode to PokeRogue. Two players, each in their own browser, play one classic run
together:

- Every battle is a double battle.
- The party of six is shared, but each player owns three of the Pokémon and controls one field slot: the host fights in
  slot 0, the guest in slot 1. Control follows the owner of the Pokémon on the field.
- Both players choose their commands at the same time, and they can give or trade Pokémon to each other between waves.

The run is played in **lockstep**. Both browsers run the whole simulation from the same seed and never send each other
game state. They only exchange *decisions*: a move, a reward pick, a switch, the answer to a prompt. The host numbers
every decision (`seq`), and both clients apply them strictly in that order, so both simulations take the same path. A
relay server forwards the messages between the two browsers without reading them.

At fixed points both clients hash the state they must agree on and compare the hashes. A mismatch is a *desync*: both
clients reload the start of the wave from the host's save and play on. Every decision is also checked for legality on
both sides before it is applied, so a corrupted or forged one ends up on the same path.

This document is the rulebook of that design: who decides what, how each decision is keyed and checked, what is saved
and when. [ARCHITECTURE.md](ARCHITECTURE.md) explains how the code implements it.

## How to read this document

- Every section has a fixed number, D1 to D46, plus D4a. The source code cites them (`DECISIONS D9`, `(D13)`) in
  hundreds of comments, so the numbers never change: a new rule gets a new number, and a changed rule is edited in place.
- The sections are in number order (D4a follows D4). The table below groups them by topic.
- "Host" and "guest" are the two seats; "the partner" is the other player. Text in braces, such as `{partner}`, is
  replaced by a display name on screen.
- Decision kinds in capitals (`REWARD_PICK`, `TRADE_DONE`, …) are the entries of `DECISION_KINDS` in
  `src/coop/protocol.ts`. D2 lists them all with their keys and deciders.
- Code paths are relative to the repository root.

| Topic | Sections |
|---|---|
| Connection and sync | D1 handshake, D2 sequencing, D3 determinism, D13 desyncs, D18 epochs, D24 payload validation |
| Accounts and settings | D4 account data, D4a account writes and run end, D5 settings, D31 account import, D32 the starter select of both, D35 play again, D36 rules kept as they are, D37 find a partner, D38 the chat box |
| Game modes | D39 Endless, D40 three players, D41 challenges |
| Events | D33 timed events (Halloween and the others) |
| Battles | D6 battle shape, D7 party and control, D8 commands, D34 trainers the run has met |
| Between waves | D9 rewards, D10 prompts, D11 trade, D28 party edits, D29 Mystery Encounters, D30 eggs and vouchers |
| Feel | D16 cosmetic channel, D17 AFK and take over, D27 pacing |
| Saving and reconnecting | D19 saving, D20 disconnect and rejoin, D21 resume later |
| Deploy and operations | D22 deploy shape, D23 relay hardening, D25 source link, D26 diagnostics log, D43 room counter, D46 players online, D56 bug board |
| Scope and process | D12 what is off, D14 tests, D15 reference fork (prior art) |

## Glossary

| Term | Meaning |
|---|---|
| Host, guest | The two players. The host created the room and is the sequencer; the guest joined with the room code. |
| Seat | `host` or `guest`: a player's place in a room. The relay gives each seat a token to take it back after a drop. |
| Owner, controller | The owner of a Pokémon is the seat it belongs to (the owner map, D7). The controller of a field slot is the owner of the Pokémon in it. |
| Linked run | A co-op run with a network connection: its decisions are sequenced. A co-op session without one exists only in rule tests. |
| Sequencer | The part of each client that orders decisions (D2). The host's assigns `seq`; both clients apply decisions strictly by `seq`. |
| Decision | A state-changing choice, proposed by its author and broadcast by the host as `SEQUENCED` with its `seq`. Only sequenced decisions change the simulation. |
| Decision key | `{wave, turn, kind, ref}`, the asserted identity of a decision. Each client derives the key it expects from its own simulation; a sequenced decision with a key it does not expect is a desync. |
| Window | The set of decision keys the game is waiting for at the moment (D2). |
| Decider | The seat that makes a decision: an owner, the reward picker, the host, or either player (`deciderOf`). |
| Picker | The player who makes the free pick of a reward screen. It alternates screen by screen (D9). |
| Epoch | A counter of reloads (D18). Every message carries it; messages of an older epoch are dropped. |
| Checkpoint | A hash of the simulation state, taken at fixed points (turn start, wave start, reward options, wave end) and compared with the partner's (D13). |
| Desync | The two clients disagree: a checkpoint mismatch, a key nobody expected, or an illegal decision. |
| Resync | The recovery from a desync: both clients reload the host's wave-start save under a new epoch (D13). Rejoin, resume and retry use the same mechanism. |
| Wave-start save | The session save of a linked run, taken at the start of every wave (D19). The host keeps it in its co-op slot, the guest in memory. |
| Co-op slot | The host's `localStorage` entry `coopSlot`: the wave-start save, both names and accounts, the last epoch and `seq` (D19). |
| Decision gate | The point where a phase waits for a decision (`coopGate`, `coopDecide`, the reward, turn-commands and trade windows). A reload waits for one, because that is where a phase can be abandoned safely. |
| Relay | The server in `coop-server/` that pairs two browsers by room code and forwards their messages without reading them (D22, D23). |
| Cosmetic channel | Unsequenced messages that may be lost and only change what the partner sees: intents, cursors, pings, emotes, pacing (D16, D27). |
| Take over | Making one decision for a partner who has not answered for 90 seconds (D17). |
| Validation | The host's check of a proposal before it sequences it (D2). |
| Legality check | The check both clients run on every sequenced decision before they apply it (D24). |
| Overlay | Settings applied in memory for the co-op session and never saved: the host's pinned settings on the guest (D1, D5), and the host's speed settings on the guest (D27). |

## D1. Pin and handshake

A game of three has a second guest; each guest shakes hands with the host on its own channel (D40).

- **Base.** The fork was built on upstream PokeRogue `main` at `a6995c571a092e762ea036589bb6f3a8fa4f5dbd` (version
  1.12.1.3) and has since merged upstream `main` at `7fd2ba7058e5f6a62eca96987f16072cece383da` (version 1.12.2.2), with
  the `assets` and `locales` submodules of that commit.
- **What must match.** In the `HELLO` handshake both clients must match on:
  - the protocol version (`COOP_PROTOCOL_VERSION`);
  - the build identity (below);
  - the build mode, including `VITE_BYPASS_LOGIN`;
  - `hash(activeOverrides)`, which must equal the hash of the defaults;
  - the pinned settings (D5).

  On any mismatch the connection is refused.
- **The handshake is asymmetric**, so the guest can take on the host's settings before they are compared:
  1. The host sends `HELLO {build, pinnedSettings, name, mode}`.
  2. The guest verifies the build. It then applies the host's pinned settings as an in-memory co-op overlay, never
     written to its saved settings.
  3. The guest replies `HELLO_ACK {build, effectiveSettingsHash, name, accountId}`. The host verifies it and answers
     `HELLO_OK`, or `REFUSE` with the fields that differ.
  4. When the co-op session ends, the overlay is removed.
- **Display names.** Each client has a name, set in the co-op lobby and stored locally. `HELLO` and `HELLO_ACK` carry it
  (1 to 16 printable characters, trimmed; default "Player"). It is cosmetic: not part of the build identity, of any hash
  or of any decision. Every "{partner}" text uses it; if both names are equal, the partner's is shown with " (2)".
- **Resume and rejoin (D20, D21).** `HELLO` carries `mode: "new" | "resume"`. `HELLO_ACK` carries the guest's
  `accountId` (`"trainerId:secretId"`). In a `resume` room the host refuses a guest whose `accountId` is not the one in
  the saved co-op block (`REFUSE`, with `accountId` as the field that differs). A rejoin repeats the whole handshake.
- **Build identity.** The build is `gitSha` plus `dirtyHash`. `dirtyHash` is `clean`, or a hash of `git diff HEAD` plus
  the path and content of every untracked, non-ignored file under `src/`, hashed with `\n` line endings at build time
  (`plugins/vite/coop-build-identity.ts`). Both parts must be equal. A build without `.git` (a container image) takes
  them from build arguments (D22).

## D2. Sequencing

In a game of three the host sequences for both guests, who apply the same decisions in the same `seq` order (D40).

- **The host is the sequencer.** Every state-changing decision gets a host-assigned, strictly increasing `seq`. The
  table below lists every kind.
- The guest sends `PROPOSE`. The host validates it and broadcasts `SEQUENCED`; its own decisions take the same path.
  Both clients, the host included, apply only sequenced decisions, strictly in `seq` order. Early arrivals are buffered.
- **Validation.** The host refuses (`REJECT`) a proposal whose key is malformed, whose author may not make it, whose key
  was already decided (`duplicate`), whose window another decision closed (`closed`), or whose payload fails the
  host's check (`invalid`, `validateProposal` in `src/coop/decisions/validate.ts`). The proposer is told. Both clients also check
  every sequenced decision before applying it (D24).
- **Decision keys.** Each decision carries an asserted `DecisionKey {wave, turn, kind, ref}`. A key mismatch counts as a
  desync (`DesyncError`).
  - `wave` is `currentBattle.waveIndex`.
  - `ref` is a number (a `pokemon.id`, or `NO_REF` = -1) or a string (a composite, below). It must be unique within the
    wave for its kind.
- **Decision windows.** The game opens a window: the set of keys it currently expects. Sequenced decisions may resolve
  open keys in any order (`awaitEach` for keys each awaited on its own, and `awaitOneOf` for a window where
  the first decision closes the others). A key outside the window throws `DesyncError`.
  - A window is opened whole, before any decision that has already come is handed to it: the host sequences a window's
    decisions in the order they come, and a client that opens the window last (its player chose last) finds them
    there. Opened one key at a time, the first key found another key's decision next in the sequence: in a game of
    three, a player who chose last reloaded the wave as a desync on every such turn until the run stopped (amended
    after a player's report).
- **`turn` in keys.** Only decisions made inside a battle turn carry `battle.turn`: `TURN_COMMANDS`, `SIDE_ACTION`,
  `SIDE_PICK`, `FAINT_SWITCH` and `PIVOT_SWITCH`. Every prompt and between-wave decision uses `turn = 0` and a `ref`
  that is unique within the wave.
- `FAINT_SWITCH` uses `battle.turn` as it stands when the faint `SwitchPhase` runs, which is the faint turn + 1
  (`TurnEndPhase` has advanced it). This is intended: both clients read the same value at the same point.
- **The reward screen.** Every action has `ref = "${screen}:${step}"`, with `screen = rewardPickCount - 1` and `step` the
  number of decisions that already took a step on that screen (a buy, a transfer, a reroll, a lock, a trade request, a
  party edit). All keys of the step are open at once: `REWARD_PICK`, `REROLL`, `REWARD_LOCK`, `SHOP_BUY`,
  `REWARD_TRANSFER`, `TRADE_REQUEST` (D11) and `PARTY_EDIT` (D28). The first one sequenced closes the step, and a later
  proposal for it is rejected as `closed` (D9). Variable-count actions are validated by window membership and `kind`.
- **The trade phase.** In `CoopTradePhase` every key has `ref = "${step}"`, where `step` counts the trade decisions of
  the phase from 0. `TRADE_DONE` has `"${step}:${seat}"`.
- **Take over (D17).** A `PROPOSE` may carry `takeover: true`. The host then skips the check of who may author the key
  (the waiting player decides for the partner), but still checks the payload. The first proposal sequenced for a key
  wins; a later one for the same key is rejected as `duplicate`. `SEQUENCED` repeats `takeover`, so both clients know.
- **Epoch (D18).** Every envelope carries `epoch`. The sequencer and the checkpoint exchange drop what is older than the
  local epoch.
- **`COSMETIC` is not a decision (D16).** It has no key and no `seq`, and the sequencer never sees it.
- **Never** key anything by `battle.turn` alone, by `fieldIndex` (a slot), or by counting `CommandPhase`s, and never
  order anything by arrival time or by a local counter: the order is `seq`.

| Kind | Who decides | `turn` | `ref` | Rules |
|---|---|---|---|---|
| `TURN_COMMANDS` | the controller of the slot | `battle.turn` | the Pokémon's id; `"${id}:${attempt}"` when a declined Ball or Run is chosen again | D8 |
| `SIDE_ACTION` | the partner of the player who chose a Ball or Run (accept or decline) | `battle.turn` | `"${id}:${attempt}"` | D8 |
| `SIDE_PICK` | the host | `battle.turn` | `NO_REF` (one per turn) | D8 |
| `FAINT_SWITCH` | the fainted Pokémon's owner, or the partner if the owner has no bench | `battle.turn` (above) | the fainted Pokémon's id | D7 |
| `PIVOT_SWITCH` | the controller of the slot | `battle.turn` | the leaving Pokémon's id | D7 |
| `REWARD_PICK`, `REROLL`, `REWARD_LOCK` | the picker | 0 | `"${screen}:${step}"` | D9 |
| `SHOP_BUY`, `REWARD_TRANSFER` | either player | 0 | `"${screen}:${step}"` | D9 |
| `LEARN_MOVE` | the Pokémon's owner | 0 | `"${pokemonId}:${moveId}"` | D10 |
| `EVOLUTION_CANCEL` | the Pokémon's owner | 0 | `"${pokemonId}:${targetSpeciesId}"`; the pause question after a cancel adds `":pause"` | D10 |
| `BIOME` | the picker of the most recent reward screen | 0 | `NO_REF` (one per wave) | D10 |
| `CATCH_RELEASE` | the thrower | 0 | the caught Pokémon's id | D10 |
| `TRADE_REQUEST` | either player | 0 | `"${screen}:${step}"` | D11 |
| `TRADE_PROPOSE` | either player | 0 | `"${step}"` | D11 |
| `TRADE_ACCEPT`, `TRADE_DECLINE` | the other seat than the proposer | 0 | `"${step}"` | D11 |
| `TRADE_CANCEL` | the proposer | 0 | `"${step}"` | D11 |
| `TRADE_DONE` | each seat for itself | 0 | `"${step}:${seat}"` | D11 |
| `PARTY_EDIT` | either player, for their own Pokémon | 0 | `"${screen}:${step}"` | D28 |
| `ME_CHOICE` | the host, or the player who goes in a one-Pokémon encounter | 0 | `"${n}"`, counting the encounter decisions of the wave | D29 |
| `RETRY` | the host | 0 | `NO_REF` | D4a |

- **A prompt asked again in a wave** (an evolution cancelled and offered again at the next level, a declined TM picked
  again) gets a key of its own: the `LEARN_MOVE` and `EVOLUTION_CANCEL` refs carry `:n` from the second time
  (`CoopSession.nextOccurrence`, counted alike on both clients, from the first again in a new wave or epoch). A key the
  simulation already took is never awaited again: that is a `DesyncError`, not a wait that never ends.

## D3. Determinism

- **Run seed.** The host generates it and sends it in `START`.
- **Sites that upstream draws unseeded.** In co-op, each simulation site that upstream draws from `Math.random` gets its
  own seeded stream: a dedicated `executeWithSeedOffset` offset (`simRandInt` in `src/coop/sync/sim-rng.ts`). These draws do
  not go through the shared stream, so nothing after them shifts. Solo play keeps the unseeded draw. The sites:
  - the gender of an evil-team grunt (`src/battle.ts`);
  - whether a grunt battle is a double (`src/battle.ts`; in co-op every battle is a double anyway, D6);
  - which status a fusion keeps (`src/data/status-effect.ts`);
  - the random target of a move like Outrage, drawn when the move is chosen (`commandTargetPick`). Only the chooser's
    client runs that command phase, so in co-op the target comes from its own stream instead of the battle's.
- Mystery Encounters seed what upstream leaves unseeded on their paths, such as the GTS ball roll (D29). Eggs are drawn
  outside the simulation on purpose (D30).
- **Timed events** read the wall clock, which two clients do not share: a co-op run has the events the host chose when
  it started (D33), not the clock's.
- **`pokemon.id`.** In co-op, uniqueness is asserted when a Pokémon is created. On a collision the id is redrawn
  deterministically, identically on both clients (`src/coop/sync/pokemon-id.ts`).
- **Call-site tests** (`test/coop/rng-call-sites.test.ts`, `test/coop/account-call-sites.test.ts`) list every remaining
  unseeded or wall-clock call and every direct `gameData` read in `src/`, each with its reason. A new unseeded call on a
  simulation path fails them.

## D4. Account data

- Both accounts are snapshotted at run start into the `coop` block of the session save. During co-op, the simulation
  never reads live `gameData`: it reads the snapshots (`simAccount()` in `src/coop/sync/sim-account.ts`).
- **Host snapshot** (world-level values):
  - TID/SID (shininess);
  - Eviolite and Mini Black Hole unlocks;
  - `checkCanUseBall` legality;
  - the dex count for critical captures.
- **Owner snapshot** (Pokémon-level values, from the account of the Pokémon's owner):
  - egg moves;
  - dex conditions for evolutions and forms;
  - starter luck, carried per starter.
- **Writes** (dex, candy, catches) are credited to the current owner's account. The partner only marks "seen" (D4a).
- A saved run can be continued only with the same two accounts (D21).
- The snapshot of `ready` is taken while the starter select shows both players' Pokémon (D32), so it holds what the
  player picked from: the egg moves, forms and shinies of both accounts.

## D4a. Account writes and run end

- Each client writes to its own account only for Pokémon it owns. A partner-owned Pokémon is only marked "seen". Account
  writes never feed the simulation, which reads the snapshots (D4).
- Victory and game over are shared. Both clients return to the title screen with a "Co-op run ended" message.
- **Retry after a wipe.** A co-op game over (not a victory) first asks the host "Retry the wave" or "End the run". This
  is the sequenced decision `RETRY` (`retryKey(wave)`, `ref` `NO_REF`, payload `{retry}`, decided by the host, taken
  over with the same menu, D17). The guest sees "{host} is deciding whether to retry the wave…".
  - A retry is a `RESYNC` with the reason `retry` (D13): both clients reload the host's wave-start save under a new
    epoch and play the wave again. It is not a desync strike, and nothing is written (no run history, no clear counter).
  - "End the run" ends it as a game over.
  - The host's `enableRetries` setting is not read; it stays pinned (D5).
  - Without a network or a wave-start save there is nothing to go back to, and the run ends.
  - A partner who drops and comes back while the question is open: the rejoin reloads the wave start (D20), which is a
    retry nobody chose. "End the run" is offered again at the next wipe.
  - A partner who is away at the wipe and does not come back: the host's "End session" (D20) leaves without ending the
    run, so the co-op slot keeps the wave start and the run can be continued, and retried, later.
- **Victory.** Ribbons go to each Pokémon's owner. The victory counts as a co-op clear on each player's own account
  ("Co-op Clears" in the stats) and goes into each player's run history with both display names. It does not trigger
  the classic-win unlocks or their vouchers. A challenge run's victory gives the vouchers of a solo challenge win (D41).

## D5. Settings

Pinned in co-op to the host's values and enforced on both clients (the guest receives them as an overlay, D1):

| Setting | Value |
|---|---|
| `battleStyle` | SET |
| `enableTutorials` | false |
| `skipSeenDialogues` | false |
| `levelMoveConfirmation` | true |
| `enableRetries` | false |
| `playerGender` | the host's |
| `manualMessageClear` | false |
| `partyExpNotificationMode` | SKIP |

- `eggSkipPreference` is not asked in co-op: eggs hatch without the animation (D30).
- Local only, not pinned and not compared, because they do not change the simulation: `gameSpeed`, move animations,
  `expGainsSpeed`, `hideIvScanner`, `battleCursorMemory`, `preferBatonPass`, and cosmetic settings. For pacing, the
  guest still follows the host's speed and display settings while the run lasts (D27).

## D6. Battle shape

A game of three plays 3 of ours against 2 (D40).

- Every battle is a double. The co-op rule is in `BattleScene.checkIsDouble`, before the "never double" edge cases.
- The enemy count stays natural: a wild double means 2 enemies, so on a wave that ends in 0 a wild boss becomes two
  bosses. Accepted.
- **Trainers** use their `DOUBLE` variant where the config has a usable one (`src/coop/rules/doubles.ts`). A trainer without
  one fights as it is, and the engine sends out its first two Pokémon; a trainer with a single Pokémon fights 2v1.
- **Final boss:** 2v1, through the existing path.
- **No enemy reserve:** a forced double whose trainer has no reserve left for a second replacement stays 2v1, through
  the guards in `Trainer.getNextSummonIndex` and `SwitchSummonPhase`. Accepted.
- Battles of Mystery Encounters: D29.

## D7. Party and control

In a game of three each player owns 2 of the 6 (D40).

- One shared party array (max 6), plus an owner map `pokemon.id → host | guest`. Each player starts with 3.
- **Control follows the owner of the Pokémon on the field, not the slot.**
- **Wave-start arrange step:** slot 0 = the host's first legal Pokémon, slot 1 = the guest's first legal Pokémon. If a
  player has no legal Pokémon, the partner's next legal one fills the slot ("partner covers").
- **Faint replacement** (`FAINT_SWITCH`):
  1. The fainted Pokémon's owner picks from their own bench.
  2. If they have none, the partner picks from theirs.
  3. If neither has a bench, upstream behaviour applies (re-centre or game over).
- **Switches on the players' side:**
  - Voluntary switches and pivots (U-turn, Eject Button, Baton Pass; `PIVOT_SWITCH`): from the bench of the user's
    controller only. With no bench, the Pokémon stays in.
  - Forced switches (Roar, Whirlwind, Dragon Tail, Red Card): a random pick from the bench of the dragged-out Pokémon's
    owner; if that bench is empty, from the partner's bench; if both are empty, the move fails as upstream. The pick
    uses the seeded battle RNG, so both clients get the same one.
  - A Pokémon the run's challenge no longer allows (it evolved into a forbidden type) leaves at the start of the next
    turn and is replaced as a fainted one is (`FAINT_SWITCH`): its owner picks from their bench, else the partner from
    theirs; with neither, it stays (2026-12-09; before, only its controller's bench counted).
- Ownership changes only through a trade (D11), a catch (D10) or a Mystery Encounter (D29). A Pokémon that leaves the
  party (a release, a fusion) loses its owner entry.
- Party edits on the reward screen (reorder, rename, …) apply only to the player's own Pokémon; a release may be of a
  partner's too (D28, amended 2026-11-03).
- No trading during a battle.

## D8. Commands

- **Simultaneous:** both players choose at once, and the turn commits when both are ready. The partner's tentative
  choice is visible through the cosmetic intent of D16: a ghost marker on the targeted battler with the move name, and a
  check mark once the command is proposed. The markers clear at `TurnStartPhase`.
- The gate is at `CommandPhase.start`. The `CommandPhase` class is kept, because the UI handlers cast to it. Each client
  runs the command phases of the slots it controls; `CoopTurnSyncPhase` then sequences one `TURN_COMMANDS` decision per
  Pokémon and writes the partner's commands in, so `TurnStartPhase` plays the same turn on both.
- `cancel()` reopens only the canceller's own slot(s).
- **Side actions:** Ball and Run affect the whole turn, so the partner must accept (`SIDE_ACTION`).
  - On accept, the partner's slot is skipped (upstream semantics: the command phase of the other slot is not run).
  - On decline, the proposer chooses again.
  - **Both chose one:** nobody accepts the other's. Two Runs are one Run. Otherwise (two Balls, or a Ball and a Run) the
    host picks which one happens, from a menu of both ("Me: Great Ball", "Alex: Poké Ball"). The pick is the sequenced
    decision `SIDE_PICK` (one per turn, `ref` `NO_REF`), checked on both clients against the two Pokémon that chose one
    (D24), and taken over with the same menu (D17). The other slot is skipped as on an accept. The player whose choice
    did not happen, and who did not pick, sees a short notice.
- **Tera is a side resource:** if both players choose Tera in the same turn, the first by `seq` keeps it. The other
  player's Tera flag is cleared and that player sees a short notice. `CoopTurnSyncPhase` enforces it.
- **A move aimed at a teammate's Pokémon** (amended 2026-11-03, after a playtest video): when a move that could hit an
  enemy is aimed at a Pokémon of another player, the target screen asks first ("Use Bite on Alex's Squirtle?"). Yes
  uses it; No goes back to the target screen. A move that only goes to allies (Helping Hand) asks nothing
  (`src/coop/rules/teammate-hit.ts`).

## D9. Rewards

- **The picker alternates per reward screen, not per wave.** The host picks on the first reward screen of the run, the
  guest on the second, and so on (`rewardPickerOf(screen)`, `screen = rewardPickCount - 1`). The picker makes the free
  pick, chooses its target (any party Pokémon, sent as `pokemon.id`), and controls rerolls.
  - `rewardPickCount` lives in the co-op block of the save. It counts the reward screens started; a reroll is the same
    screen and does not advance it.
  - Every tenth wave has fixed rewards and no reward screen (`victory-phase.ts`), so it does not advance the count.
- **The reward screen:**
  - The picker makes the free pick or the skip, and controls reroll and Lock Capsule.
  - Either player can buy shop items while the screen is open; purchases are sequenced. The buyer chooses the target
    (any party Pokémon, by `pokemon.id`).
  - **A DNA Splicer** fuses two of the user's own Pokémon (the picker's or the buyer's): fusing takes the second one out
    of the party, and the partner's is not theirs to give up. The party screen says so before the first pick ("Pick two
    of your own Pokémon to fuse"), dims the partner's Pokémon and refuses them on both picks; the host's validation and
    the legality check (D24) refuse them too.
  - Item transfer is open to either player, but only from their own Pokémon.
  - The screen closes when the picker picks or skips. The host rejects proposals that arrive after it closes, and the
    proposer is told.
  - The non-picker sees the same options read-only, with "{picker} is choosing…". The picker's cursor is mirrored live
    as a tint on the option (D16), and either player can ping an option.
  - **Trade button:** both players get one. It proposes `TRADE_REQUEST` (D11), which is sequenced like a shop buy (it
    takes a step) but is not a reward action.
  - A TM, Rare Candy or evolution item used on a partner's Pokémon sends the resulting learn-move or evolution prompt
    to that Pokémon's owner.
- The option list is hashed (type plus generated arguments, not just `ModifierType.id`) before display (D13).
- Lures are removed from the co-op pools.
- Money is shared.

## D10. Prompts

- **Learn-move and evolution:** the owner answers; the partner sees a read-only view.
- **Biome** (Map item): the picker of the most recent reward screen decides.
- **Catch:** each seat has a cap of 3. A thrower with fewer than 3 adds the catch and owns it. A thrower with 3 releases
  one of their own, or one of a partner's that is not in the battle (amended 2026-11-03), or declines the catch
  (`CATCH_RELEASE`). The catch goes to the player whose Pokémon was released, so each keeps their share; that player is
  told in their chat box ("Sam released your Pidgey: Zubat is yours now."). The host refuses a release of a partner's
  Pokémon on the field (`invalid`), and both clients refuse to carry one out (a desync).
  - The catch goes into the account of the player who gets it (D4a): the dex, candy and the catch's achievements.
    A thrower with 3 answers first, so with a network it is written once the answer is sequenced, on that player's
    client. A catch let go is the thrower's, as in a solo run. The same holds for a catch an encounter gives (D29).
    (Amended 2026-11-11: it was written to the thrower's account before the question.)
- **Nincada's Shedinja** is the Nincada owner's, within the same cap: an owner who has three gets none.

## D11. Trade

- Trading is not a screen every wave. Both players get a **Trade** button on the reward screen. It sends
  `TRADE_REQUEST` as a sequenced decision of the reward window (either seat; it is not a reward action, and it does not
  close the screen).
- If a request is sequenced before the reward screen closes, `CoopTradePhase` runs right after the screen (and after
  what its pick queued: learn-move, evolution), before biome selection and `NewBattlePhase`. Otherwise there is no trade
  phase. A request for a screen that has closed is rejected (`closed`).
- Waves that end in 0 have no reward screen, so there is no trading on them.
- `UiMode.COOP_TRADE`: two panels, yours on the left and the partner's on the right.
- **Propose** (`TRADE_PROPOSE`, either seat): one of yours to give, and optionally one of theirs to want. **Answer**
  (the other seat only): `TRADE_ACCEPT` or `TRADE_DECLINE`. The proposer can withdraw with `TRADE_CANCEL`. **Done**
  (`TRADE_DONE {done}`, each seat, toggles): the phase ends when both are done; any new proposal clears both. The
  host's also says whether what changed hands evolves (D48).
- **Accept:** the sequenced apply swaps the owners in the owner map (the party array does not change). Held items stay
  on their Pokémon, so they follow it.
- **Gift** (no "want"): free, whatever the counts, as long as the giver keeps one of their own (a player with none would
  have nothing to play). A Pokémon an encounter takes for good (Dark Deal) is no one's from then on, so it is not
  counted (audit 2026-12-13). The receiver may go past 3: the cap of 3 (D10) is for catches. The receiver still accepts or
  declines. A 1-for-1 trade keeps the counts.
- **The screen:** each player's Pokémon with icon, level and HP; the deal under the lists ("You give" / "You get", arrows
  both ways for a trade, one way for a gift); the actions beside it ("Give" when nothing of the partner's is picked,
  else "Propose"; "Done"); a green "Done" on the header of whoever is done.
- The index-baked phases (`ExpPhase`, `LevelUpPhase`, `LearnMovePhase`, `EvolutionPhase`) are drained before a trade is
  applied: `CoopTradePhase` does not start while one is queued.
- The next wave's arrange step puts each seat's first legal Pokémon in its slot (D7), so a traded Pokémon fights for its
  new owner.
- The owner map is in the co-op block of the save, so a trade survives a save and load.

## D12. Off in co-op

- Upstream's retry setting: `enableRetries` stays pinned off (D5). A wipe has its own retry, decided by the host (D4a).
- Daily mode and Spliced Endless. Classic and Endless are on (D39), and challenges (D41).

Mystery Encounters are on (D29), and `EggLapsePhase` runs (D30).

## D13. Desync handling

- **Hash points:**
  - `TurnInitPhase.start`;
  - wave start, after `resetSeed` in `EncounterPhase`;
  - rewards, once `SelectModifierPhase` has generated its options and before they are displayed (D9);
  - wave end, at the end of `BattleEndPhase.start`.
- **Hash contents** (`src/coop/sync/state-hash.ts`): the RNG states, the parties (with exp, luck, nature, IVs, ability,
  gender and owner), the fields, the weather, the modifiers and the reward options (each with its generated
  arguments), the run and wave seeds, the pinned settings (D5) and the run's timed events (D33). Not hashed: `timestamp` and `playTime` (wall
  clock), animation and UI state, local-only settings, and the accounts (they reach the simulation only through the
  snapshots, D4).
- Each client sends the hash of every checkpoint it passes to the partner and compares the partner's with its own.
- **Resync:** a checkpoint mismatch seen by either client sends `RESYNC_REQUEST` (the host's own detection needs no
  message). Both clients carry on until their next decision gate (`coopDecide`, the reward, turn-commands and trade
  windows), because that is where a phase waits on a promise and can be abandoned safely. At the gate the host
  sequences a `RESYNC` (it takes the next `seq` but has no key), so both reload at the same point:
  1. The `RESYNC` carries the current wave's start save (D19), the new epoch (D18) and the wave.
  2. Both clients drop their open windows and phases and reload through the retry-path reset (`reset` →
     `clearPhaseQueue` → load the save → `EncounterPhase(loaded)` and the summon phases). Both must reload, because a
     reload is not identical to live play.
  3. The epoch goes up by 1 and play continues. Progress within the wave is lost (accepted).
- **Reasons** of a `RESYNC`: `mismatch`, `desync`, `rejoin` (D20), `resume` (D21), and `retry` (D4a: the host chose to
  play a wiped wave again). Only `mismatch` and `desync` count as strikes. Only the host sends `retry`; a guest's
  `RESYNC_REQUEST` cannot carry it.
- **Three strikes:** the host counts the desyncs of each wave. The third desync of the same wave is not resynced: the
  host sends `RESYNC` with `stop: true`. Both clients save (the co-op slot already has the wave start), show an error,
  and offer a downloadable report: both phase traces (each client sends its own with the stop) and the two mismatching
  checkpoints, every player's name, this client's reloads and why each came, and each side's last warnings and errors
  (the co-op log, D26: a desync's message, a decision that failed), so the report says what stopped the run. The run can
  be continued later (D21).
- **Where the games split:** each reload for a desync (not only the stop) has both clients send their phase trace of the
  epoch they leave (`REPORT`), and each logs where the partner's trace first differs from its own (`evidence`), so the
  log of the player who reports a problem names the phase. Trace entries line up by epoch and the phase starts since it
  (a client that reloaded its page counts from 0), and besides the main RNG they hold the battle RNG's state (damage,
  accuracy, crits and the enemy's choices draw from it, and the turn hash never sees it mid-turn) and each `MovePhase`'s
  user, move and targets. The problem report's trace shows both too.
- **A decision's code that fails** (an exception in the phase that waits for it) reloads the wave like a desync, instead
  of leaving the phase hung; that phase counts as a safe point. A wave start that does not load (a save this build
  refuses) tells the player why and offers only Back to the title screen.
- **The hash** also covers each Pokémon's friendship, Tera type and Pokérus, the owner as the owner map has it (a member
  without one shows), the ball counts, the Lock Capsule, the battles left of a timed boost, and the run's seed.
- Not implemented: catching up by replaying the decision log live. A resync always reloads the wave start.

## D14. Tests

- **Record/replay** (Vitest, `test/helpers/coop-harness.ts`): one client plays a scenario as the host and logs its
  decisions; a second client with another account and other local settings replays the log as the guest, and both must
  pass the same checkpoints. The test framework's max-roll stub of `randBattleSeedInt` is disabled for these tests,
  because it would hide every battle-RNG desync.
- **Call-site tests** (D3).
- **A scripted-partner loopback test** (`test/helpers/coop-linked.ts`): one real game client, and a scripted partner on
  the other end of an in-process link.
- **Long runs:** whole runs from the first wave to Eternatus, replayed, played against a scripted partner from either
  seat, and through every Mystery Encounter (`pnpm test:ste`).
- **A Playwright two-browser harness** (`test/e2e/`; Playwright is a dev dependency).

## D15. Reference fork

- Code may be adapted from SunghoLee98/pokerogue, a working lockstep co-op fork under the same licence (AGPL-3.0-only).
  An adapted file credits the source in a header comment.
- Its `(wave, turn)` keying and its locally counted `seq` are not copied: D2 forbids both.

## D16. Cosmetic channel

- Intents, cursors, pings, emotes, ready badges and pacing travel as unsequenced `COSMETIC` messages. They have no key
  and no `seq`, and they are not retransmitted: a lost one is just a missed frame.
- They never touch simulation state: no RNG, no hashed state, no phase queue. A test floods them and checks that every
  checkpoint hash is unchanged.
- Each kind is rate-limited by the sender and again by the receiver (a token bucket per kind; the receiver allows a
  little more). The receiver drops anything malformed, over its limit, or not valid in the current state (a cursor for
  another screen).

| Kind | Payload | Sender's limit |
|---|---|---|
| `intent` | the sender's Pokémon, its tentative move and target, ready flag | 10 per s, burst 5 |
| `cursor` | the reward screen's number, the row and the column | 10 per s, burst 5 |
| `meCursor` | the chooser's option on a Mystery Encounter's screen (D29) | 10 per s, burst 5 |
| `ping` | what is pinged: an enemy or ally battler, a party Pokémon, a reward or shop option, or nothing (a nudge) | 1 per s, burst 3 |
| `emote` | one of 6 | 1 per 1.5 s, burst 2 |
| `pace` | the host's position in the text and its speed settings (D27) | 8 per s, burst 4 |
| `press` | the guest pressed on a line (D27) | 5 per s, burst 3 |

- The ping and emote buttons (`Button.COOP_PING`, `Button.COOP_EMOTE`) are buttons of the game: P and Q at first,
  remappable in the keyboard settings. A touch screen has a ping and an emote button. Pad triggers: D27.

## D17. AFK and take over

- While a client waits for the partner's decision, a timer runs for that wait. At **30 s** it shows "{partner} is still
  choosing" and the player can ping. At **90 s** it offers **Take over**: the player makes that one decision for the
  partner, proposed with `takeover: true` (D2).
- The sequencer accepts whichever proposal arrives first. If the partner then answers, its proposal is rejected and its
  screen closes with "{partner} took over". The screen of the player whose decision was taken over closes as soon as
  the decision reaches them, without a press: the command menu too (`CommandPhase` listens for it), whose turn then
  says "{partner} chose for {Pokémon} while you were away." In a game of three the line names the one who took over
  (D40).
- The timers can be changed only in dev and test builds (`window.__coop.setAfkTimers`).
- Take over applies to every decision that goes through the bridge (`takeoverPlan` in `src/coop/decisions/takeover.ts`):

| Decision | What the taker does |
|---|---|
| Turn commands | chooses that Pokémon's command with the normal command screen |
| Reward pick, reroll, lock | takes the picker's place on the screen: picks or skips |
| Faint switch, pivot switch, biome | chooses with the same screen the partner would have had |
| Side action (Ball or Run) | accepts it (the taker is the proposer) |
| Side pick, retry after a wipe | chooses with the host's menu (D8, D4a) |
| Learn-move | keeps the old moves |
| Evolution | allows it (no cancel, and no pause after a cancel) |
| Catch release | declines the catch |
| Trade answer | declines |
| Trade done | done |
| Mystery Encounter choice | chooses with the chooser's screens (D29) |

- Nobody takes over a trade request, a trade proposal or its cancel, or a party edit: nobody waits for those.
- **The host enforces it:** a guest's `takeover` is refused for a kind that cannot be taken over (and for trade
  proposals and accepts), must carry the plan's default where the plan has one, and is held until the host's own player
  has had the question for the hint's time (30 s); the host's own answer, if it comes first, wins. The host's command
  menu is such a question too, though its turn awaits the commands only once its own are chosen: the menu opens an
  expectation (`Sequencer.expect`), so a guest can take over an away host's turn; that decision is sequenced while the host
  awaits nothing else and waits for the turn's await. Once one take-over of a screen went through, the next steps of that
  screen are not held again. A modified client can no longer answer the
  host's questions for it.
- On a Mystery Encounter's screen the hint goes under the options and the offer may come over them. The trade screen's
  hint names no key (the ping keys do nothing there).

## D18. Epochs

- Every envelope carries an `epoch`, an integer. A message without one is epoch 0: all the traffic before the run
  (handshake, lobby, `START`).
- The host increments it on each reload: a resync, a rejoin, a resume, a retry. The new value travels in the `RESYNC`
  that causes the reload. A host that was reloaded itself starts at the last epoch of its co-op slot + 1.
- `PROPOSE`, `SEQUENCED`, `REJECT`, `CHECKPOINT` and `COSMETIC` from an older epoch than the receiver's are dropped (and
  counted). A message from a newer epoch never reaches the simulation before that epoch does: a `RESYNC` always passes
  (it is how the new epoch arrives); other kinds wait until the client has applied it, and cosmetic ones are dropped.
- `seq` never resets on the host. The `RESYNC` takes the next `seq`, and both clients carry on from `seq + 1`.
- A host reloaded by a resume continues from the slot's last `seq`. The slot is written at the wave start, so that
  value is older than what a guest that stayed has seen. The guest therefore takes the `RESYNC`'s `seq + 1` as it is,
  even if it is lower than its own; otherwise it would drop every decision of the new epoch as a duplicate. This is safe
  because the epoch stamp already drops everything of the old world.
- At an epoch change both clients forget their windows, closed keys, parked proposals and early decisions. Whatever
  awaited a decision rejects with `EpochChangedError`, which the game ignores. The checkpoint index starts again from 0
  (the log keeps the old entries, tagged with their epoch).

## D19. Saving

- A linked run saves at the start of each wave, in `EncounterPhase` after the enemies exist and before `doEncounter`
  (where a solo run calls `saveAll`). A linked run never calls `saveAll` and never writes a solo slot.
- **The reward screen** saves too, when it opens (`SelectModifierPhase`, before its seed and its picker): a reload (a
  refreshed tab, a rejoin, a desync, Continue) brings both players back to that screen, not to the start of the battle
  they already won. The save's `coop` block says so (`resumeAt`: the screen's settings, the battle's turn, and the phases
  after it, `SelectBiomePhase` and `NewBattlePhase`); the reload queues the screen and those instead of the encounter. A
  reward screen it cannot rebuild (a Mystery Encounter's, one with tiers of its own, or one followed by other phases)
  takes no save: a reload goes back to the wave start, as before.
- **Host:** the save goes to a dedicated co-op slot, the `localStorage` key `coopSlot` (not `sessionData*`). It holds
  the session save (with the `coop` block, D4, D7), both display names, the last epoch and the last `seq`. It is removed
  when the run ends (victory, game over), as the end begins, and kept when the players only leave. (Amended after M8: it
  was removed once the end screen was answered, so a host who closed the tab on that screen could continue the finished
  run and win its end again.)
- **Guest:** keeps the latest wave-start save in memory only. It has no slot: the host's save is what both reload (D13).
- Solo slots are never touched; a test compares them byte for byte.
- **Each player's account** is saved at every wave start too (`saveSystem`, as a solo run's `saveAll` saves it), so what
  the run gave it (caught Pokémon, which the starter select shows; candies, eggs, vouchers) survives a closed tab. The
  menu's **Save and Quit** in a co-op run ends the session as "End session" does (D20) and saves nothing: the run and the
  account were saved together at the wave start, and Continue plays the wave again from there.
- **A wave played again gives nothing twice** (audit 2026-12-13). Each client keeps a copy of its own account with each
  of its saves (wave start, reward screen). A reload to that same save point (a resync, a rejoin, a retry) puts the
  account back to the copy before the wave is played again, so a catch and its candy, or vouchers picked, count once. A
  save point this client did not reach (the host's, further on) keeps the account as it is: nothing is played again. An
  egg machine pull made during the wave goes back too (its vouchers come back). (Amended: Save and Quit saved the
  account, which then held what the wave gave, and Continue gave it again.)
- **A save the browser refuses (after M8, from a player's report).** A browser keeps little per site (Chrome: 5,242,880
  characters, measured; others may keep less), and a local account (about 0.5 to 0.6 million), 25 runs of history and
  the co-op log (up to 0.6 million) take a good part of it. A write that does not fit is not lost without a word:
  - The co-op log gives its copy in the browser's storage up for the rest of the page (it goes on in memory, and is
    still sent), and the account, the host's save file or the run history is written again.
  - What still does not fit is told to the player, as a chat note (D38) once per session for the account and once for
    the host's run, and written to the co-op log. A host's save file that does not fit is removed, as before.
  - The account is tried again even when the co-op log had nothing left to give up: the host's save of the same wave
    start may have made the room between the account's refusal and its retry.
  - The end screen (D35) and the egg machine (D30) go on: a reset would end the run of both players.
- **Host a game** over a saved run asks first: the new run's first wave replaces the slot. A wave-start save that does
  not fit in local storage removes the slot of the earlier wave (Continue would silently take the run back to it).
- **Two players in one browser** (two tabs or windows) share one save: the site has no login, so every tab keeps the
  account under the same key, and each tab's wave-start save writes over the other's progress (candies, the candy
  meter, catches). While a session lasts, its tab says it is here on a channel of the browser; when two hear each
  other, each player gets a chat note (D38) once per session: play one of you in a private window or another browser
  (each has a save and a channel of its own). Nothing is refused. (Amended 2026-11-13, from a player's report: a candy
  meter that went back to the imported value.)

## D20. Disconnect and rejoin

- The relay keeps a room alive as long as one seat is connected. The 60 s hold only applies when both seats are gone. A
  seat whose partner is still connected stays reserved without a limit.
- When the partner leaves, the remaining client pauses at its next decision gate with "Waiting for {partner} to
  reconnect" and the room code. After 60 s it also shows **End session**: the client leaves the room (the relay closes
  it at once), forgets the seat token and goes back to the title screen. The host keeps its co-op slot.
- Seat tokens are stored in `localStorage` as `coopSeat:<code>`, with the relay's address. At boot, a client that has
  one rejoins by itself, so a reloaded or reopened tab is back in the room. A refused token (`notFound`, `badToken`) is
  forgotten.
- A rejoin is a new pairing: both clients start their reliable channel again (numbers from 1), repeat the handshake
  (D1), and the host sequences a `RESYNC` (D13): both reload the latest save (the wave start, or the reward screen,
  D19) under a new epoch. A client whose
  own connection dropped does the same when it is back. Messages sent before the pairing never reach the new one: the
  remaining client stops sending when the partner leaves.
- A host that was reloaded reads its co-op slot (D19); a guest that was reloaded receives the save from the host.
- **The handshake again says what the first one said (amended after M8, from two stop reports):** the host's `HELLO` to a
  player who comes back carries the kind of run (D39), a challenge run's challenges (D41) and the debug menu (D42), as its
  first one did; a guest whose tab was reloaded starts its session from it. Before, it said only the kind of run: with the
  host's debug menu on, every turn of that guest was a desync (the host's debug batch it did not wait for) until the run
  stopped, and in a challenge run the guest could not come back at all (a challenge `HELLO` without challenges is
  malformed).
- **Before the first wave** (the starter select) a drop is not the end: the partner shows as away, and when they are back
  both send their picks and ready again, and the host its `START` (a duplicate changes nothing). There is no world to
  reload yet, so the host waits for the first wave's save; the starter select is a safe point, so a guest whose `START`
  was lost is brought into the run by that reload. A partner who left for good, or a closed room, ends it; leaving tells
  the relay.
- The reload after a return says who came back: "You're back." to the player whose tab or connection came back, and
  "{name} is back." to the others (by seat in a game of three, D40). Each link keeps who came back since its last reload:
  its own seat when it took the seat back or its connection did, and a seat it saw leave and come back.
- A guest that rejoined, or joined a continued run, waits for the reload like one in a decision: the reconnect screen,
  and End session. A screen whose partner is back offers End session too, after three times the wait. A socket that
  drops while a rejoin waits for the partner keeps the seat (a reload tries again); only the relay closing the room ends
  it. A tab whose seat another tab took leaves that tab's seat in the store.

## D21. Resume later

- Title screen → Co-op → **Continue** (host only, and only when the co-op slot exists). It creates a room and shows the
  code; `HELLO` says `mode: "resume"`.
- The guest joins with the code through "Join a game". It must be the same guest account as in the save (the
  `accountId` of `HELLO_ACK`, D1); another account is refused. The host's own account is checked against the save when
  the slot is loaded.
- After the handshake the host sequences a `RESYNC` at once: both load the slot's save (a wave start or a reward screen,
  D19) and continue, with the epoch after the slot's.
- **Continue** first checks that this build can load the slot; if it cannot, the host is told why and may delete it.
- `COOP_PROTOCOL_VERSION` in `src/coop/protocol.ts` (9) is bumped by any incompatible change to a message shape. Two
  builds pair only when they are the same commit anyway (D1).

## D22. Deploy shape

- One container, one port. `coop-server` serves the production `dist/` (static files) **and** the WebSocket relay on
  the same HTTP server. The relay is at `/coop` of the same origin, so there is no CORS and no mixed content (an `https`
  page gets a `wss` relay).
- `GET /healthz` answers `200` with a small JSON (`ok`, rooms, sockets, uptime, memory). `PORT` comes from the
  environment (default 8787); `STATIC_DIR` says where `dist/` is (none: relay only, for development).
- The client's relay URL is `VITE_COOP_RELAY_URL` if one was built in, else **`wss://<the page's host>/coop`**
  (`ws://` on an `http` page). `.env.development` sets `ws://localhost:8787/coop` for the dev server.
- Hosting-agnostic: the image needs only the port. Railway, Fly, a VPS, or a container at home behind Cloudflare Tunnel
  or Tailscale all work unchanged. TLS is terminated in front (the platform, a tunnel); the server speaks plain HTTP.
- Caching: files under `assets/` whose name carries Vite's content hash are `immutable` for a year; `index.html` and
  every other file are `no-cache` with an `ETag`, so a new image is picked up at once.
- The image is built from the repository with its submodules checked out (`assets/`, `locales/`). The build identity
  (D1) comes from build arguments when there is no `.git`. `VITE_BYPASS_LOGIN=1` is set for the build: a co-op deploy
  has no account server (the saves stay in the browser).
- The client debug API (`window.__coop`) is never in the image. A separate image built with `COOP_E2E=1` has it, for the
  browser tests against a container only.
- **Two more shapes, the same protocol:**
  - **A free website:** the game as static files on GitHub Pages (`.github/workflows/coop-pages.yml`), built with
    `VITE_COOP_RELAY_URL` pointing at `coop-worker/`, the relay as a Cloudflare Worker with one Durable Object per room
    code. The room keeps the seats of `RoomRegistry` in its storage (written on a seat change only) and sleeps between
    frames (WebSocket hibernation), so a game costs almost nothing of the free plan. It cannot ping (a sleeping room
    does not run): a connection that dies without closing is noticed when the player takes the seat back. The limits
    of D23 are per room and per Worker instance, not per IP over the whole relay; `/coop/log` answers 404 (D26);
    `/coop/online` gives the players-online count of the title screen (D46).
  - **A pack for Windows** (`pack/windows/`, `scripts/pack-windows.ps1`): Node, `coop-server`, the build and
    `cloudflared` in one folder; `Start.bat` serves the game on `127.0.0.1` and opens a Cloudflare quick tunnel for the
    partner. The host plays on `http://127.0.0.1:8080`, so their saves stay; the partner's link changes at every start.
  - `coop-worker/scripts/smoke.ts` walks through the protocol against either relay.

## D23. Relay hardening

The relay stays stateless (memory only) and never reads a game message. Every limit except the frame size has a default
and an environment variable.

| Limit | Default | Variable | What happens over it |
|---|---|---|---|
| Connections per IP | 16 | `MAX_CONNECTIONS_PER_IP` | the upgrade is answered `429` |
| Connection attempts per IP | 60 per minute | `CONNECTIONS_PER_MINUTE` | `429`; this is also what makes guessing room codes pointless |
| Room creations per IP | 10 per minute | `ROOMS_PER_MINUTE` | `relay:error rateLimited` |
| Messages per IP | 120 per second, burst 400, over all of its sockets | `MESSAGES_PER_SECOND`, `MESSAGE_BURST`, `MAX_DROPS_PER_SOCKET` | the frame is dropped (the reliable layer resends); a socket that keeps going is closed (1008) |
| Bytes per IP | 2 MiB per second, burst 16 MiB, over all of its sockets | `BYTES_PER_SECOND`, `BYTE_BURST` | as for messages (the same drop count); a frame larger than the burst costs the burst |
| Backlog of a socket | 4 MiB waiting to be sent to it | `MAX_BUFFERED_BYTES` | a frame for it is dropped (the sender's reliable layer resends); after `MAX_DROPS_PER_SOCKET` in a row it is cut, and its seat is kept (D20) |
| Rooms in all | 1000 | `MAX_ROOMS` | `relay:error busy` |
| Idle room | 30 minutes without a game frame | `IDLE_ROOM_MS` | the room is closed (`relay:closed idle`); this also ends a wait for a partner who never comes back (D20) |
| Frame | 1 MiB | | the connection is closed (1009) |

- **Origin:** a browser always sends one. By default only the host the page was loaded from is accepted (same origin,
  no configuration needed in a one-container deploy). `ALLOWED_ORIGINS` is a comma list (`*` allows all). A client
  without an `Origin` header (a script, a test) is allowed.
- **Behind a proxy:** a platform, a tunnel or nginx stands between the players and the server, so every socket would
  come from the proxy's address and the limits would count everyone as one player. By default (`TRUST_PROXY` unset or
  `private`) a connection that comes from the machine itself or a private network is a proxy of the deploy, and the
  client is the first address from the right of `X-Forwarded-For` that is not private; a client on the internet cannot
  pass itself off as another this way. `TRUST_PROXY=<n>` takes that many entries from the right instead, and
  `TRUST_PROXY=0` never reads the header.
- **One address, one key:** before any limit or log tag sees it, an IPv6 address becomes its /64 (a home or a phone
  gets a whole /64, so a new address in it costs nothing) and an IPv4-mapped one (`::ffff:a.b.c.d`) its IPv4
  (`normalizeIp`, `coop-server/src/untrusted.ts`; the Worker does the same). The Worker's limits stay per instance
  (D22): a limit over the whole relay there is the platform's (a WAF or Rate Limiting rule on `/coop`), not code.
- **Requests:** a request target that is no URL is answered `400`, and `//` is a path (`new URL("//", base)`
  throws); nothing a request carries may throw out of a listener. A request the HTTP parser refuses is dropped; the
  headers must come within 15 s and the request within 30 s. A download the browser gives up on closes its file. The
  socket count of an IP is given back when the connection closes, whether the handshake completed or not. A last
  resort in `main.ts` logs an uncaught error and keeps the server (and every room) up.
- **Logs:** room codes, seats, reasons and counts. Never a message, a token, or an IP address (a short salted hash
  stands in for it). The one exception is the client diagnostics log, when an operator turns it on (D26).
  A code from a client is logged only if it has the shape of one (else `(invalid)`); any other text of a client (the
  `Origin`) is clipped, and its control characters and braces are written out, so it cannot forge a line, reach the
  terminal, or pass for a client line in `scripts/log-view.ts` (which escapes what it prints too). Refusals (origin,
  `429`, `relay:error`) anyone can cause at will: the first 20 of a minute are logged one by one, the rest counted in
  one line.

## D24. Payload validation

- Before a sequenced decision is applied, **both** clients check that it is legal against the state they have: a move
  that is in the moveset and usable (PP, not disabled), a target that is valid for it, a party index that exists and can
  be sent out, an item that can be afforded or used, a reward index that is on the screen, a trade that the rules allow,
  a prompt answer of the right shape. The host already validates a guest's proposal before it sequences it (D2); the
  same rules run again on the receiving side of every `SEQUENCED` decision, so a corrupted or forged one is caught by
  the guest and by the host's own apply.
- An illegal decision is **rejected the same way on both sides**: nothing is applied, a `DesyncError` ("illegal
  decision") is raised and logged with the key and the reason, and the run goes through the normal resync path (D13:
  resync, three strikes). It must never throw out of the apply, crash the phase, or leave a window open.
- **The host checks a guest's proposal before sequencing it** (when its window is open): an illegal one is refused
  (`REJECT invalid`), nothing is sequenced and nobody desyncs. Decisions the host sequences are still checked on both
  sides. Legality covers the move's use mode, the targets of a spread move (all of them) and of a queued move, a Ball at
  one live foe with the command phase's own rules (boss shields, encounters that forbid it), Run (a trapped Pokémon
  cannot), and a Baton switch (only with a held Baton or a Baton Pass that worked).
- **Bounds:** decision keys (wave and turn in range, a short ref), payload sizes, the frames a client holds for later,
  the proposals the host parks (a full park refuses, it does not fail the run), a partner's checkpoints, display names
  (no text-markup codes), and every field of a partner's collection.
- The checks are pure functions of the decision and a small read-only view of the state (`checkDecisionLegal` in
  `src/coop/decisions/legal.ts`, the view in `src/coop/decisions/legal-view.ts`), so the same code runs in Node tests with illegal payloads
  of every kind. The host's validation is `validateProposal` in `src/coop/decisions/validate.ts`.

## D25. AGPL source link

- The title screen shows a **Source** link to `VITE_SOURCE_URL` (the repository of this fork), as the AGPL asks of a
  service that runs a modified version.
- A production build fails if `VITE_SOURCE_URL` is not set (a Vite plugin checks it at `buildStart`,
  `plugins/vite/require-source-url.ts`); development and test builds do not need it.

## D26. Client diagnostics log

A deployed game has to say what went wrong in a player's browser without the player opening developer tools. The desync
report (D13) only exists once a run is stopped; this log also covers hangs, errors and resyncs that recovered.

- **The co-op log** (`src/coop/diagnostics/coop-log.ts`) records, from the moment a player chooses Co-op:
  - the session and the lobby (room code, seat, display names, picks, ready, start);
  - every sequenced decision (key, `seq`, author, take over, a short payload) and refused proposals;
  - the link (partner away, back, ended, and why), resyncs and desyncs;
  - the co-op code's errors and warnings, and the page's uncaught errors;
  - a note when no phase has started for 60 s, with where the game is (phase, screen, message, open window).

  It never feeds the simulation.
- It is kept in memory (4000 entries) and in `localStorage` (the last 1500), so a reload or a crash keeps it.
- **Upload:** the log is sent in batches to the server the relay is on (`POST /coop/log`, text JSON, at most 64 KiB): an
  error within a second, the rest every 10 s, and a beacon when the page is left. The server collects it only when it
  is started with `CLIENT_LOGS=1`; otherwise it answers 404 and the client stops sending. **This is the one exception to
  D23's "never a message":** an operator who turns it on gets the decisions of the runs on their server. It is off by
  default and meant for a private playtest whose players know.
- **Server side** (`coop-server/src/client-logs.ts`): one JSON line per entry (server time, a salted tag instead of the
  IP, session, room, seat, name, build, the entry) on standard output, so `docker logs` has it beside the relay's own
  lines, and, with `LOG_DIR`, in daily files kept under a size cap. Per-IP rate limit, the same Origin rule as the
  relay, a body cap. Never a seat token or an address. `coop-server/scripts/log-view.ts` prints the lines of a room as
  one timeline.
- **"Report a problem":** a small page button outside the game's canvas (so it works when the game does not answer),
  shown during a co-op session, and an entry in the co-op menu of the title screen (for after a reload). It asks for an
  optional note, adds a snapshot of the game (party, enemies, the last 120 phases, the last checkpoints), sends the log
  at once, and saves it as a file as well.

## D27. Pacing: the faster player leads the text

Without pacing, each client would press through its own text (battle lines, a trainer's speech, level-ups), so a player
who looked away would still be reading while the other already waited at the next decision. The decisions would be in
step; the screens would not.

- **Position:** `[checkpoint, phase, prompt]`: the D13 checkpoints taken in this epoch, the phases started since the
  last one, the shared prompts closed in the current phase. Between two checkpoints both clients run the same phases,
  so a position names the same line on both (the STE-twin test checks it over a whole run). The command menus
  (`CommandPhase`, `SelectTargetPhase`) are not counted: how many of them a client runs is its player's doing (a move
  with a target, a cancel). Before the first checkpoint of an epoch (lobby, reload) nothing is shared. A position is
  never a key of the simulation (D2): a wrong one only changes when a line closes on the guest's screen.
- **Shared line:** a line that waits for a press in the message box of the battle or the evolution scene (`MESSAGE`,
  `EVOLUTION_SCENE`), except in the command menus and on the decider's side of a bridge decision (`coopDecide`'s `ask`,
  and a take over's: learn-move, biome, catch release, switch, side action), whose lines only that player sees. Lines
  on other screens (party, rewards, trade) are not counted.
- **Host:** sends `pace {at, game, exp, hp, iv, anim, stats}`, an unsequenced `COSMETIC` state (D16 channel: latest
  wins, at most 8 per s, burst 4). A change sends it at once, then at most once per 150 ms with the latest position (the
  phases of a move start in bursts, and the guest looks every 250 ms anyway). It is sent again when the partner is back,
  and after 10 s without a change, so one the relay dropped is repaired. (It was on every change and every 2 s: three
  in five relay messages of a battle were `pace`.)
- **The guest says where it is too:** `at {at}`, an unsequenced `COSMETIC` state sent the same way as `pace` (8 per s,
  burst 4), without settings.
- **Whoever is behind follows:** on either client, a shared line closes by itself once the partner is past it, and while
  this player is behind, its lines appear at once. A panel of its own (level-up stats, IVs) closes once the partner is
  past it too, and the IV Scanner question (`ScanIvsPhase`) is answered no. So the faster player leads, and nobody waits
  at the next decision because the other forgot to press.
- **Either player presses:** a press on a shared line closes it and sends `press {at}` (an event, 5 per s, burst 3); the
  partner closes its line if it waits on that same position. A press never closes a line the partner has not reached.
- **Speed:** while the run lasts, the guest uses the host's game speed, EXP bar speed, HP bar speed, IV Scanner, move
  animation and level-up stats settings: an overlay like D1's (general and display settings; never saved, taken off at
  the end), updated live when the host changes them.
- **Epoch:** a new epoch starts the positions again and forgets the host's.
- **Not a decision:** pacing never sequences, hashes or changes the simulation; closing a line does what the player's
  press would. Both players should play in the same language: a line split into pages differently would count
  differently.
- **Pad and touch (D16):** outside the starter, dex and settings screens, the two buttons that cycle gender and ability
  there also ping and open the emote wheel: a pad's LT pings and its RT opens the wheel (G and E on a keyboard). A touch
  screen has a ping button beside the emote button.

## D28. Party edits on the reward screen

- From the party screen of the reward screen, each player can reorder, release, rename, pause or unpause the evolutions
  of, switch the form change items of, and unsplice **their own** Pokémon, as in solo play. A partner's Pokémon shows
  its summary and dex entry, and may be released too (amended 2026-11-03): the confirm names its owner ("Release Alex's
  Pidgey?"), its owner keeps at least one, and is told in their chat box.
- An edit is a `PARTY_EDIT` decision of the reward window (either seat, `ref = "${screen}:${step}"`): like a shop buy it
  takes a step, and it does not close the screen. If another decision takes the step first, the client proposes the
  edit again in the next step (up to 5 times) instead of telling the player it was too late. Nobody takes it over.
- **Rules** (the host validates before it sequences, both clients check before they apply, D24):
  - every Pokémon the edit names is the author's (a release: anyone's);
  - a swap is between two of their own, so the partner's order (and who leads for the partner, D7) never changes;
  - a release keeps at least one for the Pokémon's owner;
  - unsplicing needs a fusion, a form item must be held, a pause needs an evolution;
  - a nickname is the rename form's base64, at most 96 characters.
- **Apply** (both clients): a swap exchanges the two party positions; a release removes the Pokémon's items, the
  Pokémon and its owner entry; the others set the nickname, the pause flag or the form item's state (with its form
  change), or undo the fusion. A party screen that is open on either client is drawn again.
- Still off: discarding items (D9), and party edits during a battle or from the pause menu.

## D29. Mystery Encounters

- **On in co-op.** The co-op game mode has them. The spawn, the pick and the set-up are seeded as in solo, so both
  clients meet the same encounter.
- **Who decides: the host,** for every choice of an encounter:
  - the option, the Pokémon it asks for (any Pokémon of the party, the guest's too, as in solo play; the guest sees the
    pick), the menu after it (a move, an item, a nature…), the follow-up menus (Safari Zone), and its yes/no prompts.
  - Each is a sequenced decision `ME_CHOICE`, `ref = "${n}"`, where `n` counts the encounter decisions of the wave.
    Both clients run the same encounter, so they count the same `n`.
  - Both clients then run the encounter's own code with that choice, so whatever it draws, it draws on both.
  - The guest sees the same screens, read-only, with "{host} is choosing…" and the host's cursor, and can ping. After
    90 s it may take over (D17) and choose with the same screens.
  - The host's cursor on the options is the cosmetic `meCursor` (D16): the guest's cursor follows it, in the partner's
    colour. The guest can move it to read another option's tooltip; the host's next move takes it back.
  - "{host} is choosing…" replaces the encounter's question under the description: on this screen the message box is
    under the options.
- **Pokémon the encounter picks by itself** (Dark Deal's random one, An Offer's strongest, Mysterious Chest's highest
  level, the lead that receives an item): from the whole party, as in solo.
- **Whole-party effects** hit both players' Pokémon, as in solo. A Pokémon an encounter replaces (Weird Dream's
  transformations, a GTS trade) passes its owner to the one that takes its place.
- **New Pokémon** (Absolute Avarice, Dancing Lessons, Uncommon Breed, the Salesman, the Safari Zone's catches) go to the
  chooser, with the cap of 3 (D10). At the cap the chooser releases one of their own, or one of a partner's that is not
  in the battle, or declines, through the `CATCH_RELEASE` decision, which replaces the encounter's own party-full prompt.
  As in a battle catch (D10, amended), a partner's release makes the catch that partner's, and they are told in their chat
  box (amended after M8: the encounter allowed the pick but called it a desync, and the run stopped).
- **One-Pokémon encounters** (The Expert Pokémon Breeder, Fun and Games): the host first decides who goes (itself, the
  guest, or nobody: the encounter is left the way its leave option leaves it). The player who goes picks among their
  own Pokémon and plays it, and the other watches. These two stay singles.
- **Battles are 2v2:**
  - Every other encounter battle is a double: `initBattleWithEnemyConfig` keeps co-op's double.
  - A trainer sends two Pokémon at a time. A trainer whose party has one Pokémon gets a second one (seeded) from its
    own party pool.
  - A lone wild Pokémon stays two against one, and is stronger: +1 Attack, Defense, Sp. Atk, Sp. Def and Speed once
    both sides are out, and one more boss shield (a Pokémon that is not a boss becomes a boss of two shields). Beating
    it gives double the EXP, plus the money of a trainer win of that wave.
  - Before the battle, the arrange step (D7) puts each player's lead in their slot.
- **The encounter's shops** are reward screens like any other: the picker alternates (D9), and a trade can be asked for
  (D11).
- **Account writes** of an encounter (dex, candy, egg moves, unlocks) go to the owner's account (D4a); "seen" goes to
  both. Eggs and vouchers: D30.
- **Determinism:**
  - The GTS ball roll is seeded, and enemies an encounter builds get a unique id like any co-op Pokémon (D3).
  - Weird Dream's species search starts from a copy of its BST range in co-op (upstream widens the module constant
    itself, so a client that played it before would draw other species).
  - The requirement check of an option may draw (it picks the encounter's primary Pokémon), and the option screen is
    drawn again on one client alone (back from "View Party"). In co-op the check draws from its own seeded stream, so it
    gives the same answer however often it is asked.
- **A decision of a reloaded world** that an encounter was waiting for rejects (D18) and is ignored, as everywhere else.

## D30. Eggs and vouchers

- **Hatching:** eggs belong to an account, so each client hatches its own.
  - `EggLapsePhase` runs on both clients (the same phases). It counts down this client's eggs and hatches the ones that
    are due without the animation (`eggSkipPreference` is not asked in co-op), then shows this client's hatches in the
    summary screen, inside the same phase.
  - The host's summary waits for the host's press (at least 1 s).
  - **A guest's summary (amended):** it waits for that guest's press too, and the run waits for it. The close is a
    sequenced decision (`EGG_SUMMARY`, `ref` = the guest's seat), one for each guest each time the summary comes; a
    guest with nothing hatched answers at once. Every client awaits the guests' in seat order, so the sequence is
    the same on all; a later guest's close that comes first waits at the host. A client whose own summary is closed
    (or that had none) shows "{guest} is looking at their eggs…" after 1 s, so that it does not flash every wave. A
    guest away from the keys is taken over for (D17): the taker closes their summary. The host's summary holds only
    the host: the guests go on and wait at the next decision. (Was: the guest's closed once the host was past it,
    D27; a player's report: it was often gone before they could read it.)
  - A client with nothing hatched shows nothing.
- **Eggs from an encounter** (A Trainer's Test, The Expert Pokémon Breeder) go to both accounts: each client adds one of
  the same tier to its own. An egg never touches the run: its draws are unseeded (`Math.random`), outside the
  simulation's stream. Egg creation is not guarded against co-op.
- **Vouchers:**
  - A voucher picked on a reward screen is applied by both clients, so both accounts get one.
  - A boss trainer's voucher (gym leaders, team bosses, Elite Four, Champion) runs the same phases on both clients,
    whatever each account has unlocked already: one reward phase, whose voucher is decided per client, as in solo. On
    this account's first win it is the boss's own (Voucher Plus for a gym leader, Premium for the Elite Four and the
    Champion) and the unlock is recorded; on a later win it is the lesser one.
  - The Winstrate Challenge's voucher goes to both accounts.
- **The egg gacha:** open during a co-op run too, from the menu, as on the title screen. A pull takes this player's
  vouchers and adds the eggs to this account only. The eggs and their order are drawn outside the run's stream (the
  egg's seed override; an unseeded shuffle in co-op), so the partner's client draws nothing. It saves only the account:
  the run is saved at the start of a wave, to the co-op slot (D19). A player in the machine is like a player away from
  the keys: a decision waits for them, and the partner may take over (D17).

## D31. Importing a pokerogue.net account

- **What:** a player brings their own account from the official site. There, Menu > Manage Data > Export Data gives
  `data_<user>.prsv` (the system data, AES with the public `saveKey`). Here, the co-op menu's "Import PokéRogue data"
  (it first says where the file comes from) or Manage Data > Import Data reads it, and after a confirm it replaces this
  browser's account and reloads the page. The starter select and the co-op lobby then have the player's own Pokémon,
  candies, eggs and vouchers, and the partner's co-op starter select has them too (D32).
- **Where it is offered:** Import Data is shown with local accounts (`bypassLogin`, as this fork's deploy builds), as in
  dev, beta and app builds; a build with a PokéRogue server account stays as upstream.
- **Not during a co-op run:** the import reloads the page, so it is refused while a co-op session is open (checked when
  it is asked, when the file is read, and at the confirm).
- **This browser's trainer and secret IDs stay** (as upstream's import already did): a host's saved co-op run is found
  again by them (D21), so it can still be continued. The player is told so.
- **A save from a newer version** (the site may be ahead of this fork): what this build does not have is left out, so
  the account loads and nothing crashes: species and eggs it does not know, forms it does not have (a species caught
  only in such a form keeps its first form), movesets with moves it does not have; a starter the save lacks gets an
  empty entry; the version is stamped with this build's. The player is told both versions and how many Pokémon (that
  they had something of) and eggs were left out. An older save is migrated on load like any other. A file that is not
  a system save, or that would fail the check every save makes, is refused, and the player is told which file it is: a
  saved run (Export Session) or the run history is the usual mistake, so those are named, with where the account's
  export is (Manage Data > Export Data). An account given to Import Session says to use Import Data.
- **The notes** before the confirm go on by themselves (no key prompt): the import is asked from a menu, whose handler
  would take the key.

## D32. The starter select of both players

- **Shared points:** the two parties share 15 starter points (`COOP_STARTER_POINTS` in `src/coop/protocol.ts`; a solo
  classic run has 10 for a party of six). A player may spend what the partner's party leaves (D7: up to three each).
  - Each player reports what their own party costs (candy reductions are their account's). The host refuses a party
    that claims less than it could ever cost (every reduction bought), or that has a Pokémon, form or move the game does
    not have, as an overspend is refused: the player picks again. Every client refuses a starter whose IVs, nature,
    ability, moves or name are out of the game's ranges (audit 2026-12-13: a modified client could bring three
    legendaries for 0 points, or stop the run from starting).
- **Shared collection:** the co-op starter select shows the Pokémon of both players, so a player whose account is new can
  pick what the partner has caught.
  - On entering the lobby each player sends a `LOBBY` `collection`: the caught species of the dex (caught and seen forms,
    natures, IVs) and the starters with something unlocked (abilities, passive, cost reductions, egg moves, classic wins).
    Candies and counts are not sent. A collection with `ask` is answered with the receiver's own, so both arrive whoever
    enters first. The starter select opens once the partner's is there (or after 15 s without it, with the player's own
    Pokémon only).
  - While the lobby is open, `gameData.dexData` and `starterData` are a merge of both (`src/coop/link/shared-collection.ts`):
    the forms, shinies, genders, natures, abilities, egg moves and passives either player has, the better IV of each stat,
    the bigger cost reduction. Candies, friendship, the egg pity, counts, ribbons and the custom moveset are the player's own.
  - **Nothing of the partner's is saved to the player's account.** The system save writes the account's own data while
    the merge is in place. In a merged entry, what the screen changes is written to the player's own entry: candies spent,
    a passive or cost reduction bought (the next one after the bigger of the two), the custom moveset. A passive only the
    partner unlocked can be turned on and off there; that choice lasts until the lobby closes.
  - **On a Pokémon only the partner caught, the player's candies show as none** (amended after M8): what the screen
    changes on it is kept for the screen only (the player's save may not have starter data for a species their dex
    lacks), so a passive or cost reduction bought with their candies would spend them for nothing. The candies it earned
    them in a run (below) wait on their account until they catch it.
  - The merge comes off when the lobby closes (`closeStarterLobby`): the run starts, or the players leave.
- **In the run:** the account snapshot of `ready` comes from the merge (D4), so the simulation reads the egg moves and
  dex of what was picked; the host's dex count (critical captures) is the count of both. Account writes during the run
  are as D4a: a Pokémon picked from the partner's collection earns its candy and dex entries on its owner's account.
- `COOP_PROTOCOL_VERSION` is 5: a page of the earlier version refuses to pair with this one.

## D33. Timed events

Upstream's timed events (Halloween, the winter holidays and the others in `src/data/balance/timed-events.ts`) change the
simulation: shiny rates, the wild Pokémon, rewards at fixed waves, biome links, Mystery Encounter tiers, candy. Upstream
turns them on by the computer's clock, and two clocks can disagree (a few minutes around an event's start or end, or a
wrong date). So a co-op run does not read the clock:

- **Chosen at run start.** Each player's `ready` (`LOBBY`) carries the names of the events their clock has on
  (`TimedEventManager.eventsByClock`). The host's `START` has `timedEvents`: those its own clock has on now that the
  guest's has on too. A client whose clock has an event off did not load its pictures at boot (banner, logo, sprite
  replacements), so an event only one clock has on is left out.
- **Kept for the run.** The session keeps them, the `coop` block of the save has them (`events`), and a reload, a rejoin
  or a run continued later has them again (D13, D20, D21), even after the event has ended: the run goes on as it
  started. A save of an earlier version has no `events` and its run has no event.
- **Read through `isActive`.** In co-op `TimedEventManager.isActive(event)` is whether the run's list names the event;
  before `START` (the lobby) the list is empty. Everything else in the manager goes through it, so every reader of an
  event sees the same on both clients. In solo play the clock decides, as upstream.
- **Hashed.** The list is part of the state hash (D13): a client that lost it is a desync, not a quiet difference.
- `COOP_PROTOCOL_VERSION` became 6 here (`START` and `ready` changed); it is 7 since `ready` and `reset` carry a
  count (a reset answers one ready of the guest, and an older one is ignored).
- **Pictures and music** of an event (the title banner and logo, image replacements) are loaded at boot by the clock,
  as upstream: they are only what each player sees.

## D34. Trainers the run has met

A biome has few trainer types (a cave has two common ones and four uncommon ones, three gym leaders), so upstream meets
the same ones again and again. A co-op run prefers the ones it has not met:

- **Remembered:** the trainer type of every wave's trainer battle (`generateNewBattleTrainer`), once, in the session.
  The trainers an encounter offers (Mysterious Challengers) are not.
- **The pick** (`Arena.randomTrainerType`, `src/coop/rules/trainer-variety.ts`): the tier is drawn as upstream. A trainer of
  that tier is drawn as upstream (`randSeedItem`'s one integer, or none for a single trainer); if the run has met it,
  it is swapped, without a draw, for an unmet one of that tier or of the closest lower tier of the same kind (a gym
  leader only for a gym leader). Only when the run has met all of them does the drawn one come back. The stream moves
  exactly as upstream's, whatever the run has met.
- **Kept:** the `coop` block of the save has them (`trainers`), so a reload, a rejoin and a continued run pick the same.
  A save of an earlier version has none. A new run starts with none.
- **Hashed** (D13), like the timed events.
- Solo play picks as upstream.

## D35. Play again

At the end of a run (a victory, or a wipe the host did not retry), each player chooses **Play again with {partner}** or
**Back to title** on the end screen (`src/coop/link/play-again.ts`). A pair that wants another run does not share a new code.

- **From the run's end on** (`GameOverPhase.handleCoopRunEnd`, on both clients at the same point): the session is
  `runOver`, so the partner leaving is the end screen's to say, not "ended the session". What only a run needs stops
  (pacing, the reconnect and resync screens, the take-over clocks, cursors and emotes); the link stays.
- **The answers** are `LOBBY` messages on the run's link: `again` (`want`), heard from the run's end on, so an answer that
  comes before this client's end screen asks is kept. Nothing is sequenced: the run is over.
- **Both want to:** the host creates a new room and sends its code (`againCode`). The guest leaves the old room as soon as it
  has the code; the host leaves it when the guest has (or after 10 s). At the title screen the host waits in the new room
  (its code is shown, should the guest have to type it) and the guest joins it by itself. From there it is a new game: a new
  handshake (D1), a new session, the starter select (D32).
- **Otherwise:** a player who goes back to the title tells the partner, who reads "{partner} went back to the title"; a
  partner who left the room reads "{partner} left the game". A room that cannot be created, or a code that does not come in
  20 s, reads "Could not start a new game with {partner}". Each then goes to the title screen.
- A session without a link (the rules harness) shows "Co-op run ended" for 2.5 s, as before.
- `COOP_PROTOCOL_VERSION` is 8 since `again` and `againCode`.

## D36. Rules kept as they are

Settled by the owner on 2026-10-28, so they are not proposed again:

- **Achievements** a run earns unlock on both accounts, whichever player's Pokémon earned them: the run is shared.
- **Gifts** stay free whatever the counts (D11): a 5-and-1 split is the players' choice.
- **Retries** after a wipe are not limited (D4a): the host chooses each time.

## D37. Find a partner

**Find a partner** (the co-op menu, after Join a game) pairs two players who share nothing, through the relay.

- **The queue** is a connection of its own to the relay, `?match=<build>` (the protocol's `MatchControlMessage`). The build
  is `hashCanonical` of the build identity, so only clients that can pair (D1) meet. Players of a build are matched in the
  order they came: the one who waited longer hosts.
- **Once matched** the host creates a room as usual and sends its code on the queue's connection (`match:code`); the relay
  gives it to the other player (`relay:matchGuest`), who joins it, and closes both queue connections ("matched", 1000:
  that close is how the host knows its code went). From there it is a new game with a code: the handshake (D1), a session,
  the starter select (D32).
- **A pair that breaks before the code went:** the guest goes back in the queue in its old place (`relay:matchLost`); the
  host's queue connection is closed (4004): its room has nobody to come, so the game ends that room for good and searches
  again ("Your partner left. Looking again…"). A host that never sends its code (a frozen tab, a modified client) cannot
  hold anyone: after 15 s the guest says so (`match:stale`), and the relay drops a host that has had 10 s and pairs the
  guest again. A code addressed to a guest that is leaving counts as that guest leaving.
- **After the code:** a matched host waits 30 s for its partner to come into the room, then ends the room and searches
  again ("Your partner did not connect"); a matched guest whose join fails searches again ("Could not reach your
  partner") instead of the failure screen, and the join form does not keep a code it never showed. Cancel on the host's
  waiting screen ends the room for good (as for Play again's room), so a partner on the way is told at once.
- **On the Worker** the queue is one Durable Object (`Matchmaker`, `idFromName("queue")`) whose sockets hibernate: what
  each player is (their build, place, partner) lives in the socket's attachment, and the keepalive (`match:ping` every
  30 s) is answered without waking it (`setWebSocketAutoResponse`), so a queue where people only wait costs nothing. A
  waiting socket with no keepalive for 75 s is a dead connection: it is closed instead of being paired. One address keeps
  at most 4 queue connections (the Worker tags each socket with it, an IPv6 one as its /64). The Node relay
  (`coop-server/src/matchmaker.ts`) keeps the same rules in memory; its heartbeat keeps a queued socket as long as it
  answers, as a room's. Each caps the queue at 1000 players, closes a socket that sends a binary frame, and cuts off one
  that sends more than five frames (the Node relay counts a keepalive sent less than 5 s after the last one as a frame).
- **The client** opens the queue again by itself, at most three times, when its connection drops while it waits (a blip,
  a relay that restarted).
- **Where it is offered:** with the public relay of the website (a build with `VITE_COOP_RELAY_URL`) and in development. A
  self-hosted relay (the Windows pack, Docker) has only the players who were given its address, so the entry is not there.
- A player with a saved co-op run is asked first, as for hosting (D19): they may end up hosting.
- The screen counts the time waited and offers Cancel; "Found a partner!" once matched. Once a role is decided, the queue's
  news no longer writes on the screen.

## D38. The chat box

A small chat in every linked session (the lobby, the starter select, the run and the end screen), between the two players.

- **On the wire:** `CHAT {text}`, reliable and unsequenced, outside the simulation and its epochs (a line sent just before
  a reload still arrives). A line is at most 500 characters on the wire; `COOP_PROTOCOL_VERSION` is 9 since it.
- **The text** (`src/coop/ui/chat-text.ts`): a line loses control and invisible characters (bidi overrides, zero-width
  ones), its white space is collapsed and it is cut at 120 characters. **Every line is filtered where it is shown**, the
  partner's and this player's own, so both screens show the same: common swear words and slurs become stars (their
  endings and look-alikes too, "sh1t", "fuuuck"; whole words only, so "class" and "Cofagrigus" stay), "kill yourself"
  too, and links become "[link]". The filter is on in every game (settled by the owner): a partner found by Find a
  partner is a stranger, maybe a child.
- **The partner's name** goes through the same filter, everywhere it is shown (`partnerDisplayName`): a stranger's name can
  hold a slur or a link too.
- **Mute** hides the partner's lines from then on, and is remembered for the tab (`sessionStorage`, by name): a muted
  partner stays muted after Play again or a reload. A line typed while the partner is not connected is not sent (it would
  be lost: their next connection starts afresh, D20); a note says so. A player sends at most three lines at once, then one every 1.5 s
  ("Slow down a little."); the receiver drops what floods past five at once and one a second.
- **The box** (`src/coop/ui/chat.ts`) is the page's, not the canvas's: a **Chat** button at the top right, with the count of
  lines that came while it was closed; those lines also show under it for 6 s. The **Co-op: chat** key (H, remappable;
  a saved keyboard mapping gets H if it is free) opens it with the cursor in the line; Enter sends, an empty Enter or Esc
  closes. While the line has the keyboard the game gets no key (the box stops each key event before the game's listener
  on the window). Text is written with `textContent` only. The box and what was said go with the session.
- **Moving the box:** the player drags it by its title bar or its **Chat** button (`src/coop/ui/draggable.ts`); a press that
  hardly moves is still a click. The spot is measured from the window's right edge (the box opens to the left, its button
  stays put), kept in the browser (`localStorage`, `coopChatPos`) and kept inside the window; a double click on the title
  bar puts it back at the top right.

## D39. Endless

A co-op run is Classic or Endless. Co-op Endless is solo Endless with every co-op rule.

- **Free:** Endless is offered in co-op whether or not either account has unlocked it (settled by the owner). Solo play keeps
  its own unlock.
- **Chosen by the host:** **Host a game** asks Classic or Endless first. **Find a partner** asks too, and pairs only
  players who chose the same: the mode is part of the queue's key (`matchBuild`), so the relay is unchanged. **Join a
  game** asks nothing: the guest plays the host's mode.
- **On the wire:** the host's `HELLO` has `runMode` (`classic` or `endless`); the session keeps it, and the title screen
  builds the run's game mode from it (`createCoopGameMode`). `COOP_PROTOCOL_VERSION` is 10 since it. The guest sees the mode
  on the starter select's status line ("Endless: …").
- **The game mode:** `GameModes.ENDLESS` with solo Endless's rules (short biomes, random bosses, a boss every 50 waves, a
  bigger one every 250 and 1000, no trainers, no Mystery Encounters, the end at wave 5850) plus `isCoop`. Its boss waves
  are doubles against one Pokémon, as the classic finale is (D6).
- **Saved as it is:** the session save has the mode's id, so a reload, a rejoin and **Continue** build the same mode
  (D19, D20, D21); a save from before has Classic's id and stays Classic. The co-op slot has `runMode` for the title menu:
  **Continue (Endless, wave N)**. Run history shows the mode.
- **The end:** as Classic's: a wipe asks the host to retry or end (D4a), then the end screen and Play again (D35). Play
  again keeps the mode.

## D40. Three players

A co-op game is for 2 or 3 players. 2 stays the default and is unchanged; 3 players is a **Beta**, offered only to a host
who turns on **3-Player Co-op (Beta)** in the Co-op settings (D47; off by default). With it on, **Host a game** asks how many
players first (2 players, 3 players (Beta)), then Classic or Endless (D39); Cancel on the second asks the first again. With
it off, Host a game asks Classic or Endless only. **Join a game** asks nothing, whatever the setting: the guest learns the
count from the host's `HELLO`.

- **Seats:** `host`, `guest`, `guest2` (`Seat`, `seatsFor`, `peers` in `src/coop/protocol.ts`). A game of two has the first
  two only, so every 2-player path keeps its seat names; `otherSeat` is for a game of two.
- **Network:** the host is the only sequencer and a hub: one reliable channel per guest. The relay room has three seats;
  the relay stamps each guest frame with the sender's seat and routes the host's frames to one guest. Guests never talk to
  each other directly. A 2-seat room is unchanged.
- **Joining:** the relay tells the room which seat a guest took (`relay:peerJoined`), and the host shakes hands with each
  guest as it comes, so nobody waits on the other guest. After each handshake the host sends the guests a `ROSTER` of
  every player's name; a guest waits, with who is in on screen, until the room is full. A guest who leaves before then
  frees the seat for the next one. A refused handshake refuses the game. `COOP_PROTOCOL_VERSION` is 11 since
  `HELLO.players`.
- **Colours:** each player has one, the same on every screen: P1 (the host) yellow, P2 blue, P3 green.
- **Battle:** 3 player Pokémon against 2 enemies (a single boss stays one). The third player battler is numbered after the
  enemies (`BattlerIndex.PLAYER_3 = 4`), so the enemies' numbers and everything sent over the wire stay; the turn's
  commands are keyed by battler (slot 2 is `PLAYER_3`). On screen the slots stand left, centre, right (P1, P2, P3) on a
  field zoomed out to 0.8. Enemies in a game of three get HP x1.5 and Attack and Sp. Atk x1.15, bosses too.
- **Targets:** no adjacency: any Pokémon can target any enemy and either ally; a spread move that hits "all others" hits
  both allies. Effects on "the ally": a passive one works for each ally (Friend Guard, Flower Gift, Battery, Plus/Minus,
  Hospitality, Curious Medicine, Flower Veil, Victory Star, Cotton Down, Flame Burst's splash); a targeted one works on the
  ally chosen (Pollen Puff, Helping Hand). Where one ally must be picked, it is the first in field order that fits: the
  target of a move whose target fainted, Costar, Healer's cure (one roll, as in a double), Commander's Dondozo (only that
  pair is held from switching), a Revival Blessing from the bench (the first fainted slot). Pledges combine with the next
  ally in move order that uses another Pledge; Doodle gives the ability to each ally whose ability can be replaced.
- **HP on screen** (each client draws its own; display only): one's own Pokémon has the full box where a single battle has
  it; each teammate's Pokémon has a small bar over it with the player's name in their colour; the enemy boxes are 5/6 of
  their size and higher up, a boss's (wider) ending further right so that it starts where the other's does (its name
  was off the screen's edge before).
- **Party:** 2 Pokémon per player, 20 starter points shared, a catch cap of 2 per player. On the starter select each
  partner's picks show in a window of their own with their name in their colour, and everyone sees the Pokémon of all
  three (D32); the host passes each guest's picks, ready and collection on to the other guest. A player who leaves the
  starter select ends it for the other two.
- **Turns:** each player commands the Pokémon in their slot. A seat with no legal Pokémon is covered by the next seat in
  order (host, guest, guest2, then the host again) that has one, at the wave start and after a faint: that teammate
  commands it. Ball and Run are the host's decision: a guest's needs the host's accept, the host's needs nobody's. The
  catch cap, a gift's cap and Shedinja's are 2 per player.
- **Between waves:** the reward picker rotates host, guest, guest2, and the waiting players are told who picks. A trade
  names who it is with (`TradeProposePayload.to`): the owner of the Pokémon asked for, or, for a gift, the player chosen on
  the screen ("Give to …"); only that player answers, and the third watches until it is settled. The trade screen ends when
  all three are done. In a one-Pokémon Mystery Encounter the host can send any of the three: The Expert Pokémon Breeder
  needs two Pokémon able to fight, not three (a player holds two), and its choices are those two. A guest's checkpoints
  are compared with the host's each on their own (D13).
- **Absent players:** after the AFK timer either waiting player may take over; the texts name who is waited for. A
  player's own answer that comes late still wins over another's take-over that waits for its time. A guest who left (their
  connection dropped, or they ended their session) is not waited for: the host is offered to take over their decisions at
  once (commands, prompts), and nothing is written to their account. A guest who comes back (their connection, or the page
  reloaded with its seat) shakes hands with the host again on a new channel and waits ("You join the others at the start of
  the next wave"); the reload that lets them in waits for that wave start, so the other two lose nothing of the wave they
  are in. Until then they count as away: the host takes over their decisions at once, as before they came back (audit
  2026-12-13; each decision waited for the full take-over offer). The host dropping pauses both guests until the host is back: its link shakes hands again with each guest who is
  there, over its new connection, and the run is reloaded at once when they are through (amended after M8: the guests'
  channels stayed on the connection that dropped, so their handshakes never came through and both left the game). A guest's
  seat token keeps its seat (`guest2` too), so a reloaded tab of either guest takes its seat back by itself (D20).
- **Saves:** the save of a game of three holds the third account, and its slot the third name and how many played; only
  those accounts load it. **Continue** of a run of three ("Continue (3 players, wave N)") asks 2 or 3 players; either saved
  guest may join (a game of two takes one of them). If the guests come back the other way round, their seats are exchanged
  in the save first, so each keeps their own Pokémon and account. With 2 it plays as a game of two (2v2, no buff, rewards
  alternate); the absent player's Pokémon keep their owner but are commanded by the present players, the first (by id) by
  the host and the next by the guest, and nothing is written to the absent account. With 3 everything goes back. A run
  started with 2 stays a game of two. A host whose page reloads takes both guests back on channels of their own.
- **End:** retry after a wipe is the host's (D4a). Play again: the host hears each guest; with both, a new game of three;
  with one, a new game of two with them; with none, "Nobody else wants to play again."
- **Chat, marks and text:** one chat for the room: the host passes each guest's lines on to the other guest, and each line
  shows its speaker's name in their colour (Mute stops both others' lines). It passes them on at a person's pace (5 at
  once, then 1 a second per guest; audit 2026-12-13): a guest flooding the chat would push the host over the relay's limit,
  and the relay would close the host's socket. The marks of what a teammate is choosing,
  pings and emotes come from either teammate the same way (the host passes them on; the text pace does not travel between
  guests: both guests follow the host, which follows whichever guest is ahead, D27). The texts that name the partner name
  the player who acts: "Waiting for Alex and Kim…", "Kim is choosing…", "Alex took over for you", "Kim's".
- **Find a partner** pairs two players only.

## D41. Challenges

- **Host a game** offers **Challenge** after Classic and Endless (for 2 or 3 players). The host picks the challenges on
  the game's challenge screen, as in solo; Cancel there asks the kind of run again. Join asks nothing: the host's `HELLO`
  carries the run kind and the challenges (`challenges`: id, value, severity of each one that is on; only a challenge run
  has them, and it has at least one). Each client keeps a value within its challenge's range when it applies it.
  **Find a partner** stays Classic or Endless.
- A challenge run is a co-op Classic run with the challenges on (`createCoopGameMode(GameModes.CHALLENGE, …)`), the same
  on every client: each player's starter select applies them (a starter they forbid cannot be picked), and the battles
  follow them. The starter select's status line starts with "Challenge:".
- The challenges are in the run's save, so **Continue** keeps them ("Continue (Challenge, wave N)"); the co-op slot keeps
  them for the partner's handshake. They are in the state hash (D13). **Play again** starts a run with the same challenges.
- **Winning** a challenge run gives each player, on their own account, what a solo challenge win gives: the classic victory
  achievement and its voucher the first time, a Premium voucher after that, a Voucher Plus for each species of their own
  Pokémon on its first win, and the challenges' achievements. The classic-win unlocks stay off, as in D4a.
  The Voucher Plus lines come on a screen faded back in: their phase waits for a press and does not fade in itself (solo
  has its end card for that), so on the game over's black the end never came, and the vouchers, the challenges'
  achievements and the account's save were lost. (Amended 2026-11-20, from a player's report: GitHub issue #3.)

## D42. The host's debug menu

A cheat menu for messing around with friends, in any co-op run (2 or 3 players). Cheated runs count for every account
like any other run.

- **On:** the host turns on **Settings → Co-op → Co-op Debug Menu (Host)** (D47), then presses its key (**F8**, rebindable as
  "Co-op Debug" in the keyboard settings). The setting does nothing for a guest. The host's `HELLO` says the menu is on
  (`debug: true`); a resumed or rejoined run keeps it.
- **A run keeps its menu (amended after M8):** the setting is read when the host starts or continues a run. In the
  middle of a run the menu stays as the run began, as the guests' sessions keep it: the co-op slot says it, so a host
  whose page is reloaded keeps it whatever the setting says by then (`debugMenuOnRejoin`). Before, the reloaded host read
  the setting again: turned off or on in the middle of the run, the two sides disagreed about each turn's `DEBUG` decision
  and the wave desynced until the run stopped.
- **Who sees it:** the host only. The guests get no panel and no notice, only what changes.
- **What it does:** a side panel over the game (like the chat box) with a search over all its tabs:
  - *Party:* level, IVs, nature, any ability, any passive (unlocked), friendship, species and form, fusion, shiny and
    variant, gender, Tera type, the four moves, held items, heal or revive, give to another player, remove, and add any
    Pokémon (species, level, shiny) to any player's share.
  - *Waves:* a plan for any later wave (the game's, wild, trainer or Mystery Encounter; for each enemy its species,
    fusion, level, shiny and its rarity, boss bars, ability, nature, gender, moves, held items and a type it
    Terastallizes into; the trainer; the encounter), a jump to a later wave, and the biome after this wave.
  - *Rewards:* up to 8 items of the next reward screen, any item of the game or a random one of a tier (on an open
    reward screen: at once, the screen is drawn again); the screen offers at least as many options as were chosen. Free
    shop and free rerolls, money, Poké Balls, items of the whole team.
  - *Battle:* win the wave, knock out / 1 HP / full HP / level of an enemy or all of them, stat stages, status, weather,
    terrain.
  - *Fun:* our Pokémon take no damage, our hits knock out, shiny enemies, EXP and money multipliers, a level for every
    enemy, everyone shiny, a random species for each of our Pokémon.
- **Sync:** each cheat goes into the host's queue. The queue travels as one sequenced `DEBUG` decision of the host
  (`{ actions: [...] }`, at most 64): in the window of every turn's commands (`ref: t<turn>`, sent empty when nothing
  waits; not in the second round of a turn) and as a way out of every reward screen step (`ref: r<screen>:<step>`, sent
  when the host adds a cheat while the step is open). Every client carries the batch out at the same point: after the
  turn's commands, or as the step's decision. The host picks every random value first (an added Pokémon's seed), so
  every client makes the same. An action that does not fit (a Pokémon that left, a full party, the last Pokémon of a
  player, one on the field to remove or give away) is skipped on every client alike.
- **Later waves:** a wave's kind and trainer go through the game's own overrides (`activeOverrides`): every client writes
  them from the run's debug state when a wave is made, and only the ones the menu set; each planned enemy is made from
  its own plan (amendment below). The state (plans, next rewards, jump, biome, modes) is in
  the co-op save block (`debug`), so a reload, a resync or a rejoin keeps it. A plan is dropped once its wave is over;
  the next reward screen's items once that screen is made; a jump and a biome once used. The build identity (D1) leaves
  out what the menu wrote, so a rejoining player still matches.
- **Only forward:** a jump goes to a later wave only (the keys of the waves played are used).
- **Amended (the debug window):** the panel over the game became a **window of its own** that the debug key opens
  (`window.open` from the key press, drawn by the game's page: same origin, no page or protocol of its own), so the game
  keeps running beside it. Its key brings it forward; the game's page going (a reload) leaves it saying so, and the next
  page's key draws it anew. A browser that blocks the window gets the same layout as a large panel over the game (Esc
  closes it).
  - *Layout:* both teams and the field live on the left (read from this client's game, drawn again when they change);
    quick buttons, a search over every section, and five sections in the middle (Pokémon, Enemies & Field, Waves,
    Rewards & Shop, Modes); the change log on the right.
  - *One step per change:* a pick from a list, a number on Enter, a button applies; no "+" then "Save". A list (a wave's
    enemies, the next rewards) is sent whole on every change.
  - *Change log:* each change waits as **pending** (it can be taken back), is **sent** with the next turn's batch (or the
    reward step's), and is **applied** when the host carries that batch out, with its wave and turn (or the reward
    screen). A pending change to the same thing (a key such as `level:<id>`) is replaced by the newer one. The log is the
    host's own; nothing of it travels.
  - *Exact items:* an item is named by an id (`src/coop/debug/item-id.ts`): the game's key (`RARE_CANDY`), or a random
    family's key and which one (`EVOLUTION_ITEM:12`, `RARE_FORM_CHANGE_ITEM:3`, `RARE_SPECIES_STAT_BOOSTER:LIGHT_BALL`).
    The catalog lists every exact item of every family (`catalog.ts`); a family's key alone stays as "the game picks".
    The reward screen places the host's items itself, in the host's order (`debug/rewards.ts`; they no longer go to
    `ITEM_REWARD_OVERRIDE`), made as the game's own override makes them; a held or team item is made the same way.
    An id that names no item of this build is left out on every client.
    Mega Stones are offered with or without the Mega Bracelet: a held stone works either way (the bracelet only gates
    the random reward pool: `modifier-type.ts` `FormChangeItemModifierTypeGenerator`).
  - *Held items:* a new action takes one away (`drop`: the Pokémon, the place in its held items, and the item's key;
    skipped if that place no longer holds that item).
  - The old panel's drag (`coopDebugPos`) is gone; the chat box still moves (D38).
- **Amended (the next-battle planner, 2026-11-06):** Sam found the Waves tab too much at once (nine cards; a planned
  species needed "Wild" chosen by hand; no shiny rarity). It is one **Next battle** card now (layout A of the mockups):
  - *The card:* the wave (the next one first; the number box plans a later one), its kind (Game's, Wild, Trainer,
    Mystery), one column per enemy, and one line on what the wave will be (it counts what is set under More, and a
    wild boss wave is one boss). "Game's" is nothing planned, like Reset.
    Picking anything for an enemy of a Game's wave makes it wild in the same change. Wild has Enemy 1 and 2 (a game of
    three also has two enemies, D40; a lone boss uses Enemy 1); Trainer has the trainer and up to 6 team members (an
    empty one, or one past the trainer's team size, is the trainer's own; a member's × sets it back to that in its
    place); Mystery has the encounter. Then the other planned waves to come (not the one being played), and After this
    wave (the jump and the biome, as before).
  - *A column:* the species and its icon, a fusion (a species, or a random partner the game picks as it fuses a wild
    Pokémon), the level (0 reads "game's"), shiny (Game's, No, ★, ★★, ★★★); under **More** (closed until opened, it
    says how many it holds): boss bars (Game's, No, 2 to 5), ability, nature, Terastallize, gender, the four moves (each
    in its slot; a move planned twice stays in the first), held items (on top of the game's, up to 8).
  - *The plan* (`WavePlan.enemies`): column k is for the k-th enemy made fresh in the wave, a wild battle's in field
    order, a trainer's team in order; a Wild plan's columns apply to a wild battle, a Trainer plan's to a trainer
    battle, never to a Mystery Encounter. `addEnemyPokemon` makes a planned enemy with the plan's species, level and boss
    rule, then puts the rest on it after the trainer's own set-up of the member (`postProcess`: a rival's starter gets
    its own Tera type and moves) (`debug/enemy-plan.ts`; a given fusion species goes through `generateFusionSpecies`).
    Its nature comes back after our lead's Synchronize, its Tera type after the trainer's AI (an Elite Four member's
    Tera of its type; on a load too), its held items after the game's. It Terastallizes once, on its first turn,
    through the game's own Tera step (not again after a faint, as a trainer's). What comes after it is made (nature,
    items, Tera) reads the plan by the enemy's place in its team, so a reload finds it again.
    The plan's level, shiny and boss bars are no longer wave-wide overrides; planned boss bars are not shared out in a
    double battle as the game's are.
  - *Fixed waves* (Classic's rival, evil team, Elite Four and champion battles): the fixed battle stays (Sam). The
    card names it and plans that trainer's team; any plan's columns go on the fixed trainer's members.
  - *A wild plan stops the game's own Mystery Encounter roll:* `BattleType.WILD` is 0, so the battle type override
    alone did not (upstream's TODO), and a Wild plan of waves 10 to 180 could turn into an encounter.
  - *Saves:* the save block's debug state is read with `readDebugState`: an older build's plans are converted (the
    species into six columns in turn, so a fixed wave's trainer gets them all as before; the wave's level, shiny and
    boss into each; "shiny" becomes ★), and a damaged part is dropped. It never refuses the save.
  - *Random-tier items:* the catalog's Game picks start with a Master-, Rogue-, Ultra-, Great- and Common-tier item
    (`TIER:<tier>`). On the screen the host's exact items are placed first, then each tier pick is rolled from its tier
    as the game rolls a tier-locked option (no luck upgrade, no copy of the screen's other options, the host's too,
    where it can avoid one), with the battle's random numbers in the host's order, so every player sees the same item.
    A tier pick is no item to give.

## D43. The relay counts rooms

The Cloudflare relay counts how many rooms of two and of three are opened, and how many have every seat taken, so we
know how many people play together (the connection numbers Cloudflare keeps cannot tell a room of three from a room of
two with an old connection still open).

- **What is counted:** one data point when a room is opened (`created`) and one the first time its last seat is taken
  (`filled`; a seat freed and taken again does not count twice). A data point is the event, the room's size and its kind
  of run, nothing else: no address, room code, token, name or game data.
- **Kind of run** (Sam, 2026-12-12: how many tried Hardcore): a host opening a room for a new run sends `run=` its kind
  (`classic`, `endless`, `challenge`, `hardcore`; D39, D41, D55) in the room's URL, Play again included; the relay keeps
  it with the room and puts it on both its data points (`blob3`). Anything else, and a room with none (a continued run,
  an older game), counts as "" (unknown).
- **Where:** Workers Analytics Engine, dataset `pokerogue_coop_rooms` (binding `STATS` in `coop-worker/wrangler.toml`),
  kept 90 days. `coop-worker/src/stats.ts`. A relay without the binding (`wrangler dev`, a copy someone else hosts, or
  the Node `coop-server`) counts nothing.
- **Not counted:** people. The same three friends who fill five rooms are five rooms.

## D44. Each player's own view of the battle

Two things a player changes on their own screen only: nothing is sent to the partner and nothing of the simulation
changes, so they cannot desync a run. Co-op only; solo play keeps upstream's screen.

- **Hide an HP box:** every HP box (the enemies' and ours) has a small eye: an enemy's on its level's row, before its
  type badge (the type effectiveness window goes after the badge); ours next to its name, after the gender sign and any
  icon there (tera, fusion, shiny), following them. It slides the box off the screen's edge (an enemy's to the left,
  ours to the right) until only the type and the eye, closed, are left there (ours then just before our type icons, by
  the lower one, their art whole at the edge); pressed again, the box comes back. Each place of the field (side and
  field index) hides on its own and stays hidden for the next Pokémon there, through switches and waves, and in this
  browser (`coopHiddenBoxes`). Mouse or touch only. Room for the eye: our name is shortened 10 sooner; an enemy's level
  of three digits moves left by one (the name leaves that room, as it does for upstream's four digits), one of four
  digits (Endless) one further, and the name before it is shortened by one more.
  **What it does** (Sam, 2026-12-06: players should know what the button does): while the mouse is on the eye, "Hide"
  (or "Show" while the box is away) stands just above it in the party screen's small font (`pkmnems`); at the screen's
  edge it goes inwards from the eye. There is no room beside the eye for a word always there (it would shorten fused
  names to four or five letters). The first time a browser shows the eyes in a co-op session, a chat note says once
  "Tip: the eye on an HP box hides it. Only your screen changes." (`coopHideTipShown`; not marked without a chat, so it
  waits for one).
- **Zoom out:** the battlefield (the Pokémon, their bases, the trainers) shrinks around its middle, from 100% to 60% in
  steps of 10%, with the mouse wheel over the game (a burst of wheel events is one step) or two buttons, numpad minus and
  plus at first, rebindable in the keyboard settings. The background stays as it is; the game's own zoom (a big Pokémon,
  a battle of three) comes on top. Kept in this browser (`coopFieldZoom`). The marks over a Pokémon (intents, pings,
  emotes, D16) follow the zoomed field.

## D45. A download that fails is asked for again

A player had every Pokémon icon of the starter select missing (a box with a green line in each place): the icon atlases
had not come, and Phaser's loader gives up on a file at the first failure, so the game draws a missing texture there for
the rest of the session.

- **What:** an image, an atlas (its picture or its frame list: the whole atlas is asked for again), a spritesheet or a
  data file that fails is asked for again at the end of the loader's queue, twice at most. Sounds are not (the game goes
  on without one). The loading screen and the battle scene (which downloads Pokémon sprites as they come) both do it.
- **Solo play too:** this is about the files the site serves, not about co-op; a solo player gets the same retries. A
  download that never fails behaves as before.
- **Logged:** each try, and a file given up, goes into the co-op log (D26, kind `load`), so a stop report (D13) or "Report
  a problem" says which file did not come.
- `src/coop/diagnostics/load-retry.ts`.

## D46. Players online on the title screen

The title screen's "? Players Online" asks PokeRogue's own server, which the co-op website does not use, so it always
said "?". It now shows how many players are connected to the website's relay: in a game, waiting in a lobby, or searching
for a partner. Co-op players only, not everyone with the game open (that would need every open game to call in).

- **How the relay counts:** one Durable Object (`Online`, binding `ONLINE`, `idFromName("count")`) keeps, for each room and
  for the matchmaking queue, how many of its players are connected. A room says it when a player takes a seat, comes back
  or leaves, when it ends, and again from its alarm while its game goes on (at most the idle time, 30 minutes, apart); the
  queue says it on every arrival, match and departure. What was not said again for 40 minutes is dropped, so a room that
  vanished without a word (a deploy) leaves the count. (Amended after M8: a room said it again every 10 minutes and after
  each time it woke, which cost about a tenth of the free plan's daily requests; each report is a whole request.) Only
  numbers: a room is known by its object's id, never by its code; no address, token or name.
  `coop-worker/src/online-book.ts`, `online.ts`.
- **`GET /coop/online`:** `{"players": N}`, read from the object at most once per 5 minutes by each Worker instance and
  kept as long by the browser (`cache-control: public, max-age=300`; it was 20 s, shorter than the title screen's minute,
  so the browser never answered it). CORS for the pages of `ALLOWED_ORIGINS` only; 405 for other
  methods, 503 when the object cannot be reached.
- **The title screen** asks for it when it shows and every minute after (the game's own timer), when the game was built
  with a relay (`VITE_COOP_RELAY_URL`: the website). Without one (the Windows pack, Docker, solo builds) nothing is asked and
  the label keeps the game's "?": a self-hosted relay would only ever count its own few players. No answer, or no count,
  and the "?" stays. `src/coop/link/players-online.ts`.
- **`coop-server` counts its own players** (amended 2026-11-07): `GET /coop/online` answers `{"players": N}` there too,
  N being the connected seats of its rooms and the players searching for a partner; CORS for its `ALLOWED_ORIGINS` (D23),
  405 for other methods, never cached. Only the dev build asks it (`VITE_COOP_RELAY_URL` in `.env.development`): the 404
  it gave before had no CORS header, so the browser logged an error at every ask, which failed every browser test's
  console check. The Windows pack and Docker still never ask, and keep the "?". `coop-server/src/relay-server.ts`.

## D47. The Co-op tab of the settings

A **Co-op** tab after Keyboard (2026-11-13, Sam: "a category named coop in the settings, a lot of visual options").

- **The host's switches** moved there from General: **3-Player Co-op (Beta)** (D40) and **Co-op Debug Menu (Host)**
  (D42); **Trade Evolutions (Host)** (D48) came later. A player's saved choice comes along once
  (`general.coopThreePlayers` → `coop.threePlayers`, `general.coopDebugMenu` → `coop.debugMenu`); a Co-op tab saved
  since wins.
- **What this player sees**, all on by default (as before the tab): the partner's move tags (D16), target pointers,
  ping and emote bubbles, the partner's cursor on the reward screen, the encounter cursor that follows the chooser's
  (D29), the HP box hide buttons (D44; off, every box is shown), the teammate bars and the who's-in line of a game of
  three (D40), chat pop-ups and the chat button (D38; the chat key still opens the box), the report button (D26), the
  mouse wheel zoom (D44; the zoom keys still work) and the title's players online count (D46).
- **Nothing of it reaches the partner or the run:** each client draws, or does not draw, what it received; the
  cosmetic channel and the decisions are the same. A change takes effect at once (the tags, cursors, buttons and
  bars that are up follow it); teammate bars turned back on come with the next switch or wave.
- `src/@types/settings.ts` (`CoopSettings`), `default-settings.ts`, `settings-manager.ts` (the category and the
  move), `settings-ui-items.ts` (`coopSettingsUiItems`), `coop-settings-ui-handler.ts` (`UiMode.SETTINGS_COOP`).

## D48. Trade evolutions

A player's suggestion (2026-11-27): trading a Pokémon that evolves by trade to the partner should evolve it. Sam: an
option to turn on, in the Co-op tab.

- **Trade Evolutions (Host)**, a switch of the Co-op tab (D47), off by default. On, each Pokémon that changed hands on a
  trade screen (D11) evolves after it, as a **Linking Cord** would make it: PokéRogue's trade evolutions (Kadabra,
  Machoke, Graveler and Alolan Graveler, Haunter, Poliwhirl, Slowpoke, Boldore, Gurdurr, Phantump, Pumpkaboo), with
  their conditions (Onix and Scyther with a Steel move, Clamperl holding the Deep Sea Tooth or Scale, Karrablast and
  Shelmet with the other caught by the new owner: the account read the same on every client, D4). A fusion evolves as
  with the item. A Pokémon whose evolutions are paused does not.
- **Not the held-item trades of the main series** (Seadra, Porygon and Porygon2, Rhydon, Electabuzz, Magmar, Dusclops,
  Feebas, Spritzee, Swirlix): PokéRogue evolves them with their own item (Dragon Scale, Up-Grade…), and a trade does not
  stand in for it (Sam, 2026-11-27).
- **The host's setting decides,** as the host has it when it presses Done: the host's `TRADE_DONE` carries
  `evolve: true`, a sequenced decision, so every client queues the same evolutions. A guest's flag is not read; a take
  over of the host's Done carries none (no evolutions then). A change takes effect at the next trade screen.
- **When:** right after the trade screen, before the biome (where D11's phases go), in party order. The new owner may
  cancel it, as any evolution (`EVOLUTION_CANCEL`, D10). A Pokémon traded and traded back on the same screen was
  traded: it evolves.
- Protocol 13 (`TRADE_DONE`'s payload). `src/coop/rules/trade.ts` (`TradeState.evolve`), `coop-trade-phase.ts`
  (`queueTradeEvolutions`, the `EvolutionItemModifier` of a Linking Cord), the setting as in D47.

## D49. Click & Tap Controls

Mouse and touch support by Adam Charron (the fork charrondev/pokerogue-coop, 2026-11-26), taken in as an option (Sam,
2026-11-27).

- **Click & Tap Controls** (Settings > General), off by default. On, the game itself takes clicks and taps: a hover
  selects a menu's row and a click activates it; the battle's command, move, target and ball menus; rewards, encounters,
  the trade screen, the party, summaries, the starter select, eggs, saves, run history, the Pokédex, challenges and the
  settings. A click on empty space is A where something waits for a press, a right click is B, a long press opens the
  menu; holding a battle info box shows the stats; the wheel scrolls long lists.
- **Mouse mode** (Sam: the arrow goes and the option under the mouse is marked; then "only a couple lines on the
  corners", options in the manner of the Pokémon games and Nintendo, all in the settings): while the pointer is
  used, a menu marks the option under it and hides its arrow (the `cursorObj` of the screen that is up, kept at
  alpha 0 each frame); a key or a gamepad button brings the arrow back as it was. A mark is drawn inside the
  option's hit area, 2 pixels in at the sides and 1 at the top and bottom, in plain one-pixel lines, so that none
  reaches a window's border (Sam: "they seep out slightly to the red box").
  `src/ui/utils/pointer-mode.ts`.
  - **The screens where a click picks keep their cursor:** the rewards, the starter select, the Pokédex, the egg
    list and the egg summary, the run history and the save slots. There the first click picks and a second one
    acts, while a hover only points, so the cursor (an arrow or a frame) shows the pick and the mark shows the
    pointer (2026-11-28, before shipping: hidden, a pick could not be seen once the mouse moved away). The
    other cursors of a screen that show a pick (the trade's, the summary's moves, the starter select's
    party) were never hidden; the party's options list hides its arrow (`optionsCursorObj`) as the menus do.
  - **A tap is played like a key:** a finger has no hover to mark, so a tap brings no mouse mode (the arrow stays
    and follows the taps; `wasTouch`), and a tap after the mouse brings the arrows back.
- **Mouse Highlight** (Settings > General): **Corners** (short lines at the four corners, the default), **Long**
  (longer ones), **Pulse** (short ones stepping out and back), **Classic** (no mark: the menu's own arrow follows
  the mouse, as in the Pokémon games up to the DS), **Glow** (a pulsing outline, after the Switch HOME menu),
  **Bar** (a soft bar, after Sword and Shield). Drawn by the game, not taken from any.
- **Mouse Cursor** (Settings > General): the game's own pointer on the whole page (the game, the buttons, the
  chat, from the loading screen on), whatever Click & Tap Controls is (Sam: "make the mouse appear everywhere in
  the website"): **Arrow** (the default), **Poké Ball**, **Glove** (pixel art drawn at twice its size into a CSS
  cursor and given to every element by one style element, `src/ui/utils/mouse-cursors.ts`), or **System** (the
  computer's, as before).
- **A click is a key press:** it moves the screen's own cursor and presses through `processInput` (or the input events a
  key sends), so it meets the same co-op checks and decisions as the keyboard; nothing new is sequenced.
- **Off is the game as it was** (but for the pointer, which is Mouse Cursor's): every way in checks the setting
  (`pointerControlsOn`): the screens'
  `isPointerInputEnabled`, the hit areas (rows, the outside of a menu, the wheel), the empty-space router, the info
  box's hold, and the right click's browser menu (blocked only while it is on).
- **The on-screen keypad stays,** with its own Touch Controls setting (the fork removed it: that part was not taken).
- **The wheel:** while it is on, the wheel scrolls the menu that is up; the co-op field zoom (D44) takes the wheel only
  on the battle's own screens (message, command, fight, target, ball), which scroll nothing. The starter select's grid
  takes it a row a notch, as the Pokédex's does, stopping at its top and last rows (the arrow keys go on to the filters
  or wrap), and only while it is the screen on top (2026-11-28: it had no wheel handler, Sam's report). The party's
  options list, when longer than its window (moves to remember…), takes it like UP / DOWN, as the option menus do.
- The HP box hide buttons (D44) sit above the boxes' hold areas and keep their clicks.
- `src/ui/utils/pointer-input.ts` (`pointerControlsOn`, `pressButton`), `pointer-hit-areas.ts`,
  `pointer-hit-area-sync.ts`, `global-pointer-router.ts`; the screens' own code in `src/ui/handlers`.

## D50. Patch Notes

Sam (2026-11-28): "add the button near the bottom that says patch notes so players can click on it and see what's new.
This will be consistent now with every new update. and also future bugs."

- **The link:** **Patch Notes**, a line of the title screen just above **Source** (D25), in its style and size
  (`addPatchNotesLink` in `src/coop/ui/patch-notes.ts`, called by the title screen). Pale gold (the version's color)
  while this browser has not opened the newest update, white after (the newest entry's text is kept in
  `localStorage`, so lines added to it on the same day make it new again). It started as a framed button of the page
  at the same corner, which covered Source on the website and looked too big (Sam, 2026-11-28: "make it smaller and
  above the source button").
- **The list** opens over the page: an entry per update, newest first, with its date and its lines under **New**,
  **Changed** and **Fixed**. **Close**, Escape or a click beside it closes it; while it is open the game hears no key.
- **Every update adds its entry** at the top of `src/coop/ui/patch-notes-list.ts` before it ships, in words a player
  reads: what is new, what works differently, and every bug fixed. The date is the day it ships. A test checks the
  list's form (dates, newest first, no empty entry). The first entries go back to 2026-11-13.
- A click or a tap opens it with Click & Tap Controls or without (D49), as Source does; it is not in the game's
  menus, so keys alone do not reach it.

## D51. Invite links

Sam (2026-11-28), from the QoL list: "Do 1" (an invite link, idea scout 2026-10-28).

- **The host's waiting screen** offers **Copy invite link** before **Copy code**: the page's address with the room code
  (`?coop=ABC234`, the rest of the page's query left out). Not where only this computer opens the page (`localhost`,
  `127.0.0.1`, `[::1]`: the Windows pack's own page, a dev server) nor off the web: there a link would reach nobody, and
  **Copy code** stays. Not for a match either (D37: nobody types that code). `src/coop/link/invite.ts`.
- **A page opened from one** reads the code as the game starts (`main.ts`), takes it off the address (a reload does not ask
  again) and keeps it for the title screen, which opens the **Join** form with it filled in, once; the friend presses
  Join (no join by itself). A code that cannot be a room's (4 to 12 letters and digits, as the client takes the "again"
  code) is dropped, and is taken off the address all the same. Cancel goes on to the co-op menu, as from Join a game.
- **Not done:** the Windows pack's host gets no link (its page is `127.0.0.1`; the pack copies the tunnel's address, and
  the friend types the code), and no share sheet on phones.

## D52. Infinite Fusion sprites

Sam (2026-11-30): "let's take it from the local data of the players". Pokémon Infinite Fusion's sprites are its artists'
work with no licence for reuse, so this game ships none of them: each player's game reads their own copy.

- **Turning it on:** Settings > Experimental > **Infinite Fusion Sprites** (off by default, D53) opens the browser's
  folder picker, in Downloads the first time (then where the player picked last). The game is found in the folder picked
  or inside it: the one with `Data/Sprite Credits.csv`, nearest the top, at most two folders down with a directory
  picker (400 folders looked into at most), at any depth among the files another browser gives. A web page cannot look
  through a player's files by itself, and Chrome does not let a page open the whole of Downloads, Desktop or Documents,
  so the player picks the game's folder or one it is in (a Games folder). Without it, the option turns off again with a
  line saying so; closing the picker turns it off quietly. Nothing is uploaded or sent to the partner; a partner without
  the option sees PokeRogue's look. `src/coop/ui/infinite-fusion-sprites.ts`.
- **Which Pokémon:** a fused one whose pair has a sprite of its own in the credits (head = PokeRogue's base species,
  body = the fusion species, as both games build the name; the plain sprite, not an alternate). Only the first two
  generations (1 to 251): Infinite Fusion numbers them as the national Pokédex, and its own order past them is in a
  file this game cannot read. Not a shiny (its colors are kept), not another form (form 0 on both sides: Megas,
  Gigantamax, Pikachu's costumes, Unown's letters keep PokeRogue's look), not one shown as another (Transform,
  Illusion).
- **Drawing:** the pair's 96-pixel cell (at the body's number, 20 to a row, on the head's sheet
  `Graphics/CustomBattlers/spritesheets/spritesheets_custom/{head}/{head}.png`), trimmed to what is drawn, made a
  texture once a pair. Still, as in Infinite Fusion; ours are mirrored (Infinite Fusion has no back sprites and turns
  the front one). PokeRogue's fusion recolor is off for it. Looked for again on splicing, unsplicing, evolving, form
  changes and the option turned on or off.
- **Credit:** hovering the fusion icon on the summary names the artist ("Sprite: {{artist}} (Infinite Fusion)").
- **Newest sprites:** the player's copy's. Infinite Fusion puts a newer sheet in the same place as it is played.
- **Remembered:** Chrome and Edge keep the folder (a directory handle in IndexedDB); once closed, they ask again on the
  first key press or click ("Allow on every visit" ends that). Other browsers have no handles: the option is off at the
  next visit, and turning it on asks for the folder again.
- **The Windows pack finds it by itself** (Sam: "It should auto detect if it can"): the pack's own server
  (`INFINITE_FUSION=1` from its start script) looks for the folder with `Data/Sprite Credits.csv` as it starts: in
  Downloads, Desktop and Documents (OneDrive's too), two folders down; the home folder and `C:\` one down; `C:\Games` and
  the folder the pack was unzipped in, two down; at most 2000 folders a place; again a minute later, when the page asks,
  if it was not there. It answers `GET /infinite-fusion/<path>` with the credits or a head's sheet (`{head}/{head}.png`,
  digits only) and nothing else, and only to this computer's page: from a loopback address, to a loopback Host, without
  the tunnel's headers (`X-Forwarded-For`, `CF-Connecting-IP`) and not from another site (`Sec-Fetch-Site`). The friend's
  requests come through the tunnel with its address as Host, so they never get the host's files. A page this computer
  opens tries that server before any picker, at start and when the option is turned on; the website's page never asks.
  Where the folder was found is not logged (the path has the player's name in it). `coop-server/src/infinite-fusion.ts`.

## D53. The Experimental tab

Sam (2026-11-30): "make a new tab in the settings called experimental. This is where we'll keep all new fun stuff in.
For now, only keep the co-op fusion."

- **The tab:** Settings > **Experimental**, after Co-op (its name is upstream's `settings:experimental`, so it is in
  every language). Its own category of settings (`settings.experimental`, saved with the others, everything off at
  first); a new fun thing starts here and may move to another tab once it is settled. Today: Infinite Fusion Sprites
  (D52), moved from Display before it shipped. `src/ui/settings/experimental-settings-ui-handler.ts`.
- **The header:** seven tab names do not fit across the settings header (in English they need about 279 of its 272
  pixels with no room between them). When they do not all fit, it shows as many as fit around the open tab, at least 8
  pixels apart; the previous and next tab buttons at its ends go on to the others, and only the names shown can be
  clicked. `src/ui/containers/tab-menu.ts`, `src/ui/settings/settings-pointer.ts`.
- **Game speed keys:** they do nothing in the Co-op and Experimental tabs, as in the other tabs (the Co-op tab had been
  left out of `SETTINGS_UI_MODES`).
- **Tab buttons:** the previous and next tab buttons (F, R; a pad's LB, RB) reach a screen only if it is on the list in
  `UiInputs.buttonCycleOption`; the Co-op tab never was, so they did nothing there, and Experimental, after it, could
  not be reached by them. Both are on it.

## D54. The celebration gift (December 2026)

Sam (2026-12-06): "Since a lot of players have been playing, I would like to give everyone a couple of tokens", chosen
as 3 Egg Vouchers and a Golden Egg Voucher for everyone, old and new players alike.

- **Who:** every local account (the co-op website and pack, `bypassLogin`) that reaches the title screen before
  2027-01-01 00:00 UTC, once. A build with pokerogue.net's accounts gives nothing (it would be their account).
- **How:** before the title menu (before the backup offer), the counts go up by 3 regular and 1 Golden, the account is
  saved, and a message thanks the player: "So many of you play co-op: thank you! A gift for you: 3 Egg Vouchers and a
  Golden Egg Voucher." The account notes it with its one-time changes (`appliedMigrators["coop-celebration-2026-12"]`,
  as upstream's 1.12.0.3 migrator that gave vouchers): the note is in the account's file, so a backup brought back gets
  nothing twice, and an account brought from pokerogue.net (D31) gets the gift too. `src/coop/save/celebration-gift.ts`.
- The browser tests and shots read on through a message before the title menu (`waitForTitle`), as a fresh profile
  now has one.

## D55. Hardcore mode

Sam (2026-12-06): a mode whose toggles make the run harder; more toggles, more rewards; every 2 toggles a buff; the
host picks and the others watch. Settled with him: rewards at milestones the host cashes out or continues past (each
milestone doubles them; a wipe before cashing out loses them), random buffs, no retry, straight into Host a game,
"Classic length", and the others see the host's picks live once everyone has joined.

- **Hosting:** Host a game offers **Hardcore** after Classic, Endless and Challenge (2 or 3 players; not Find a partner).
  The room is made and the code shown as for any run; nothing is picked yet.
- **The Hardcore screen:** once every player has joined, it opens for all of them. Only the host moves the cursor and
  flips toggles; the others see each flip, the host's cursor, the tab, the count and the buffs it earns as they change
  ("{host} picks: N toggles, M buffs"). The host's **Start** needs at least 2 toggles on: the rules are locked, the buffs drawn
  and shown to everyone, and everyone goes on to the starter select. A player who drops while the host picks keeps their
  seat (D20) and sees the current picks when back.
- **Toggles**, 1 point each whatever their setting: the game's own challenges (only one type, with the type picked; only
  one generation; permadeath; limited catches; limited support; inverse types; flipped stats; random movesets; random
  abilities; fresh starters; no passives; upstream's two starter-cost challenges are switched off there, so not here
  either), and three of co-op's own:
  **Enemies hit harder** (our Pokémon take 25% more damage), **Stronger enemies** (enemies 5 levels higher; a boss has one
  more shield), **Leaner rewards** (one reward choice fewer; half the money).
- **Buffs:** one per 2 toggles, drawn at random without repeats when the host starts, the same for every player; each is
  one of the game's items, given to the team before the first wave: Shiny Charm, Ability Charm, Amulet Coin, Exp. Charm,
  Healing Charm, Catching Charm, Golden Poké Ball (one reward choice more), Lock Capsule.
- **Milestones:** after the waves 50, 100 and 150 are won, the host chooses **Cash out** or **Continue** (the others see
  "{host} is deciding…"). Cashing out gives every player, on their own account, (toggles ÷ 2, rounded down) Egg Vouchers
  times 1, 2 or 4 there, and ends the run. Winning wave 200 gives 8 times, besides the win's own rewards. A wipe gives
  nothing: a Hardcore run has no retry (D4a).
- **Length:** Classic's 200 waves.
- **Title screen:** the yellow line beside the logo (where PokéRogue shows its event lines) says "New: Hardcore Mode!"
  until the end of 2026, in place of the random line; the patch notes say it too.

Implementation:

- A Hardcore run is a co-op challenge run (`GameModes.CHALLENGE`) whose game mode also holds co-op's three toggles as
  challenges (`Challenges.HARDER_HITS`, `STRONGER_ENEMIES`, `LEANER_REWARDS`, `createCoopGameMode(..., hardcore)`), so
  the challenge screen, the save, the resume and the state hash carry them like the game's own. Their effects are hooks
  gated by `hardcoreOn` (`src/coop/rules/hardcore.ts`), never true outside co-op: `Pokemon.damageAndUpdate`, the
  `Battle` constructor's enemy levels, `getEncounterBossSegments`, `SelectModifierPhase.getModifierCount` (before the debug
  menu's count) and `MoneyRewardPhase` (not `getWaveMoneyAmount`: the shop's prices read it).
- The screen is the game's challenge screen on every client; the host's every redraw goes out as a `hardcore` lobby
  message (challenges, tab, cursor, scroll, start), which a watcher's screen shows as it is; a returning player gets the
  last one again. Start sends the final one with the buffs; the guests' screen ends on it (`src/coop/link/hardcore-pick.ts`).
- The host draws the buffs with `Math.random`, as it draws the run seed (D3); they go to the others in the Start message
  and in START (a run played again draws them at START), and every client gives them before the first wave.
- A Hardcore run's kind is the session's `runMode`, never worked out from the game mode (a challenge run's): the wave
  save and Play again take it from there (2026-12-12; before, both said "challenge": a continued Hardcore run lost its
  cash-outs and no-retry, and Play again also dropped co-op's own toggles and drew no buffs). A save from before that
  says "challenge" with co-op's own toggles is read back as Hardcore (`readCoopSlot`).
- The milestone is `CoopCashOutPhase`, after the wave's victory and before anything else of its end: a `CASH_OUT`
  decision of the host (key `(wave, 0, CASH_OUT)`; take-over asks, D17). A cash out ends the run as a game over that is not
  a wipe (`GameOverPhase(false, wave)`), with each client giving its own player the vouchers. `COOP_PROTOCOL_VERSION`
  14; the relay does not read payloads, so it needs no deploy.
- **Audit 2026-12-13:**
  - The vouchers of a run's end (a cash out, the last wave, a challenge win's Premium and Voucher Plus) go on the account
    before its save at the end, and the lines that say so only show them: the run's file is gone by then, so a tab closed
    on such a line lost them.
  - The Hardcore screen ends when the room does (the partner left, the room closed): every player goes back to the title,
    told why. Before, a watcher sat on a dead screen, as the starter select's own notice was not up yet.
  - The host's last screen goes again to a partner who comes back in a game of two (the link's change notice, as the
    starter select's), the Start with its buffs too, until the starter lobby closes. Before, it went only in a game of
    three, and a Start sent while the partner was away was lost.

## D56. The bug board

Sam, 2026-12-10: "when you press the report button, I want them to take to another different page", where players say
whether their logs go with the report, write what happened, and reply to each other's reports; Sam reads the logs; safe for
players, small enough for the server, in the game's look.

- **Where:** the site's page `bugs/` (`bugs/index.html`, `src/coop/bugs/bugs-page.ts`), in the game's font, window frames,
  colours and cursor. "Report a problem" (the button and the co-op menu's entry) opens it in a new tab, the game left as it
  was, after writing a snapshot of the game into the co-op log and saving the log to the browser's storage at once. Only a
  site built with a public relay (`VITE_COOP_RELAY_URL`) has the board; elsewhere (the Windows pack, Docker) the button
  saves and sends the log file as before (D26).
- **The report:** a name (empty: Anonymous; the co-op name is filled in), a title, what happened, and a box "Attach my game
  log" (ticked when there is one). The log is the one the game keeps in this browser (at most 600 000 characters); the page
  says who can read it and what is in it.
- **Public:** the reports, newest first, 30 at a time, and the replies under each. Logs never are.
- **The developer:** nothing of theirs is on the web (Sam, 2026-12-10: "I don't want any developer tabs because that's
  easily accessible by cyber attackers"). The board lives in a D1 database that only the owner's Cloudflare login reads in
  full; the Worker's side of it can only list, show and post. Logs, delete, ban and the DEV-badge replies are done on the
  owner's PC through that login (the kit's `tools/bug_board.py`, or `wrangler d1 execute pokerogue-coop-bugs --remote`).
  Their posts show a DEV badge in the game's teal frame; a name that looks like theirs ("Sam", "Admin", "spider12223", ...)
  is refused to everyone else, and so is a name with letters other than A to Z (accents aside) or digits other than 0 to
  9, which can spell one ("Ѕаm" in Cyrillic; audit 2026-12-13).
- **Safety:**
  - Everything is put on the page as text, never markup, and the page's content policy runs only its own script.
  - Names, titles and texts are cleaned: no invisible, control or reversing characters, at most two accent marks on a
    letter, lengths capped (20, 80, 2000, a reply 1000). They go through the chat's filter (D38): swear words are starred,
    links, emails and phone numbers are replaced.
  - Posting is only from the site's pages (the relay's `ALLOWED_ORIGINS`).
  - Rate limits: an address may send one report every 6 hours (Sam, 2026-12-10: against spammers; the form says so, and a
    reply under one's own report is the way to add to it), and 12 replies per 10 minutes and 60 a day. The board takes at
    most 60 posts per 10 minutes from everyone together. Only what is posted counts (audit 2026-12-13): a reply to no
    report counts for nobody, and a report the busy board refused leaves the writer's 6 hours untouched. The check and
    the count are one statement, so posts sent at the same moment cannot all get in.
  - **Ban:** the owner bans whoever wrote a report or a reply: everything they posted goes, and their address posts
    nothing more.
- **Fixed mark** (Sam, 2026-12-14: "check off each one"): the owner marks a report fixed with the private tool
  (`tools/bug_board.py fix ID`, `unfix ID`); the board shows "✓ Fixed" beside its title, in the list and on the report.
  The mark is a column of the database (`reports.fixed`, migration `0002_fixed.sql`); nothing on the web sets it.
  - An address is kept only as a salted hash: for the limits (forgotten after a day), with each post, and in the bans.
    None of it is ever shown.
  - Logs are kept 60 days, and only the newest 500.
- **Server:** the D1 database `pokerogue-coop-bugs` (schema `coop-worker/migrations/0001_bug_board.sql`) behind the
  Worker's `/coop/bugs` (`coop-worker/src/bug-board.ts`). It first shipped as a Durable Object with a key-protected
  developer side (`Bugs`, migration `v4`); that went the same day (`v5` deletes it, its one report copied over).

## D57. Always Double Battles (single player)

A player asked (2026-12-14) for "just a doubles mode" in single player, "for trainer battles, rival battles and wild
Pokémon just like coop". Sam: "The single player for everything, make it in the experimental tabs."

- **The setting:** Settings > Experimental > **Always Double Battles** (`settings.experimental.alwaysDoubles`), off at
  first (D53). It is read when a battle is made, so it takes effect from the next battle, in every mode (Classic,
  Endless, Challenge, Daily).
- **What it does:** the forced doubles of co-op (D6), through the same places, for a single-player run:
  - every wild and trainer battle is a double, the fixed ones too (the rival, gym leaders, the Elite Four, the evil
    teams' bosses);
  - a trainer uses its `DOUBLE` variant where its config has a usable one; one without fights as it is, its first two
    Pokémon out at once (a trainer with a single Pokémon: two of ours against one);
  - the boss waves (the classic finale, endless's every 50th wave, the daily's last wave) are two of ours against the
    one boss; a wild boss on another wave ending in 0 comes as two bosses, as in co-op;
  - a trainer with no reserve left for a second replacement leaves the slot empty (the guards of D6).
- **Not changed:** a Mystery Encounter keeps its own shape (co-op's doubled encounters, D29, rest on co-op's own code). A
  saved battle loads as the setting says now.
- **Co-op:** the setting changes nothing there (every battle is a double already), and a co-op client never reads it
  (`soloDoublesOn()` is false in a co-op session), so a partner's setting can never make the two games differ.
- **Code:** `src/coop/rules/solo-doubles.ts`; the branches beside co-op's in `BattleScene.checkIsDouble`,
  `handleFixedBattle`, `generateNewBattleTrainer`, `Battle` (one boss), `getRandomTrainerFunc` (grunts),
  `Trainer.getNextSummonIndex` and `SwitchSummonPhase`. Tests: `test/tests/coop/solo-doubles.test.ts`.

## D58. Rewards for bug reports

Sam (2026-12-16): the reason to want sign-in was to reward a player whose bug report he fixes. Without accounts: a
claim ticket in the reporting browser. Normal fixes give the purple ticket, big ones the golden ticket and a shiny egg.

- **The ticket:** the bug page (D56) keeps a secret in the browser (`localStorage`, 32 random bytes, made at the
  first report) and sends it with each report. The board stores only its SHA-256 (`reports.ticket`, private like the
  log; never on the public page). Reports sent before this (1-11) have none and can't be rewarded this way.
- **Rewarding:** only Sam's private tool (D56): `bug_board.py reward ID` (normal) or `reward ID big`, which also marks
  the report fixed; `unreward ID` takes it back before it is claimed. Stored as `reports.reward` (`small` | `big`).
- **Claiming:** at the title (where the celebration gift is given, D54), a game on the website whose browser has a
  ticket asks the relay `POST /coop/bugs/rewards` with it (in the body, never the URL); the answer lists that ticket's
  rewarded reports. A browser that never sent a report asks nothing. The game gives each report's reward once and
  records it in the account (`appliedMigrators`, as D54), then says so: "Thanks for bug report #11! It's fixed: here is
  an Egg Voucher Premium." The board keeps no claimed flag: the save says what was given.
- **The rewards:** normal: 1 Egg Voucher Premium (the purple Mystic Ticket). Big: 1 Egg Voucher Gold and one egg that
  always hatches shiny (`Egg({ isShiny: true, sourceType: EVENT })`). A big reward waits, whole, while the egg list is
  full (99), and the title says to make room.
- **Said on the board (Sam):** a gold line on the list and on the report form: "Reports that lead to a fix can earn a
  reward in the game: an Egg Voucher Premium, or for a big bug an Egg Voucher Gold and a shiny egg. It comes to the game
  in this browser." The title waits at most 3 s for the board's answer; with none, the rewards wait for the next title.
- **Limits, accepted:** only the browser that sent the report gets the reward (cleared site data or another device
  loses it). The Windows pack has no bug page (no relay address), so it has no tickets. Saves live in the browser, so a
  player could edit their own vouchers anyway: the ticket only keeps honest rewards fair (no one can claim another's).
- **Code:** migration `0003_rewards.sql` (`ticket`, `reward`, an index on `ticket`), `coop-worker/src/bug-board.ts`
  (store the hash, the rewards endpoint, rate-limited like reading), `src/coop/bugs/bugs-page.ts` (the ticket),
  a `src/coop/save/` module given at the title, `tools/bug_board.py` (`reward`, `unreward`). Deploy order: migration,
  Worker, then the site.

## See also

- [HOW-TO-PLAY.md](HOW-TO-PLAY.md): co-op for players.
- [HOSTING.md](HOSTING.md): running your own server.
- [ARCHITECTURE.md](ARCHITECTURE.md): how the code implements these rules.
- [The project README](../../README.md).
