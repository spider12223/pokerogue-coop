/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Challenges } from "#enums/challenges";

/** The toggles only a Hardcore run has (D55), after the game's own challenges. No game imports: the game mode reads it. */
export const HARDCORE_EXTRAS: readonly Challenges[] = [
  Challenges.HARDER_HITS,
  Challenges.STRONGER_ENEMIES,
  Challenges.LEANER_REWARDS,
];
