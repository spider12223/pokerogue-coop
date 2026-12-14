/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Envelope, MessageKind, Seat } from "#coop/protocol";
import type { MessageTransport, Unsubscribe } from "#coop/transport/transport";

/**
 * Epochs (DECISIONS D18). The host increments the epoch each time both clients reload the run (a resync, a rejoin, a
 * resume). Everything a client sends carries the epoch it is in, and a message of an older epoch is dropped: it was made
 * for a world that no longer exists (a proposal for a window that was closed by the reload, a checkpoint of the old
 * simulation).
 *
 * No game imports.
 *
 * @module
 */

/**
 * Whatever was waiting for a decision when the run was reloaded gets this. It is not a failure: the game ignores it, and the
 * phase that awaited the decision is gone with the rest of the old world.
 */
export class EpochChangedError extends Error {
  constructor(message = "the run was reloaded") {
    super(message);
    this.name = "EpochChangedError";
  }
}

/** The kinds a message of another epoch than the receiver's must never reach the simulation with */
const GUARDED_KINDS: ReadonlySet<MessageKind> = new Set<MessageKind>([
  "PROPOSE",
  "SEQUENCED",
  "REJECT",
  "CHECKPOINT",
  "COSMETIC",
  "RESYNC_REQUEST",
  "REPORT",
]);

/** What an {@linkcode EpochTransport} did with the messages it was given */
export interface EpochStats {
  /** Messages of an older epoch than the transport's, dropped */
  droppedOlder: number;
  /** Messages of a newer epoch that waited for the transport to get there */
  heldNewer: number;
  /** Of those, the ones that were handed on once it did (the rest were passed by a later epoch) */
  releasedNewer: number;
  /** Messages of a newer epoch dropped because too many were waiting already (only a partner that sends junk gets there) */
  droppedNewer?: number;
}

/**
 * How many messages of a newer epoch may wait. A reload's own messages are a handful; a partner that stamps junk with a
 * future epoch must not grow the tab's memory without end
 */
export const MAX_HELD_NEWER = 2048;
/** And how many characters they may have together: 2,048 frames of a megabyte each would take gigabytes */
export const MAX_HELD_NEWER_CHARS = 8 * 1_048_576;

/**
 * The part of the reliable channel an epoch transport needs: what the sequencer talks to, and the volatile frames (a
 * transport without them sends those as ordinary messages)
 */
export interface EpochInner extends MessageTransport {
  sendVolatile?(message: Envelope): void;
  /** Send to one guest only (the host's fan-out in a game of three, D40) */
  sendTo?(seat: Seat, message: Envelope): void;
}

/**
 * Stamps the epoch on every envelope it sends and keeps the ones that arrive from the wrong epoch out of the simulation (D18):
 * - older than the local epoch: dropped;
 * - newer than the local epoch: held until the local epoch gets there, which happens when the client applies the `RESYNC`
 *   that brings it (the host may already be in its new world and send decisions of it while the guest is still finishing the
 *   old one); a cosmetic message of a newer epoch is dropped, it does not matter;
 * - the `RESYNC` of a newer epoch always comes through: it is how the epoch arrives;
 * - the handshake, the lobby and `START` are epoch 0 and are never guarded.
 */
export class EpochTransport implements EpochInner {
  readonly stats: EpochStats = { droppedOlder: 0, heldNewer: 0, releasedNewer: 0 };
  private current = 0;
  private readonly listeners = new Set<(message: Envelope) => void>();
  private innerStop: Unsubscribe | null = null;
  private held: Envelope[] = [];
  /** The length of the held messages as JSON, together ({@linkcode MAX_HELD_NEWER_CHARS}) */
  private heldChars = 0;

  /** Whether it takes messages from the channel below yet (see `deferStart`) */
  private started: boolean;

  /**
   * @param options.deferStart - Take nothing from the channel below until {@linkcode start}: what waited there then reaches
   * every listener added by then, not only the first
   */
  constructor(
    private readonly inner: EpochInner,
    options: { deferStart?: boolean } = {},
  ) {
    this.started = options.deferStart !== true;
  }

  /** Begin taking messages from the channel below, for a transport made with `deferStart` */
  start(): void {
    this.started = true;
    if (this.listeners.size > 0) {
      this.innerStop ??= this.inner.onMessage(message => this.receive(message));
    }
  }

  /** The epoch this end is in */
  get epoch(): number {
    return this.current;
  }

  /**
   * Move to a later epoch; what was held for it is handed on, in the order it arrived. An epoch never goes back.
   * @throws If `epoch` is not an integer of at least the current one
   */
  setEpoch(epoch: number): void {
    if (!Number.isInteger(epoch) || epoch < this.current) {
      throw new RangeError(`epoch ${epoch} is not after ${this.current}`);
    }
    this.current = epoch;
    const waiting = this.held;
    this.held = [];
    this.heldChars = 0;
    for (const message of waiting) {
      const messageEpoch = message.epoch ?? 0;
      if (messageEpoch === this.current) {
        this.stats.releasedNewer++;
        this.dispatch(message);
      } else if (messageEpoch > this.current) {
        this.held.push(message);
        this.heldChars += JSON.stringify(message).length;
      } else {
        this.stats.droppedOlder++;
      }
    }
  }

  /** How many messages of a newer epoch are waiting */
  get heldCount(): number {
    return this.held.length;
  }

  send(message: Envelope): void {
    this.inner.send({ ...message, epoch: this.current });
  }

  sendVolatile(message: Envelope): void {
    const stamped = { ...message, epoch: this.current };
    if (this.inner.sendVolatile === undefined) {
      this.inner.send(stamped);
    } else {
      this.inner.sendVolatile(stamped);
    }
  }

  /** Send to one guest only, where the transport below can (D40); else to whoever the transport below reaches */
  sendTo(seat: Seat, message: Envelope): void {
    const stamped = { ...message, epoch: this.current };
    if (this.inner.sendTo === undefined) {
      this.inner.send(stamped);
    } else {
      this.inner.sendTo(seat, stamped);
    }
  }

  /** Send a message that brings a newer epoch (the host's `RESYNC`): it carries that epoch, not the current one */
  sendAt(epoch: number, message: Envelope): void {
    this.inner.send({ ...message, epoch });
  }

  onMessage(listener: (message: Envelope) => void): Unsubscribe {
    this.listeners.add(listener);
    // One subscription to the channel below, shared: a message held back is handed to every listener at once
    if (this.started) {
      this.innerStop ??= this.inner.onMessage(message => this.receive(message));
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private receive(message: Envelope): void {
    const epoch = message.epoch ?? 0;
    if (message.kind === "RESYNC") {
      // The reload that starts the next epoch; one that is not newer than the local epoch is a leftover
      if (epoch <= this.current) {
        this.stats.droppedOlder++;
      } else {
        this.dispatch(message);
      }
      return;
    }
    if (!GUARDED_KINDS.has(message.kind) || epoch === this.current) {
      this.dispatch(message);
    } else if (epoch < this.current) {
      this.stats.droppedOlder++;
    } else if (message.kind !== "COSMETIC") {
      // (measured only when held: messages of a newer epoch come only around a reload)
      const chars = JSON.stringify(message).length;
      if (this.held.length >= MAX_HELD_NEWER || this.heldChars + chars > MAX_HELD_NEWER_CHARS) {
        this.stats.droppedNewer = (this.stats.droppedNewer ?? 0) + 1;
        return;
      }
      this.stats.heldNewer++;
      this.held.push(message);
      this.heldChars += chars;
    }
  }

  private dispatch(message: Envelope): void {
    for (const listener of [...this.listeners]) {
      listener(message);
    }
  }
}
