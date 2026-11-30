import { globalScene } from "#app/global-scene";
import { Button } from "#enums/buttons";
import { TextStyle } from "#enums/text-style";
import type { MappingSettingName } from "#types/inputs";
import { specialIconKeys, specialIcons } from "#ui/special-icons";
import { addTextObject, setTextStyle } from "#ui/text";
import { addWindow } from "#ui/ui-theme";
import Phaser from "phaser";

/**
 * A reusable UI container that manages tab-based navigation.
 *
 * It supports button navigation (e.g., `CYCLE_FORM`/`CYCLE_SHINY`) and updates the visual state of the tabs.
 */
export class TabMenu extends Phaser.GameObjects.Container {
  private static readonly CENTERED_LABEL_LEFT_BOUNDARY = 24;
  private static readonly CENTERED_LABEL_RIGHT_BOUNDARY = 24;
  /** Co-op fork (D53): the least room between two labels before some are left out */
  private static readonly MIN_LABEL_GAP = 8;

  public selectedIndex = 0;

  private readonly labels: string[];
  private readonly headerTitles: Phaser.GameObjects.Text[] = [];
  private readonly navigationIcons: Partial<Record<MappingSettingName, Phaser.GameObjects.Sprite>> = {};

  /**
   * Callback executed whenever the user navigates to a new tab.
   * @param tabIndex - The index of the newly selected tab.
   */
  private readonly onChangeCallback: (tabIndex: number) => void;

  constructor(x: number, y: number, width: number, labels: string[], onChange: (tabIndex: number) => void) {
    super(globalScene, x, y);

    this.labels = labels;
    this.onChangeCallback = onChange;

    const headerBg = addWindow(0, 0, width, 24) //
      .setOrigin(0);
    this.add(headerBg);
    this.width = headerBg.width;
    this.height = headerBg.height;

    const iconPreviousTab = globalScene.add //
      .sprite(8, 4, "keyboard")
      .setOrigin(0, -0.1)
      .setPositionRelative(headerBg, 8, 4);
    this.navigationIcons["BUTTON_CYCLE_FORM"] = iconPreviousTab;

    const iconNextTab = globalScene.add //
      .sprite(0, 0, "keyboard")
      .setOrigin(0, -0.1)
      .setPositionRelative(headerBg, headerBg.width - 20, 4);
    this.navigationIcons["BUTTON_CYCLE_SHINY"] = iconNextTab;

    for (const label of this.labels) {
      const labelText = addTextObject(0, 4, label, TextStyle.SETTINGS_LABEL_NAVBAR).setOrigin(0);
      this.add(labelText);
      this.headerTitles.push(labelText);
    }
    this.layoutLabels();

    this.add(iconPreviousTab);
    this.add(iconNextTab);

    this.updateTabs();
  }

  private updateTabs(): void {
    for (const [index, title] of this.headerTitles.entries()) {
      setTextStyle(title, index === this.selectedIndex ? TextStyle.SETTINGS_SELECTED : TextStyle.SETTINGS_LABEL_NAVBAR);
    }
    // Co-op fork (D53): which labels fit depends on the selected one
    this.layoutLabels();
  }

  public updateIcons(): void {
    for (const settingName of Object.keys(this.navigationIcons)) {
      if (specialIconKeys?.includes(settingName)) {
        this.navigationIcons[settingName] //
          .setTexture("keyboard")
          .setFrame(specialIcons[settingName])
          .setAlpha(1);
        continue;
      }
      const { inputController } = globalScene;
      const icon = inputController?.getIconForLatestInputRecorded(settingName as MappingSettingName);
      const type = inputController?.getLastSourceType();
      if (icon != null && type != null) {
        this.navigationIcons[settingName].setTexture(type).setFrame(icon).setAlpha(1);
      } else {
        this.navigationIcons[settingName].alpha = 0;
      }
    }
    this.layoutLabels();
  }

  private layoutLabels(): void {
    const leftBoundary = TabMenu.CENTERED_LABEL_LEFT_BOUNDARY;
    const availableWidth = this.width - leftBoundary - TabMenu.CENTERED_LABEL_RIGHT_BOUNDARY;
    const shown = this.labelsThatFit(availableWidth);
    for (const title of this.headerTitles) {
      title.setVisible(shown.includes(title));
    }
    const textWidth = shown.reduce((total, label) => total + label.displayWidth, 0);
    const gapCount = Math.max(shown.length - 1, 0);
    const labelSpacing = gapCount > 0 ? Math.max(0, (availableWidth - textWidth) / gapCount) : 0;
    const groupWidth = textWidth + gapCount * labelSpacing;
    const startX = leftBoundary + (availableWidth - groupWidth) / 2;

    let currentX = startX;
    for (const title of shown) {
      title.setX(currentX);
      currentX += title.displayWidth + labelSpacing;
    }
  }

  /**
   * Co-op fork (D53): every label when they all fit, else as many as fit around the selected one (the previous and next
   * tab buttons reach the others)
   */
  private labelsThatFit(availableWidth: number): Phaser.GameObjects.Text[] {
    const titles = this.headerTitles;
    const widthOf = (from: number, to: number): number =>
      titles.slice(from, to + 1).reduce((total, label) => total + label.displayWidth, 0)
      + (to - from) * TabMenu.MIN_LABEL_GAP;
    if (titles.length === 0 || widthOf(0, titles.length - 1) <= availableWidth) {
      return titles;
    }
    const selected = Math.min(Math.max(this.selectedIndex, 0), titles.length - 1);
    let from = selected;
    let to = selected;
    for (let grew = true; grew; ) {
      grew = false;
      if (to + 1 < titles.length && widthOf(from, to + 1) <= availableWidth) {
        to++;
        grew = true;
      }
      if (from > 0 && widthOf(from - 1, to) <= availableWidth) {
        from--;
        grew = true;
      }
    }
    return titles.slice(from, to + 1);
  }

  public setIndex(index: number): void {
    this.selectedIndex = index;
    this.updateTabs();
  }

  public navigate(button: Button): boolean {
    if (button === Button.CYCLE_FORM) {
      this.selectedIndex = this.selectedIndex === 0 ? this.labels.length - 1 : this.selectedIndex - 1;
    } else if (button === Button.CYCLE_SHINY) {
      this.selectedIndex = this.selectedIndex === this.labels.length - 1 ? 0 : this.selectedIndex + 1;
    } else {
      return false;
    }

    this.updateTabs();
    this.onChangeCallback(this.selectedIndex);
    return true;
  }
}
