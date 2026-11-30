/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";

/**
 * Infinite Fusion's sprites in the Windows pack (D52): the pack's server looks for Pokémon Infinite Fusion's folder on this
 * computer and hands that game's sprite credits and sprite sheets to the page of this computer, so the player picks no
 * folder. Nothing else from the disk, and to nobody else: not to the friend through the tunnel, not to another site's
 * page. Off unless the pack's start script asks for it (`INFINITE_FUSION=1`).
 * @module
 */

/** Where the page asks (`src/coop/ui/infinite-fusion-sprites.ts`): the file's path in the game's folder follows */
export const INFINITE_FUSION_PATH = "/infinite-fusion/";

/** The only files a page gets, by their path in the game's folder (a head's sheet is `{head}/{head}.png`) */
const FILES: readonly { path: RegExp; type: string }[] = [
  { path: /^Data\/Sprite Credits\.csv$/, type: "text/csv; charset=utf-8" },
  { path: /^Graphics\/CustomBattlers\/spritesheets\/spritesheets_custom\/(\d{1,4})\/\1\.png$/, type: "image/png" },
];

/** A folder to look in, and how many levels into it */
export interface SearchPlace {
  folder: string;
  depth: number;
}

/** At most this many folders are looked into in each place, so a huge folder is not read for long */
const FOLDERS_PER_PLACE = 2000;
/** A search that found nothing is done again at most this often, when the page asks */
const SEARCH_AGAIN_MS = 60_000;

const LOOPBACK_ADDRESSES: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Where a Windows player's Infinite Fusion usually is: Downloads, Desktop and Documents (OneDrive's too), the home folder,
 * `C:\Games`, `C:\`, and next to the pack
 * @param staticDir - The pack's game folder (`<pack>\app\game`): the folder the pack was unzipped in is looked in too
 */
export function usualPlaces(home: string, env: NodeJS.ProcessEnv, staticDir?: string): SearchPlace[] {
  const oneDrive = env["OneDrive"];
  const places: SearchPlace[] = [
    { folder: join(home, "Downloads"), depth: 2 },
    { folder: join(home, "Desktop"), depth: 2 },
    { folder: join(home, "Documents"), depth: 2 },
  ];
  if (oneDrive !== undefined && oneDrive !== "") {
    places.push({ folder: join(oneDrive, "Desktop"), depth: 2 }, { folder: join(oneDrive, "Documents"), depth: 2 });
  }
  places.push({ folder: home, depth: 1 }, { folder: "C:\\Games", depth: 2 }, { folder: "C:\\", depth: 1 });
  if (staticDir !== undefined) {
    places.push({ folder: dirname(dirname(dirname(resolve(staticDir)))), depth: 2 });
  }
  return places;
}

async function hasCredits(folder: string): Promise<boolean> {
  try {
    return (await stat(join(folder, "Data", "Sprite Credits.csv"))).isFile();
  } catch {
    return false;
  }
}

async function foldersIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder, { withFileTypes: true }))
      .filter(entry => entry.isDirectory())
      .map(entry => join(folder, entry.name));
  } catch {
    return [];
  }
}

/** @returns Infinite Fusion's folder in a place: the one nearest the top that has its sprite credits; `null` if none */
async function findIn({ folder, depth }: SearchPlace): Promise<string | null> {
  let level = [folder];
  let looked = 0;
  for (let down = 0; down <= depth; down++) {
    const inside: string[] = [];
    for (const candidate of level) {
      if (++looked > FOLDERS_PER_PLACE) {
        return null;
      }
      if (await hasCredits(candidate)) {
        return candidate;
      }
      if (down < depth) {
        inside.push(...(await foldersIn(candidate)));
      }
    }
    level = inside;
  }
  return null;
}

/** @returns Infinite Fusion's folder, from the first place that has it; `null` if none does */
export async function findInfiniteFusion(places: readonly SearchPlace[]): Promise<string | null> {
  for (const place of places) {
    const found = await findIn(place);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/**
 * Whether a request is the page of this computer: from this computer, to its own address (the friend's requests come
 * through the tunnel from this computer too, but to the tunnel's address, with the tunnel's headers), and not from
 * another site's page
 */
export function fromThisComputer(request: Pick<IncomingMessage, "headers" | "socket">): boolean {
  const { headers } = request;
  const host = (headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
  const site = headers["sec-fetch-site"];
  return (
    LOOPBACK_ADDRESSES.has(request.socket.remoteAddress ?? "")
    && LOOPBACK_HOSTS.has(host)
    && headers["x-forwarded-for"] === undefined
    && headers["cf-connecting-ip"] === undefined
    && (site === undefined || site === "same-origin")
  );
}

/**
 * Answers `GET <INFINITE_FUSION_PATH><path in the game's folder>` with that file, for the page of this computer and the
 * two kinds of file only; anything else is "not found". The folder is looked for as the server starts.
 */
export function createInfiniteFusionFiles(
  places: readonly SearchPlace[],
  now: () => number = Date.now,
  log: (line: string) => void = () => {},
): (request: IncomingMessage, response: ServerResponse, pathname: string) => Promise<void> {
  const search = (): Promise<string | null> =>
    findInfiniteFusion(places).then(found => {
      // (not where: the folder's path has the player's name in it)
      log(`coop relay: Infinite Fusion ${found === null ? "not found" : "found"} on this computer`);
      return found;
    });
  let found = search();
  let searchedAt = now();
  const gameFolder = async (): Promise<string | null> => {
    const folder = await found;
    if (folder !== null && (await hasCredits(folder))) {
      return folder;
    }
    // (none, or gone since: looked for again in the background, for the next time the page asks)
    if (now() - searchedAt >= SEARCH_AGAIN_MS) {
      searchedAt = now();
      found = search();
    }
    return null;
  };

  return async (request, response, pathname) => {
    const notFound = (): void => {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      response.end();
    };
    if ((request.method !== "GET" && request.method !== "HEAD") || !fromThisComputer(request)) {
      notFound();
      return;
    }
    let path: string;
    try {
      path = decodeURIComponent(pathname.slice(INFINITE_FUSION_PATH.length));
    } catch {
      notFound();
      return;
    }
    const kind = FILES.find(file => file.path.test(path));
    const folder = kind === undefined ? null : await gameFolder();
    if (kind === undefined || folder === null) {
      notFound();
      return;
    }
    const file = join(folder, ...path.split("/"));
    const size = await stat(file).then(
      info => (info.isFile() ? info.size : null),
      () => null,
    );
    if (size === null) {
      notFound();
      return;
    }
    response.writeHead(200, {
      "content-type": kind.type,
      "content-length": size,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    createReadStream(file)
      .on("error", () => response.destroy())
      .pipe(response);
  };
}
