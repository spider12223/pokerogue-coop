/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { coopText } from "#coop/ui/text";

/**
 * Co-op's own news on the title screen (D55): the yellow line beside the logo, the place where PokéRogue puts its event
 * lines, says what is new while it is new, instead of a random line.
 * @module
 */

/** The news, newest first: the line and when it stops being news (UTC) */
const TITLE_NEWS: readonly { key: string; text: string; ends: number }[] = [
  { key: "titleNewsHardcore", text: "New: Hardcore Mode!", ends: Date.UTC(2027, 0, 1) },
];

/** When the title is shown: no run reads it */
function clock(): number {
  return Date.now();
}

/** @returns The newest line still news at this time, or `null` for the usual random line */
export function coopTitleNews(now = clock()): string | null {
  const news = TITLE_NEWS.find(line => now < line.ends);
  return news === undefined ? null : coopText(news.key, news.text);
}
