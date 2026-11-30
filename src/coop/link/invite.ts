/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * Invite links (D51): the host's waiting screen copies the page's address with the room code in it (`?coop=ABC234`); a
 * friend who opens it lands on the Join form with the code filled in, and presses Join. The code is read from the address
 * once, as the game starts, and taken off it, so a reload does not ask again.
 * @module
 */

/** The query parameter of an invite link */
export const INVITE_PARAM = "coop";
/** A room code as the relays draw them (`coop-server/src/relay-protocol.ts`), with room to spare for a self-hosted relay */
const INVITE_CODE = /^[A-Z0-9]{4,12}$/;
/** Addresses only this computer opens (the Windows pack's own page, a dev server): an invite from one would reach nobody */
export const LOOPBACK: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** The parts of a page's address an invite needs (the page's `location` by default) */
export interface PageAddress {
  protocol: string;
  hostname: string;
  origin: string;
  pathname: string;
}

/** The invite read from the address at start, until the title screen takes it */
let pending: string | null = null;

/** @returns The invite link of a room, or `null` where a friend could not open it (a page of this computer, not a web page) */
export function inviteLinkFor(code: string, page: PageAddress = globalThis.location): string | null {
  if ((page.protocol !== "https:" && page.protocol !== "http:") || LOOPBACK.has(page.hostname)) {
    return null;
  }
  const url = new URL(page.pathname, page.origin);
  url.searchParams.set(INVITE_PARAM, code);
  return url.href;
}

/**
 * @returns The room code an address invites to (`null`: none, or not a room code) and the address without it
 */
export function readInvite(href: string): { code: string | null; cleaned: string } {
  const url = new URL(href);
  const raw = url.searchParams.get(INVITE_PARAM);
  if (raw === null) {
    return { code: null, cleaned: href };
  }
  url.searchParams.delete(INVITE_PARAM);
  const code = raw.trim().toUpperCase();
  return { code: INVITE_CODE.test(code) ? code : null, cleaned: url.href };
}

/** As the game starts: keep the address's invite for the title screen, and take it off the address */
export function takeInviteFromAddress(): void {
  if (typeof window === "undefined") {
    return;
  }
  const { code, cleaned } = readInvite(window.location.href);
  if (cleaned !== window.location.href) {
    window.history.replaceState(window.history.state, "", cleaned);
  }
  pending = code;
}

/** @returns The invite to open, once (the title screen opens its Join form), then `null` */
export function takeInvite(): string | null {
  const code = pending;
  pending = null;
  return code;
}
