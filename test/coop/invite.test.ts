/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { inviteLinkFor, type PageAddress, readInvite } from "#coop/link/invite";
import { describe, expect, it } from "vitest";

/** Invite links (D51): the host's link to the room, and what a friend's page reads of it */
describe("Co-op: invite links (D51)", () => {
  const page = (href: string): PageAddress => {
    const url = new URL(href);
    return { protocol: url.protocol, hostname: url.hostname, origin: url.origin, pathname: url.pathname };
  };

  it("is the page's address with the room code, without the rest of its query", () => {
    expect(inviteLinkFor("ABC234", page("https://spider12223.github.io/pokerogue-coop/?x=1#top"))).toBe(
      "https://spider12223.github.io/pokerogue-coop/?coop=ABC234",
    );
    // a game on a home network is reached by its address
    expect(inviteLinkFor("ABC234", page("http://192.168.1.20:8000/"))).toBe("http://192.168.1.20:8000/?coop=ABC234");
  });

  it("is not offered where only this computer opens the page (the Windows pack, a dev server), nor off the web", () => {
    for (const href of [
      "http://localhost:8000/",
      "http://127.0.0.1:8080/",
      "http://[::1]:8000/",
      "file:///C:/game/index.html",
    ]) {
      expect(inviteLinkFor("ABC234", page(href)), href).toBeNull();
    }
  });

  it("reads the code an address invites to, in capitals, and gives the address without it", () => {
    expect(readInvite("https://spider12223.github.io/pokerogue-coop/?coop=abc234&x=1")).toEqual({
      code: "ABC234",
      cleaned: "https://spider12223.github.io/pokerogue-coop/?x=1",
    });
    expect(readInvite("https://spider12223.github.io/pokerogue-coop/?coop=%20ABC234%20")).toEqual({
      code: "ABC234",
      cleaned: "https://spider12223.github.io/pokerogue-coop/",
    });
  });

  it("takes no code that cannot be a room's, but still takes it off the address; an address without one is left alone", () => {
    for (const raw of ["<b>hi</b>", "AB", "ABCDEFGHJKLMN", "ABC-23"]) {
      expect(readInvite(`https://example.org/?coop=${encodeURIComponent(raw)}`), raw).toEqual({
        code: null,
        cleaned: "https://example.org/",
      });
    }
    expect(readInvite("https://example.org/?x=1")).toEqual({ code: null, cleaned: "https://example.org/?x=1" });
  });
});
