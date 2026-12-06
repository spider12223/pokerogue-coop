import { timedEventManager } from "#app/global-event-manager";
import { globalScene } from "#app/global-scene";
import { hasDebugBiome } from "#coop/debug/hooks";
import { HARDCORE_MILESTONES, isHardcoreRun } from "#coop/rules/hardcore";
import { isLoneEnemy } from "#coop/rules/me-run";
import { modifierTypes } from "#data/data-lists";
import { BattleType } from "#enums/battle-type";
import type { BattlerIndex } from "#enums/battler-index";
import { ClassicFixedBossWaves } from "#enums/fixed-boss-waves";
import { ModifierTier } from "#enums/modifier-tier";
import { handleMysteryEncounterVictory } from "#mystery-encounters/encounter-phase-utils";
import { PokemonPhase } from "#phases/pokemon-phase";

export class VictoryPhase extends PokemonPhase {
  public readonly phaseName = "VictoryPhase";

  /** If true, indicates that the phase is intended for EXP purposes only, and not to continue a battle to next phase */
  private readonly isExpOnly: boolean;

  constructor(battlerIndex: BattlerIndex | number, isExpOnly = false) {
    super(battlerIndex);

    this.isExpOnly = isExpOnly;
  }

  public override start(): void {
    super.start();

    const isMysteryEncounter = globalScene.currentBattle.isBattleMysteryEncounter();

    // update Pokemon defeated count except for MEs that disable it
    if (!isMysteryEncounter || !globalScene.currentBattle.mysteryEncounter?.preventGameStatsUpdates) {
      globalScene.gameData.gameStats.pokemonDefeated++;
    }

    // Co-op (D29): the lone wild Pokémon of an encounter battle, made stronger, gives double the EXP
    const lone = isMysteryEncounter && isLoneEnemy(this.getPokemon());
    const expValue = this.getPokemon().getExpValue() * (lone ? 2 : 1);
    globalScene.applyPartyExp(expValue, true);

    if (isMysteryEncounter) {
      handleMysteryEncounterVictory(false, this.isExpOnly);
      if (lone && !this.isExpOnly) {
        // ... and the money of a trainer win
        globalScene.phaseManager.unshiftNew("MoneyRewardPhase", 1);
      }
      this.end();
      return;
    }

    // TODO: clean this up a bit - this shouldn't use `.find`; invert conditional and use early return
    if (
      !globalScene
        .getEnemyParty()
        .find(p => (globalScene.currentBattle.battleType === BattleType.WILD ? p.isOnField() : !p?.isFainted()))
      && !globalScene.phaseManager.hasPhaseOfType("TrainerVictoryPhase") // temporary hotfix
    ) {
      globalScene.phaseManager.pushNew("BattleEndPhase", true);
      if (globalScene.currentBattle.battleType === BattleType.TRAINER) {
        globalScene.phaseManager.pushNew("TrainerVictoryPhase");
      }

      const gameMode = globalScene.gameMode;
      const currentWaveIndex = globalScene.currentBattle.waveIndex;

      if (gameMode.isEndless || !gameMode.isWaveFinal(currentWaveIndex)) {
        // Co-op (D55): a Hardcore run's milestone: the host cashes out or goes on, before anything else of the wave's end
        if (isHardcoreRun() && HARDCORE_MILESTONES.includes(currentWaveIndex)) {
          globalScene.phaseManager.pushNew("CoopCashOutPhase");
        }
        globalScene.phaseManager.pushNew("EggLapsePhase");
        if (gameMode.isClassic) {
          switch (currentWaveIndex) {
            case ClassicFixedBossWaves.EVIL_BOSS_2:
              // Should get Lock Capsule on 165 before shop phase so it can be used in the rewards shop
              globalScene.phaseManager.pushNew("ModifierRewardPhase", modifierTypes.LOCK_CAPSULE);
              break;
          }

          // Get event modifiers for this wave
          const fixedRewards = timedEventManager.getFixedBattleEventRewards(currentWaveIndex);

          for (const fixedReward of fixedRewards) {
            let reward = fixedReward;
            const existingItem = globalScene.modifiers.find(m => m.type.id === reward);
            if (existingItem && existingItem.getStackCount() + 1 > existingItem.getMaxStackCount()) {
              const tier = existingItem.type.getOrInferTier();
              if (!tier) {
                console.warn(`Modifier ${reward} is at max stacks but has no tier.`);
                break;
              }
              reward = `${ModifierTier[tier]}_BALL` as keyof typeof modifierTypes;
            }
            globalScene.phaseManager.pushNew("ModifierRewardPhase", modifierTypes[reward]);
          }
        }

        if (currentWaveIndex % 10) {
          globalScene.phaseManager.pushNew(
            "SelectModifierPhase",
            undefined,
            undefined,
            gameMode.getFixedBattle(currentWaveIndex)?.customModifierRewardSettings,
          );
        } else if (gameMode.isDaily) {
          globalScene.phaseManager.pushNew("ModifierRewardPhase", modifierTypes.EXP_CHARM);
          if (currentWaveIndex > 10 && !gameMode.isWaveFinal(currentWaveIndex)) {
            globalScene.phaseManager.pushNew("ModifierRewardPhase", modifierTypes.GOLDEN_POKEBALL);
          }
        } else {
          const superExpWave = gameMode.isEndless ? 10 : globalScene.offsetGym ? 0 : 20;
          if (gameMode.isEndless && currentWaveIndex === 10) {
            globalScene.phaseManager.pushNew("ModifierRewardPhase", modifierTypes.EXP_SHARE);
          }
          if (gameMode.isClassic && currentWaveIndex === 10) {
            globalScene.phaseManager.pushNew("ModifierRewardPhase", modifierTypes.EXP_CHARM);
          }
          if (currentWaveIndex <= 750 && (currentWaveIndex <= 500 || currentWaveIndex % 30 === superExpWave)) {
            globalScene.phaseManager.pushNew(
              "ModifierRewardPhase",
              currentWaveIndex % 30 !== superExpWave || currentWaveIndex > 250
                ? modifierTypes.EXP_CHARM
                : modifierTypes.SUPER_EXP_CHARM,
            );
          }
          if (currentWaveIndex <= 150 && !(currentWaveIndex % 50)) {
            globalScene.phaseManager.pushNew("ModifierRewardPhase", modifierTypes.GOLDEN_POKEBALL);
          }
          if (gameMode.isEndless && !(currentWaveIndex % 50)) {
            globalScene.phaseManager.pushNew(
              "ModifierRewardPhase",
              currentWaveIndex % 250 ? modifierTypes.VOUCHER_PLUS : modifierTypes.VOUCHER_PREMIUM,
            );
            globalScene.phaseManager.pushNew("AddEnemyBuffModifierPhase");
          }
        }

        // Co-op (D42): or the host's debug menu chose a biome
        if (gameMode.hasRandomBiomes || globalScene.isNewBiome() || hasDebugBiome()) {
          globalScene.phaseManager.pushNew("SelectBiomePhase");
        }

        globalScene.phaseManager.pushNew("NewBattlePhase");
      } else {
        globalScene.currentBattle.battleType = BattleType.CLEAR;
        globalScene.score += gameMode.getClearScoreBonus();
        globalScene.updateScoreText();
        globalScene.phaseManager.pushNew("GameOverPhase", true);
      }
    }

    this.end();
  }
}
