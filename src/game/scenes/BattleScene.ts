import Phaser from 'phaser';

// Sprites opcionais: qualquer PNG colocado em assets/sprites pode ser carregado sem import manual.
const optionalMonsterSprites = import.meta.glob('../../assets/sprites/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

// Fundos opcionais por faixa: colocar faixa-1.png e faixa-2.png em assets/backgrounds.
const optionalRegionBackgrounds = import.meta.glob('../../assets/backgrounds/*.{png,jpg,jpeg,jfif}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
import warriorSprite from '../../assets/sprites/warrior.png';
import assassinSprite from '../../assets/sprites/assassin.png';
import archerSprite from '../../assets/sprites/archer.png';
import mageSprite from '../../assets/sprites/mage.png';
import clericSprite from '../../assets/sprites/cleric.png';
import cultistSprite from '../../assets/sprites/cultist.png';
import insaneSprite from '../../assets/sprites/insane.png';
import acolyteSprite from '../../assets/sprites/acolyte.png';
import deformedDevoteeSprite from '../../assets/sprites/deformed-devotee.png';
import shadowCreatureSprite from '../../assets/sprites/shadow-creature.png';
import abyssalScaledSprite from '../../assets/sprites/abyssal-scaled.png';
import scaledGuardianSprite from '../../assets/sprites/scaled-guardian.png';
import rlyehHorrorSprite from '../../assets/sprites/rlyeh-horror.png';
import abyssIdolSprite from '../../assets/sprites/abyss-idol.png';
import {
  BOARD_COLS,
  BOARD_HEIGHT,
  BOARD_MARGIN,
  BOARD_ROWS,
  BOARD_WIDTH,
  COLORS,
  GAME_HEIGHT,
  GAME_WIDTH,
  SYMBOL_FONT,
  TILE_SIZE,
  cellToPixel,
  footprintCenterPixel,
} from '../config';
import { positionsEqual, sizeOf, unitCells } from '../core/board';
import { SIZE_1X1 } from '../data/sizes';
import type { Campaign, CampaignStatus } from '../core/Campaign';
import type { GameState } from '../core/GameState';
import type {
  AbilityEffect,
  AbilityPreview,
  DamageEvent,
  GameEvent,
  HealEvent,
  Position,
  Unit,
} from '../types';

const OBSTACLE_COLOR = 0x475569;
const OBSTACLE_BORDER = 0x94a3b8;

/** Cores dos destaques: casas que podem ser escolhidas, área afetada e escolha atual. */
const PREVIEW_SELECTABLE = 0x38bdf8;
const PREVIEW_EFFECT = 0xf97316;
const PREVIEW_CHOSEN = 0xfacc15;

/** Cor do clarão que cada habilidade deixa na área afetada. */
const EFFECT_COLORS: Record<AbilityEffect['id'], number> = {
  stomp: 0xfacc15,
  ambush: 0xa78bfa,
  'piercing-shot': 0xf97316,
  fireball: 0xef4444,
  exura: 0x4ade80,
  telegraph: 0xef4444,
  'orochi-sweep': 0xf97316,
};

/** Casas ameaçadas por um golpe anunciado de chefe. */
const THREAT_COLOR = 0xef4444;

/** Pausa entre as ações da resolução (heróis atacando, monstros agindo), para dar tempo de ver. */
const STEP_DELAY_MS = 420;

/** Telas de fim de andar/campanha desenhadas sobre o tabuleiro. */
const END_SCREENS: Record<
  Exclude<CampaignStatus, 'fighting'>,
  { title: string; color: string; subtitle: string }
> = {
  'floor-cleared': {
    title: 'ANDAR CONCLUÍDO!',
    color: '#4ade80',
    subtitle: 'Clique em "Avançar" no painel para descer ao próximo andar.',
  },
  completed: {
    title: 'CAMPANHA CONCLUÍDA!',
    color: '#facc15',
    subtitle: 'Você venceu a campanha! Reinicie pelo painel para começar uma nova expedição.',
  },
  defeated: {
    title: 'DERROTA',
    color: '#ef4444',
    subtitle: 'Todos os heróis caíram. Reinicie a campanha no painel para tentar de novo.',
  },
};

interface UnitView {
  container: Phaser.GameObjects.Container;
  hpBar: Phaser.GameObjects.Graphics;
  /** Posição e largura da barra de vida (variam com o tamanho da peça: chefes são maiores). */
  barY: number;
  barWidth: number;
  /** Triângulo que indica a direção em que a unidade está virada (só para quem ataca "na direção virada"). */
  facingMarker: Phaser.GameObjects.Graphics | null;
  /** "Zz" exibido enquanto a unidade está atordoada. */
  stunMarker: Phaser.GameObjects.Text;
  /** Último HP sincronizado, para detectar ressurreição mesmo antes do fade de morte terminar. */
  previousHp: number;
}

export class BattleScene extends Phaser.Scene {
  private readonly campaign: Campaign;
  private readonly gameState: GameState;
  private readonly syncEncounterOnCreate: boolean;
  private readonly onCooperativeAction?: (action: import('../core/GameState').CooperativeBattleAction) => void;
  private readonly canCooperativeAct?: () => boolean;
  private readonly onCooperativeRoundComplete?: () => void;
  private readonly onCooperativeReady?: () => void;
  private readonly onCooperativeStateChange?: () => void;
  private cooperativeResolutionStarted = false;
  private readonly unitViews = new Map<string, UnitView>();
  private obstacleObjects: Phaser.GameObjects.Rectangle[] = [];
  private boardTiles: { tile: Phaser.GameObjects.Rectangle; col: number; row: number }[] = [];
  private boardBackground: Phaser.GameObjects.Image | null = null;
  private overlay!: Phaser.GameObjects.Graphics;
  private outcomeOverlay!: Phaser.GameObjects.Container;
  private outcomeTitle!: Phaser.GameObjects.Text;
  private outcomeSubtitle!: Phaser.GameObjects.Text;
  private outcomeReward!: Phaser.GameObjects.Text;
  /** Aviso fixo abaixo do tabuleiro enquanto houver golpe de chefe anunciado. */
  private threatText!: Phaser.GameObjects.Text;
  private hoverCell: Position | null = null;
  /** Monstro selecionado para consultar a área do próximo ataque normal. */
  private threatPreviewUid: string | null = null;
  private unsubscribe: (() => void) | null = null;
  /** Temporizador do próximo passo da resolução do turno (null quando não há resolução). */
  private stepTimer: Phaser.Time.TimerEvent | null = null;
  /** Identifica o último efeito apresentado para não repetir o mesmo snapshot entre jogadores. */
  private lastEffectPresentationKey: string | null = null;
  private disposed = false;

  constructor(
    campaign: Campaign,
    syncEncounterOnCreate = true,
    onCooperativeAction?: (action: import('../core/GameState').CooperativeBattleAction) => void,
    canCooperativeAct?: () => boolean,
    onCooperativeRoundComplete?: () => void,
    onCooperativeReady?: () => void,
    onCooperativeStateChange?: () => void,
  ) {
    super({ key: 'BattleScene' });
    this.campaign = campaign;
    this.gameState = campaign.battle;
    this.syncEncounterOnCreate = syncEncounterOnCreate;
    this.onCooperativeAction = onCooperativeAction;
    this.canCooperativeAct = canCooperativeAct;
    this.onCooperativeRoundComplete = onCooperativeRoundComplete;
    this.onCooperativeReady = onCooperativeReady;
    this.onCooperativeStateChange = onCooperativeStateChange;
  }

  /** O líder chama antes de iniciar a fase dos monstros; o callback dispara ao terminar a animação. */
  markCooperativeResolutionStarted(): void {
    this.cooperativeResolutionStarted = true;
  }

  preload(): void {
    this.load.image('hero-warrior', warriorSprite);
    this.load.image('hero-assassin', assassinSprite);
    this.load.image('hero-archer', archerSprite);
    this.load.image('hero-mage', mageSprite);
    this.load.image('hero-cleric', clericSprite);
    this.load.image('monster-cultist', cultistSprite);
    this.load.image('monster-insane', insaneSprite);
    this.load.image('monster-acolyte', acolyteSprite);
    this.load.image('monster-deformed-devotee', deformedDevoteeSprite);
    this.load.image('monster-shadow-creature', shadowCreatureSprite);
    this.load.image('monster-abyssal-scaled', abyssalScaledSprite);
    this.load.image('monster-scaled-guardian', scaledGuardianSprite);
    this.load.image('monster-rlyeh-horror', rlyehHorrorSprite);
    this.load.image('monster-abyss-idol', abyssIdolSprite);
    for (const [path, url] of Object.entries(optionalMonsterSprites)) {
      const filename = path.split('/').pop()?.replace(/\.png$/i, '');
      if (!filename) continue;

      // Corrige nomes legados que foram salvos com pequenos erros de digitação.
      const spriteAliases: Record<string, string> = {
        'chesire-cat': 'cheshire-cat',
        'giant-catterpillar': 'giant-caterpillar',
      };
      const textureName = spriteAliases[filename] ?? filename;
      this.load.image(`monster-${textureName}`, url);
    }
    for (const [path, url] of Object.entries(optionalRegionBackgrounds)) {
      const filename = path.split('/').pop()?.replace(/\.(png|jpe?g|jfif)$/i, '').toLowerCase();
      if (/^faixa-[1-9]$/.test(filename ?? '')) {
        this.load.image(`background-${filename}`, url);
      }
    }
  }

  create(): void {
    // Sincroniza a equipe selecionada antes de criar as peças e antes de assinar eventos.
    // Assim, a cena nova já nasce com o encontro correto e a cena anterior não recebe eventos.
    if (this.syncEncounterOnCreate) this.campaign.syncActiveEncounter();
    this.drawBoard();
    this.drawObstacles();

    // Camada de destaques (movimentos válidos, seleção, hover) abaixo das peças.
    this.overlay = this.add.graphics().setDepth(1);

    this.buildUnitViews();

    this.createOutcomeOverlay();
    this.createThreatText();

    this.disposed = false;
    this.unsubscribe = this.gameState.subscribe((event) => {
      // Ignore notifications delivered while Phaser is shutting this scene down.
      if (this.disposed || !this.sys.isActive() || !this.outcomeTitle?.active) return;
      this.onStateChange(event);
      if (this.onCooperativeStateChange && (event === 'resolving' || event === 'step' || event === 'turn' || event === 'over' || event === 'sync')) {
        this.onCooperativeStateChange();
      }
    });
    // ESC cancela a escolha de alvo de uma habilidade.
    this.input.keyboard?.on('keydown-ESC', this.handleEscape, this);

    const disposeScene = () => {
      this.disposed = true;
      this.input.keyboard?.off('keydown-ESC', this.handleEscape, this);
      this.cancelStep();
      this.unsubscribe?.();
      this.unsubscribe = null;
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, disposeScene);
    this.events.once(Phaser.Scenes.Events.DESTROY, disposeScene);

    this.refresh(false);
    // Uma restauração pode ocorrer no meio da resolução; retoma a fila de ações sem esperar novo clique.
    if (this.gameState.isResolving) this.scheduleStep();
    this.onCooperativeReady?.();
  }

  // ---------- Tabuleiro ----------

  private drawBoard(): void {
    this.refreshBoardBackground();
    const frame = this.add.rectangle(
      BOARD_MARGIN + BOARD_WIDTH / 2,
      BOARD_MARGIN + BOARD_HEIGHT / 2,
      BOARD_WIDTH + 10,
      BOARD_HEIGHT + 10,
      0x100b08,
      1,
    );
    frame.setStrokeStyle(4, 0x76563a, 1);

    for (let row = 0; row < BOARD_ROWS; row++) {
      for (let col = 0; col < BOARD_COLS; col++) {
        const cell: Position = { col, row };
        const { x, y } = cellToPixel(cell);
        const tile = this.add.rectangle(x, y, TILE_SIZE, TILE_SIZE, 0x211811, 1);
        this.boardTiles.push({ tile, col, row });
        tile.setStrokeStyle(2, 0x100b08, 1);
        tile.setInteractive({ useHandCursor: true });
        tile.on('pointerdown', () => this.handleCellClick(cell));
        tile.on('pointerover', () => {
          this.hoverCell = cell;
          this.drawOverlay();
        });
        tile.on('pointerout', () => {
          if (this.hoverCell && positionsEqual(this.hoverCell, cell)) {
            this.hoverCell = null;
            this.drawOverlay();
          }
        });

        // Casa em estilo de placa medieval: moldura de madeira, rebordo metálico
        // e pedra escura no centro. A variação é fixa por coordenada.
        const plate = this.add.graphics().setDepth(0);
        const left = x - TILE_SIZE / 2 + 3;
        const top = y - TILE_SIZE / 2 + 3;
        const tone = (col * 7 + row * 11) % 5;
        const stone = [0x514b43, 0x49443d, 0x575047, 0x4b463f, 0x554e45][tone];
        plate.fillStyle(0x100b08, 1).fillRoundedRect(left + 2, top + 3, TILE_SIZE - 6, TILE_SIZE - 6, 8);
        plate.fillStyle(0x302015, 1).fillRoundedRect(left, top, TILE_SIZE - 8, TILE_SIZE - 8, 8);
        plate.lineStyle(3, 0x806044, 1).strokeRoundedRect(left + 1, top + 1, TILE_SIZE - 10, TILE_SIZE - 10, 7);
        plate.lineStyle(2, 0x21150e, 1).strokeRoundedRect(left + 6, top + 6, TILE_SIZE - 20, TILE_SIZE - 20, 5);
        plate.fillStyle(0x6b5036, 1).fillRoundedRect(left + 9, top + 9, TILE_SIZE - 26, TILE_SIZE - 26, 5);
        plate.fillStyle(stone, 1).fillRoundedRect(left + 13, top + 13, TILE_SIZE - 34, TILE_SIZE - 34, 4);
        plate.lineStyle(2, 0x28221c, 1).strokeRoundedRect(left + 13, top + 13, TILE_SIZE - 34, TILE_SIZE - 34, 4);
        // Reflexo de luz nas bordas superiores e pequenos desgastes na pedra.
        plate.lineStyle(2, 0xa17b52, 0.75);
        plate.lineBetween(left + 13, top + 16, left + TILE_SIZE - 25, top + 16);
        plate.lineBetween(left + 12, top + 17, left + 12, top + TILE_SIZE - 27);
        plate.lineStyle(1, 0x29251f, 0.55);
        for (let mark = 0; mark < 7; mark++) {
          const px = left + 19 + ((col * 17 + row * 13 + mark * 23) % 53);
          const py = top + 20 + ((row * 19 + col * 11 + mark * 29) % 49);
          plate.lineBetween(px, py, px + 3 + (mark % 3), py + (mark % 2 === 0 ? 2 : -2));
        }
        // Cantoneiras de bronze envelhecido, como placas de pedra de uma masmorra.
        plate.lineStyle(2, 0xb18a54, 0.9);
        const corner = 12;
        plate.lineBetween(left + 14, top + 14, left + 14 + corner, top + 14);
        plate.lineBetween(left + 14, top + 14, left + 14, top + 14 + corner);
        plate.lineBetween(left + TILE_SIZE - 26, top + 14, left + TILE_SIZE - 26 - corner, top + 14);
        plate.lineBetween(left + TILE_SIZE - 26, top + 14, left + TILE_SIZE - 26, top + 14 + corner);
        plate.lineBetween(left + 14, top + TILE_SIZE - 26, left + 14 + corner, top + TILE_SIZE - 26);
        plate.lineBetween(left + 14, top + TILE_SIZE - 26, left + 14, top + TILE_SIZE - 26 - corner);
        plate.lineBetween(left + TILE_SIZE - 26, top + TILE_SIZE - 26, left + TILE_SIZE - 26 - corner, top + TILE_SIZE - 26);
        plate.lineBetween(left + TILE_SIZE - 26, top + TILE_SIZE - 26, left + TILE_SIZE - 26, top + TILE_SIZE - 26 - corner);
        // Rebites nos quatro cantos da moldura.
        plate.fillStyle(0x17100b, 1);
        for (const [dx, dy] of [[10, 10], [TILE_SIZE - 21, 10], [10, TILE_SIZE - 21], [TILE_SIZE - 21, TILE_SIZE - 21]]) {
          plate.fillCircle(left + dx, top + dy, 2.2);
          plate.fillStyle(0xb08a5c, 0.85).fillCircle(left + dx - 0.6, top + dy - 0.6, 0.8);
          plate.fillStyle(0x17100b, 1);
        }
      }
    }
  }

  private refreshBoardBackground(): void {
    const floor = this.campaign.floorNumber;
    const filename = floor >= 1 && floor <= 10 ? 'faixa-1' : floor >= 11 && floor <= 20 ? 'faixa-2' : floor >= 21 && floor <= 30 ? 'faixa-3' : floor >= 31 && floor <= 40 ? 'faixa-4' : floor >= 41 && floor <= 50 ? 'faixa-5' : floor >= 51 && floor <= 60 ? 'faixa-6' : floor >= 61 && floor <= 70 ? 'faixa-7' : floor >= 71 && floor <= 80 ? 'faixa-8' : floor >= 81 && floor <= 90 ? 'faixa-9' : null;

    if (this.boardBackground) {
      this.boardBackground.destroy();
      this.boardBackground = null;
    }

    const container = this.game.canvas.parentElement as HTMLElement | null;
    const backgroundEntry = filename
      ? Object.entries(optionalRegionBackgrounds).find(([path]) =>
          path.toLowerCase().endsWith(`/${filename}.jfif`) ||
          path.toLowerCase().endsWith(`/${filename}.jpg`) ||
          path.toLowerCase().endsWith(`/${filename}.jpeg`) ||
          path.toLowerCase().endsWith(`/${filename}.png`))
      : undefined;

    if (!container) return;

    // A folha de estilos do tabuleiro declara um background com !important;
    // por isso, a imagem regional também precisa ser aplicada com prioridade.
    if (backgroundEntry) {
      container.style.setProperty('background-image', `url("${backgroundEntry[1]}")`, 'important');
      container.style.setProperty('background-position', 'center', 'important');
      container.style.setProperty('background-repeat', 'no-repeat', 'important');
      container.style.setProperty('background-size', 'cover', 'important');
    } else {
      container.style.removeProperty('background-image');
      container.style.removeProperty('background-position');
      container.style.removeProperty('background-repeat');
      container.style.removeProperty('background-size');
    }
  }

  private refreshBoardPalette(): void {
    const floor = this.campaign.floorNumber;
    const regionTwo = floor >= 11 && floor <= 20;
    const regionThree = floor >= 21 && floor <= 30;
    const regionFour = floor >= 31 && floor <= 40;
    const regionFive = floor >= 41 && floor <= 50;
    const regionSix = floor >= 51 && floor <= 60;
    const regionSeven = floor >= 61 && floor <= 70;
    const regionEight = floor >= 71 && floor <= 80;
    const regionNine = floor >= 81 && floor <= 90;
    for (const { tile, col, row } of this.boardTiles) {
      const even = (col + row) % 2 === 0;
      const color = regionTwo
        ? (even ? 0x090909 : 0x8b0000)
        : regionThree
          ? (even ? 0xffffff : 0xe5e7eb)
          : regionFour
            ? (even ? 0x312e81 : 0x7e22ce)
            : regionFive
              ? (even ? 0x365314 : 0x854d0e)
              : regionSix
                ? (even ? 0x78350f : 0xd97706)
                : regionSeven
                  ? (even ? 0x334155 : 0x0f766e)
                  : regionEight
                    ? (even ? 0x78350f : 0xfacc15)
                    : regionNine
                      ? (even ? 0x1e3a8a : 0x7f1d1d)
                      : (even ? COLORS.tileLight : COLORS.tileDark);
      tile.setFillStyle(color, 0.3);
    }
  }

  /** Obstáculos da batalha atual (a lista é vazia na primeira batalha). */
  private drawObstacles(): void {
    for (const cell of this.gameState.obstacles) {
      const { x, y } = cellToPixel(cell);
      const obstacle = this.add
        .rectangle(x, y, TILE_SIZE - 16, TILE_SIZE - 16, OBSTACLE_COLOR)
        .setStrokeStyle(3, OBSTACLE_BORDER)
        .setDepth(0.5); // acima das casas, abaixo dos destaques (1) e das peças (2)
      this.obstacleObjects.push(obstacle);
    }
  }

  /** Uma peça para cada unidade, inclusive as que cairão em combate (só ficam ocultas). */
  private buildUnitViews(): void {
    for (const unit of this.gameState.roster) {
      this.unitViews.set(unit.uid, this.createUnitView(unit));
    }
  }

  /**
   * Novo encontro (próximo andar) ou reinício da campanha: troca peças e obstáculos pelos do
   * encontro atual. Cada peça é destruída uma vez e recriada, então nada fica duplicado.
   */
  private rebuildUnits(): void {
    this.cancelStep();
    this.threatPreviewUid = null;
    for (const view of this.unitViews.values()) {
      this.tweens.killTweensOf(view.container);
      view.container.destroy();
    }
    this.unitViews.clear();

    for (const obstacle of this.obstacleObjects) obstacle.destroy();
    this.obstacleObjects = [];
    this.refreshBoardBackground();
    this.refreshBoardPalette();

    this.drawObstacles();
    this.buildUnitViews();
    this.refresh(false);
  }

  // ---------- Input ----------

  private readonly handleEscape = (): void => {
    this.gameState.cancelAbility();
  };

  private handleCellClick(cell: Position): void {
    // Só a vez do jogador aceita cliques: durante a resolução do turno e depois da
    // vitória ou derrota o tabuleiro fica travado.
    if (this.gameState.phase !== 'player') return;
    if (this.onCooperativeAction && this.canCooperativeAct && !this.canCooperativeAct()) return;

    // Escolhendo alvo de uma habilidade: o clique escolhe (a prévia aparece; confirmar é no painel).
    if (this.gameState.targeting) {
      this.gameState.chooseAbilityCell(cell);
      return;
    }

    const unit = this.gameState.getUnitAt(cell);

    if (unit) {
      if (unit.definition.team === 'hero') {
        this.threatPreviewUid = null;
        this.gameState.toggleSelection(unit.uid);
      } else {
        this.gameState.clearSelection();
        this.threatPreviewUid = this.threatPreviewUid === unit.uid ? null : unit.uid;
        this.drawOverlay();
      }
      return;
    }

    this.threatPreviewUid = null;
    if (this.gameState.selectedUnit) {
      if (this.onCooperativeAction) {
        if (this.gameState.getValidMoves(this.gameState.selectedUnit).some((move) => move.col === cell.col && move.row === cell.row)) {
          this.onCooperativeAction({ type: 'move', destination: { ...cell } });
        }
        return;
      }
      if (this.gameState.moveSelectedUnit(cell)) return;
    }

    this.gameState.clearSelection();
    this.drawOverlay();
  }

  private onStateChange(event: GameEvent): void {
    switch (event) {
      case 'select':
      case 'targeting':
        this.refresh(false);
        break;
      case 'reset':
      case 'encounter':
        this.rebuildUnits();
        break;
      case 'sync':
        // Snapshot do mesmo andar: preserva as posições visuais anteriores e interpola
        // monstros/heróis até as novas casas, em vez de destruir e recriar as peças.
        this.refresh(true);
        this.playEffects();
        this.pulseActor();
        break;
      case 'resolving':
        // O jogador acabou de agir (moveu ou usou habilidade): mostra o resultado e agenda o
        // primeiro passo. Os efeitos da habilidade já estão em lastDamage/lastHealing/lastEffect.
        this.refresh(true);
        this.playEffects();
        this.scheduleStep();
        break;
      case 'step':
        this.refresh(true);
        this.playEffects();
        this.pulseActor();
        break;
      case 'turn':
        this.refresh(true);
        this.playEffects();
        this.pulseActor();
        if (this.cooperativeResolutionStarted && !this.gameState.isResolving) {
          this.cooperativeResolutionStarted = false;
          this.onCooperativeRoundComplete?.();
        }
        break;
      case 'over':
        this.refresh(true);
        if (this.cooperativeResolutionStarted && !this.gameState.isResolving) {
          this.cooperativeResolutionStarted = false;
          this.onCooperativeRoundComplete?.();
        }
        break;
    }
  }

  // ---------- Resolução do turno ----------

  /** Agenda o próximo passo; enquanto houver resolução, cada passo agenda o seguinte. */
  private scheduleStep(): void {
    this.cancelStep();
    this.stepTimer = this.time.delayedCall(STEP_DELAY_MS, () => {
      this.stepTimer = null;
      this.gameState.step();
      if (this.gameState.isResolving) {
        this.scheduleStep();
      }
    });
  }

  private cancelStep(): void {
    this.stepTimer?.remove(false);
    this.stepTimer = null;
  }

  /** Mostra os efeitos uma única vez, mesmo quando o snapshot é retransmitido aos demais jogadores. */
  private playEffects(): void {
    const lastAbilityUse = [...this.gameState.log].reverse().find(
      (entry) => entry.kind === 'ability' && entry.message.includes(' usou '),
    )?.message ?? null;
    const presentationKey = JSON.stringify([
      this.gameState.lastDamage,
      this.gameState.lastHealing,
      this.gameState.lastEffect,
      lastAbilityUse,
    ]);
    if (presentationKey === this.lastEffectPresentationKey) return;
    this.lastEffectPresentationKey = presentationKey;

    this.showDamageEvents(this.gameState.lastDamage);
    this.showHealEvents(this.gameState.lastHealing);
    const effect = this.gameState.lastEffect;
    if (effect) this.flashArea(effect);
  }

  /** Anéis e partículas mágicas marcam a origem e o destino do teleporte do Gato Mistério. */
  private spawnCheshireTeleportBurst(x: number, y: number, color: number): void {
    const burst = this.add.graphics().setDepth(3);
    burst.lineStyle(4, color, 0.95);
    burst.strokeCircle(0, 0, 18);
    burst.lineStyle(2, 0xffffff, 0.8);
    burst.strokeCircle(0, 0, 9);
    burst.setPosition(x, y).setScale(0.35).setAlpha(0.95);

    this.tweens.add({
      targets: burst,
      scale: 2.1,
      alpha: 0,
      duration: 360,
      ease: 'Cubic.Out',
      onComplete: () => burst.destroy(),
    });

    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI * 2 * i) / 8;
      const particle = this.add.circle(
        x + Math.cos(angle) * 12,
        y + Math.sin(angle) * 12,
        4,
        color,
        1,
      ).setDepth(3);
      this.tweens.add({
        targets: particle,
        x: x + Math.cos(angle) * 42,
        y: y + Math.sin(angle) * 42,
        alpha: 0,
        scale: 0.2,
        duration: 300,
        ease: 'Cubic.Out',
        onComplete: () => particle.destroy(),
      });
    }
  }

  /** Efeito de ressurreição: energia verde parte da Cuca e envolve o servo que retorna. */
  private playCucaResurrection(x: number, y: number, cucaX: number, cucaY: number): void {
    const beam = this.add.graphics().setDepth(4);
    beam.lineStyle(5, 0x65ff65, 0.9).lineBetween(cucaX, cucaY, x, y);
    beam.setAlpha(0);
    this.tweens.add({ targets: beam, alpha: 0.9, duration: 180, yoyo: true, hold: 120, onComplete: () => beam.destroy() });
    const circle = this.add.graphics().setDepth(4);
    circle.lineStyle(4, 0x7cff4f, 0.95).strokeCircle(0, 0, 16);
    circle.setPosition(x, y).setScale(0.25).setAlpha(0.95);
    this.tweens.add({ targets: circle, scale: 2.2, alpha: 0, duration: 520, ease: 'Cubic.Out', onComplete: () => circle.destroy() });
    for (let i = 0; i < 12; i++) {
      const angle = (Math.PI * 2 * i) / 12;
      const particle = this.add.circle(x + Math.cos(angle) * 24, y + Math.sin(angle) * 24, 4, i % 2 === 0 ? 0x8dff55 : 0xd7ff9a, 1).setDepth(5);
      this.tweens.add({ targets: particle, x: x + Math.cos(angle) * 5, y: y + Math.sin(angle) * 5 - 22, alpha: 0, scale: 0.25, duration: 480, ease: 'Cubic.Out', onComplete: () => particle.destroy() });
    }
  }
  /** Destaca quem acabou de agir com um pequeno "pulso" na peça. */
  private pulseActor(): void {
    const actor = this.gameState.lastActor;
    if (!actor) return;
    const view = this.unitViews.get(actor.uid);
    if (!view) return;
    this.tweens.add({ targets: view.container, scale: 1.18, duration: 120, yoyo: true });
  }

  // ---------- Peças ----------

  private createUnitView(unit: Unit): UnitView {
    const def = unit.definition;
    const container = this.add.container(0, 0).setDepth(2);

    // Chefes continuam maiores; os heróis usam sprites PNG.
    // Entidade 2×2: o corpo ocupa visualmente as 4 casas (quadrado grande com anel ciano).
    const rank = def.team === 'monster' ? (def.rank ?? 'normal') : 'normal';
    const span = sizeOf(def).width;
    const large = span > 1;
    const size = large ? span * TILE_SIZE - 20 : rank === 'boss' ? 78 : rank === 'mini-boss' ? 72 : 66;
    const half = size / 2;
    const children: Phaser.GameObjects.GameObject[] = [];

    if (def.team === 'hero') {
      const heroTextures: Record<string, string> = {
        warrior: 'hero-warrior',
        assassin: 'hero-assassin',
        archer: 'hero-archer',
        mage: 'hero-mage',
        cleric: 'hero-cleric',
      };
      const texture = heroTextures[def.id];
      if (texture) {
        // Contorno escuro e filete bronze para separar o sprite das placas de pedra.
        const outline = this.add.graphics();
        outline.lineStyle(7, 0x100b08, 1).strokeRoundedRect(-37, -41, 74, 74, 8);
        outline.lineStyle(2, 0xc39a62, 0.95).strokeRoundedRect(-35, -39, 70, 70, 6);
        children.push(outline);
        children.push(this.add.image(0, -4, texture).setDisplaySize(64 * span, 64 * span));
      }
    } else {
      const monsterTextures: Record<string, string> = {
        cultist: 'monster-cultist',
        insane: 'monster-insane',
        acolyte: 'monster-acolyte',
        'deformed-devotee': 'monster-deformed-devotee',
        'shadow-creature': 'monster-shadow-creature',
        'abyssal-scaled': 'monster-abyssal-scaled',
        'scaled-guardian': 'monster-scaled-guardian',
        'rlyeh-horror': 'monster-rlyeh-horror',
        'abyss-idol': 'monster-abyss-idol',
        'vampiric-thrall': 'monster-vampiric-thrall',
        'blood-bat': 'monster-blood-bat',
        'night-hunter': 'monster-night-hunter',
        'blood-knight': 'monster-blood-knight',
        werewolf: 'monster-werewolf',
        inverno: 'monster-inverno',
        'the-seventh': 'monster-o-setimo',
        harpy: 'monster-harpy',
        skeleton: 'monster-skeleton',
        satyr: 'monster-satyr',
        medusa: 'monster-medusa',
        cyclops: 'monster-cyclops',
        gorgon: 'monster-medusa',
        minotaur: 'monster-minotaur',
        hades: 'monster-hades',
        'underworld-hound': 'monster-underworld-hound',
        'underworld-wraith': 'monster-underworld-wraith',
        'card-soldier': 'monster-card-soldier',
        'white-rabbit': 'monster-white-rabbit',
        'giant-caterpillar': 'monster-giant-caterpillar',
        'mad-mushroom': 'monster-mad-mushroom',
        'thorn-plant': 'monster-thorn-plant',
        'cheshire-cat': 'monster-cheshire-cat',
        'queen-of-hearts': 'monster-queen-of-hearts',
      };
      // Todo monstro aceita sprite automaticamente: salve <id-do-monstro>.png em assets/sprites.
      // Mantemos aliases para IDs antigos cujo arquivo usa um nome legado.
      const genericTexture = `monster-${def.id}`;
      const texture = this.textures.exists(genericTexture) ? genericTexture : monsterTextures[def.id];
      if (texture && this.textures.exists(texture)) {
        const spriteSize = large ? size : rank === 'mini-boss' ? 72 : rank === 'boss' ? 78 : 64;
        children.push(this.add.image(0, -4, texture).setDisplaySize(spriteSize, spriteSize));
        if (rank !== 'normal') {
          const border = this.add.graphics();
          const borderColor = rank === 'boss' ? 0xc084fc : 0xfacc15;
          border.lineStyle(rank === 'boss' ? 5 : 4, borderColor, 0.95);
          border.strokeRoundedRect(-half, -4 - half, size, size, 12);
          if (large) {
            border.lineStyle(2, 0x67e8f9, 0.9);
            border.strokeRoundedRect(-half + 7, -4 - half + 7, size - 14, size - 14, 10);
          }
          children.push(border);
        }
      } else {
        // Fallback para monstros antigos que ainda não possuem sprite.
        const body = this.add.graphics();
        const border = rank === 'boss' ? 0xc084fc : rank === 'mini-boss' ? 0xfacc15 : COLORS.monsterBorder;
        body.fillStyle(def.color, 1).fillRoundedRect(-half, -4 - half, size, size, 12);
        body.lineStyle(rank === 'normal' ? 3 : 5, border, 1).strokeRoundedRect(-half, -4 - half, size, size, 12);
        if (rank === 'boss') body.lineStyle(2, 0xc084fc, 0.5).strokeRoundedRect(-half - 4, -4 - half - 4, size + 8, size + 8, 16);
        if (large) body.lineStyle(3, 0x67e8f9, 0.9).strokeRoundedRect(-half + 8, -4 - half + 8, size - 16, size - 16, 14);
        const symbol = this.add.text(0, -4, def.symbol, {
          fontFamily: SYMBOL_FONT,
          fontSize: `${large ? 84 : rank === 'boss' ? 46 : rank === 'mini-boss' ? 42 : 38}px`,
          color: '#ffffff',
          resolution: 2,
        }).setOrigin(0.5);
        children.push(body, symbol);
      }
    }    const hpBar = this.add.graphics();
    const stunMarker = this.add
      .text(half - 7, -half - 7, 'Zz', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '22px',
        fontStyle: 'bold',
        color: '#facc15',
        stroke: '#000000',
        strokeThickness: 4,
        resolution: 2,
      })
      .setOrigin(0.5)
      .setVisible(false);

    let facingMarker: Phaser.GameObjects.Graphics | null = null;
    if (def.attack.directions === 'facing' || def.id === 'medusa') {
      // Triângulo apontando para a direita; a rotação o aponta para onde a unidade olha.
      facingMarker = this.add.graphics();
      facingMarker.fillStyle(0xffffff, 1).fillTriangle(28, -7, 40, 0, 28, 7);
      facingMarker.setPosition(0, -4);
      children.push(facingMarker);
    }

    children.push(hpBar, stunMarker);
    container.add(children);
    return {
      container,
      hpBar,
      barY: half + 3,
      barWidth: 60 + (size - 66),
      facingMarker,
      stunMarker,
      previousHp: unit.hp,
    };
  }

  private drawHpBar(view: UnitView, unit: Unit): void {
    const width = view.barWidth;
    const height = 6;
    const x = -width / 2;
    const y = view.barY;
    const ratio = Math.max(0, Math.min(1, unit.hp / unit.maxHp));
    const color = ratio > 0.5 ? COLORS.hpHigh : ratio > 0.25 ? COLORS.hpMid : COLORS.hpLow;

    view.hpBar.clear();
    view.hpBar.fillStyle(0x000000, 0.6).fillRect(x, y, width, height);
    view.hpBar.fillStyle(color, 1).fillRect(x, y, width * ratio, height);
  }

  private updateFacing(view: UnitView, unit: Unit): void {
    if (!view.facingMarker) return;
    view.facingMarker.setRotation(Math.atan2(unit.facing.row, unit.facing.col));
  }

  /** Sincroniza peças, resultado e destaques com o estado atual. */
  private refresh(animate: boolean): void {
    for (const unit of this.gameState.roster) {
      let view = this.unitViews.get(unit.uid);
      if (!view) {
        view = this.createUnitView(unit);
        this.unitViews.set(unit.uid, view);
        if (animate && unit.hp > 0) {
          view.container.setAlpha(0);
          this.tweens.add({ targets: view.container, alpha: 1, duration: 220, ease: 'Cubic.Out' });
        }
      }

      const container = view.container;
      const { x, y } = footprintCenterPixel(unit.position, sizeOf(unit.definition));
      const moved = container.x !== x || container.y !== y;

      this.tweens.killTweensOf(container);
      container.setScale(1);

      if (unit.hp > 0) {
        const wasDead = view.previousHp <= 0;
        if (animate && wasDead && unit.definition.team === 'monster') {
          const cuca = this.gameState.monsters.find((candidate) => candidate.definition.id === 'cuca');
          const source = cuca && cuca.uid !== unit.uid ? this.unitViews.get(cuca.uid)?.container : undefined;
          if (source) this.playCucaResurrection(x, y, source.x, source.y);
        }
        container.setVisible(true);
        if (animate && moved && unit.definition.id === 'cheshire-cat') {
          // O gato não atravessa o tabuleiro visualmente: desaparece na origem e reaparece no destino.
          const originX = container.x;
          const originY = container.y;
          this.spawnCheshireTeleportBurst(originX, originY, 0xa78bfa);
          container.setAlpha(1);
          this.tweens.add({
            targets: container,
            alpha: 0,
            scale: 0.12,
            duration: 190,
            ease: 'Cubic.In',
            onComplete: () => {
              if (!container.active || this.disposed) return;
              container.setPosition(x, y).setAlpha(0).setScale(0.12);
              this.spawnCheshireTeleportBurst(x, y, 0xe9d5ff);
              this.tweens.add({
                targets: container,
                alpha: 1,
                scale: 1,
                duration: 240,
                ease: 'Back.Out',
              });
            },
          });
        } else if (animate && moved) {
          container.setAlpha(1).setScale(1);
          this.tweens.add({ targets: container, x, y, duration: 180, ease: 'Cubic.Out' });
        } else {
          container.setAlpha(1).setScale(1).setPosition(x, y);
        }
      } else if (container.visible) {
        // Unidade derrotada: some do tabuleiro (e deixa de ocupar casa no GameState).
        if (animate) {
          this.tweens.add({
            targets: container,
            x,
            y,
            alpha: 0,
            duration: 300,
            delay: 150,
            onComplete: () => {
              container.setVisible(false);
            },
          });
        } else {
          container.setVisible(false);
        }
      }

      view.previousHp = unit.hp;
      this.drawHpBar(view, unit);
      this.updateFacing(view, unit);
      view.stunMarker
        .setText(
          unit.petrified ? '🗿'
            : (unit.sinfulChainsTurns ?? 0) > 0 ? `⛓${unit.sinfulChainsTurns}`
              : (unit.poisonedTurns ?? 0) > 0 ? `☠${unit.poisonedTurns}`
                : (unit.trappedTurns ?? 0) > 0 ? `🕳${unit.trappedTurns}`
                  : 'Zz',
        )
        .setColor(
          unit.petrified ? '#67e8f9'
            : (unit.sinfulChainsTurns ?? 0) > 0 ? '#c084fc'
              : (unit.poisonedTurns ?? 0) > 0 ? '#4ade80'
                : (unit.trappedTurns ?? 0) > 0 ? '#f59e0b'
                  : '#facc15',
        )
        .setVisible(
          unit.hp > 0 && (
            unit.stunned ||
            Boolean(unit.petrified) ||
            (unit.sinfulChainsTurns ?? 0) > 0 ||
            (unit.poisonedTurns ?? 0) > 0 ||
            (unit.trappedTurns ?? 0) > 0
          ),
        );
    }

    this.updateOutcomeOverlay();
    this.updateThreatText();
    this.drawOverlay();
  }

  // ---------- Dano e resultado ----------

  /** Centro (em pixels) do alvo de um golpe/cura: usa o tamanho da unidade atingida. */
  private eventCenter(targetUid: string, anchor: Position): { x: number; y: number } {
    const unit = this.gameState.roster.find((candidate) => candidate.uid === targetUid);
    return footprintCenterPixel(anchor, unit ? sizeOf(unit.definition) : SIZE_1X1);
  }

  private showDamageEvents(events: readonly DamageEvent[]): void {
    events.forEach((event, index) => {
      const { x, y } = this.eventCenter(event.targetUid, event.position);
      this.time.delayedCall(index * 140, () => this.spawnDamageText(x, y, event.amount));
    });
  }

  private showHealEvents(events: readonly HealEvent[]): void {
    events.forEach((event, index) => {
      const { x, y } = this.eventCenter(event.targetUid, event.position);
      this.time.delayedCall(index * 140, () => this.spawnFloatingText(x, y, `+${event.amount}`, '#bbf7d0', '#14532d'));
    });
  }

  /** Clarão colorido sobre a área afetada pela habilidade, que some em instantes. */
  private flashArea(effect: AbilityEffect): void {
    const flash = this.add.graphics().setDepth(4);
    if (effect.id === 'orochi-sweep') {
      effect.cells.forEach((cell, index) => this.time.delayedCall(Math.floor(index / 3) * 150, () => {
        const { x, y } = cellToPixel(cell);
        const slice = this.add.graphics().setDepth(4);
        slice.fillStyle(EFFECT_COLORS[effect.id], 0.72).fillRect(x - TILE_SIZE / 2 + 2, y - TILE_SIZE / 2 + 2, TILE_SIZE - 4, TILE_SIZE - 4);
        this.tweens.add({ targets: slice, alpha: 0, duration: 420, onComplete: () => slice.destroy() });
      }));
      return;
    }
    flash.fillStyle(EFFECT_COLORS[effect.id], 0.6);
    for (const cell of effect.cells) { const { x, y } = cellToPixel(cell); flash.fillRect(x - TILE_SIZE / 2 + 2, y - TILE_SIZE / 2 + 2, TILE_SIZE - 4, TILE_SIZE - 4); }
    this.tweens.add({ targets: flash, alpha: 0, duration: 700, onComplete: () => flash.destroy() });
  }

  private spawnDamageText(x: number, y: number, amount: number): void {
    this.spawnFloatingText(x, y, `-${amount}`, '#fecaca', '#7f1d1d');
  }

  private spawnFloatingText(x: number, y: number, label: string, color: string, stroke: string): void {
    const text = this.add
      .text(x, y - 20, label, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '28px',
        fontStyle: 'bold',
        color,
        stroke,
        strokeThickness: 5,
        resolution: 2,
      })
      .setOrigin(0.5)
      .setDepth(5);

    this.tweens.add({
      targets: text,
      y: y - 60,
      alpha: 0,
      duration: 800,
      ease: 'Cubic.Out',
      onComplete: () => {
        text.destroy();
      },
    });
  }

  private createOutcomeOverlay(): void {
    const background = this.add
      .rectangle(0, 0, BOARD_WIDTH, 170, 0x0b1220, 0.9)
      .setStrokeStyle(3, COLORS.selection);

    this.outcomeTitle = this.add
      .text(0, -22, '', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '64px',
        fontStyle: 'bold',
        color: '#facc15',
        resolution: 2,
      })
      .setOrigin(0.5);

    this.outcomeSubtitle = this.add
      .text(0, 25, '', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '18px',
        color: '#cbd5e1',
        align: 'center',
        wordWrap: { width: BOARD_WIDTH - 40 },
        resolution: 2,
      })
      .setOrigin(0.5, 0);

    // Painel escuro atrás das recompensas para separar o texto do cenário.
    const rewardBackdrop = this.add
      .rectangle(0, 91, BOARD_WIDTH - 64, 58, 0x020617, 0.94)
      .setStrokeStyle(1, 0xfacc15, 0.45);

    this.outcomeReward = this.add
      .text(0, 75, '', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '16px',
        fontStyle: 'bold',
        color: '#fde68a',
        align: 'center',
        wordWrap: { width: BOARD_WIDTH - 64 },
        resolution: 2,
        shadow: { offsetX: 0, offsetY: 1, color: '#000000', blur: 5, fill: true },
      })
      .setOrigin(0.5, 0);

    this.outcomeOverlay = this.add
      .container(GAME_WIDTH / 2, GAME_HEIGHT / 2, [background, this.outcomeTitle, this.outcomeSubtitle, rewardBackdrop, this.outcomeReward])
      .setDepth(10)
      .setVisible(false);
  }

  /** Mensagem de preparação do golpe, na margem de baixo do tabuleiro (escondida sem ameaça). */
  private createThreatText(): void {
    this.threatText = this.add
      .text(GAME_WIDTH / 2, BOARD_MARGIN + BOARD_HEIGHT + 21, '', {
        fontFamily: SYMBOL_FONT,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#fca5a5',
        align: 'center',
        wordWrap: { width: BOARD_WIDTH },
        resolution: 2,
      })
      .setOrigin(0.5)
      .setVisible(false);
  }

  private updateThreatText(): void {
    const pending = this.gameState.pendingTelegraphs;
    if (pending.length === 0) {
      this.threatText.setVisible(false);
      return;
    }
    const intent = pending[0];
    this.threatText
      .setText(`⚠ ${intent.bossName} está preparando ${intent.attackName}! As casas em vermelho serão atingidas.`)
      .setVisible(true);
  }

  private updateOutcomeOverlay(): void {
    const status = this.campaign.status;
    if (status === 'fighting') {
      this.outcomeOverlay.setVisible(false);
      return;
    }

    const screen = END_SCREENS[status];
    this.outcomeTitle.setText(screen.title);
    this.outcomeTitle.setColor(screen.color);
    this.outcomeTitle.setFontSize(screen.title.length > 10 ? 40 : 64);
    this.outcomeSubtitle.setText(screen.subtitle);
    this.outcomeReward.setText(status === 'defeated' ? '' : this.campaign.victoryRewards.join('\n'));
    this.outcomeOverlay.setVisible(true);
  }

  // ---------- Destaques ----------

  /** Casas que o ataque normal realmente alcança, respeitando direção, alcance e bloqueios. */
  private getNormalAttackPreview(monster: Unit): Position[] {
    const attack = monster.definition.attack;
    const dirs = attack.directions === 'facing'
      ? [monster.facing]
      : attack.directions === 'diagonal'
        ? [{ col:1,row:1 }, { col:1,row:-1 }, { col:-1,row:1 }, { col:-1,row:-1 }]
        : [{ col:0,row:1 }, { col:0,row:-1 }, { col:1,row:0 }, { col:-1,row:0 }];
    const result = new Map<string, Position>();
    const body = unitCells(monster);
    for (const dir of dirs) {
      const edges = body.filter((cell) => !body.some((other) =>
        other.col === cell.col + dir.col && other.row === cell.row + dir.row,
      ));
      for (const origin of edges) {
        for (let step = 1; step <= attack.range; step++) {
          const cell = { col: origin.col + dir.col * step, row: origin.row + dir.row * step };
          if (cell.col < 0 || cell.col >= BOARD_COLS || cell.row < 0 || cell.row >= BOARD_ROWS) break;
          if (this.gameState.isObstacle(cell)) break;
          result.set(`${cell.col},${cell.row}`, cell);
          const occupant = this.gameState.getUnitAt(cell);
          if (occupant && occupant.uid !== monster.uid) break;
        }
      }
    }
    return [...result.values()];
  }

  private drawOverlay(): void {
    const g = this.overlay;
    g.clear();

    // Armadilhas de areia só aparecem depois de serem acionadas.
    for (const cell of this.gameState.revealedTraps) {
      const { x, y } = cellToPixel(cell);
      g.fillStyle(0xd6a84b, 0.75).fillCircle(x, y, 13);
      g.lineStyle(3, 0x78350f, 1).strokeCircle(x, y, 13);
      g.lineStyle(2, 0xfef3c7, 0.9).strokeCircle(x, y, 6);
    }

    // Prévia sob demanda: só aparece depois de clicar diretamente em um monstro.
    const previewMonster = this.threatPreviewUid
      ? this.gameState.monsters.find((unit) => unit.uid === this.threatPreviewUid) ?? null
      : null;
    if (previewMonster && this.gameState.phase === 'player') {
      for (const cell of this.getNormalAttackPreview(previewMonster)) {
        const { x, y } = cellToPixel(cell);
        g.fillStyle(THREAT_COLOR, 0.38);
        g.fillRect(x - TILE_SIZE / 2 + 2, y - TILE_SIZE / 2 + 2, TILE_SIZE - 4, TILE_SIZE - 4);
        g.lineStyle(2, THREAT_COLOR, 0.9);
        g.strokeRect(x - TILE_SIZE / 2 + 4, y - TILE_SIZE / 2 + 4, TILE_SIZE - 8, TILE_SIZE - 8);
      }
    }

    // Casas ameaçadas por golpes de chefe anunciados: vermelhas, sob as peças e os outros destaques.
    for (const intent of this.gameState.pendingTelegraphs) {
      for (const threatened of intent.cells) {
        const { x, y } = cellToPixel(threatened);
        g.fillStyle(THREAT_COLOR, 0.42);
        g.fillRect(x - TILE_SIZE / 2 + 2, y - TILE_SIZE / 2 + 2, TILE_SIZE - 4, TILE_SIZE - 4);
        g.lineStyle(3, THREAT_COLOR, 0.95);
        g.strokeRect(x - TILE_SIZE / 2 + 4, y - TILE_SIZE / 2 + 4, TILE_SIZE - 8, TILE_SIZE - 8);
      }
    }

    const selected = this.gameState.phase === 'player' ? this.gameState.selectedUnit : null;
    const preview = selected ? this.gameState.abilityPreview : null;

    if (selected) {
      if (preview) {
        this.drawAbilityPreview(g, preview);
      } else {
        for (const move of this.gameState.getValidMoves(selected)) {
          const { x, y } = cellToPixel(move);
          g.fillStyle(COLORS.validMove, 0.3);
          g.fillRect(x - TILE_SIZE / 2 + 3, y - TILE_SIZE / 2 + 3, TILE_SIZE - 6, TILE_SIZE - 6);
          g.fillStyle(COLORS.validMove, 0.9);
          g.fillCircle(x, y, 9);
        }
      }

      g.lineStyle(4, COLORS.selection, 1);
      for (const own of unitCells(selected)) {
        const { x, y } = cellToPixel(own);
        g.strokeRect(x - TILE_SIZE / 2 + 3, y - TILE_SIZE / 2 + 3, TILE_SIZE - 6, TILE_SIZE - 6);
      }
    }

    if (this.hoverCell) {
      const { x, y } = cellToPixel(this.hoverCell);
      g.lineStyle(2, COLORS.hover, 0.7);
      g.strokeRect(x - TILE_SIZE / 2 + 1, y - TILE_SIZE / 2 + 1, TILE_SIZE - 2, TILE_SIZE - 2);
    }
  }

  /**
   * Prévia da habilidade: casas escolhíveis (azul), área afetada (laranja) e escolha atual
   * (contorno amarelo). Aparece antes de o jogador confirmar.
   */
  private drawAbilityPreview(g: Phaser.GameObjects.Graphics, preview: AbilityPreview): void {
    for (const cell of preview.selectable) {
      const { x, y } = cellToPixel(cell);
      g.fillStyle(PREVIEW_SELECTABLE, 0.22);
      g.fillRect(x - TILE_SIZE / 2 + 3, y - TILE_SIZE / 2 + 3, TILE_SIZE - 6, TILE_SIZE - 6);
      g.lineStyle(2, PREVIEW_SELECTABLE, 0.8);
      g.strokeRect(x - TILE_SIZE / 2 + 3, y - TILE_SIZE / 2 + 3, TILE_SIZE - 6, TILE_SIZE - 6);
    }
    for (const cell of preview.effect) {
      const { x, y } = cellToPixel(cell);
      g.fillStyle(PREVIEW_EFFECT, 0.5);
      g.fillRect(x - TILE_SIZE / 2 + 3, y - TILE_SIZE / 2 + 3, TILE_SIZE - 6, TILE_SIZE - 6);
    }
    for (const cell of preview.chosen) {
      const { x, y } = cellToPixel(cell);
      g.lineStyle(4, PREVIEW_CHOSEN, 1);
      g.strokeRect(x - TILE_SIZE / 2 + 6, y - TILE_SIZE / 2 + 6, TILE_SIZE - 12, TILE_SIZE - 12);
    }
  }
}