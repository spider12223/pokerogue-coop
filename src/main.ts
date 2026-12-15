import "#app/polyfills"; // All polyfills MUST be loaded first for side effects
import "#init/init-manifest"; // initializes the manifest, must be done *before* i18n is initialized due to being used for caching
import "#app/i18n"; // Initializes i18n on import

import { enableTouchControlsOnQuadrupleTap, isMobile, preventDoubleTapZoom } from "#app/touch-controls";
import { isBeta, isDev } from "#constants/app-constants";
import { version } from "#package.json";
import Phaser from "phaser";
import BBCodeTextPlugin from "phaser4-rex-plugins/plugins/bbcodetext-plugin";
import InputTextPlugin from "phaser4-rex-plugins/plugins/inputtext-plugin";
import TransitionImagePackPlugin from "phaser4-rex-plugins/templates/transitionimagepack/transitionimagepack-plugin";
import UIPlugin from "phaser4-rex-plugins/templates/ui/ui-plugin";

if (isBeta || isDev) {
  document.title += " (Beta)";
}

preventDoubleTapZoom();
enableTouchControlsOnQuadrupleTap();

async function startGame(): Promise<void> {
  const { initSettingsManager } = await import("#app/global-settings-manager");
  const { initGlobalAudioManager } = await import("#app/global-audio-manager");

  await initSettingsManager();
  // (the chosen mouse pointer on the whole page from the start, the loading screen too: D49)
  (await import("#ui/mouse-cursors")).applySiteCursor();
  // (a friend's invite link: its code is kept for the title screen and taken off the address, D51)
  (await import("#coop/link/invite")).takeInviteFromAddress();
  // (the Infinite Fusion folder given on an earlier visit, if the browser still lets the page read it, D52)
  void (await import("#coop/ui/infinite-fusion-sprites")).restoreFusionFolder();
  const audioManager = await initGlobalAudioManager();
  // `window.__coop` for the end-to-end test and debugging. `import.meta.env.DEV` is replaced by `false` in every build,
  // and so is `VITE_COOP_E2E` unless the image for the browser tests asks for it (D22), so the module is not even emitted
  // in a build that is deployed
  if (import.meta.env.DEV || import.meta.env.VITE_COOP_E2E === "1") {
    void import("#coop/diagnostics/debug-api").then(({ installCoopDebugApi }) => installCoopDebugApi());
  }

  const LoadingScene = (await import("./loading-scene")).LoadingScene;
  const BattleScene = (await import("./battle-scene")).BattleScene;
  const { initGlobalAssetManager } = await import("#app/global-asset-manager");
  const game = new Phaser.Game({
    type: Phaser.WEBGL,
    parent: "app",
    audio: {
      noAudio: !audioManager.isAudioEnabled,
    },
    scale: {
      width: 1920,
      height: 1080,
      mode: Phaser.Scale.FIT,
    },
    plugins: {
      global: [
        {
          key: "rexInputTextPlugin",
          plugin: InputTextPlugin,
          start: true,
        },
        {
          key: "rexBBCodeTextPlugin",
          plugin: BBCodeTextPlugin,
          start: true,
        },
        {
          key: "rexTransitionImagePackPlugin",
          plugin: TransitionImagePackPlugin,
          start: true,
        },
      ],
      scene: [
        {
          key: "rexUI",
          plugin: UIPlugin,
          mapping: "rexUI",
        },
      ],
    },
    input: {
      mouse: {
        target: "app",
      },
      touch: {
        target: "app",
      },
      gamepad: true,
    },
    dom: {
      createContainer: true,
    },
    antialias: false,
    scene: [LoadingScene, BattleScene],
    version,
  });
  game.sound.pauseOnBlur = isMobile();
  initGlobalAssetManager(game);
  // Install audio debug tools
  if (isBeta || isDev) {
    try {
      const { installAudioDebug } = await import("#audio/audio-debug");
      installAudioDebug(game);
    } catch (err) {
      console.warn("Failed to load audio debug tools:", err);
    }
  }
}

try {
  await Promise.all([document.fonts.load("16px emerald"), document.fonts.load("10px pkmnems")]);
} catch (err) {
  console.error("Error loading fonts:", err);
} finally {
  await startGame();
}
