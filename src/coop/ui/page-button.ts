/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * A button of the page beside the game (the chat's toggle, "Report a problem"): it never keeps the focus. The game's keys go
 * to the page, so the next Space or Enter would press a focused button too, and a click is not the only way to focus one:
 * Tab, a right click and a press let go beside it do as well.
 */
export function onPageButton(button: HTMLElement, action: () => void): void {
  button.addEventListener("focus", () => button.blur());
  button.addEventListener("click", action);
}
