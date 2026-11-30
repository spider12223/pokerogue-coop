import { UiMode } from "#enums/ui-mode";

/** All modes that are part of the settings UI. */
export const SETTINGS_UI_MODES: readonly UiMode[] = [
  UiMode.SETTINGS_GENERAL,
  UiMode.SETTINGS_AUDIO,
  UiMode.SETTINGS_DISPLAY,
  UiMode.SETTINGS_KEYBOARD,
  UiMode.KEYBOARD_BINDING,
  UiMode.SETTINGS_GAMEPAD,
  UiMode.GAMEPAD_BINDING,
  // Co-op fork (D47, D53): the Co-op and Experimental tabs
  UiMode.SETTINGS_COOP,
  UiMode.SETTINGS_EXPERIMENTAL,
] as const;
