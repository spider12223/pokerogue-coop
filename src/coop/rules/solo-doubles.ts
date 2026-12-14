/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { settings } from "#app/global-settings-manager";
import { isCoop } from "#coop/session";

/**
 * Always Double Battles (DECISIONS D57): with the Experimental setting on, a single-player run fights every battle as a
 * double, the way co-op does (D6): wild, trainer, rival and boss battles. A Mystery Encounter keeps its own shape.
 *
 * Co-op is forced doubles already, so the setting changes nothing there; a co-op client never reads it (its partner's
 * game would not).
 *
 * @module
 */

/** Whether this single-player run fights every battle as a double (D57) */
export function soloDoublesOn(): boolean {
  return !isCoop() && settings.experimental.alwaysDoubles;
}
