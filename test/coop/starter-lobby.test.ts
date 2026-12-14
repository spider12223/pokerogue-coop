/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { LinkEnd } from "#coop/link/link";
import { StarterLobby } from "#coop/link/starter-lobby";
import type { CoopStarter, LobbyMessage, StartPayload } from "#coop/protocol";
import type { AccountSnapshot } from "#coop/sync/account-snapshot";
import { describe, expect, it } from "vitest";

/** The starter select's lobby over a link that drops and comes back (D20) */

const SNAPSHOT: AccountSnapshot = {
  trainerId: 1,
  secretId: 2,
  unlocked: { eviolite: false, miniBlackHole: false },
  caught: {},
  eggMoves: {},
};

const STARTER: CoopStarter = {
  speciesId: 1,
  shiny: false,
  variant: 0,
  formIndex: 0,
  abilityIndex: 0,
  passive: false,
  nature: 0,
  pokerus: false,
  ivs: [31, 31, 31, 31, 31, 31],
};

/** The lobby's side of a link, driven by the test */
function fakeLink() {
  const sent: LobbyMessage[] = [];
  const starts: StartPayload[] = [];
  let lobby: ((message: LobbyMessage) => void) | null = null;
  let end: ((end: LinkEnd) => void) | null = null;
  let change: (() => void) | null = null;
  const link = {
    partnerPresent: true,
    sendLobby: (message: LobbyMessage) => void sent.push(message),
    onLobby: (listener: (message: LobbyMessage) => void) => {
      lobby = listener;
      return () => undefined;
    },
    sendStart: (start: StartPayload) => void starts.push(start),
    onStart: () => () => undefined,
    onEnd: (listener: (end: LinkEnd) => void) => {
      end = listener;
      return () => undefined;
    },
    onChange: (listener: () => void) => {
      change = listener;
      return () => undefined;
    },
  };
  return {
    link,
    sent,
    starts,
    receive: (message: LobbyMessage) => lobby?.(message),
    drop: (reason: LinkEnd) => {
      link.partnerPresent = false;
      end?.(reason);
    },
    back: () => {
      link.partnerPresent = true;
      change?.();
    },
  };
}

function lobbyOn(seat: "host" | "guest", fake: ReturnType<typeof fakeLink>): StarterLobby {
  return new StarterLobby({
    seat,
    link: fake.link as never,
    sharedLimit: 15,
    makeRunSeed: () => "seed",
    localEvents: () => [],
  });
}

describe("Co-op: a reset of the shared points (D32)", () => {
  it("is ignored by a guest that confirmed again since: it answers an older ready", () => {
    const fake = fakeLink();
    const lobby = lobbyOn("guest", fake);
    lobby.setReady([STARTER], 9, SNAPSHOT);
    // the guest takes it back and confirms a cheaper party before the host's answer to the first comes
    lobby.cancelReady();
    lobby.setReady([STARTER], 3, SNAPSHOT);
    fake.receive({ t: "reset", gen: 1 });
    expect(lobby.localReady).toBe(true);
    expect(lobby.wasReset).toBe(false);
    // the answer to this ready does count
    fake.receive({ t: "reset", gen: 2 });
    expect(lobby.localReady).toBe(false);
    expect(lobby.wasReset).toBe(true);
  });
});

describe("Co-op: a partner's party the game would not allow", () => {
  /** A floor of 5 per starter; species 9999 does not exist */
  const floorLobby = (fake: ReturnType<typeof fakeLink>): StarterLobby =>
    new StarterLobby({
      seat: "host",
      link: fake.link as never,
      sharedLimit: 15,
      makeRunSeed: () => "seed",
      localEvents: () => [],
      starterFloor: starters => (starters.some(s => s.speciesId === 9999) ? null : starters.length * 5),
    });

  it("host: refuses a ready that claims less than the party can cost, and starts nothing", () => {
    const fake = fakeLink();
    const lobby = floorLobby(fake);
    fake.receive({ t: "ready", starters: [STARTER, STARTER], cost: 0, snapshot: SNAPSHOT, events: [], gen: 4 });
    expect(fake.sent).toContainEqual({ t: "reset", gen: 4 });
    expect(lobby.partner.ready).toBe(false);
    lobby.setReady([STARTER], 5, SNAPSHOT);
    expect(fake.starts).toHaveLength(0);
  });

  it("host: refuses a Pokémon that does not exist, and does not show its picks", () => {
    const fake = fakeLink();
    const lobby = floorLobby(fake);
    const missing = { ...STARTER, speciesId: 9999 };
    fake.receive({ t: "picks", picks: [missing], cost: 1 });
    expect(lobby.partner.picks).toEqual([]);
    fake.receive({ t: "ready", starters: [missing], cost: 9, snapshot: SNAPSHOT, events: [], gen: 1 });
    expect(fake.sent).toContainEqual({ t: "reset", gen: 1 });
  });

  it("host: takes a ready at or above the floor", () => {
    const fake = fakeLink();
    const lobby = floorLobby(fake);
    fake.receive({ t: "ready", starters: [STARTER], cost: 5, snapshot: SNAPSHOT, events: [], gen: 1 });
    lobby.setReady([STARTER], 5, SNAPSHOT);
    expect(fake.starts).toHaveLength(1);
  });
});

describe("Co-op: the starter select when a connection drops (D20)", () => {
  it("a drop that keeps the seat is not the end: the partner is away, and the lobby goes on when they are back", () => {
    const fake = fakeLink();
    const lobby = lobbyOn("guest", fake);
    fake.drop("peerLeft");
    expect(lobby.closed).toBe(false);
    expect(lobby.away).toBe(true);
    fake.back();
    expect(lobby.away).toBe(false);
    expect(lobby.setReady([STARTER], 3, SNAPSHOT)).toBe(true);
  });

  it("leaving, or the room closing, is the end", () => {
    for (const reason of ["peerGone", "closed"] as const) {
      const fake = fakeLink();
      const lobby = lobbyOn("guest", fake);
      fake.drop(reason);
      expect(lobby.closed, reason).toBe(true);
    }
  });

  it("sends the picks and the ready again when the partner is back: what was sent meanwhile may be lost", () => {
    const fake = fakeLink();
    const lobby = lobbyOn("guest", fake);
    lobby.setPicks([STARTER], 3);
    fake.drop("peerLeft");
    fake.back();
    expect(fake.sent.at(-1)).toEqual({ t: "picks", picks: [STARTER], cost: 3 });

    lobby.setReady([STARTER], 3, SNAPSHOT);
    fake.drop("peerLeft");
    fake.back();
    expect(fake.sent.at(-1)).toMatchObject({ t: "ready", starters: [STARTER], cost: 3 });
  });

  it("host: sends the start again when the partner is back, in case that is what was lost", () => {
    const fake = fakeLink();
    const lobby = lobbyOn("host", fake);
    fake.receive({ t: "ready", starters: [STARTER], cost: 3, snapshot: SNAPSHOT, events: [], gen: 1 });
    lobby.setReady([STARTER], 3, SNAPSHOT);
    expect(fake.starts).toHaveLength(1);
    fake.drop("peerLeft");
    fake.back();
    expect(fake.starts).toHaveLength(2);
    expect(fake.starts[1]).toEqual(fake.starts[0]);
  });
});

/**
 * Three lobbies in a room of three (D40): the host's messages reach both guests, a guest's reach the host only, stamped with
 * the guest's seat. Nothing is delivered until `flush`, so the test decides what happens at the same time.
 */
function roomOfThree() {
  type Seat3 = "host" | "guest" | "guest2";
  const queue: { to: Seat3; message: LobbyMessage; from: Seat3 }[] = [];
  const lobbyListeners = new Map<Seat3, (message: LobbyMessage, from: Seat3) => void>();
  const startListeners = new Map<Seat3, (start: StartPayload) => void>();
  const presenceListeners = new Map<Seat3, (seat: Seat3, present: boolean) => void>();
  const starts: StartPayload[] = [];
  const linkOf = (seat: Seat3) => ({
    players: 3,
    partnerPresent: true,
    sendLobby: (message: LobbyMessage) => {
      for (const to of seat === "host" ? (["guest", "guest2"] as const) : (["host"] as const)) {
        queue.push({ to, message, from: seat });
      }
    },
    onLobby: (listener: (message: LobbyMessage, from: Seat3) => void) => {
      lobbyListeners.set(seat, listener);
      return () => undefined;
    },
    sendStart: (start: StartPayload) => {
      starts.push(start);
      startListeners.get("guest")?.(start);
      startListeners.get("guest2")?.(start);
    },
    onStart: (listener: (start: StartPayload) => void) => {
      startListeners.set(seat, listener);
      return () => undefined;
    },
    onEnd: () => () => undefined,
    onPresence: (listener: (seat: Seat3, present: boolean) => void) => {
      presenceListeners.set(seat, listener);
      return () => undefined;
    },
  });
  const make = (seat: Seat3) =>
    new StarterLobby({
      seat,
      players: 3,
      link: linkOf(seat) as never,
      sharedLimit: 20,
      makeRunSeed: () => "seed",
      localEvents: () => ["Halloween"],
    });
  const lobbies = { host: make("host"), guest: make("guest"), guest2: make("guest2") };
  const flush = (): void => {
    while (queue.length > 0) {
      const { to, message, from } = queue.shift()!;
      lobbyListeners.get(to)?.(message, from);
    }
  };
  /** A seat's player left: the others' links say so */
  const leave = (gone: Seat3): void => {
    for (const [seat, listener] of presenceListeners) {
      if (seat !== gone) {
        listener(gone, false);
      }
    }
  };
  return { ...lobbies, flush, starts, leave };
}

describe("Co-op: the starter select of three (D40)", () => {
  it("shows each player the others' picks, the guests' through the host, and takes their points", () => {
    const room = roomOfThree();
    room.guest.setPicks([STARTER], 3);
    room.host.setPicks([STARTER, STARTER], 5);
    room.flush();
    expect(room.guest2.partners.get("guest")).toEqual({ picks: [STARTER], cost: 3, ready: false });
    expect(room.guest2.partners.get("host")?.cost).toBe(5);
    expect(room.host.partners.get("guest")?.cost).toBe(3);
    expect(room.guest.partners.get("guest")).toBeUndefined();
    expect(room.guest2.valueLimit).toBe(12);
  });

  it("starts the run once all three are ready, with every seat's starters and account", () => {
    const room = roomOfThree();
    room.host.setReady([STARTER], 5, SNAPSHOT);
    room.guest.setReady([STARTER, STARTER], 5, SNAPSHOT);
    room.flush();
    expect(room.starts).toEqual([]);
    room.guest2.setReady([STARTER], 5, SNAPSHOT);
    room.flush();
    expect(room.starts).toHaveLength(1);
    const [start] = room.starts;
    expect(Object.keys(start.starters)).toEqual(["host", "guest", "guest2"]);
    expect(Object.keys(start.snapshots)).toEqual(["host", "guest", "guest2"]);
    expect(start.timedEvents).toEqual(["Halloween"]);
    expect(room.guest2.startInfo).toEqual(start);
  });

  it("resets the two guests and sends no START when all three together go over the 20 points", () => {
    const room = roomOfThree();
    room.host.setReady([STARTER], 7, SNAPSHOT);
    room.flush();
    // both guests confirm at the same time, each within what it saw left
    expect(room.guest.setReady([STARTER], 7, SNAPSHOT)).toBe(true);
    expect(room.guest2.setReady([STARTER], 7, SNAPSHOT)).toBe(true);
    room.flush();
    expect(room.starts).toEqual([]);
    expect([room.host.localReady, room.guest.localReady, room.guest2.localReady]).toEqual([false, false, false]);
    expect(room.guest2.wasReset).toBe(true);
  });

  it("ends for the other two when a guest leaves", () => {
    const room = roomOfThree();
    room.leave("guest2");
    expect(room.host.closed).toBe(true);
    expect(room.guest.closed).toBe(true);
  });

  it("takes at most two starters per player", () => {
    const room = roomOfThree();
    expect(room.guest.setReady([STARTER, STARTER, STARTER], 3, SNAPSHOT)).toBe(false);
  });
});
