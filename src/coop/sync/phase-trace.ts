/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * Phase trace of a co-op session (DECISIONS D13; in a deployed build too): a ring buffer with one entry per phase
 * start, holding the wave, the turn, the phase and hashes of both RNG states at that moment. When two clients' state
 * hashes disagree, diffing their traces names the first phase after which they differ, which is where to look.
 *
 * Entries line up by the reload they belong to (the epoch) and the count of phase starts since it: both clients start
 * each epoch at the same point (the wave start of the reload), while a client that reloaded its page counts from 0.
 *
 * No game imports. Taking entries is `tracePhaseStart` in `src/coop/sync/checkpoints.ts`.
 *
 * @module
 */

import { coopLog } from "#coop/diagnostics/coop-log";

export interface PhaseTraceEntry {
  /** Counts every phase start of this client, from 0, so entries of two clients line up even after the buffer wrapped */
  index: number;
  wave: number;
  turn: number;
  phaseName: string;
  /** Hash of `Phaser.Math.RND.state()` when the phase started */
  rng: string;
  /**
   * Hash of the battle RNG's state (damage, accuracy, crits, the enemy's choices draw from it, not from `rng`); `""`
   * before its first draw of the turn
   */
  brng: string;
  /** What a `MovePhase` does: `user id:move id>targets` (the enemy's choice shows here); `""` for other phases */
  note: string;
  /** The epoch the entry belongs to: `-1` before this client's first run start or reload (nothing to compare it with) */
  epoch: number;
  /** Phase starts since the epoch began, from 0 */
  step: number;
}

export const DEFAULT_TRACE_CAPACITY = 4096;

export class PhaseTrace {
  private readonly buffer: (PhaseTraceEntry | undefined)[];
  private count = 0;
  private epoch = -1;
  private step = 0;

  constructor(public readonly capacity = DEFAULT_TRACE_CAPACITY) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error("A phase trace needs a capacity of at least 1");
    }
    this.buffer = new Array(capacity);
  }

  /** How many phase starts were recorded in total (the buffer keeps the last {@linkcode capacity}) */
  public get total(): number {
    return this.count;
  }

  public record(entry: Omit<PhaseTraceEntry, "index" | "epoch" | "step">): PhaseTraceEntry {
    const recorded: PhaseTraceEntry = { index: this.count, ...entry, epoch: this.epoch, step: this.step++ };
    this.buffer[this.count % this.capacity] = recorded;
    this.count++;
    return recorded;
  }

  /** Both clients reload into `epoch` (D13): the entries from here count from 0 again */
  public beginEpoch(epoch: number): void {
    this.epoch = epoch;
    this.step = 0;
  }

  /** @returns The entries still in the buffer, oldest first */
  public dump(): PhaseTraceEntry[] {
    const first = Math.max(0, this.count - this.capacity);
    const out: PhaseTraceEntry[] = [];
    for (let i = first; i < this.count; i++) {
      out.push(this.buffer[i % this.capacity]!);
    }
    return out;
  }

  /** The run starts (both clients at the same point): epoch 0 */
  public clear(): void {
    this.buffer.fill(undefined);
    this.count = 0;
    this.beginEpoch(0);
  }
}

export interface PhaseTraceDiff {
  /** The `index` of the first phase start on which the traces differ (this client's, or the partner's if this one has none) */
  index: number;
  local: PhaseTraceEntry | null;
  remote: PhaseTraceEntry | null;
  /** The entries before it that both traces agree on (the last few, oldest first), for context */
  context: PhaseTraceEntry[];
  /** `phaseName`, `wave`, `turn`, `rng`, `brng`, `note`, or `length` if one trace stopped earlier */
  fields: string[];
}

const COMPARED = ["phaseName", "wave", "turn", "rng", "brng", "note"] as const;

/**
 * Compare two traces entry by entry within each epoch both hold (by `step`), over the range both still hold.
 * @param contextSize - How many agreeing entries before the difference to include
 * @returns The first difference, or `null` if the traces agree wherever both have an entry
 */
export function diffPhaseTraces(
  local: readonly PhaseTraceEntry[],
  remote: readonly PhaseTraceEntry[],
  contextSize = 3,
): PhaseTraceDiff | null {
  const epochs = (entries: readonly PhaseTraceEntry[]) =>
    new Set(entries.map(entry => entry.epoch).filter(e => e >= 0));
  const theirs = epochs(remote);
  const shared = [...epochs(local)].filter(epoch => theirs.has(epoch)).sort((x, y) => x - y);
  for (const epoch of shared) {
    const of = (entries: readonly PhaseTraceEntry[]) => entries.filter(entry => entry.epoch === epoch);
    const diff = diffEpoch(of(local), of(remote), contextSize);
    if (diff !== null) {
      return diff;
    }
  }
  return null;
}

/** {@linkcode diffPhaseTraces} within one epoch: both lists hold its entries, oldest first */
function diffEpoch(
  mine: readonly PhaseTraceEntry[],
  other: readonly PhaseTraceEntry[],
  contextSize: number,
): PhaseTraceDiff | null {
  const a = new Map(mine.map(entry => [entry.step, entry]));
  const b = new Map(other.map(entry => [entry.step, entry]));
  // (a wrapped buffer lost the first ones)
  const first = Math.max(mine[0].step, other[0].step);
  const end = Math.max(mine.at(-1)!.step, other.at(-1)!.step) + 1;
  const context: PhaseTraceEntry[] = [];
  for (let step = first; step < end; step++) {
    const x = a.get(step) ?? null;
    const y = b.get(step) ?? null;
    if (x === null || y === null) {
      return { index: (x ?? y)!.index, local: x, remote: y, context, fields: ["length"] };
    }
    const fields = COMPARED.filter(field => x[field] !== y[field]);
    if (fields.length > 0) {
      return { index: x.index, local: x, remote: y, context, fields };
    }
    context.push(x);
    if (context.length > contextSize) {
      context.shift();
    }
  }
  return null;
}

/** @returns A readable dump of trace entries, one line each */
export function formatPhaseTrace(entries: readonly PhaseTraceEntry[]): string {
  return entries
    .map(e => {
      const note = e.note === "" ? "" : ` ${e.note}`;
      return `#${e.index} e${e.epoch}.${e.step} wave ${e.wave} turn ${e.turn} ${e.phaseName}${note} rng ${e.rng} brng ${e.brng || "-"}`;
    })
    .join("\n");
}

/** @returns A readable description of a trace difference, naming the phase */
export function describePhaseTraceDiff(diff: PhaseTraceDiff): string {
  const lines = [`phase start #${diff.index} differs (${diff.fields.join(", ")})`];
  if (diff.context.length > 0) {
    lines.push("agreed up to:", formatPhaseTrace(diff.context));
  }
  lines.push("local:  " + (diff.local ? formatPhaseTrace([diff.local]) : "(none)"));
  lines.push("remote: " + (diff.remote ? formatPhaseTrace([diff.remote]) : "(none)"));
  return lines.join("\n");
}

/** How many phase starts of each side the log shows from where the games split */
const SPLIT_LINES = 6;

/**
 * The partner's trace (sent at each reload for a desync, and at a stop) next to this client's: where the two games split,
 * in this client's log (D13). Without it the log of the player who reports a problem has only their own side.
 */
export function logTraceSplit(mine: readonly PhaseTraceEntry[], partner: readonly PhaseTraceEntry[]): void {
  if (partner.length === 0) {
    return;
  }
  const diff = diffPhaseTraces(mine, partner);
  if (diff === null) {
    coopLog().info("evidence", "the partner's phase trace agrees with this one", { phases: partner.length });
    return;
  }
  const from = (entries: readonly PhaseTraceEntry[], entry: PhaseTraceEntry | null): string[] => {
    const at = entry === null ? -1 : entries.indexOf(entry);
    return at < 0 ? [] : formatPhaseTrace(entries.slice(at, at + SPLIT_LINES)).split("\n");
  };
  const where = (diff.local ?? diff.remote)!;
  coopLog().warn(
    "evidence",
    `the games split at wave ${where.wave} turn ${where.turn} ${where.phaseName} (${diff.fields.join(", ")})`,
    {
      agreed: diff.context.length === 0 ? [] : formatPhaseTrace(diff.context).split("\n"),
      mine: from(mine, diff.local),
      partner: from(partner, diff.remote),
    },
  );
}
