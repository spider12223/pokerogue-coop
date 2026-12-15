/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { AssetManager, type AssetStore } from "#app/asset-manager";
import {
  type DownloadLoader,
  isRetryingDownload,
  MAX_DOWNLOAD_TRIES,
  retryFailedDownloads,
} from "#coop/diagnostics/load-retry";
import type { AssetRequest } from "#types/asset-set";
import Phaser from "phaser";
import { describe, expect, it } from "vitest";

/**
 * A download that fails is asked for again (DECISIONS D45), and what asked for it waits for the retry: upstream's asset
 * manager (1.12.3) took a failure as the end of the file, so a Pokémon came without its sprite while the retry was on.
 */

/** A store of what has loaded (the manager's view of Phaser's caches) */
function fakeStore(): AssetStore & { textures: Set<string> } {
  const textures = new Set<string>();
  return {
    textures,
    hasTexture: key => textures.has(key),
    removeTexture: key => void textures.delete(key),
    hasAudio: () => false,
    removeAudio: () => {},
    isAudioPlaying: () => false,
    onAudioIdle: (_key, callback) => callback(),
    createAnimation: () => {},
    getTexturesInUse: () => new Set(),
  };
}

/** A loader that only finishes or fails files when told to, with what the retry asks of one */
class FakeLoader extends Phaser.Events.EventEmitter {
  public readonly asked: string[] = [];
  public readonly textureManager = { renameTexture: () => true };
  private loading = false;

  constructor(private readonly store: { textures: Set<string> }) {
    super();
  }

  public image(key: string): void {
    this.asked.push(key);
  }
  public atlas(key: string): void {
    this.asked.push(key);
  }
  public spritesheet(key: string): void {
    this.asked.push(key);
  }
  public json(key: string): void {
    this.asked.push(key);
  }
  public isLoading(): boolean {
    return this.loading;
  }
  public start(): void {
    this.loading = true;
  }

  public fail(key: string): void {
    this.emit(Phaser.Loader.Events.FILE_LOAD_ERROR, { key, type: "image", url: `${key}.png` });
  }
  public finish(key: string): void {
    this.store.textures.add(key);
    this.emit(`filecomplete-image-${key}`, key, "image");
  }
}

const sprite: AssetRequest = { kind: "image", key: "pkmn__25", url: "pkmn__25.png" };

/** Whether a promise has settled, once pending callbacks have run */
async function isSettled(promise: Promise<unknown>): Promise<boolean> {
  const pending = Symbol("pending");
  const result = await Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(pending), 0))]);
  return result !== pending;
}

function setUp() {
  const store = fakeStore();
  const loader = new FakeLoader(store);
  // (the retry listens first, as the battle scene sets it up before anything loads)
  retryFailedDownloads(loader as unknown as DownloadLoader, () => {});
  const manager = new AssetManager(store);
  const load = manager.load([sprite], { load: loader } as unknown as Phaser.Scene);
  return { store, loader, load };
}

describe("a download asked for again (D45)", () => {
  it("is waited for, and comes", async () => {
    const { store, loader, load } = setUp();

    loader.fail(sprite.key);
    expect(isRetryingDownload(sprite.key)).toBe(true);
    expect(await isSettled(load)).toBe(false);

    loader.finish(sprite.key);
    expect(await isSettled(load)).toBe(true);
    expect(store.textures.has(sprite.key)).toBe(true);
    expect(loader.asked).toEqual([sprite.key, sprite.key]);
  });

  it("ends the wait when the retry gives up", async () => {
    const { loader, load } = setUp();

    for (let i = 1; i < MAX_DOWNLOAD_TRIES; i++) {
      loader.fail(sprite.key);
      expect(await isSettled(load)).toBe(false);
    }
    loader.fail(sprite.key);
    expect(isRetryingDownload(sprite.key)).toBe(false);
    expect(await isSettled(load)).toBe(true);
  });
});
