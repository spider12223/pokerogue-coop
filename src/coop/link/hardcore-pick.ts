/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createCoopGameMode } from "#app/game-mode";
import { globalScene } from "#app/global-scene";
import { challengesOn } from "#coop/link/challenge-pick";
import type { CoopChallenge, LobbyMessage } from "#coop/protocol";
import { drawHostBuffs, type HardcoreBuff, hardcoreToggles, isHardcoreBuffs } from "#coop/rules/hardcore";
import { requireCoopSession } from "#coop/session";
import { GameModes } from "#enums/game-modes";
import { UiMode } from "#enums/ui-mode";

/**
 * The Hardcore screen (DECISIONS D55): once every player has joined a Hardcore run, the game's challenge screen opens for
 * all of them on a Hardcore game mode (its challenges and co-op's three). The host picks; every change of the host's screen
 * goes to the others as a `hardcore` lobby message, which their screen shows as it is. The host's Start draws the buffs and
 * sends them, which ends the screen on every client.
 * @module
 */

/** The Hardcore screen as the host has it */
export interface HardcoreScreen {
  challenges: CoopChallenge[];
  tab: number;
  cursor: number;
  scroll: number;
  start: boolean;
}

/** What the challenge screen asks of an open Hardcore pick */
export interface HardcorePick {
  /** Only the host picks; the others watch */
  readonly watching: boolean;
  /** The host's screen as last heard, for a watcher's screen that opens after it came */
  readonly latest: HardcoreScreen | null;
  /** The host's screen changed: the others are told */
  report(screen: HardcoreScreen): void;
  /** The host started: the buffs are drawn, the rules locked on every client */
  start(): void;
}

let pick: HardcorePick | null = null;
/** The challenge screen's own: shows the host's screen on a watcher's */
let showScreen: ((screen: HardcoreScreen) => void) | null = null;

/** @returns The Hardcore pick the challenge screen shows, if it shows one */
export function hardcorePick(): HardcorePick | null {
  return pick;
}

/** For the challenge screen: how a watcher's screen shows the host's */
export function onHardcoreScreen(show: (screen: HardcoreScreen) => void): void {
  showScreen = show;
}

/** @returns The screen part of a `hardcore` lobby message */
function screenOf(message: Extract<LobbyMessage, { t: "hardcore" }>): HardcoreScreen {
  const { challenges, tab, cursor, scroll, start } = message;
  return { challenges, tab, cursor, scroll, start };
}

/**
 * Open the Hardcore screen of a new Hardcore run, once every player has joined
 * @param done - Called on every client once the host started: the session has the run's challenges and buffs then
 */
export function openHardcorePick(done: (buffs: readonly HardcoreBuff[]) => void): void {
  const session = requireCoopSession();
  const link = session.link;
  globalScene.gameMode = createCoopGameMode(GameModes.CHALLENGE, [], true);
  const stops: (() => void)[] = [];
  const finish = (challenges: CoopChallenge[], buffs: HardcoreBuff[]): void => {
    for (const stop of stops) {
      stop();
    }
    pick = null;
    session.challenges = challenges.filter(challenge => challenge.value !== 0);
    session.hardcoreBuffs = buffs;
    done(buffs);
  };
  if (session.isHost) {
    let last: Extract<LobbyMessage, { t: "hardcore" }> | null = null;
    const send = (message: Extract<LobbyMessage, { t: "hardcore" }>): void => {
      last = message;
      link?.sendLobby(message);
    };
    // A player who comes back while the host picks sees the host's screen as it is (D20)
    const stopPresence = link?.onPresence((_seat, present) => {
      if (present && last !== null) {
        link.sendLobby(last);
      }
    });
    if (stopPresence !== undefined) {
      stops.push(stopPresence);
    }
    pick = {
      watching: false,
      latest: null,
      report: screen => send({ t: "hardcore", ...screen }),
      start: () => {
        const buffs = drawHostBuffs(hardcoreToggles());
        const challenges = challengesOn();
        send({ ...(last ?? { t: "hardcore", tab: 0, cursor: 0, scroll: 0 }), challenges, start: true, buffs });
        finish(challenges, buffs);
      },
    };
  } else {
    const watch: { watching: true; latest: HardcoreScreen | null; report(): void; start(): void } = {
      watching: true,
      latest: null,
      report: () => {},
      start: () => {},
    };
    pick = watch;
    const stopLobby = link?.onLobby((message, from) => {
      if (message.t !== "hardcore" || from !== "host") {
        return;
      }
      watch.latest = screenOf(message);
      showScreen?.(watch.latest);
      if (message.buffs !== undefined) {
        finish(message.challenges, isHardcoreBuffs(message.buffs) ? message.buffs : []);
      }
    });
    if (stopLobby !== undefined) {
      stops.push(stopLobby);
    }
  }
  globalScene.ui.setMode(UiMode.CHALLENGE_SELECT);
}
