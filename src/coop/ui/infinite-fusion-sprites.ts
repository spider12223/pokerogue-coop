/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { eventBus } from "#app/event-bus";
import { globalScene } from "#app/global-scene";
import { settings } from "#app/global-settings-manager";
import { LOOPBACK } from "#coop/link/invite";
import { coopText } from "#coop/ui/text";
import type { Pokemon } from "#field/pokemon";
import type { SettingsUpdateEventArgs } from "#types/event-bus-types";

/**
 * Infinite Fusion sprites (D52): a player who has Pokémon Infinite Fusion picks its folder once (Settings > Experimental >
 * Infinite Fusion Sprites), and a fused Pokémon whose pair has a sprite of its own there is drawn with it, read from that
 * folder in the player's browser. Nothing of Infinite Fusion is in this game or sent anywhere; the artist is credited.
 * A web page cannot look through a player's files by itself: the picker opens in Downloads, and the game is found in the
 * folder picked or one inside it (D53). The Windows pack's own server finds the game on its computer, so its page picks
 * nothing (`coop-server/src/infinite-fusion.ts`).
 *
 * Only the first two generations for now: Infinite Fusion numbers them as the national Pokédex does
 * (`Data/pokedex/all_entries.json`); its later Pokémon follow its own order, kept in a file this game cannot read.
 * @module
 */

/** In Infinite Fusion's folder (version 6: `CustomSpriteExtracter.rb`, `Data/Sprite Credits.csv`) */
const CREDITS_FILE = ["Data", "Sprite Credits.csv"] as const;
const SHEETS_FOLDER = ["Graphics", "CustomBattlers", "spritesheets", "spritesheets_custom"] as const;
/** A head's sheet: the sprites of its bodies, in cells of 96 pixels, 20 to a row, each at the body's number */
const SHEET_COLUMNS = 20;
const CELL = 96;
/** The highest number Infinite Fusion shares with the national Pokédex (Celebi) */
export const SHARED_DEX_MAX = 251;

/** A folder of the player's: a file by its path inside it, or `null` */
export type FusionFolder = (path: readonly string[]) => Promise<Blob | null>;

/** A pair's sprite, made a texture of the game's */
export interface InfiniteFusionSprite {
  key: string;
  artist: string;
}

/** The folder given, and its pairs that have a sprite ("head.body" → artist) */
let folder: FusionFolder | null = null;
let credits: ReadonlyMap<string, string> = new Map();
/** Each pair's sprite once looked for: a sheet is read once a pair */
const looked = new Map<string, Promise<InfiniteFusionSprite | null>>();

/** @returns Each pair that has a sprite of its own (no letter: the one the game shows), with its artist */
export function parseCredits(csv: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const line of csv.split(/\r?\n/)) {
    const [id, artist] = line.split(",");
    if (id !== undefined && artist !== undefined && /^\d+\.\d+$/.test(id) && artist.trim() !== "") {
      pairs.set(id, artist.trim());
    }
  }
  return pairs;
}

/** @returns Where a body's sprite is on its head's sheet */
export function cellOf(body: number): [x: number, y: number] {
  return [(body % SHEET_COLUMNS) * CELL, Math.floor(body / SHEET_COLUMNS) * CELL];
}

/** @returns The box around what is drawn (not see-through), `null` if nothing is */
export function drawnBox(image: {
  width: number;
  height: number;
  data: ArrayLike<number>;
}): { x: number; y: number; width: number; height: number } | null {
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (image.data[(y * image.width + x) * 4 + 3] > 0) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * Use a folder, if it is Infinite Fusion's (its sprite credits say which pairs have a sprite)
 * @returns Whether it is
 */
export async function useFusionFolder(candidate: FusionFolder): Promise<boolean> {
  const file = await candidate(CREDITS_FILE);
  const pairs = file === null ? new Map<string, string>() : parseCredits(await file.text());
  if (pairs.size === 0) {
    return false;
  }
  folder = candidate;
  credits = pairs;
  looked.clear();
  return true;
}

/** Stop using the folder (the option turned off) */
export function dropFusionFolder(): void {
  folder = null;
  credits = new Map();
  looked.clear();
}

/** @returns The sprite of a pair (Infinite Fusion's numbers), `null` if it has none or no folder was given */
export function infiniteFusionSprite(head: number, body: number): Promise<InfiniteFusionSprite | null> {
  const id = `${head}.${body}`;
  const artist = credits.get(id);
  if (folder === null || artist === undefined) {
    return Promise.resolve(null);
  }
  let sprite = looked.get(id);
  if (sprite === undefined) {
    sprite = drawSprite(folder, head, body, artist).catch(() => null);
    looked.set(id, sprite);
  }
  return sprite;
}

/**
 * @returns The sprite to draw a Pokémon with, or `null`: not fused, the option off, a pair with no sprite, a Pokémon past
 * the second generation or in another form, a shiny (its own colors are kept), or one shown as another (Transform, Illusion)
 */
export function infiniteFusionSpriteOf(pokemon: Pokemon): Promise<InfiniteFusionSprite | null> {
  const { species, fusionSpecies, summonData } = pokemon;
  if (
    !settings.experimental.infiniteFusionSprites
    || fusionSpecies === null
    || summonData.illusion
    || summonData.speciesForm
    || pokemon.isShiny()
    || pokemon.formIndex !== 0
    || pokemon.fusionFormIndex !== 0
    || species.speciesId > SHARED_DEX_MAX
    || fusionSpecies.speciesId > SHARED_DEX_MAX
  ) {
    return Promise.resolve(null);
  }
  return infiniteFusionSprite(species.speciesId, fusionSpecies.speciesId);
}

/** Cut the body's cell out of the head's sheet, trimmed to what is drawn (the Pokémon then stands on the field) */
async function drawSprite(
  from: FusionFolder,
  head: number,
  body: number,
  artist: string,
): Promise<InfiniteFusionSprite | null> {
  const key = `infinite_fusion__${head}_${body}`;
  if (globalScene.textures.exists(key)) {
    return { key, artist };
  }
  const sheet = await from([...SHEETS_FOLDER, `${head}`, `${head}.png`]);
  if (sheet === null) {
    return null;
  }
  const image = await createImageBitmap(sheet);
  try {
    const [x, y] = cellOf(body);
    if (x + CELL > image.width || y + CELL > image.height) {
      return null;
    }
    const cell = document.createElement("canvas");
    cell.width = CELL;
    cell.height = CELL;
    const context = cell.getContext("2d");
    if (context === null) {
      return null;
    }
    context.drawImage(image, x, y, CELL, CELL, 0, 0, CELL, CELL);
    const box = drawnBox(context.getImageData(0, 0, CELL, CELL));
    if (box === null) {
      return null;
    }
    const trimmed = document.createElement("canvas");
    trimmed.width = box.width;
    trimmed.height = box.height;
    trimmed.getContext("2d")?.drawImage(cell, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    if (!globalScene.textures.exists(key)) {
      globalScene.textures.addCanvas(key, trimmed);
    }
    return { key, artist };
  } finally {
    image.close();
  }
}

// #region The player's folder

/** A folder given as a directory handle (Chrome, Edge): read where it is, each time */
function handleFolder(root: FileSystemDirectoryHandle): FusionFolder {
  return async path => {
    try {
      let directory = root;
      for (const name of path.slice(0, -1)) {
        directory = await directory.getDirectoryHandle(name);
      }
      return await (await directory.getFileHandle(path.at(-1) ?? "")).getFile();
    } catch {
      return null;
    }
  };
}

/**
 * A folder given as its files (other browsers: an `<input webkitdirectory>`, every file inside it, at any depth): Infinite
 * Fusion's is where its sprite credits are, the one nearest the top
 */
export function filesFolder(files: Iterable<File>): FusionFolder {
  const all = [...files];
  const credits = CREDITS_FILE.join("/");
  const found = all
    .map(file => file.webkitRelativePath)
    .filter(path => path.endsWith(`/${credits}`))
    .sort((a, b) => a.length - b.length)[0];
  const root = found?.slice(0, -credits.length);
  const byPath = new Map<string, File>();
  for (const file of all) {
    if (root !== undefined && file.webkitRelativePath.startsWith(root)) {
      byPath.set(file.webkitRelativePath.slice(root.length), file);
    }
  }
  return path => Promise.resolve(byPath.get(path.join("/")) ?? null);
}

/** How far into a folder given Infinite Fusion's is looked for (unzipping often nests it; or a Games folder is picked) */
const SEARCH_DEPTH = 2;
/** At most this many folders are looked into, so a big folder picked is not read for long */
const SEARCH_FOLDERS = 400;

interface DirectoryEntries {
  values(): AsyncIterable<FileSystemHandle>;
}

/** @returns Infinite Fusion's folder: the one given or one inside it, the nearest the top; `null` if none */
export async function findFusionRoot(picked: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle | null> {
  let level = [picked];
  let looked = 0;
  for (let depth = 0; depth <= SEARCH_DEPTH; depth++) {
    const inside: FileSystemDirectoryHandle[] = [];
    for (const directory of level) {
      if (++looked > SEARCH_FOLDERS) {
        return null;
      }
      if ((await handleFolder(directory)(CREDITS_FILE)) !== null) {
        return directory;
      }
      if (depth < SEARCH_DEPTH) {
        for await (const entry of (directory as unknown as DirectoryEntries).values()) {
          if (entry.kind === "directory") {
            inside.push(entry as FileSystemDirectoryHandle);
          }
        }
      }
    }
    level = inside;
  }
  return null;
}

/** Where the Windows pack's server hands over the game's files, by their path in its folder (D52) */
const PACK_FILES = "/infinite-fusion/";

/**
 * The game's folder as the Windows pack's own server finds it on this computer (`coop-server/src/infinite-fusion.ts`);
 * only a page this computer opens asks, as the pack's is
 */
const packFolder: FusionFolder = async path => {
  if (!LOOPBACK.has(location.hostname)) {
    return null;
  }
  try {
    const response = await fetch(PACK_FILES + path.map(encodeURIComponent).join("/"));
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
};

interface DirectoryPicker {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read";
    startIn?: "downloads";
  }) => Promise<FileSystemDirectoryHandle>;
}

interface ReadPermission {
  queryPermission?: (options: { mode: "read" }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: "read" }) => Promise<PermissionState>;
}

/**
 * Ask for Infinite Fusion's folder, unless the Windows pack's server found it. Called right on the key press that turns the
 * option on: a browser opens its picker only then, in Downloads the first time and where the player picked last after
 * that. A browser with directory handles remembers the folder for the next visit (D52).
 * @returns Whether Infinite Fusion was found in the folder given; `null` if none was given
 */
export async function chooseFusionFolder(): Promise<boolean | null> {
  if (await useFusionFolder(packFolder)) {
    return true;
  }
  const picker = (window as unknown as DirectoryPicker).showDirectoryPicker;
  if (picker !== undefined) {
    let picked: FileSystemDirectoryHandle;
    try {
      picked = await picker({ id: "infinite-fusion", mode: "read", startIn: "downloads" });
    } catch {
      // (closed without a folder)
      return null;
    }
    const root = await findFusionRoot(picked).catch(() => null);
    if (root === null || !(await useFusionFolder(handleFolder(root)))) {
      return false;
    }
    await keepHandle(root).catch(() => undefined);
    return true;
  }
  const files = await pickFolderFiles();
  return files === null ? null : await useFusionFolder(filesFolder(files));
}

function pickFolderFiles(): Promise<File[] | null> {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.webkitdirectory = true;
    const done = (files: File[] | null): void => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => done(input.files === null ? null : [...input.files]), { once: true });
    input.addEventListener("cancel", () => done(null), { once: true });
    // Safari throws away an input that is not in the page while its picker is still open, and the pick with it
    input.hidden = true;
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * As the game starts, with the option on: the folder the Windows pack's server found, or the one given before. Chrome and
 * Edge keep it (once closed, they ask again on the player's first key press or click); elsewhere the option is turned off,
 * and turning it on asks for the folder again.
 */
export async function restoreFusionFolder(): Promise<void> {
  if (!settings.experimental.infiniteFusionSprites || (await useFusionFolder(packFolder))) {
    return;
  }
  let handle: FileSystemDirectoryHandle | null = null;
  let permission: PermissionState | undefined;
  try {
    handle = await keptHandle();
    permission = await (handle as ReadPermission | null)?.queryPermission?.({ mode: "read" });
  } catch {
    // (no storage)
  }
  if (handle !== null && permission === "granted" && (await useFusionFolder(handleFolder(handle)))) {
    return;
  }
  if (handle !== null && permission === "prompt") {
    askOnFirstPress(handle);
    return;
  }
  settings.update("experimental", "infiniteFusionSprites", false);
}

/** A browser asks to read a folder kept from before it was closed only on a key press, click or tap */
function askOnFirstPress(handle: FileSystemDirectoryHandle): void {
  const presses = ["keydown", "pointerup"] as const;
  const ask = (): void => {
    // (Esc and the like let no page ask)
    if (navigator.userActivation?.isActive === false) {
      return;
    }
    for (const press of presses) {
      window.removeEventListener(press, ask, true);
    }
    void (async () => {
      const permission = await (handle as ReadPermission).requestPermission?.({ mode: "read" }).catch(() => undefined);
      if (permission === "granted" && (await useFusionFolder(handleFolder(handle)))) {
        redrawRun();
      } else {
        settings.update("experimental", "infiniteFusionSprites", false);
      }
    })();
  };
  for (const press of presses) {
    window.addEventListener(press, ask, true);
  }
}

/** The run's Pokémon look for their sprites again: the option turned on or off in the middle of one */
function redrawRun(): void {
  for (const pokemon of [...(globalScene?.getPlayerParty() ?? []), ...(globalScene?.getEnemyParty() ?? [])]) {
    void pokemon.redrawInfiniteFusion();
  }
}

// #endregion

// #region The folder's handle, kept in the browser (IndexedDB stores a directory handle; localStorage cannot)

const DATABASE = "pokerogue-coop";
const STORE = "handles";
const HANDLE_KEY = "infinite-fusion";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function keepHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const put = database.transaction(STORE, "readwrite").objectStore(STORE).put(handle, HANDLE_KEY);
    put.onsuccess = () => resolve();
    put.onerror = () => reject(put.error);
  });
  database.close();
}

async function keptHandle(): Promise<FileSystemDirectoryHandle | null> {
  const database = await openDatabase();
  const handle = await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
    const get = database.transaction(STORE, "readonly").objectStore(STORE).get(HANDLE_KEY);
    get.onsuccess = () => resolve((get.result as FileSystemDirectoryHandle | undefined) ?? null);
    get.onerror = () => reject(get.error);
  });
  database.close();
  return handle;
}

// #endregion

// Turning the option on asks for the folder (on that key press); without Infinite Fusion in it, the option turns off again
eventBus.on("settings/update/success", ({ category, key, value }: SettingsUpdateEventArgs) => {
  if (category !== "experimental" || key !== "infiniteFusionSprites") {
    return;
  }
  if (!value) {
    dropFusionFolder();
    redrawRun();
    return;
  }
  void chooseFusionFolder().then(found => {
    if (found) {
      globalScene.ui?.showText(
        coopText(
          "infiniteFusionReady",
          "Infinite Fusion's sprites are on: fused Pokémon of the first two generations use them.",
        ),
      );
      redrawRun();
      return;
    }
    if (found === false) {
      globalScene.ui?.showText(
        coopText(
          "infiniteFusionNotFound",
          "Infinite Fusion is not in that folder. Pick its folder (the one with Game.exe) or one it is in.",
        ),
      );
    }
    settings.update("experimental", "infiniteFusionSprites", false);
  });
});
