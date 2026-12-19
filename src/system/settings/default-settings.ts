import { BattleStyle } from "#enums/battle-style";
import { CandyUpgradeDisplayMode } from "#enums/candy-upgrade-display-mode";
import { CandyUpgradeNotificationMode } from "#enums/candy-upgrade-notification-mode";
import { DamageNumbersMode } from "#enums/damage-numbers-mode";
import { EaseType } from "#enums/ease-type";
import { EggSkipPreference } from "#enums/egg-skip-preference";
import { ExpGainsSpeed } from "#enums/exp-gains-speed";
import { ExpNotification } from "#enums/exp-notification";
import { GameSpeed } from "#enums/game-speed";
import { HpBarSpeed } from "#enums/hp-bar-speed";
import { MoneyFormat } from "#enums/money-format";
import { MouseCursor } from "#enums/mouse-cursor";
import { MusicPreference } from "#enums/music-preference";
import { PlayerGender } from "#enums/player-gender";
import { PointerHighlight } from "#enums/pointer-highlight";
import { ShopCursorTarget } from "#enums/shop-cursor-target";
import { SpriteSet } from "#enums/sprite-set";
import { TypeHints } from "#enums/type-hints";
import { UiTheme } from "#enums/ui-theme";
import { UiWindowStyle } from "#enums/ui-window-style";
import type {
  AudioSettings,
  CoopSettings,
  DisplaySettings,
  ExperimentalSettings,
  GamepadSettings,
  GeneralSettings,
  UserFacingSettings,
} from "#types/settings";

const defaultGeneralSettings: GeneralSettings = {
  battleCursorMemory: false,
  battleStyle: BattleStyle.SWITCH,
  dexForDevs: false,
  eggSkipPreference: EggSkipPreference.ASK,
  enableRetries: false,
  enableTouchControls: true, // auto
  enableTutorials: import.meta.env.VITE_BYPASS_TUTORIAL !== "1",
  enableVibration: false,
  expGainsSpeed: ExpGainsSpeed.DEFAULT,
  gameSpeed: GameSpeed.NORMAL,
  hideIvScanner: false,
  hpBarSpeed: HpBarSpeed.DEFAULT,
  levelMoveConfirmation: true,
  manualMessageClear: false,
  mouseCursor: MouseCursor.PIXEL_ARROW,
  partyExpNotificationMode: ExpNotification.DEFAULT,
  playerGender: PlayerGender.UNSET,
  pointerControls: false,
  pointerHighlight: PointerHighlight.CORNERS,
  preferBatonPass: false,
  skipSeenDialogues: false,
};

const defaultDisplaySettings: DisplaySettings = {
  candyUpgradeDisplayMode: CandyUpgradeDisplayMode.ICON,
  candyUpgradeNotificationMode: CandyUpgradeNotificationMode.ON,
  damageNumbersMode: DamageNumbersMode.FANCY,
  enableFusionPaletteSwaps: true,
  enableMoveAnimations: true,
  enableMoveInfo: true,
  hideUsername: false,
  moneyFormat: MoneyFormat.NORMAL,
  shopCursorTarget: ShopCursorTarget.REWARDS,
  shopOverlayOpacity: 0.8,
  showArenaFlyout: true,
  showBgmBar: true,
  showMissingRibbons: false,
  showMovesetFlyout: true,
  showStatsOnLevelUp: true,
  showTimeOfDayWidget: true,
  spriteSet: SpriteSet.CONSISTENT,
  timeOfDayAnimation: EaseType.BOUNCE,
  typeHintsMode: TypeHints.ON,
  uiTheme: UiTheme.DEFAULT,
  uiWindowStyle: UiWindowStyle.RED_ORANGE,
};

const defaultAudioSettings: AudioSettings = {
  enableAudio: true,
  bgmVolume: 0.5,
  fieldVolume: 0.5,
  masterVolume: 0.3,
  musicPreference: MusicPreference.ALL_GENS,
  soundEffectsVolume: 0.5,
  uiVolume: 0.5,
  uninterruptedBiomeBgm: false,
  bgmStreaming: false,
};

const defaultGamepadSettings: GamepadSettings = {
  activeIndex: 0,
  enabled: true,
};

/** Co-op (D47): the switches off, everything a player sees on */
const defaultCoopSettings: CoopSettings = {
  boxHandles: true,
  bubbles: true,
  chatButton: true,
  chatPopups: true,
  debugMenu: false,
  encounterCursor: true,
  moveTags: true,
  playersLine: true,
  playersOnline: true,
  reportButton: true,
  rewardCursor: true,
  targetPointers: true,
  teammateBars: true,
  threePlayers: false,
  tradeEvolutions: false,
  wheelZoom: true,
};

/** Co-op fork (D53): everything in the Experimental tab starts off */
const defaultExperimentalSettings: ExperimentalSettings = {
  infiniteFusionSprites: false,
  alwaysDoubles: false,
};

export const defaultSettings: UserFacingSettings = {
  audio: defaultAudioSettings,
  coop: defaultCoopSettings,
  display: defaultDisplaySettings,
  experimental: defaultExperimentalSettings,
  gamepad: defaultGamepadSettings,
  general: defaultGeneralSettings,
};
