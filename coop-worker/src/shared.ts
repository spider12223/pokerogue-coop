/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
  CLOSE_CODE_REJECTED,
  CODE_ALPHABET,
  CODE_LENGTH,
  type RelayControlMessage,
  type RelayErrorReason,
} from "../../coop-server/src/relay-protocol.ts";
import type { Matchmaker } from "./matchmaker.ts";
import type { Online } from "./online.ts";
import type { Room } from "./room.ts";

/** What the Worker and its rooms are given (`wrangler.toml`) */
export interface Env {
  ROOM: DurableObjectNamespace<Room>;
  /** The matchmaking queue (D37): one object, `idFromName("queue")` */
  MATCH: DurableObjectNamespace<Matchmaker>;
  /** The players-online count (D46): one object, `idFromName("count")` */
  ONLINE: DurableObjectNamespace<Online>;
  /** The bug board (D56): its own D1 database, which only the owner's Cloudflare login reads in full */
  BUGS_DB: D1Database;
  /** The room counter (D43); none: nothing is counted */
  STATS?: AnalyticsEngineDataset;
  /** Comma list of the origins whose pages may open the relay (`*`: all). Empty: only pages of the relay's own address */
  ALLOWED_ORIGINS?: string;
  /** How long a seat is kept once both players are gone */
  HOLD_MS?: string;
  /** A room without a game frame for this long is closed */
  IDLE_ROOM_MS?: string;
  CONNECTIONS_PER_MINUTE?: string;
  ROOMS_PER_MINUTE?: string;
  MESSAGES_PER_SECOND?: string;
  MESSAGE_BURST?: string;
  MAX_DROPS_PER_SOCKET?: string;
}

/** The same defaults as `coop-server` (`DEFAULT_LIMITS`, `DEFAULT_HOLD_MS`) */
export const DEFAULTS = {
  holdMs: 60_000,
  idleRoomMs: 30 * 60_000,
  connectionsPerMinute: 60,
  roomsPerMinute: 10,
  messagesPerSecond: 120,
  messageBurst: 400,
  maxDropsPerSocket: 200,
};

/** A number from the environment, or `fallback` when it is missing or not a number */
export function envNumber(value: string | undefined, fallback: number): number {
  const parsed = value === undefined || value.trim() === "" ? Number.NaN : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** The header the Worker uses to tell a room what to do */
export const ACTION_HEADER = "x-coop-action";
/** The header the Worker uses to tell the matchmaking queue the player's address (an IPv6 one as its /64) */
export const ADDRESS_HEADER = "x-coop-address";
/** The header the Worker uses to tell a room its code */
export const CODE_HEADER = "x-coop-code";

/** A random room code. 256 is a multiple of the 32 letters, so every letter is as likely */
export function newRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return [...bytes].map(byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}

/**
 * Compare two tokens in a time that does not depend on where they differ. Workers' own compare, so not shared with the Node
 * relay (which has `node:crypto`'s)
 */
export function tokensMatch(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);
  return bufA.byteLength === bufB.byteLength && crypto.subtle.timingSafeEqual(bufA, bufB);
}

export function sendControl(socket: WebSocket | undefined, message: RelayControlMessage): void {
  if (socket?.readyState === WebSocket.READY_STATE_OPEN) {
    socket.send(JSON.stringify(message));
  }
}

/** Hand the client its end of a WebSocket */
export function upgradeResponse(client: WebSocket): Response {
  return new Response(null, { status: 101, webSocket: client });
}

/** Refuse a request the way `coop-server` does: a WebSocket that says why, then closes (4002) */
export function rejectSocket(reason: RelayErrorReason): Response {
  const pair = new WebSocketPair();
  const [client, server] = [pair[0], pair[1]];
  server.accept();
  sendControl(server, { t: "relay:error", reason });
  server.close(CLOSE_CODE_REJECTED, reason);
  return upgradeResponse(client);
}
