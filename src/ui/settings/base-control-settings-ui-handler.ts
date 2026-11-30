import { globalScene } from "#app/global-scene";
import { settings } from "#app/global-settings-manager";
import { coopSettingLabel } from "#coop/cosmetic/hotkey-names";
import { coopText } from "#coop/ui/text";
import { Button } from "#enums/buttons";
import type { Device } from "#enums/devices";
import { TextStyle } from "#enums/text-style";
import { UiMode } from "#enums/ui-mode";
import { getIconWithSettingName } from "#inputs/config-handler";
import type { CustomInterfaceConfig, InterfaceConfig, MappingSettingName } from "#types/inputs";
import type { InputsIcons, LayoutConfig } from "#types/ui-types";
import {
  ensureCanvasContextMenuDisabled,
  type PointerHitAreaManager,
  type PointerRowHitAreaConfig,
} from "#ui/pointer-hit-areas";
import { ScrollBar } from "#ui/scroll-bar";
import { getLocalBounds, getRowValueHitAreas, getTabMenuHitAreas } from "#ui/settings-pointer";
import { specialIconKeys, specialIcons } from "#ui/special-icons";
import { TabMenu } from "#ui/tab-menu";
import { addTextObject, getTextColor } from "#ui/text";
import { UiHandler } from "#ui/ui-handler";
import { addWindow } from "#ui/ui-theme";
import { toCamelCase } from "#utils/strings";
import i18next from "i18next";
import Phaser from "phaser";

/**
 * Abstract class for handling UI elements related to control settings.
 */
export abstract class BaseControlSettingsUiHandler extends UiHandler {
  protected settingsContainer: Phaser.GameObjects.Container;
  protected optionsContainer: Phaser.GameObjects.Container;
  protected tabMenu: TabMenu;
  protected readonly settingsTabs = [
    { mode: UiMode.SETTINGS_GENERAL, labelKey: "settings:general" },
    { mode: UiMode.SETTINGS_DISPLAY, labelKey: "settings:display" },
    { mode: UiMode.SETTINGS_AUDIO, labelKey: "settings:audio" },
    { mode: UiMode.SETTINGS_GAMEPAD, labelKey: "settings:gamepad" },
    { mode: UiMode.SETTINGS_KEYBOARD, labelKey: "settings:keyboard" },
    { mode: UiMode.SETTINGS_COOP, labelKey: "settings:coop" },
    // Co-op fork (D53): upstream's own word for its experimental sprites, in every language
    { mode: UiMode.SETTINGS_EXPERIMENTAL, labelKey: "settings:experimental" },
  ];

  protected scrollBar: ScrollBar;
  protected scrollCursor: number;
  protected optionCursors: number[];
  protected cursorObj: Phaser.GameObjects.NineSlice | null;

  protected optionsBg: Phaser.GameObjects.NineSlice;
  protected actionsBg: Phaser.GameObjects.NineSlice;

  protected settingLabels: Phaser.GameObjects.Text[];
  protected optionValueLabels: Phaser.GameObjects.Text[][];

  // Layouts are created for each gamepad config, such as dualshock, xbox, procon, and snes.
  protected layout: Map<string, LayoutConfig> = new Map<string, LayoutConfig>();
  // Will contain the input icons from the selected layout
  protected inputsIcons: InputsIcons;
  protected navigationIcons: InputsIcons;
  // list all the setting keys used in the selected layout (because dualshock has more buttons than xbox)
  protected keys: string[];

  // Store the specific settings related to key bindings for the current gamepad configuration.
  protected bindingSettings: MappingSettingName[];

  protected setting: Record<string, MappingSettingName>;
  protected settingBlacklisted: string[];
  protected settingDeviceDefaults;
  protected settingDeviceOptions;
  protected configs;
  protected commonSettingsCount;
  protected textureOverride;
  protected titleSelected;
  protected rowsToDisplay: number;
  protected device: Device;

  /** Whether a device layout is shown (otherwise the "no gamepad / press a key" message is) */
  private layoutShown = false;
  protected pointerHitAreas: PointerHitAreaManager | null = null;
  /** The labelled buttons drawn in the bottom bar, and what a click on each does */
  protected actionBarButtons: {
    objects: (Phaser.GameObjects.Sprite | Phaser.GameObjects.Text)[];
    onClick: () => void;
  }[] = [];

  abstract setSetting(setting: MappingSettingName, value: number): boolean;

  constructor() {
    super();

    this.rowsToDisplay = 8;
  }

  public override setup(): void {
    const ui = this.getUi();
    this.navigationIcons = {};

    this.settingsContainer = globalScene.add.container(1, -globalScene.scaledCanvas.height + 1);
    this.settingsContainer.setName(`settings-${this.titleSelected}`);

    this.settingsContainer.setInteractive(
      new Phaser.Geom.Rectangle(0, 0, globalScene.scaledCanvas.width, globalScene.scaledCanvas.height),
      Phaser.Geom.Rectangle.Contains,
    );

    // Co-op (D47): the Co-op tab's name is a co-op text
    const tabLabels = this.settingsTabs.map(tab =>
      tab.mode === UiMode.SETTINGS_COOP ? coopText("settingsTab", "Co-op") : i18next.t(tab.labelKey),
    );
    const menuWidth = globalScene.scaledCanvas.width;

    this.tabMenu = new TabMenu(0, 0, menuWidth, tabLabels, newIndex => this.openTab(newIndex));

    const activeIndex = this.settingsTabs.findIndex(tab => tab.mode === ui.mode);
    if (activeIndex !== -1) {
      this.tabMenu.setIndex(activeIndex);
    }

    const navHeight = this.tabMenu.height;
    const navWidth = this.tabMenu.width;

    this.optionsBg = addWindow(
      0,
      navHeight,
      globalScene.scaledCanvas.width - 2,
      globalScene.scaledCanvas.height - 16 - navHeight - 2,
    ) //
      .setOrigin(0);

    this.actionsBg = addWindow(0, globalScene.scaledCanvas.height - navHeight, globalScene.scaledCanvas.width - 2, 22) //
      .setOrigin(0);

    /*
     * If there isn't enough space to fit all the icons and texts, there will be an overlap
     * This currently doesn't happen, but it's something to keep in mind.
     */

    const iconAction = globalScene.add
      .sprite(0, 0, "keyboard")
      .setOrigin(0, -0.1)
      .setPositionRelative(this.actionsBg, navWidth - 32, 4);
    this.navigationIcons["BUTTON_ACTION"] = iconAction;

    const actionText = addTextObject(0, 0, i18next.t("settings:action"), TextStyle.SETTINGS_LABEL) //
      .setOrigin(0, 0.15);
    actionText.setPositionRelative(iconAction, -actionText.width / 6 - 2, 0);

    const iconCancel = globalScene.add
      .sprite(0, 0, "keyboard")
      .setOrigin(0, -0.1)
      .setPositionRelative(this.actionsBg, actionText.x - 28, 4);
    this.navigationIcons["BUTTON_CANCEL"] = iconCancel;

    const cancelText = addTextObject(0, 0, i18next.t("settings:back"), TextStyle.SETTINGS_LABEL) //
      .setOrigin(0, 0.15);
    cancelText.setPositionRelative(iconCancel, -cancelText.width / 6 - 2, 0);

    const iconReset = globalScene.add
      .sprite(0, 0, "keyboard")
      .setOrigin(0, -0.1)
      .setPositionRelative(this.actionsBg, cancelText.x - 28, 4);
    this.navigationIcons["BUTTON_HOME"] = iconReset;

    const resetText = addTextObject(0, 0, i18next.t("settings:reset"), TextStyle.SETTINGS_LABEL) //
      .setOrigin(0, 0.15);
    resetText.setPositionRelative(iconReset, -resetText.width / 6 - 2, 0);

    this.actionBarButtons = [
      { objects: [iconAction, actionText], onClick: () => this.processInput(Button.ACTION) },
      { objects: [iconCancel, cancelText], onClick: () => this.processInput(Button.CANCEL) },
      { objects: [iconReset, resetText], onClick: () => this.resetBindingsToDefault() },
    ];

    this.settingsContainer.add([
      this.optionsBg,
      this.actionsBg,
      this.tabMenu,
      iconAction,
      iconCancel,
      iconReset,
      actionText,
      cancelText,
      resetText,
    ]);

    for (const config of this.configs) {
      this.layout[config.padType] = new Map();

      const optionsContainer = globalScene.add //
        .container()
        .setVisible(false);

      const bindingSettings = Object.keys(config.settings);

      const settingLabels: Phaser.GameObjects.Text[] = [];

      const optionValueLabels: Phaser.GameObjects.GameObject[][] = [];

      const inputsIcons: InputsIcons = {};

      const commonSettingKeys = Object.keys(this.setting)
        .slice(0, this.commonSettingsCount)
        .map(key => this.setting[key]);
      const specificBindingKeys = [...commonSettingKeys, ...Object.keys(config.settings)];
      const optionCursors = Object.values(
        Object.keys(this.settingDeviceDefaults)
          .filter(s => specificBindingKeys.includes(s))
          .map(k => this.settingDeviceDefaults[k]),
      );
      const settingFiltered = Object.keys(this.setting).filter(_key =>
        specificBindingKeys.includes(this.setting[_key]),
      );

      settingFiltered.forEach((setting, s) => {
        // Convert the setting key from format 'Key_Name' to 'Key name' for display.
        // TODO: IDK if this can be followed by both an underscore and a space, so leaving it as a regex matching both for now
        const i18nKey = toCamelCase(setting.replace(/ALT(_| )/, ""));

        const isLock = this.settingBlacklisted.includes(this.setting[setting]);
        const labelStyle = isLock ? TextStyle.SETTINGS_LOCKED : TextStyle.SETTINGS_LABEL;
        const isAlt = setting.includes("ALT");
        const labelText =
          i18next.t(`settings:${i18nKey}`, coopSettingLabel(i18nKey)) + (isAlt ? i18next.t("settings:alt") : "");
        settingLabels[s] = addTextObject(8, 28 + s * 16, labelText, labelStyle) //
          .setOrigin(0);
        optionsContainer.add(settingLabels[s]);

        const valueLabels: Phaser.GameObjects.GameObject[] = [];

        for (const [o, option] of this.settingDeviceOptions[this.setting[setting]].entries()) {
          if (bindingSettings.includes(this.setting[setting])) {
            if (o) {
              const valueLabel = addTextObject(0, 0, isLock ? "" : option, TextStyle.WINDOW) //
                .setOrigin(0);
              optionsContainer.add(valueLabel);
              valueLabels.push(valueLabel);
              continue;
            }
            const icon = globalScene.add
              .sprite(0, 0, this.textureOverride ? this.textureOverride : config.padType)
              .setOrigin(0, -0.15);
            inputsIcons[this.setting[setting]] = icon;
            optionsContainer.add(icon);
            valueLabels.push(icon);
            continue;
          }
          const valueLabelStyle =
            this.settingDeviceDefaults[this.setting[setting]] === o ? TextStyle.SETTINGS_SELECTED : TextStyle.WINDOW;
          const valueLabel = addTextObject(0, 0, option, valueLabelStyle) //
            .setOrigin(0);

          optionsContainer.add(valueLabel);

          valueLabels.push(valueLabel);
        }
        optionValueLabels.push(valueLabels);

        const totalWidth = optionValueLabels[s]
          .map(o => (o as Phaser.GameObjects.Text).width)
          .reduce((total, width) => (total += width), 0);

        const labelWidth = Math.max(130, settingLabels[s].displayWidth + 8);

        const totalSpace = 297 - labelWidth - totalWidth / 6;
        const optionSpacing = Math.floor(totalSpace / (optionValueLabels[s].length - 1));

        let xOffset = 0;

        for (const value of optionValueLabels[s]) {
          (value as Phaser.GameObjects.Text).setPositionRelative(settingLabels[s], labelWidth + xOffset, 0);
          xOffset += (value as Phaser.GameObjects.Text).width / 6 + optionSpacing;
        }
      });

      this.layout[config.padType].optionsContainer = optionsContainer;
      this.layout[config.padType].inputsIcons = inputsIcons;
      this.layout[config.padType].settingLabels = settingLabels;
      this.layout[config.padType].optionValueLabels = optionValueLabels;
      this.layout[config.padType].optionCursors = optionCursors;
      this.layout[config.padType].keys = specificBindingKeys;
      this.layout[config.padType].bindingSettings = bindingSettings;

      this.settingsContainer.add(optionsContainer);
    }

    this.scrollBar = new ScrollBar(
      this.optionsBg.width - 9,
      this.optionsBg.y + 5,
      4,
      this.optionsBg.height - 11,
      this.rowsToDisplay,
    );
    this.settingsContainer.add(this.scrollBar);

    ui.add(this.settingsContainer);

    this.pointerHitAreas = this.createPointerHitAreas(this.settingsContainer);
    // The settings screen covers everything, so a right click that misses every hit area lands here instead of on the
    // empty space handled by the global pointer router
    this.settingsContainer.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (pointer.rightButtonDown() && this.isPointerInputEnabled()) {
        this.processInput(Button.CANCEL);
      }
    });

    this.settingsContainer.setVisible(false);
  }

  /** Switch to the settings tab at the given index of {@linkcode settingsTabs} */
  private openTab(index: number): void {
    globalScene.ui.setMode(this.settingsTabs[index].mode);
  }

  /** Restore the default bindings of this screen's device (the Home key) */
  public resetBindingsToDefault(): void {
    globalScene.gameData.resetMappingToDefault(this.device);
    this.tabMenu?.updateIcons();
  }

  /**
   * Rebuild the pointer hit areas: tab titles and arrows, the visible rows and their values, and the bottom bar buttons.
   * Hovering a row selects it; clicking a row presses ACTION on it (assigns a binding), clicking a value of a cyclable
   * setting selects that value as LEFT / RIGHT would.
   */
  protected updatePointerHitAreas(): void {
    if (!this.pointerHitAreas || !this.active) {
      return;
    }

    const configs: PointerRowHitAreaConfig[] = getTabMenuHitAreas(
      this.tabMenu,
      index => this.onTabPointerActivate(index),
      () => this.onPointerAction(() => this.processInput(Button.CYCLE_FORM)),
      () => this.onPointerAction(() => this.processInput(Button.CYCLE_SHINY)),
    );

    if (this.layoutShown && this.optionsContainer && this.settingLabels && this.optionValueLabels) {
      const rowHeight = 16;
      const rowX = this.optionsBg.x + 4;
      const rowWidth = globalScene.scaledCanvas.width - (this.scrollBar.visible ? 16 : 10);
      for (let row = 0; row < this.rowsToDisplay; row++) {
        const settingIndex = this.scrollCursor + row;
        if (settingIndex >= this.settingLabels.length) {
          break;
        }
        const rowY = this.optionsBg.y + 4 + row * rowHeight;
        configs.push({
          x: rowX,
          y: rowY,
          width: rowWidth,
          height: rowHeight,
          onHover: () => this.onRowPointerHover(row),
          onActivate: () => this.onRowPointerActivate(row),
        });
        if (this.isCyclableSetting(this.getSettingAt(settingIndex))) {
          const values = this.optionValueLabels[settingIndex] as Phaser.GameObjects.Text[];
          configs.push(
            ...getRowValueHitAreas(values, this.optionsContainer.x, rowY, rowHeight, {
              onHover: () => this.onRowPointerHover(row),
              onActivate: valueIndex => this.onValuePointerActivate(row, valueIndex),
            }),
          );
        }
      }
    }

    for (const { objects, onClick } of this.actionBarButtons) {
      const bounds = getLocalBounds(...objects);
      configs.push({
        x: bounds.left - 2,
        y: this.actionsBg.y,
        width: bounds.right - bounds.left + 4,
        height: this.actionsBg.displayHeight,
        onActivate: () => this.onPointerAction(onClick),
      });
    }

    this.pointerHitAreas.setRows(configs);
  }

  private onTabPointerActivate(index: number): void {
    if (!this.isPointerInputEnabled() || index === this.tabMenu.selectedIndex) {
      return;
    }
    this.tabMenu.setIndex(index);
    this.getUi().playSelect();
    this.openTab(index);
  }

  private onPointerAction(action: () => void): void {
    if (this.isPointerInputEnabled()) {
      action();
    }
  }

  /** Select the given visible row (as UP / DOWN would) */
  private onRowPointerHover(row: number): void {
    if (this.isPointerInputEnabled() && this.setCursor(row)) {
      this.getUi().playSelect();
    }
  }

  /** Select the given visible row and press ACTION on it */
  private onRowPointerActivate(row: number): void {
    if (!this.isPointerInputEnabled()) {
      return;
    }
    this.setCursor(row);
    this.processInput(Button.ACTION);
  }

  /** Select the given visible row and give its setting the clicked value (as LEFT / RIGHT would) */
  private onValuePointerActivate(row: number, valueIndex: number): void {
    if (!this.isPointerInputEnabled()) {
      return;
    }
    const rowChanged = this.setCursor(row);
    const settingIndex = this.scrollCursor + row;
    const valueChanged = this.optionCursors[settingIndex] !== valueIndex;
    if (valueChanged) {
      this.setOptionCursor(settingIndex, valueIndex, true);
    }
    if (rowChanged || valueChanged) {
      this.getUi().playSelect();
    }
  }

  /** Scroll the rows by one (mouse wheel), without wrapping around */
  private onPointerWheel(direction: -1 | 1): void {
    if (!this.isPointerInputEnabled() || !this.layoutShown || !this.settingLabels) {
      return;
    }
    const maxScrollCursor = Math.max(this.settingLabels.length - this.rowsToDisplay, 0);
    this.setScrollCursor(Phaser.Math.Clamp(this.scrollCursor + direction, 0, maxScrollCursor));
  }

  /** The setting shown on the given row, the way {@linkcode processInput} reads it */
  private getSettingAt(settingIndex: number): MappingSettingName {
    return this.setting[Object.keys(this.setting)[settingIndex]];
  }

  /** Whether LEFT / RIGHT change the value of the given setting (it is not locked, and not a button binding) */
  private isCyclableSetting(setting: MappingSettingName | undefined): boolean {
    return setting != null && !this.settingBlacklisted.includes(setting) && !setting.includes("BUTTON_");
  }

  /**
   * @returns The active configuration for current device
   */
  protected getActiveConfig(): CustomInterfaceConfig | null {
    return globalScene.inputController.getActiveConfig(this.device);
  }

  /**
   * Update the bindings for the current active device configuration.
   */
  public updateBindings(): void {
    this.layout.keys().forEach(key => this.layout[key].optionsContainer.setVisible(false));
    const activeConfig = this.getActiveConfig();

    // Set the UI layout for the active configuration. If unsuccessful, exit the function early.
    // Note: `setLayout` is always invoked here (even when `activeConfig` is null) because it is
    // responsible for displaying the "no gamepad connected" fallback message in that case.
    if (!this.setLayout(activeConfig)) {
      this.layoutShown = false;
      this.updatePointerHitAreas();
      return;
    }
    this.layoutShown = true;

    this.keys.forEach((key, index) => {
      if (key === "enabled") {
        this.setOptionCursor(index, Number(!settings.gamepad[key]));
      }
    });

    // If the active configuration has no custom bindings set, exit the function early.
    // by default, if custom does not exists, a default is assigned to it
    // it only means the gamepad is not yet initalized
    if (!activeConfig.custom) {
      this.updatePointerHitAreas();
      return;
    }

    for (const elm of this.bindingSettings) {
      const icon = getIconWithSettingName(activeConfig, elm);
      if (icon) {
        this.inputsIcons[elm] //
          .setFrame(icon)
          .setAlpha(1);
      } else {
        this.inputsIcons[elm].alpha = 0;
      }
    }

    this.setCursor(this.cursor);
    this.setScrollCursor(this.scrollCursor);
    this.updatePointerHitAreas();
  }

  private updateNavigationDisplay(): void {
    for (const settingName of Object.keys(this.navigationIcons)) {
      if (specialIconKeys.includes(settingName)) {
        this.navigationIcons[settingName] //
          .setTexture("keyboard")
          .setFrame(specialIcons[settingName])
          .setAlpha(1);
        continue;
      }
      const inputController = globalScene.inputController;
      // cast is fine here. If it doesn't match, it will just return undefined
      const icon = inputController?.getIconForLatestInputRecorded(settingName as MappingSettingName);
      const type = inputController?.getLastSourceType();
      if (icon != null && type != null) {
        this.navigationIcons[settingName] //
          .setTexture(type)
          .setFrame(icon)
          .setAlpha(1);
      } else {
        this.navigationIcons[settingName].alpha = 0;
      }
    }
  }

  public override show(args: any[]): boolean {
    super.show(args);

    const { ui } = globalScene;

    const activeIndex = this.settingsTabs.findIndex(tab => tab.mode === ui.mode);
    if (activeIndex !== -1) {
      this.tabMenu.setIndex(activeIndex);
    }

    this.updateNavigationDisplay();
    this.tabMenu.updateIcons();
    this.updateBindings();

    this.settingsContainer.setVisible(true);
    this.resetScroll();

    ui.moveTo(this.settingsContainer, ui.length - 1);

    ui.hideTooltip();

    ensureCanvasContextMenuDisabled();
    this.pointerHitAreas?.setWheelHandler(direction => this.onPointerWheel(direction));
    this.updatePointerHitAreas();

    return true;
  }

  /**
   * Set the UI layout for the active device configuration.
   *
   * @param activeConfig - The active device configuration.
   * @returns Whether the layout was successfully applied.
   */
  protected setLayout(activeConfig: InterfaceConfig | null): activeConfig is InterfaceConfig {
    // Check if there is no active configuration (e.g., no gamepad connected).
    if (!activeConfig) {
      const layout = this.layout["noGamepads"];
      layout.optionsContainer.setVisible(true);
      return false;
    }
    const noGamepads = this.layout["noGamepads"];
    noGamepads?.optionsContainer?.setVisible(false);
    const configType = activeConfig.padType;

    const layout = this.layout[configType];
    this.keys = layout.keys;
    this.optionsContainer = layout.optionsContainer;
    this.optionsContainer.setVisible(true);
    this.settingLabels = layout.settingLabels;
    this.optionValueLabels = layout.optionValueLabels;
    this.optionCursors = layout.optionCursors;
    this.inputsIcons = layout.inputsIcons;
    this.bindingSettings = layout.bindingSettings;
    this.scrollBar.setTotalRows(layout.settingLabels.length);
    this.scrollBar.setScrollCursor(0);

    return true;
  }

  /**
   * Process the input for the given button.
   *
   * @param button - The button to process.
   * @returns Whether the input was processed successfully.
   */
  public override processInput(button: Button): boolean {
    const ui = this.getUi();
    let success = false;
    this.updateNavigationDisplay();

    if (button === Button.CANCEL) {
      success = true;
      globalScene.ui.revertMode();
    } else {
      const cursor = this.cursor + this.scrollCursor;
      const setting = this.setting[Object.keys(this.setting)[cursor]];
      switch (button) {
        case Button.ACTION:
          if (!this.optionCursors || !this.optionValueLabels) {
            return false; // TODO: is false correct as default? (previously was `undefined`)
          }
          if (this.settingBlacklisted.includes(setting) || !setting.includes("BUTTON_")) {
            success = false;
          } else {
            success = this.setSetting(setting, 1);
          }
          break;
        case Button.UP:
          if (!this.optionValueLabels) {
            return false;
          }
          if (cursor) {
            if (this.cursor) {
              success = this.setCursor(this.cursor - 1);
            } else {
              success = this.setScrollCursor(this.scrollCursor - 1);
            }
          } else {
            const successA = this.setCursor(this.rowsToDisplay - 1);
            const successB = this.setScrollCursor(this.optionValueLabels.length - this.rowsToDisplay);
            success = successA && successB;
          }
          break;
        case Button.DOWN:
          if (!this.optionValueLabels) {
            return false;
          }
          if (cursor < this.optionValueLabels.length - 1) {
            if (this.cursor < this.rowsToDisplay - 1) {
              success = this.setCursor(this.cursor + 1);
            } else if (this.scrollCursor < this.optionValueLabels.length - this.rowsToDisplay) {
              success = this.setScrollCursor(this.scrollCursor + 1);
            }
          } else {
            const successA = this.setCursor(0);
            const successB = this.setScrollCursor(0);
            success = successA && successB;
          }
          break;
        case Button.LEFT:
          if (!this.optionCursors || !this.optionValueLabels) {
            return false; // TODO: is false correct as default? (previously was `undefined`)
          }
          if (this.settingBlacklisted.includes(setting) || setting.includes("BUTTON_")) {
            success = false;
          } else {
            success = this.setOptionCursor(
              cursor,
              Phaser.Math.Wrap(this.optionCursors[cursor] - 1, 0, this.optionValueLabels[cursor].length),
              true,
            );
          }
          break;
        case Button.RIGHT:
          if (!this.optionCursors || !this.optionValueLabels) {
            return false; // TODO: is false correct as default? (previously was `undefined`)
          }
          if (this.settingBlacklisted.includes(setting) || setting.includes("BUTTON_")) {
            success = false;
          } else {
            success = this.setOptionCursor(
              cursor,
              Phaser.Math.Wrap(this.optionCursors[cursor] + 1, 0, this.optionValueLabels[cursor].length),
              true,
            );
          }
          break;
        case Button.CYCLE_FORM:
        case Button.CYCLE_SHINY:
          success = this.tabMenu.navigate(button);
          break;
      }
    }

    if (success) {
      ui.playSelect();
    }

    return success;
  }

  protected resetScroll(): void {
    this.cursorObj?.destroy();
    this.cursorObj = null;
    this.cursor = 0;
    this.setCursor(0);
    this.setScrollCursor(0);
    this.updateSettingsScroll();
  }

  /**
   * Set the cursor to the specified position.
   *
   * @param cursor - The cursor position to set.
   * @returns Whether the cursor was set successfully.
   */
  public override setCursor(cursor: number): boolean {
    const ret = super.setCursor(cursor);
    if (!this.optionsContainer) {
      return ret;
    }

    if (!this.cursorObj) {
      const cursorWidth = globalScene.scaledCanvas.width - (this.scrollBar.visible ? 16 : 10);
      this.cursorObj = globalScene.add
        .nineslice(0, 0, "summary_moves_cursor", undefined, cursorWidth, 16, 1, 1, 1, 1)
        .setOrigin(0);
      this.optionsContainer.add(this.cursorObj);
    }

    this.cursorObj.setPositionRelative(this.optionsBg, 4, 4 + (this.cursor + this.scrollCursor) * 16);

    return ret;
  }

  /**
   * Set the scroll cursor to the specified position.
   *
   * @param scrollCursor - The scroll cursor position to set.
   * @returns Whether the scroll cursor was set successfully.
   */
  public setScrollCursor(scrollCursor: number): boolean {
    if (scrollCursor === this.scrollCursor) {
      return false;
    }

    this.scrollCursor = scrollCursor;
    this.scrollBar.setScrollCursor(this.scrollCursor);

    this.updateSettingsScroll();

    this.setCursor(this.cursor);

    this.updatePointerHitAreas();

    return true;
  }

  /**
   * Set the option cursor to the specified position.
   *
   * @param settingIndex - The index of the setting.
   * @param cursor - The cursor position to set.
   * @param save - Whether to save the setting to local storage.
   * @returns Whether the option cursor was set successfully.
   */
  public setOptionCursor(settingIndex: number, cursor: number, save?: boolean): boolean {
    const setting = this.setting[Object.keys(this.setting)[settingIndex]];

    const lastCursor = this.optionCursors[settingIndex];

    // Check if the setting is not part of the bindings (i.e., it's a regular setting).
    if (!this.bindingSettings.includes(setting) && !setting.includes("BUTTON_")) {
      const lastValueLabel =
        this.optionValueLabels[settingIndex][lastCursor] ?? this.optionValueLabels[settingIndex][0];
      lastValueLabel.setColor(getTextColor(TextStyle.WINDOW));
      lastValueLabel.setShadowColor(getTextColor(TextStyle.WINDOW, true));

      this.optionCursors[settingIndex] = cursor;

      (this.optionValueLabels[settingIndex][cursor] ?? this.optionValueLabels[settingIndex][0])
        .setColor(getTextColor(TextStyle.SETTINGS_SELECTED))
        .setShadowColor(getTextColor(TextStyle.SETTINGS_SELECTED, true));
    }

    if (save) {
      this.setSetting(setting, cursor);
    }

    return true;
  }

  /** Update the scroll position of the settings UI. */
  private updateSettingsScroll(): void {
    if (!this.optionsContainer) {
      return;
    }

    this.optionsContainer.setY(-16 * this.scrollCursor);

    for (let s = 0; s < this.settingLabels.length; s++) {
      const visible = s >= this.scrollCursor && s < this.scrollCursor + this.rowsToDisplay;

      this.settingLabels[s].setVisible(visible);
      for (const option of this.optionValueLabels[s]) {
        option.setVisible(visible);
      }
    }
  }

  public override clear(): void {
    super.clear();

    this.settingsContainer.setVisible(false);

    this.eraseCursor();
    this.pointerHitAreas?.clear();
  }

  /** Erase the cursor from the UI. */
  private eraseCursor(): void {
    this.cursorObj?.destroy();

    this.cursorObj = null;
  }
}
