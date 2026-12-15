import { MAX_TERAS_PER_ARENA } from "#app/constants";
import { globalScene } from "#app/global-scene";
import { sendIntent } from "#coop/cosmetic/cosmetic-view";
import { coopSwitchFilter } from "#coop/decisions/control";
import { isCoop } from "#coop/session";
import { getTypeRgb } from "#data/type";
import { playerBattlerOf } from "#enums/battler-index";
import { Button } from "#enums/buttons";
import { Command } from "#enums/command";
import { PartyUiMode } from "#enums/party-ui-mode";
import { PokemonType } from "#enums/pokemon-type";
import { TextStyle } from "#enums/text-style";
import { UiMode } from "#enums/ui-mode";
import type { CommandPhase } from "#phases/command-phase";
import { PartyUiHandler } from "#ui/party-ui-handler";
import type { PointerHitAreaManager, PointerRowHitAreaConfig } from "#ui/pointer-hit-areas";
import { addTextObject } from "#ui/text";
import { UiHandler } from "#ui/ui-handler";
import { canTerastallize } from "#utils/pokemon-utils";
import i18next from "i18next";

export class CommandUiHandler extends UiHandler {
  private commandsContainer: Phaser.GameObjects.Container;
  private cursorObj: Phaser.GameObjects.Image | null;

  private teraButton: Phaser.GameObjects.Sprite;

  protected fieldIndex = 0;
  protected cursor2 = 0;

  private pointerHitAreas: PointerHitAreaManager;

  setup() {
    const ui = this.getUi();
    const commands = [
      i18next.t("commandUiHandler:fight"),
      i18next.t("commandUiHandler:ball"),
      i18next.t("commandUiHandler:pokemon"),
      i18next.t("commandUiHandler:run"),
    ];

    this.commandsContainer = globalScene.add.container(217, -38.7);
    this.commandsContainer.setName("commands");
    this.commandsContainer.setVisible(false);
    ui.add(this.commandsContainer);

    this.teraButton = globalScene.add
      .sprite(-32, 15, "button_tera")
      .setName("terastallize-button")
      .setScale(1.3)
      .setFrame("fire")
      .setRenderNodeRole("Submitter", globalScene.spriteSubmitter, {
        tone: [0.0, 0.0, 0.0, 0.0],
        ignoreTimeTint: true,
        teraColor: getTypeRgb(PokemonType.FIRE),
        isTerastallized: false,
      })
      .setRenderNodeRole("BatchHandler", globalScene.spriteBatchHandler);
    this.commandsContainer.add(this.teraButton);

    for (let c = 0; c < commands.length; c++) {
      const commandText = addTextObject(
        c % 2 === 0 ? 0 : 55.8,
        c < 2 ? 0 : 16,
        commands[c],
        TextStyle.WINDOW_BATTLE_COMMAND,
      );
      commandText.setName(commands[c]);
      this.commandsContainer.add(commandText);
    }

    this.pointerHitAreas = this.createPointerHitAreas(this.commandsContainer);
  }

  show(args: any[]): boolean {
    super.show(args);

    this.fieldIndex = args.length > 0 ? (args[0] as number) : 0;

    this.commandsContainer.setVisible(true);

    let commandPhase: CommandPhase;
    const currentPhase = globalScene.phaseManager.getCurrentPhase();
    if (currentPhase.is("CommandPhase")) {
      commandPhase = currentPhase;
    } else {
      commandPhase = globalScene.phaseManager.getStandbyPhase() as CommandPhase;
    }

    if (this.canTera()) {
      this.teraButton.setVisible(true);
      this.teraButton.setFrame(PokemonType[globalScene.getPlayerField()[this.fieldIndex].getTeraType()].toLowerCase());
    } else {
      this.teraButton.setVisible(false);
      if (this.getCursor() === Command.TERA) {
        this.setCursor(Command.FIGHT);
      }
    }
    this.toggleTeraButton();

    const pokemonName = commandPhase.getPokemon().getNameToRender({ prependFormName: false });
    // Co-op (D16): back at the command menu, nothing is chosen yet
    sendIntent(commandPhase.getPokemon().id, null, null);
    const messageHandler = this.getUi().getMessageHandler();
    messageHandler.bg.setVisible(true);
    messageHandler.commandWindow.setVisible(true);
    messageHandler.movesWindowContainer.setVisible(false);
    messageHandler.message.setWordWrapWidth(this.canTera() ? 910 : 1110);
    messageHandler.showText(i18next.t("commandUiHandler:actionMessage", { pokemonName }), { delay: 0 });

    if (this.getCursor() === Command.POKEMON) {
      this.setCursor(Command.FIGHT);
    } else {
      this.setCursor(this.getCursor());
    }

    this.updatePointerHitAreas();

    return true;
  }

  /** Rebuild the invisible pointer hit areas over the four commands and (when usable) the Tera button */
  private updatePointerHitAreas(): void {
    const configs: PointerRowHitAreaConfig[] = [Command.FIGHT, Command.BALL, Command.POKEMON, Command.RUN].map(
      command => ({
        x: (command % 2 === 1 ? 55.8 : 0) - 8,
        y: (command >= 2 ? 16 : 0) - 1,
        // (the right column's stays inside the window: its hover box frames it, D49)
        width: command % 2 === 1 ? 52 : 56,
        height: 16,
        onHover: () => this.selectCommandWithPointer(command),
        onActivate: () => {
          if (this.isPointerInputEnabled()) {
            this.selectCommandWithPointer(command);
            this.processInput(Button.ACTION);
          }
        },
      }),
    );

    if (this.canTera()) {
      configs.push({
        x: this.teraButton.x - 12,
        y: this.teraButton.y - 12,
        width: 24,
        height: 24,
        onHover: () => this.selectCommandWithPointer(Command.TERA),
        onActivate: () => {
          if (this.isPointerInputEnabled()) {
            this.selectCommandWithPointer(Command.TERA);
            this.processInput(Button.ACTION);
          }
        },
      });
    }

    this.pointerHitAreas.setRows(configs);
  }

  /** Move the selection to the command under the pointer, like the d-pad would */
  private selectCommandWithPointer(command: Command): void {
    if (!this.isPointerInputEnabled()) {
      return;
    }
    if (this.setCursor(command)) {
      this.getUi().playSelect();
    }
    this.toggleTeraButton();
  }

  processInput(button: Button): boolean {
    const ui = this.getUi();

    let success = false;

    const cursor = this.getCursor();

    if (button === Button.CANCEL || button === Button.ACTION) {
      if (button === Button.ACTION) {
        switch (cursor) {
          // Fight
          case Command.FIGHT:
            ui.setMode(UiMode.FIGHT, (globalScene.phaseManager.getCurrentPhase() as CommandPhase).getFieldIndex());
            success = true;
            break;
          // Ball
          case Command.BALL:
            ui.setModeWithoutClear(UiMode.BALL);
            success = true;
            break;
          // Pokemon
          case Command.POKEMON:
            ui.setMode(
              UiMode.PARTY,
              PartyUiMode.SWITCH,
              (globalScene.phaseManager.getCurrentPhase() as CommandPhase).getPokemon().getFieldIndex(),
              null,
              isCoop()
                ? coopSwitchFilter(
                    (globalScene.phaseManager.getCurrentPhase() as CommandPhase).getPokemon().getFieldIndex(),
                    "voluntary",
                    PartyUiHandler.FilterNonFainted,
                  )
                : PartyUiHandler.FilterNonFainted,
            );
            success = true;
            break;
          // Run
          case Command.RUN:
            (globalScene.phaseManager.getCurrentPhase() as CommandPhase).handleCommand(Command.RUN, 0);
            success = true;
            break;
          case Command.TERA:
            ui.setMode(
              UiMode.FIGHT,
              (globalScene.phaseManager.getCurrentPhase() as CommandPhase).getFieldIndex(),
              Command.TERA,
            );
            success = true;
            break;
        }
      } else {
        (globalScene.phaseManager.getCurrentPhase() as CommandPhase).cancel();
      }
    } else {
      switch (button) {
        case Button.UP:
          if (cursor === Command.POKEMON || cursor === Command.RUN) {
            success = this.setCursor(cursor - 2);
          }
          break;
        case Button.DOWN:
          if (cursor === Command.FIGHT || cursor === Command.BALL) {
            success = this.setCursor(cursor + 2);
          }
          break;
        case Button.LEFT:
          if (cursor === Command.BALL || cursor === Command.RUN) {
            success = this.setCursor(cursor - 1);
          } else if ((cursor === Command.FIGHT || cursor === Command.POKEMON) && this.canTera()) {
            success = this.setCursor(Command.TERA);
            this.toggleTeraButton();
          }
          break;
        case Button.RIGHT:
          if (cursor === Command.FIGHT || cursor === Command.POKEMON) {
            success = this.setCursor(cursor + 1);
          } else if (cursor === Command.TERA) {
            success = this.setCursor(Command.FIGHT);
            this.toggleTeraButton();
          }
          break;
      }
    }

    if (success) {
      ui.playSelect();
    }

    return success;
  }

  canTera(): boolean {
    // (our field: the third slot of a battle of three of ours is after the enemies on the whole field, co-op D40)
    const activePokemon = globalScene.getPlayerField()[this.fieldIndex];
    const currentTeras = globalScene.arena.playerTerasUsed;
    const canTera = activePokemon.isPlayer() && canTerastallize(activePokemon);
    // A Tera an earlier slot of ours chose this turn
    const plannedTera = [0, 1]
      .filter(slot => slot < this.fieldIndex)
      .filter(
        slot => globalScene.currentBattle.preTurnCommands[playerBattlerOf(slot)]?.command === Command.TERA,
      ).length;
    return canTera && currentTeras + plannedTera < MAX_TERAS_PER_ARENA;
  }

  toggleTeraButton() {
    this.teraButton.setRenderNodeRole("Submitter", globalScene.spriteSubmitter, {
      tone: [0.0, 0.0, 0.0, 0.0],
      ignoreTimeTint: true,
      teraColor: getTypeRgb(globalScene.getPlayerField()[this.fieldIndex].getTeraType()),
      isTerastallized: this.getCursor() === Command.TERA,
    });
  }

  getCursor(): number {
    return this.fieldIndex ? this.cursor2 : this.cursor;
  }

  setCursor(cursor: number): boolean {
    const changed = this.getCursor() !== cursor;
    if (changed) {
      if (this.fieldIndex) {
        this.cursor2 = cursor;
      } else {
        this.cursor = cursor;
      }
    }

    if (!this.cursorObj) {
      this.cursorObj = globalScene.add.image(0, 0, "cursor");
      this.commandsContainer.add(this.cursorObj);
    }

    if (cursor === Command.TERA) {
      this.cursorObj.setVisible(false);
    } else {
      this.cursorObj.setPosition(-5 + (cursor % 2 === 1 ? 56 : 0), 8 + (cursor >= 2 ? 16 : 0));
      this.cursorObj.setVisible(true);
    }

    return changed;
  }

  clear(): void {
    super.clear();
    this.pointerHitAreas.clear();
    this.getUi().getMessageHandler().commandWindow.setVisible(false);
    this.commandsContainer.setVisible(false);
    this.getUi().getMessageHandler().clearText();
    this.eraseCursor();
  }

  eraseCursor(): void {
    if (this.cursorObj) {
      this.cursorObj.destroy();
    }
    this.cursorObj = null;
  }
}
