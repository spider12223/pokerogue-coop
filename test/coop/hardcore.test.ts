/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cashOutKey } from "#coop/decisions/decision-keys";
import { isDecisionKey } from "#coop/protocol";
import {
  drawHardcoreBuffs,
  HARDCORE_BUFFS,
  hardcoreBuffCount,
  hardcoreVouchers,
  isCashOutPayload,
  isHardcoreBuffs,
} from "#coop/rules/hardcore";
import { describe, expect, it } from "vitest";

/**
 * Hardcore mode's numbers (DECISIONS D55): a buff for every 2 toggles; Egg Vouchers at a cash out (one for every 2 toggles
 * at wave 50, doubling at 100 and 150) or for the last wave won (8 times).
 */

describe("Hardcore (D55)", () => {
  it("pays one voucher for every 2 toggles at wave 50, doubling at each milestone and at the last wave won", () => {
    expect([50, 100, 150, 200].map(wave => hardcoreVouchers(2, wave))).toEqual([1, 2, 4, 8]);
    expect([50, 100, 150, 200].map(wave => hardcoreVouchers(5, wave))).toEqual([2, 4, 8, 16]);
    // any other wave pays nothing (a wipe gives nothing)
    for (const wave of [1, 49, 51, 199, 201]) {
      expect(hardcoreVouchers(6, wave)).toBe(0);
    }
  });

  it("gives a buff for every 2 toggles, each buff at most once", () => {
    expect([0, 1, 2, 3, 4, 7].map(hardcoreBuffCount)).toEqual([0, 0, 1, 1, 2, 3]);
    expect(hardcoreBuffCount(40)).toBe(HARDCORE_BUFFS.length);
    expect(drawHardcoreBuffs(6, () => 0)).toEqual(HARDCORE_BUFFS.slice(0, 3));
    const all = drawHardcoreBuffs(40, below => below - 1);
    expect(new Set(all).size).toBe(HARDCORE_BUFFS.length);
    expect(isHardcoreBuffs(all)).toBe(true);
  });

  it("reads only buffs it knows, each once", () => {
    expect(isHardcoreBuffs([])).toBe(true);
    expect(isHardcoreBuffs(["SHINY_CHARM", "SHINY_CHARM"])).toBe(false);
    expect(isHardcoreBuffs(["MASTER_BALL"])).toBe(false);
    expect(isHardcoreBuffs("SHINY_CHARM")).toBe(false);
  });

  it("asks one cash out per milestone wave", () => {
    expect(cashOutKey(50)).toEqual({ wave: 50, turn: 0, kind: "CASH_OUT", ref: -1 });
    expect(isDecisionKey(cashOutKey(150))).toBe(true);
    expect(isCashOutPayload({ cashOut: true })).toBe(true);
    expect(isCashOutPayload({ cashOut: "yes" })).toBe(false);
    expect(isCashOutPayload(null)).toBe(false);
  });
});
