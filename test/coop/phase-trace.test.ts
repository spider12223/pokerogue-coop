/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { CoopLog, setCoopLog } from "#coop/diagnostics/coop-log";
import {
  describePhaseTraceDiff,
  diffPhaseTraces,
  formatPhaseTrace,
  logTraceSplit,
  PhaseTrace,
} from "#coop/sync/phase-trace";
import { afterEach, describe, expect, it } from "vitest";

function record(trace: PhaseTrace, phases: [name: string, rng: string, brng?: string][], wave = 1) {
  phases.forEach(([phaseName, rng, brng = ""], i) => {
    trace.record({ wave, turn: i, phaseName, rng, brng, note: "" });
  });
}

/** A trace of a run that started (epoch 0) */
function started(capacity?: number): PhaseTrace {
  const trace = new PhaseTrace(capacity);
  trace.clear();
  return trace;
}

describe("PhaseTrace", () => {
  it("keeps the last `capacity` entries, oldest first, with their absolute index", () => {
    const trace = new PhaseTrace(3);
    record(trace, [
      ["A", "1"],
      ["B", "2"],
      ["C", "3"],
      ["D", "4"],
      ["E", "5"],
    ]);
    expect(trace.total).toBe(5);
    expect(trace.dump().map(e => [e.index, e.phaseName])).toEqual([
      [2, "C"],
      [3, "D"],
      [4, "E"],
    ]);
  });

  it("clears", () => {
    const trace = new PhaseTrace(2);
    record(trace, [["A", "1"]]);
    trace.clear();
    expect(trace.dump()).toEqual([]);
    expect(trace.record({ wave: 1, turn: 0, phaseName: "B", rng: "2", brng: "", note: "" })).toMatchObject({
      index: 0,
      epoch: 0,
      step: 0,
    });
  });

  it("needs a capacity", () => {
    expect(() => new PhaseTrace(0)).toThrow("capacity");
  });
});

describe("diffPhaseTraces", () => {
  const phases: [string, string][] = [
    ["EncounterPhase", "r0"],
    ["SummonPhase", "r1"],
    ["TurnInitPhase", "r2"],
    ["CommandPhase", "r3"],
    ["MovePhase", "r4"],
  ];

  it("is null when the traces agree", () => {
    const a = started();
    const b = started();
    record(a, phases);
    record(b, phases);
    expect(diffPhaseTraces(a.dump(), b.dump())).toBeNull();
  });

  it("finds the first phase start whose RNG differs, with the phases before it as context", () => {
    const a = started();
    const b = started();
    record(a, phases);
    record(b, [phases[0], phases[1], phases[2], ["CommandPhase", "rX"], ["MovePhase", "rY"]]);

    const diff = diffPhaseTraces(a.dump(), b.dump())!;
    expect(diff.index).toBe(3);
    expect(diff.fields).toEqual(["rng"]);
    expect(diff.local?.phaseName).toBe("CommandPhase");
    expect(diff.context.map(e => e.phaseName)).toEqual(["EncounterPhase", "SummonPhase", "TurnInitPhase"]);
    expect(describePhaseTraceDiff(diff)).toContain("phase start #3 differs (rng)");
  });

  it("finds a different phase order", () => {
    const a = started();
    const b = started();
    record(a, phases);
    record(b, [phases[0], ["MessagePhase", "r1"], phases[2], phases[3], phases[4]]);
    const diff = diffPhaseTraces(a.dump(), b.dump())!;
    expect(diff).toMatchObject({ index: 1, fields: ["phaseName"] });
  });

  it("reports a trace that stopped early", () => {
    const a = started();
    const b = started();
    record(a, phases);
    record(b, phases.slice(0, 3));
    expect(diffPhaseTraces(a.dump(), b.dump())).toMatchObject({ index: 3, remote: null, fields: ["length"] });
  });

  it("compares only the range both still hold after the buffers wrapped", () => {
    const a = started(3);
    const b = started(5);
    record(a, phases);
    record(b, phases);
    expect(diffPhaseTraces(a.dump(), b.dump())).toBeNull();
  });

  it("formats a dump", () => {
    const trace = started();
    record(trace, [["A", "r"]]);
    trace.record({ wave: 1, turn: 1, phaseName: "MovePhase", rng: "r", brng: "b", note: "7:33>2" });
    expect(formatPhaseTrace(trace.dump())).toBe(
      "#0 e0.0 wave 1 turn 0 A rng r brng -\n#1 e0.1 wave 1 turn 1 MovePhase 7:33>2 rng r brng b",
    );
  });

  it("finds a split in the battle RNG, which the main RNG does not show (bug board #9)", () => {
    const a = started();
    const b = started();
    record(a, [phases[0], phases[1], ["MovePhase", "r2", "b1"], ["MoveEffectPhase", "r3", "b2"]]);
    record(b, [phases[0], phases[1], ["MovePhase", "r2", "b1"], ["MoveEffectPhase", "r3", "bX"]]);
    expect(diffPhaseTraces(a.dump(), b.dump())).toMatchObject({ index: 3, fields: ["brng"] });
  });

  it("finds a different move choice in the notes", () => {
    const a = started();
    const b = started();
    a.record({ wave: 1, turn: 1, phaseName: "MovePhase", rng: "r", brng: "", note: "9:161>1" });
    b.record({ wave: 1, turn: 1, phaseName: "MovePhase", rng: "r", brng: "", note: "9:57>1" });
    expect(diffPhaseTraces(a.dump(), b.dump())).toMatchObject({ index: 0, fields: ["note"] });
  });

  it("lines the traces up by reload, not by phase count: a client that reloaded its page counts from 0", () => {
    // The partner played on in one page; this client reloaded its page and rejoined: both reloaded into epoch 4
    const partner = started();
    record(partner, phases);
    partner.beginEpoch(4);
    record(partner, [phases[0], phases[1], ["MovePhase", "r2", "b1"]]);
    const rejoined = new PhaseTrace();
    record(rejoined, [["TitlePhase", "z"]]); // before the rejoin's reload: nothing to compare
    rejoined.beginEpoch(4);
    record(rejoined, [phases[0], phases[1], ["MovePhase", "r2", "bX"]]);

    const diff = diffPhaseTraces(rejoined.dump(), partner.dump())!;
    expect(diff).toMatchObject({
      fields: ["brng"],
      local: { epoch: 4, step: 2, index: 3 },
      remote: { epoch: 4, step: 2 },
    });
    expect(diff.context.map(e => e.phaseName)).toEqual(["EncounterPhase", "SummonPhase"]);
  });
});

describe("logTraceSplit: the partner's side of a desync, in this player's log (D13)", () => {
  afterEach(() => setCoopLog(null));

  function log(): CoopLog {
    const store = new Map<string, string>();
    const coopLog = new CoopLog({
      storage: {
        getItem: key => store.get(key) ?? null,
        setItem: (key, value) => void store.set(key, value),
        removeItem: key => void store.delete(key),
      },
      now: () => new Date(Date.parse("2026-12-15T12:00:00Z")),
      post: () => Promise.resolve(204),
      beacon: () => false,
      setTimer: () => 0,
      clearTimer: () => {},
      sessionId: () => "tab1",
      userAgent: "test-browser",
    });
    setCoopLog(coopLog);
    return coopLog;
  }

  it("names where the games split, with both sides from there", () => {
    const coopLog = log();
    const mine = started();
    const partner = started();
    const turn3: [string, string, string][] = [
      ["TurnInitPhase", "r", ""],
      ["MovePhase", "r", "b1"],
      ["MoveEffectPhase", "r", "b2"],
    ];
    record(mine, [...turn3, ["FaintPhase", "r", "b3"]], 190);
    record(partner, [turn3[0], turn3[1], ["MoveEffectPhase", "r", "bX"], ["MovePhase", "r", "bY"]], 190);

    logTraceSplit(mine.dump(), partner.dump());

    const entry = coopLog.all.at(-1)!;
    expect(entry).toMatchObject({ level: "warn", kind: "evidence" });
    expect(entry.msg).toBe("the games split at wave 190 turn 2 MoveEffectPhase (brng)");
    const data = entry.data as { agreed: string[]; mine: string[]; partner: string[] };
    expect(data.agreed).toHaveLength(2);
    expect(data.mine[1]).toContain("FaintPhase");
    expect(data.partner[1]).toContain("MovePhase");
  });

  it("says so when the traces agree, and says nothing without a partner trace", () => {
    const coopLog = log();
    const mine = started();
    record(mine, [["TurnInitPhase", "r"]]);
    logTraceSplit(mine.dump(), []);
    expect(coopLog.all).toHaveLength(0);
    logTraceSplit(mine.dump(), mine.dump());
    expect(coopLog.all.at(-1)).toMatchObject({ level: "info", kind: "evidence" });
  });
});
