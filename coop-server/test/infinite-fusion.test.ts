/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findInfiniteFusion, fromThisComputer, usualPlaces } from "../src/infinite-fusion.ts";
import { type RelayServer, startRelayServer } from "../src/relay-server.ts";

/** The Windows pack (D52): its server finds Infinite Fusion on its computer and hands that game's files to its page only */
describe("coop-server: Infinite Fusion's files for this computer's page (D52)", () => {
  const dirs: string[] = [];
  const servers: RelayServer[] = [];

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await server.close();
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** A folder with made-up stand-ins of Infinite Fusion (its credits and one sheet) at each place given inside it */
  const tree = (...games: string[]): string => {
    const root = mkdtempSync(join(tmpdir(), "coop-if-"));
    dirs.push(root);
    for (const where of games) {
      const game = join(root, ...where.split("/"));
      mkdirSync(join(game, "Data"), { recursive: true });
      writeFileSync(join(game, "Data", "Sprite Credits.csv"), `1.4,${where},main,\n`);
      const sheets = join(game, "Graphics", "CustomBattlers", "spritesheets", "spritesheets_custom", "25");
      mkdirSync(sheets, { recursive: true });
      writeFileSync(join(sheets, "25.png"), "a sheet");
    }
    return root;
  };

  /** A request to the server, as `node:http` lets a test set its Host */
  const ask = (
    port: number,
    path: string,
    headers: Record<string, string> = {},
    method = "GET",
  ): Promise<{ status: number; type: string | undefined; body: string }> =>
    new Promise((resolve, reject) => {
      const request = httpRequest({ host: "127.0.0.1", port, path, method, headers }, response => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            type: response.headers["content-type"],
            body: Buffer.concat(chunks).toString(),
          }),
        );
      });
      request.on("error", reject);
      request.end();
    });

  const CREDITS = "/infinite-fusion/Data/Sprite%20Credits.csv";
  const SHEET = "/infinite-fusion/Graphics/CustomBattlers/spritesheets/spritesheets_custom/25/25.png";

  it("finds the game nearest the top, two levels down at most, in the first place that has it", async () => {
    const downloads = tree("Games/InfiniteFusion", "InfiniteFusion");
    expect(await findInfiniteFusion([{ folder: downloads, depth: 2 }])).toBe(join(downloads, "InfiniteFusion"));
    const deep = tree("a/b/InfiniteFusion");
    expect(await findInfiniteFusion([{ folder: deep, depth: 2 }])).toBeNull();
    const desktop = tree("Pokemon Infinite Fusion/InfiniteFusion");
    const places = [
      { folder: join(deep, "not here"), depth: 2 },
      { folder: desktop, depth: 2 },
      { folder: downloads, depth: 2 },
    ];
    expect(await findInfiniteFusion(places)).toBe(join(desktop, "Pokemon Infinite Fusion", "InfiniteFusion"));
  });

  it("looks in Downloads first, and last in the folder the pack was unzipped in", () => {
    const home = join(tmpdir(), "home");
    const unzippedIn = join(tmpdir(), "Games");
    const places = usualPlaces(
      home,
      { OneDrive: join(home, "OneDrive") },
      join(unzippedIn, "PokeRogue-Coop", "app", "game"),
    );
    expect(places[0]).toEqual({ folder: join(home, "Downloads"), depth: 2 });
    expect(places).toContainEqual({ folder: join(home, "OneDrive", "Desktop"), depth: 2 });
    expect(places.at(-1)).toEqual({ folder: unzippedIn, depth: 2 });
  });

  it("answers only this computer's page: not the friend through the tunnel, not another site", () => {
    const request = (host: string, extra: Record<string, string> = {}, remoteAddress = "127.0.0.1") =>
      ({ headers: { host, ...extra }, socket: { remoteAddress } }) as unknown as IncomingMessage;
    expect(fromThisComputer(request("127.0.0.1:8080"))).toBe(true);
    expect(fromThisComputer(request("localhost:8080", { "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(fromThisComputer(request("[::1]:8080", {}, "::1"))).toBe(true);
    // the friend: through the tunnel, so from this computer, but to the tunnel's address and with the tunnel's headers
    expect(fromThisComputer(request("blue-sky.trycloudflare.com"))).toBe(false);
    expect(fromThisComputer(request("127.0.0.1:8080", { "cf-connecting-ip": "203.0.113.9" }))).toBe(false);
    expect(fromThisComputer(request("127.0.0.1:8080", { "x-forwarded-for": "203.0.113.9" }))).toBe(false);
    // another site's page, or another computer
    expect(fromThisComputer(request("127.0.0.1:8080", { "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(fromThisComputer(request("127.0.0.1:8080", {}, "192.168.1.20"))).toBe(false);
  });

  it("hands the credits and a head's sheet to this computer's page, and nothing else", async () => {
    const downloads = tree("InfiniteFusion");
    const server = await startRelayServer({
      port: 0,
      host: "127.0.0.1",
      infiniteFusion: [{ folder: downloads, depth: 2 }],
    });
    servers.push(server);
    expect(await ask(server.port, CREDITS)).toEqual({
      status: 200,
      type: "text/csv; charset=utf-8",
      body: "1.4,InfiniteFusion,main,\n",
    });
    expect(await ask(server.port, SHEET)).toEqual({ status: 200, type: "image/png", body: "a sheet" });
    expect(await ask(server.port, CREDITS, {}, "HEAD")).toMatchObject({ status: 200, body: "" });
    for (const path of [
      "/infinite-fusion/Game.exe",
      "/infinite-fusion/Graphics/CustomBattlers/spritesheets/spritesheets_custom/25/26.png",
      "/infinite-fusion/Data/..%2F..%2Fsecret.txt",
      "/infinite-fusion/Graphics/CustomBattlers/spritesheets/spritesheets_custom/25%2F..%2F..%2F25/25.png",
    ]) {
      expect((await ask(server.port, path)).status, path).toBe(404);
    }
    expect((await ask(server.port, CREDITS, { host: "blue-sky.trycloudflare.com" })).status).toBe(404);
    expect((await ask(server.port, CREDITS, {}, "POST")).status).toBe(404);
  });

  it("serves nothing there unless the pack asks for it", async () => {
    const server = await startRelayServer({ port: 0, host: "127.0.0.1" });
    servers.push(server);
    expect((await ask(server.port, CREDITS)).status).toBe(404);
  });
});
