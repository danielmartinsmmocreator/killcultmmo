import type { Campaign, CampaignStatus, MerchantService } from '../game/core/Campaign';
import { MERCHANT_SERVICE_PRICES } from '../game/core/Campaign';
import type { CooperativeBattleAction, GameState } from '../game/core/GameState';
import type { BattlePhase, EncounterType, Unit } from '../game/types';
import { xpRequiredForNextLevel } from '../game/core/progression';
import type { AttributeName } from '../game/core/progression';
import { CAMPAIGN_FLOORS } from '../game/data/encounters';
import { MONSTER_DEFINITIONS, HARPY, SATYR, CYCLOPS, GORGON, MINOTAUR, UNDERWORLD_HOUND, UNDERWORLD_WRAITH, CARD_SOLDIER, WHITE_RABBIT, GIANT_CATERPILLAR, MAD_MUSHROOM, THORN_PLANT } from '../game/data/monsters';
import { GOBLIN_CHIEF, ABYSS_IDOL, CRIMSON_COUNTESS, DRACULA, MEDUSA, HADES, CHESHIRE_CAT, QUEEN_OF_HEARTS } from '../game/data/bosses';
import { ITEM_DEFINITIONS } from '../game/data/items';
import warriorPortrait from '../assets/sprites/warrior.png';
import assassinPortrait from '../assets/sprites/assassin.png';
import archerPortrait from '../assets/sprites/archer.png';
import magePortrait from '../assets/sprites/mage.png';
import clericPortrait from '../assets/sprites/cleric.png';

// URLs dos sprites de NPCs são descobertas pelo Vite sem exigir que todos existam agora.
const npcSpriteUrls = import.meta.glob<string>('../assets/sprites/npcs/*', {
  eager: true,
  query: '?url',
  import: 'default',
});

const MODE_LABEL: Record<CampaignStatus, string> = {
  fighting: 'Em combate',
  'floor-cleared': 'Andar concluído — escolha avançar',
  defeated: 'Derrota — campanha encerrada',
  completed: 'Campanha concluída!',
};

const RANK_LABEL: Record<EncounterType, string> = {
  normal: '',
  'mini-boss': 'MINI-CHEFE',
  boss: 'CHEFE',
};

const PHASE_LABEL: Record<BattlePhase, string> = {
  player: 'Vez do jogador',
  heroes: 'Resolvendo: heróis atacando…',
  telegraphs: 'Resolvendo: golpe do chefe…',
  monsters: 'Resolvendo: monstros agindo…',
  'monsters-move': 'Resolvendo: monstros se movimentando…',
  'monsters-attack': 'Resolvendo: monstros atacando…',
  over: 'Combate encerrado',
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function section(title: string, content: HTMLElement, className?: string): HTMLElement {
  const wrapper = el('section', className);
  wrapper.append(el('h2', undefined, title), content);
  return wrapper;
}

export class SidePanel {
  private readonly campaign: Campaign;
  private readonly state: GameState;

  // Campanha: andar atual, tipo de encontro e modo (combate / andar concluído / fim)
  private readonly goldEl = el('div', 'gold-balance');
  private readonly floorEl = el('span', 'floor-label');
  private readonly encounterEl = el('span', 'encounter-chip');
  private readonly floorNameEl = el('div', 'floor-name');
  private readonly modeEl = el('div', 'mode');
  private readonly advanceButton = el('button', 'btn-advance');
  private readonly extractButton = el('button', 'btn-extract', 'Extrair e voltar à base');
  private readonly retreatButton = el('button', 'btn-retreat', 'Bater em retirada');

  private readonly turnEl = el('span', 'turn-value');
  private readonly phaseEl = el('div', 'phase');
  private readonly telegraphBox = el('section', 'telegraph-box');
  private readonly bannerEl = el('div', 'banner');
  private readonly statusEl = el('p', 'status');
  private readonly characterStatsBox = el('section', 'character-stats');
  private readonly attributesButton = el('button', 'btn-open-attributes', 'Atributos');
  private readonly attributesModal = el('div', 'attributes-modal');
  private readonly merchantModal = el('div', 'merchant-modal');
  private readonly oracleModal = el('div', 'oracle-modal');
  private readonly woundedStrangerModal = el('div', 'wounded-stranger-modal');
  private oracleActionPending = false;
  private oracleSelectedHeroUid: string | null = null;
  private attributesOpen = false;
  private pendingAttributeBatch: number | null = null;
  private readonly specialConfirmModal = el('div', 'special-confirm-modal');
  private readonly specialConfirmText = el('p', 'special-confirm-text');

  // Habilidade do herói selecionado
  private readonly abilityBox = el('section', 'ability-box');
  private readonly abilityNameEl = el('span', 'ability-name');
  private readonly abilityStatusEl = el('span', 'ability-status');
  private readonly abilityDescEl = el('p', 'ability-desc');
  private readonly abilityHintEl = el('p', 'ability-hint');
  private readonly noticeEl = el('p', 'notice');
  private readonly useButton = el('button', 'btn-ability', 'Usar habilidade');
  private readonly confirmButton = el('button', 'btn-confirm', 'Confirmar');
  private readonly cancelButton = el('button', 'btn-cancel', 'Cancelar');

  /** Espaço executa exatamente a mesma ação do botão de habilidade, sem interferir em campos de texto. */
  private readonly handleAbilityShortcut = (event: KeyboardEvent): void => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (
      target.isContentEditable ||
      target.closest('input, textarea, select, button, [contenteditable="true"]')
    )) return;

    // 1, 2 e 3 selecionam os heróis na ordem em que aparecem no grupo.
    if (['1', '2', '3'].includes(event.key)) {
      if (this.state.phase !== 'player' || this.campaign.status !== 'fighting') return;
      const heroIndex = Number(event.key) - 1;
      const hero = this.campaign.activeParty[heroIndex];
      if (!hero || hero.hp <= 0) return;
      event.preventDefault();
      this.state.toggleSelection(hero.uid);
      return;
    }

    if (event.code !== 'Space') return;
    if (this.useButton.hidden || this.useButton.disabled || !this.useButton.isConnected) return;
    event.preventDefault();
    this.useButton.click();
  };

  private readonly heroesEl = el('div', 'unit-list');
  private readonly monstersEl = el('div', 'unit-list');
  private readonly logEl = el('ol', 'log wood-scroll');
  private readonly passButton = el('button', 'btn-pass', 'Passar a vez');
  private readonly attackButton = el('button', 'btn-attack', 'Atacar');
  private readonly devSettingsButton = el('button', 'btn-dev-settings', '👑');
  private readonly boardActions = el('div', 'board-floor-actions');
  private readonly isGameMaster: boolean;
  private readonly devPanel = el('section', 'dev-panel');
  private transitionScheduled = false;
  private readonly onRestart?: () => void;
  private readonly onAllocateAttribute?: (classId: string, attribute: AttributeName, points: number) => Promise<boolean>;
  private readonly onFloorChange?: (floor: number) => void;
  private readonly onActivity?: (floor: number) => void;
  private readonly onExtract?: () => Promise<void>;
  private readonly onRetreat?: () => Promise<void>;
  private attributeSavePending = false;
  private unsubscribe: (() => void) | null = null;
  private readonly onCooperativeAction?: (action: CooperativeBattleAction) => void;
  private cooperativeCanAct: boolean | null = null;
  private cooperativeStatusText = '';
  private readonly cooperativeMode: boolean;
  private cooperativeLeader = true;
  private readonly onOracleSacrifice?: (classId: string, persistentItemId: string) => Promise<boolean>;

  constructor(root: HTMLElement, campaign: Campaign, onRestart?: () => void, onAllocateAttribute?: (classId: string, attribute: AttributeName, points: number) => Promise<boolean>, onFloorChange?: (floor: number) => void, onActivity?: (floor: number) => void, onExtract?: () => Promise<void>, onRetreat?: () => Promise<void>, isGameMaster = false, onCooperativeAction?: (action: CooperativeBattleAction) => void, cooperativeMode = false, onOracleSacrifice?: (classId: string, persistentItemId: string) => Promise<boolean>) {
    this.campaign = campaign;
    this.state = campaign.battle;
    this.isGameMaster = isGameMaster;
    this.onRestart = onRestart;
    this.onAllocateAttribute = onAllocateAttribute;
    this.onFloorChange = onFloorChange;
    this.onActivity = onActivity;
    this.onExtract = onExtract;
    this.onRetreat = onRetreat;
    this.onCooperativeAction = onCooperativeAction;
    this.cooperativeMode = cooperativeMode;
    this.cooperativeLeader = !cooperativeMode;
    this.onOracleSacrifice = onOracleSacrifice;

    const title = el('h1', undefined, 'KillCult MMO');

    const floorRow = el('div', 'floor-row');
    floorRow.append(this.floorEl, this.encounterEl);
    const campaignBox = el('div', 'campaign-box');
    campaignBox.append(floorRow, this.floorNameEl, this.modeEl);

    // "Avançar" só aparece com o andar concluído; cliques repetidos são recusados pela campanha.
    this.advanceButton.type = 'button';
    this.advanceButton.hidden = true;
    this.advanceButton.addEventListener('click', () => {
      if (this.campaign.advance()) this.onFloorChange?.(this.campaign.floorNumber);
    });
    this.extractButton.type = 'button';
    this.extractButton.hidden = true;
    this.extractButton.addEventListener('click', () => {
      if (this.campaign.canExtract) void this.onExtract?.();
    });
    this.retreatButton.type = 'button';
    this.retreatButton.addEventListener('click', () => {
      const confirmed = window.confirm('Bater em retirada e encerrar esta incursão? Todo ouro e equipamento temporário desta expedição será perdido. O progresso permanente já salvo será mantido.');
      if (confirmed) void this.onRetreat?.();
    });

    const turnBox = el('div', 'turn-box');
    turnBox.append(el('span', 'turn-label', 'Turno'), this.turnEl);

    this.bannerEl.hidden = true;
    this.telegraphBox.hidden = true;
    this.devPanel.hidden = true;
    this.devPanel.style.cssText = 'position:absolute;top:48px;right:8px;z-index:21;width:min(300px,calc(100% - 16px));box-sizing:border-box;padding:12px;margin:0;background:rgba(17,24,39,.97);border:1px solid #a78bfa;border-radius:8px;color:#f8fafc;display:none;max-height:70%;overflow:hidden;box-shadow:0 8px 24px #000b;';
    this.devSettingsButton.type = 'button';
    this.devSettingsButton.title = 'Ferramentas de Game Master';
    this.devSettingsButton.setAttribute('aria-label', 'Abrir ferramentas de Game Master');
    this.devSettingsButton.hidden = !this.isGameMaster;
    this.devSettingsButton.style.cssText = 'position:absolute;top:8px;right:8px;z-index:20;width:32px;height:32px;padding:0;margin:0;background:rgba(25,13,25,.88);border:1px solid #d6ad45;border-radius:50%;color:#ffe16b;font-size:15px;cursor:pointer;box-shadow:0 2px 8px #0009;';
    this.devSettingsButton.addEventListener('click', () => {
      if (!this.isGameMaster) return;
      this.devPanel.hidden = !this.devPanel.hidden;
      this.devPanel.style.display = this.devPanel.hidden ? 'none' : 'block';
      this.renderDevPanel();
    });
    this.buildDevPanel();
    this.buildAbilityBox();
    this.buildAttributesModal();
    this.buildSpecialConfirmModal();

    this.passButton.type = 'button';
    this.passButton.addEventListener('click', () => {
      if (this.onCooperativeAction) this.onCooperativeAction({ type: 'pass' });
      else this.state.passTurn();
    });
    this.attackButton.type = 'button';
    this.attackButton.addEventListener('click', () => {
      if (this.onCooperativeAction) this.onCooperativeAction({ type: 'attack' });
    });

    const actions = el('div', 'actions');
    actions.append(this.attackButton, this.passButton);
    actions.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:1200;width:min(260px,calc(100vw - 36px));padding:6px;background:#111827;border:1px solid #334155;box-shadow:0 8px 24px #0009;';

    this.goldEl.style.cssText = 'padding:8px 10px;margin:8px 0;border:1px solid #a16207;border-radius:6px;background:#422006;color:#fde68a;font-weight:800;';
    const leftRail = el('div', 'battle-rail battle-rail--left');
    leftRail.append(
      title,
      this.goldEl,
      campaignBox,
      turnBox,
      actions,
      this.retreatButton,
      this.attributesButton,
      this.abilityBox,
      this.phaseEl,
      this.telegraphBox,
      this.bannerEl,
      this.statusEl,
      section('Registro de combate', this.logEl, 'log-section'),
    );

    const heroRail = el('div', 'battle-hero-rail');
    heroRail.append(this.heroesEl);

    // A lista de monstros permanece montada para preservar os dados e atualizações,
    // mas o combate é acompanhado diretamente no tabuleiro nesta composição.
    const rightRail = el('div', 'battle-rail battle-rail--right');
    rightRail.append(
      this.monstersEl,
      this.devPanel,
    );

    this.merchantModal.hidden = true;
    this.merchantModal.style.cssText = 'position:fixed;inset:0;z-index:5000;display:none;place-items:center;box-sizing:border-box;padding:16px;background:rgba(7,8,12,.9);';
    this.oracleModal.hidden = true;
    this.oracleModal.style.cssText = 'position:fixed;inset:0;z-index:5100;display:none;place-items:center;box-sizing:border-box;padding:16px;background:rgba(4,9,16,.88);';
    this.woundedStrangerModal.hidden = true;
    this.woundedStrangerModal.style.cssText = 'position:fixed;inset:0;z-index:5200;display:none;box-sizing:border-box;';
    root.replaceChildren(leftRail, heroRail, rightRail, this.attributesModal, this.merchantModal, this.oracleModal, this.woundedStrangerModal);

    const boardRoot = document.getElementById('game-container');
    if (boardRoot) {
      boardRoot.append(this.boardActions, this.devSettingsButton, this.devPanel, this.specialConfirmModal);
    } else {
      root.append(this.boardActions, this.devSettingsButton, this.devPanel);
    }
    this.boardActions.append(this.advanceButton, this.extractButton);
    this.boardActions.hidden = true;

    this.attributesButton.type = 'button';
    this.attributesButton.addEventListener('click', () => {
      this.attributesOpen = true;
      this.attributesModal.hidden = false;
      this.render();
    });

    this.unsubscribe = this.state.subscribe(() => this.render());
    window.addEventListener('keydown', this.handleAbilityShortcut);
    this.render();
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleAbilityShortcut);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.boardActions.remove();
    this.merchantModal.remove();
    this.oracleModal.remove();
    this.woundedStrangerModal.remove();
    this.devSettingsButton.remove();
    this.devPanel.remove();
  }

  private buildDevPanel(): void {
    const heading = el('h2', undefined, 'Dev Mode');
    heading.style.cssText = 'margin:0 0 8px;color:#c4b5fd;';
    this.devPanel.append(heading);
    const addButton = (label: string, action: () => void): void => {
      const button = el('button', 'btn-dev-action', label);
      button.type = 'button';
      button.style.cssText = 'display:block;width:100%;padding:8px;margin:5px 0;background:#29243f;border:1px solid #6d5bb2;color:#fff;cursor:pointer;text-align:left;';
      button.addEventListener('click', (event) => { event.stopPropagation(); action(); this.render(); });
      this.devPanel.append(button);
    };
    addButton('Simular encontro…', () => {
      const options = [
        '1 — Mercador Errante',
        '2 — Oráculo das Profundezas',
        '3 — Homem ferido',
        ...CAMPAIGN_FLOORS.map((floor, index) => {
          const rank = floor.type === 'boss' ? 'Chefe' : floor.type === 'mini-boss' ? 'Mini-chefe' : 'Comum';
          return `${index + 3} — Andar ${floor.floor}: ${floor.name} (${rank})`;
        }),
      ];
      const choice = window.prompt(
        'Escolha o encontro pelo número:\n\n' + options.join('\n'),
        '1',
      );
      if (choice === null) return;
      const selected = Number(choice.trim());
      if (!Number.isInteger(selected) || selected < 1 || selected > options.length) {
        window.alert('Opção inválida. Escolha um número da lista.');
        return;
      }
      if (selected === 1) {
        this.campaign.debugSimulateMerchant();
        this.transitionScheduled = false;
      } else if (selected === 2) {
        this.campaign.debugSimulateOracle();
        this.transitionScheduled = false;
      } else if (selected === 3) {
        this.campaign.debugSimulateWoundedStranger();
        this.transitionScheduled = false;
      } else {
        const floorNumber = selected - 3;
        if (!this.campaign.debugJumpToFloor(floorNumber)) {
          window.alert('Não foi possível carregar esse encontro.');
          return;
        }
        this.transitionScheduled = false;
      }
    });
    addButton('Pular para andar…', () => {
      const value = Number(window.prompt(`Andar desejado (1–${this.campaign.totalFloors}):`, String(this.campaign.floorNumber)));
      if (this.campaign.debugJumpToFloor(value)) this.transitionScheduled = false;
      else window.alert('Número de andar inválido.');
    });
    addButton('Escolher monstros/chefes…', () => {
      const catalog = [...MONSTER_DEFINITIONS, HARPY, SATYR, CYCLOPS, GORGON, MINOTAUR, UNDERWORLD_HOUND, UNDERWORLD_WRAITH, CARD_SOLDIER, WHITE_RABBIT, GIANT_CATERPILLAR, MAD_MUSHROOM, THORN_PLANT, GOBLIN_CHIEF, ABYSS_IDOL, CRIMSON_COUNTESS, DRACULA, MEDUSA, HADES, CHESHIRE_CAT, QUEEN_OF_HEARTS];
      const listing = catalog.map((m) => `${m.id} — ${m.name}`).join('\n');
      const value = window.prompt('Digite os IDs separados por vírgula:\n' + listing, this.campaign.floor.monsters.map((m) => m.id).join(','));
      if (value === null) return;
      const selected = value.split(',').map((id) => catalog.find((m) => m.id === id.trim())).filter((m): m is typeof catalog[number] => Boolean(m));
      if (!this.campaign.debugSetMonsters(selected)) window.alert('Seleção inválida. Verifique os IDs e a quantidade de inimigos.');
    });
    addButton('Vencer batalha instantaneamente', () => this.state.debugSetOutcome('victory'));
    addButton('Perder batalha instantaneamente', () => this.state.debugSetOutcome('defeat'));
    addButton('Adicionar ouro…', () => {
      const amount = Number(window.prompt('Quantidade de ouro (use valor negativo para remover):', '1000'));
      if (Number.isFinite(amount)) this.campaign.debugAddGold(amount);
    });
    addButton('Adicionar equipamento…', () => {
      const listing = Object.values(ITEM_DEFINITIONS).map((item) => `${item.id} — ${item.name}`).join('\n');
      const id = window.prompt('Digite o ID do equipamento:\n' + listing);
      if (id && !this.campaign.debugAddItem(id.trim())) window.alert('Equipamento não encontrado.');
    });
    addButton('Recuperar vida de todos os heróis', () => this.state.debugHealHeroes());
    addButton('Definir nível do herói selecionado…', () => {
      const hero = this.state.selectedUnit;
      if (!hero || hero.definition.team !== 'hero') { window.alert('Selecione um herói primeiro.'); return; }
      const level = Number(window.prompt(`Novo nível para ${hero.definition.name}:`, String(hero.progression?.level ?? 1)));
      if (!this.campaign.debugSetHeroLevel(hero.uid, level)) window.alert('Nível inválido.');
    });
    const extraction = el('label');
    extraction.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 0;';
    const toggle = el('input');
    toggle.type = 'checkbox';
    toggle.checked = this.campaign.debugExtractionEnabled;
    toggle.addEventListener('change', () => { this.campaign.debugToggleExtraction(toggle.checked); this.render(); });
    extraction.append(toggle, document.createTextNode('Permitir extração fora dos marcos'));
    this.devPanel.append(extraction);
  }

  private renderDevPanel(): void {
    // O atributo hidden não vence um display:block inline; mantenha os dois
    // estados sincronizados para que a coroa consiga abrir E fechar o painel.
    this.devPanel.style.display = this.devPanel.hidden ? 'none' : 'block';
  }

  private buildAbilityBox(): void {
    for (const button of [this.useButton, this.confirmButton, this.cancelButton]) {
      button.type = 'button';
    }
    this.useButton.addEventListener('click', () => {
      if (this.onCooperativeAction && this.state.selectedAbility?.id === 'stomp') {
        this.onCooperativeAction({ type: 'ability', abilityId: 'stomp' });
      } else {
        this.state.beginAbility();
      }
    });
    // Evita que o clique nos controles DOM também seja interpretado como clique no tabuleiro Phaser.
    for (const button of [this.confirmButton, this.cancelButton]) {
      for (const eventName of ['pointerdown', 'mousedown', 'touchstart', 'click', 'keydown']) {
        button.addEventListener(eventName, (event) => event.stopPropagation());
      }
    }
    this.confirmButton.addEventListener('click', () => {
      if (this.onCooperativeAction) {
        const action = this.state.getCooperativeAbilityAction();
        if (action) this.onCooperativeAction(action);
      } else this.state.confirmAbility();
    });
    this.cancelButton.addEventListener('click', () => this.state.cancelAbility());

    const head = el('div', 'ability-head');
    head.append(this.abilityNameEl, this.abilityStatusEl);

    const buttons = el('div', 'ability-actions');
    buttons.append(this.useButton);

    this.abilityBox.append(
      el('h2', undefined, 'Habilidade especial'),
      head,
      this.abilityDescEl,
      this.abilityHintEl,
      this.noticeEl,
      buttons,
    );
    this.abilityBox.hidden = true;
  }

  private buildAttributesModal(): void {
    this.attributesModal.hidden = true;
    this.attributesModal.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,23,.88);backdrop-filter:blur(5px);pointer-events:auto;touch-action:manipulation;';
    // Bloqueia os eventos no overlay antes que cheguem ao canvas do Phaser.
    for (const eventName of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick', 'contextmenu']) {
      this.attributesModal.addEventListener(eventName, (event) => event.stopPropagation());
    }
    const dialog = el('div', 'attributes-modal__dialog');
    dialog.style.cssText = 'position:relative;z-index:1;pointer-events:auto;touch-action:manipulation;width:min(560px,100%);max-height:none;overflow:hidden;padding:clamp(8px,1vw,12px);background:#0f172a;border:1px solid #8b5cf6;box-shadow:0 20px 70px #000a;';
    for (const eventName of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick', 'contextmenu']) {
      dialog.addEventListener(eventName, (event) => event.stopPropagation());
    }
    const header = el('div');
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:8px;';
    header.append(el('strong', undefined, 'Atributos do personagem'));
    const close = el('button', 'btn-close-attributes', 'Fechar ✕');
    close.type = 'button';
    close.addEventListener('click', () => { this.attributesOpen = false; this.attributesModal.hidden = true; this.attributesModal.style.display = 'none'; });
    header.append(close);
    this.characterStatsBox.style.cssText = 'padding:8px;margin:0;background:#20212b;border:0;color:#f3f0ff;';
    dialog.append(header, this.characterStatsBox);
    this.attributesModal.append(dialog);
    this.attributesModal.addEventListener('click', (event) => { if (event.target === this.attributesModal) { this.attributesOpen = false; this.attributesModal.hidden = true; this.attributesModal.style.display = 'none'; } });
  }

  private buildSpecialConfirmModal(): void {
    this.specialConfirmModal.hidden = true;
    this.specialConfirmModal.style.cssText = 'position:absolute;inset:0;z-index:120;display:none;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;background:rgba(8,6,4,.18);pointer-events:none;';
    const dialog = el('div', 'special-confirm-modal__dialog');
    dialog.style.cssText = 'width:min(330px,88%);max-width:100%;margin:0;padding:12px 14px;text-align:center;background:linear-gradient(180deg,#4a3522,#21160f);border:2px solid #d1a65d;box-shadow:inset 0 0 0 2px #21160f,0 4px 12px #000c;pointer-events:auto;';
    const heading = el('h2', undefined, 'Confirmar especial');
    heading.style.cssText = 'margin:0 0 5px;color:#f6d58a;font-size:8px;line-height:1.5;';
    this.specialConfirmText.style.cssText = 'margin:0 0 6px;color:#f0e3cc;font:10px/1.4 Arial,sans-serif;';
    dialog.append(heading, this.specialConfirmText);
    const actions = el('div', 'ability-actions');
    actions.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;justify-content:center;gap:5px;';
    this.confirmButton.textContent = 'Confirmar ataque';
    actions.append(this.confirmButton, this.cancelButton);
    dialog.append(actions);
    this.specialConfirmModal.append(dialog);
  }
  updateCooperativeStatus(canAct: boolean, statusText: string, isLeader = true): void {
    this.cooperativeCanAct = canAct;
    this.cooperativeStatusText = statusText;
    this.cooperativeLeader = isLeader;
    this.render();
  }

  private render(): void {
    this.onActivity?.(this.campaign.floorNumber);
    const phase = this.state.phase;
    const status = this.campaign.status;
    if (status === 'defeated') this.campaign.loseExpeditionItems();

    // Avança automaticamente nos andares comuns; marcos divisíveis por 5 aguardam decisão de extração.
    if (status === 'fighting') this.transitionScheduled = false;
    if (!this.cooperativeMode && !this.transitionScheduled && status !== 'fighting' && !(status === 'floor-cleared' && this.campaign.canExtract) && !(status === 'completed' && this.campaign.canExtract)) {
      this.transitionScheduled = true;
      const completedFloor = this.campaign.floorNumber;
      window.setTimeout(() => {
        this.transitionScheduled = false;
        const currentStatus = this.campaign.status;
        if (currentStatus === 'floor-cleared' && !this.campaign.canExtract && this.campaign.floorNumber === completedFloor) {
          if (this.campaign.advance()) this.onFloorChange?.(this.campaign.floorNumber);
        } else if (currentStatus === 'defeated' || (currentStatus === 'completed' && !this.campaign.canExtract)) {
          this.onRestart?.();
        }
      }, 1200);
    }
    const canAct = phase === 'player' && (this.cooperativeCanAct ?? true) && !this.campaign.hasPendingMerchant && !this.campaign.hasPendingOracle && !this.campaign.hasPendingWoundedStranger;
    const floor = this.campaign.floorNumber;
    this.goldEl.textContent = `🪙 Ouro: ${this.campaign.gold}`;

    this.floorEl.textContent = `Andar ${floor}/${this.campaign.totalFloors}`;
    this.encounterEl.textContent = this.campaign.encounterLabel;
    this.encounterEl.className = `encounter-chip encounter-chip--${this.campaign.encounterType}`;
    this.floorNameEl.textContent = this.campaign.floor.name;
    this.modeEl.textContent = this.campaign.isWandererVictory ? 'Extração obrigatória' : MODE_LABEL[status];
    this.modeEl.dataset.mode = status;

    this.turnEl.textContent = String(this.state.turn);
    this.phaseEl.textContent = PHASE_LABEL[phase];
    this.phaseEl.dataset.phase = phase;
    this.phaseEl.hidden = status !== 'fighting';
    this.passButton.disabled = !canAct;
    this.attackButton.hidden = !this.onCooperativeAction;
    this.attackButton.disabled = !canAct || !this.state.selectedUnit;

    this.renderCampaignEnd(status, floor);
    this.extractButton.hidden = this.cooperativeMode || !this.campaign.canExtract;
    this.advanceButton.hidden = status !== 'floor-cleared' || this.campaign.isWandererVictory;
    this.advanceButton.disabled = this.cooperativeMode && !this.cooperativeLeader;
    if (this.cooperativeMode && status === 'floor-cleared') this.advanceButton.textContent = this.cooperativeLeader ? 'Continuar para o próximo andar' : 'Aguardando o líder avançar';
    this.boardActions.hidden = this.advanceButton.hidden && this.extractButton.hidden;
    this.retreatButton.hidden = this.cooperativeMode || status === 'defeated' || status === 'completed' || this.campaign.isWandererVictory;
    this.retreatButton.disabled = this.campaign.hasPendingMerchant || this.campaign.hasPendingOracle || this.campaign.hasPendingWoundedStranger;
    this.renderTelegraphs();
    this.renderMerchant();
    this.renderOracle();
    this.renderWoundedStranger();

    const selected = this.state.selectedUnit;
    const targeting = this.state.targeting;
    if (status === 'floor-cleared') {
      this.statusEl.textContent = this.cooperativeMode
        ? (this.cooperativeLeader ? 'Andar concluído. Continue quando o grupo estiver pronto.' : 'Andar concluído. Aguardando o líder continuar.')
        : `Andar ${floor} concluído. Próximo andar em instantes…`;
    } else if (status === 'completed') {
      this.statusEl.textContent = this.cooperativeMode
        ? 'Expedição cooperativa concluída! O grupo venceu o último andar.'
        : 'Campanha concluída! Retornando à base de operações…';
    } else if (status === 'defeated') {
      this.statusEl.textContent = this.cooperativeMode
        ? 'Derrota cooperativa. Todos os heróis caíram.'
        : 'Todos os heróis caíram. Retornando à base de operações…';
    } else if (!canAct) {
      this.statusEl.textContent = this.cooperativeStatusText || 'Aguarde: o turno está sendo resolvido.';
    } else if (targeting && selected) {
      this.statusEl.textContent = `${selected.definition.name}: escolhendo o alvo da habilidade.`;
    } else if (selected) {
      this.statusEl.textContent =
        `${selected.definition.name} selecionado. Clique em uma casa verde para mover ou use a habilidade. ` +
        'Depois disso os heróis atacam e os monstros respondem.';
    } else {
      this.statusEl.textContent = 'Clique em um herói para selecioná-lo ou passe a vez.';
    }

    this.renderCharacterStats(selected);
    this.renderAbility(selected, canAct);

    const heroCards = this.campaign.activeParty.map((unit) => {
      const card = this.createUnitCard(unit);
      return card;
    });
    this.heroesEl.replaceChildren(...heroCards);
    this.monstersEl.replaceChildren(...this.state.monsterRoster.map((unit) => this.createUnitCard(unit)));

    const items = this.state.log.map((entry) => {
      const item = el('li', `log-${entry.kind}`);
      item.append(el('span', 'log-turn', `T${entry.turn}`), document.createTextNode(entry.message));
      return item;
    });
    this.logEl.replaceChildren(...items);
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  /** Cena de diálogo e loja do Mercador Errante. */
  private merchantShopOpen = false;

  private renderMerchant(): void {
    if (!this.campaign.hasPendingMerchant) {
      this.merchantShopOpen = false;
      this.merchantModal.hidden = true;
      this.merchantModal.style.display = 'none';
      this.merchantModal.replaceChildren();
      return;
    }

    // Overlay em tela cheia — tabuleiro visível por baixo
    this.merchantModal.hidden = false;
    this.merchantModal.style.cssText =
      'position:fixed;inset:0;z-index:5000;display:block;box-sizing:border-box;' +
      'background:rgba(6,8,14,.58);pointer-events:auto;';

    const stage = el('div', 'merchant-stage');
    stage.style.cssText =
      'position:absolute;inset:0;display:grid;' +
      'grid-template-columns:minmax(160px,30%) 1fr;' +
      'grid-template-rows:1fr auto;';

    // Fundo da caixa ocupa toda a largura; fica atrás do personagem.
    const speechBackground = el('div', 'merchant-speech-background');
    speechBackground.style.cssText =
      'position:absolute;left:0;right:0;bottom:0;height:clamp(68px,10vh,104px);' +
      'box-sizing:border-box;background:#f7f2e8;' +
      'border:3px solid #1a120c;box-shadow:0 -4px 12px #0008,inset 0 0 0 1px #fff8;' +
      'z-index:1;pointer-events:none;';

    // Personagem (sempre à esquerda), sobre o fundo da caixa.
    const portraitCol = el('div');
    portraitCol.style.cssText =
      'grid-row:1 / -1;display:flex;align-items:flex-end;justify-content:center;' +
      'padding:0 0 0 clamp(2px,1vw,10px);pointer-events:none;z-index:2;';
    const portrait = el('img') as HTMLImageElement;
    portrait.src = npcSpriteUrls['../assets/sprites/npcs/merchant-errant.png'] ?? '';
    portrait.alt = 'Mercador Errante';
    portrait.style.cssText =
      'display:block;width:min(100%,360px);height:auto;max-height:88vh;' +
      'object-fit:contain;object-position:bottom center;' +
      'filter:drop-shadow(0 10px 18px #000c);';
    portraitCol.append(portrait);

    // Conteúdo central
    const center = el('div');
    center.style.cssText =
      'grid-column:2;grid-row:1;display:flex;flex-direction:column;' +
      'align-items:center;justify-content:center;gap:clamp(6px,1.5vh,14px);' +
      'padding:clamp(8px,1.5vw,24px);overflow:hidden;';

    const goldBtn =
      'width:min(340px,90%);padding:13px 18px;border:2px solid #c9a24a;border-radius:4px;' +
      'font-weight:800;font-size:clamp(13px,2vw,16px);letter-spacing:.03em;cursor:pointer;' +
      'box-shadow:inset 0 1px 0 #f0d78a88,0 4px 0 #2a1a08,0 8px 16px #0009;' +
      'text-shadow:0 1px 0 #0006;';

    // FASE 1: diálogo
    if (!this.merchantShopOpen) {
      const seeBtn = el('button', undefined, 'Ver mercadorias  ›');
      seeBtn.type = 'button';
      seeBtn.style.cssText =
        goldBtn +
        'background:linear-gradient(180deg,#b8923e 0%,#7a5a22 55%,#5c4016 100%);color:#fff4d0;';
      seeBtn.addEventListener('click', () => {
        this.merchantShopOpen = true;
        this.render();
      });

      const skipBtn = el('button', undefined, 'Quem sabe na próxima');
      skipBtn.type = 'button';
      skipBtn.style.cssText =
        goldBtn +
        'background:linear-gradient(180deg,#5c4630 0%,#3a2c1c 55%,#2a2014 100%);color:#e8d4a8;';
      skipBtn.addEventListener('click', () => {
        if (this.cooperativeMode && !this.cooperativeLeader) return;
        this.campaign.continueAfterMerchant();
        this.render();
      });
      if (this.cooperativeMode && !this.cooperativeLeader) {
        skipBtn.disabled = true;
        skipBtn.textContent = 'Aguardando o líder do grupo...';
        skipBtn.style.cursor = 'not-allowed';
        skipBtn.style.opacity = '0.7';
      }

      center.append(seeBtn, skipBtn);

      const bubble = this.buildMerchantSpeech(
        'Aqui todos têm dinheiro e pouca expectativa de vida. Um ótimo lugar para vender, não? Sinto-me longe das pão-durices...',
      );
      stage.append(speechBackground, portraitCol, center, bubble);
      this.merchantModal.replaceChildren(stage);
      return;
    }

    // FASE 2: loja
    // Na fase de compras, remove completamente a cena do mercador e o diálogo.
    // A loja ocupa o espaço central da tela sem competir com o personagem.
    stage.style.cssText =
      'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;' +
      'padding:16px;box-sizing:border-box;overflow:auto;';

    center.style.cssText =
      'width:100%;height:100%;display:flex;align-items:center;justify-content:center;' +
      'padding:0;box-sizing:border-box;overflow:visible;';

    const shopPanel = el('section');
    shopPanel.style.cssText =
      'width:min(760px,100%);max-height:calc(100dvh - 32px);overflow-y:auto;box-sizing:border-box;' +
      'padding:clamp(12px,2.5vw,20px);' +
      'background:linear-gradient(180deg,#3d2a18 0%,#24180f 40%,#1a120c 100%);' +
      'border:3px solid #c59b55;' +
      'box-shadow:inset 0 0 0 2px #1a120c,0 12px 40px #000c;' +
      'color:#f5e8cf;';

    const title = el('h2', undefined, 'Mercadorias do Errante');
    title.style.cssText =
      'margin:0 0 6px;text-align:center;color:#ffe39a;font-size:clamp(18px,3.5vw,24px);' +
      'text-shadow:2px 2px #1a120c;letter-spacing:.04em;';

    const wallet = el('div', undefined, 'Ouro desta expedição: ' + this.campaign.gold.toLocaleString('pt-BR'));
    wallet.style.cssText =
      'margin:0 auto 14px;width:max-content;padding:6px 14px;' +
      'border:1px solid #a87932;background:#1a120c;color:#ffe08a;font-weight:900;font-size:13px;';

    const introText = this.cooperativeMode
      ? 'Compras compartilhadas · somente o líder negocia.'
      : 'Elixires valem até o fim desta expedição.';
    const intro = el('p', undefined, introText);
    intro.style.cssText =
      'margin:0 0 12px;text-align:center;color:#cbb892;font-size:12px;line-height:1.4;';

    const grid = el('div');
    grid.style.cssText =
      'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:10px;';

    const services: { id: MerchantService; title: string; description: string; bought?: boolean }[] = [
      { id: 'heal', title: 'Cura completa', description: 'Restaura 100% do PV de todos os heróis.' },
      { id: 'damage', title: 'Elixir de fúria', description: '+20% de dano até o fim da expedição.', bought: this.campaign.hasPurchasedMerchantBuff('damage') },
      { id: 'defense', title: 'Elixir de proteção', description: '+20% de redução de dano recebido.', bought: this.campaign.hasPurchasedMerchantBuff('defense') },
      { id: 'luck', title: 'Elixir da sorte', description: '×1,3 ouro e chances de drop.', bought: this.campaign.hasPurchasedMerchantBuff('luck') },
    ];

    for (const service of services) {
      const card = el('div');
      card.style.cssText =
        'display:flex;flex-direction:column;gap:6px;padding:12px 10px;' +
        'background:linear-gradient(180deg,#2a1e12,#1a120c);' +
        'border:2px solid #8d693d;box-shadow:inset 0 0 0 1px #c59b5533;';

      const name = el('strong', undefined, service.title);
      name.style.cssText = 'color:#ffe09a;font-size:13px;letter-spacing:.02em;';

      const desc = el('p', undefined, service.description);
      desc.style.cssText = 'margin:0;color:#c9b48a;font-size:11px;line-height:1.4;flex:1;';

      const price = MERCHANT_SERVICE_PRICES[service.id];
      const alreadyHealed =
        service.id === 'heal' && this.campaign.activeParty.every((h) => h.hp >= h.maxHp);
      const waitingForLeader = this.cooperativeMode && !this.cooperativeLeader;
      const disabled =
        waitingForLeader || Boolean(service.bought) || alreadyHealed || this.campaign.gold < price;

      const buyBtn = el('button');
      buyBtn.type = 'button';
      buyBtn.textContent = service.bought
        ? '✓ Ativo'
        : alreadyHealed
          ? 'Grupo já curado'
          : price.toLocaleString('pt-BR') + ' ouro';
      buyBtn.disabled = disabled;
      buyBtn.style.cssText =
        'width:100%;margin-top:4px;padding:8px 6px;border:1px solid #c59b55;border-radius:3px;' +
        'font-weight:900;font-size:11px;cursor:' + (disabled ? 'not-allowed' : 'pointer') + ';' +
        'background:' + (disabled ? '#3a3020' : 'linear-gradient(180deg,#9a7030,#5c4016)') + ';' +
        'color:' + (disabled ? '#8a7a60' : '#fff0c4') + ';' +
        'box-shadow:' + (disabled ? 'none' : 'inset 0 1px 0 #f0d78a66,0 2px 0 #1a120c') + ';';
      buyBtn.addEventListener('click', () => {
        if (this.campaign.buyMerchantService(service.id)) this.render();
      });

      card.append(name, desc, buyBtn);
      grid.append(card);
    }

    const leaveBtn = el('button', undefined, 'Continuar para o próximo andar');
    leaveBtn.type = 'button';
    const waitingForLeader = this.cooperativeMode && !this.cooperativeLeader;
    leaveBtn.disabled = waitingForLeader;
    if (waitingForLeader) leaveBtn.textContent = 'Aguardando o líder do grupo...';
    leaveBtn.style.cssText =
      'display:block;width:100%;margin-top:14px;padding:12px;border:2px solid #e3bd72;border-radius:4px;' +
      'font-weight:900;font-size:14px;cursor:' + (waitingForLeader ? 'not-allowed' : 'pointer') + ';' +
      'background:' + (waitingForLeader ? '#3a3020' : 'linear-gradient(180deg,#b8923e,#64451f)') + ';' +
      'color:#fff1c7;box-shadow:inset 0 1px 0 #f0d78a88,0 4px 0 #1a120c;';
    leaveBtn.addEventListener('click', () => {
      if (this.cooperativeMode && !this.cooperativeLeader) return;
      this.campaign.continueAfterMerchant();
      this.render();
    });

    shopPanel.append(title, wallet, intro, grid, leaveBtn);
    center.append(shopPanel);

    // Somente o painel de mercadorias permanece visível nesta etapa.
    stage.append(center);
    this.merchantModal.replaceChildren(stage);
  }

  /** Encontro narrativo do homem ferido, com opções de ajudar, furtar ou ignorar. */
  private renderWoundedStranger(): void {
    if (!this.campaign.hasPendingWoundedStranger) {
      this.woundedStrangerModal.hidden = true;
      this.woundedStrangerModal.style.display = 'none';
      this.woundedStrangerModal.replaceChildren();
      return;
    }

    this.woundedStrangerModal.hidden = false;
    this.woundedStrangerModal.style.cssText =
      'position:fixed;inset:0;z-index:5200;display:block;box-sizing:border-box;' +
      'background:radial-gradient(ellipse at 55% 38%,#58462c99 0%,#17130fbb 62%,#080706ee 100%);pointer-events:auto;';

    const stage = el('div', 'wounded-stranger-stage');
    stage.style.cssText =
      'position:absolute;inset:0;display:grid;grid-template-columns:minmax(130px,30%) minmax(0,1fr);' +
      'grid-template-rows:minmax(0,1fr) auto;';

    const portraitCol = el('div');
    portraitCol.style.cssText =
      'grid-row:1 / -1;display:flex;align-items:flex-end;justify-content:center;min-width:0;' +
      'padding:0 0 0 clamp(4px,1vw,12px);pointer-events:none;z-index:2;';

    // A arte é carregada automaticamente quando homem-ferido.png existir na pasta de NPCs.
    const woundedPortraitUrl = npcSpriteUrls['../assets/sprites/npcs/homem-ferido.png'];
    if (woundedPortraitUrl) {
      const portrait = el('img');
      portrait.src = woundedPortraitUrl;
      portrait.alt = 'Homem ferido com um colar dourado';
      portrait.style.cssText =
        'width:min(88%,360px);height:min(78vh,560px);object-fit:contain;object-position:center bottom;' +
        'filter:drop-shadow(0 12px 20px #000d);';
      portraitCol.append(portrait);
    } else {
      // Silhueta provisória em CSS até a arte definitiva do encontro ficar pronta.
      const silhouette = el('div');
      silhouette.setAttribute('aria-label', 'Silhueta de um homem ferido');
      silhouette.style.cssText =
        'position:relative;width:min(78%,300px);height:min(76vh,520px);min-height:220px;' +
        'filter:drop-shadow(0 12px 20px #000d);';
      const hood = el('div');
      hood.style.cssText =
        'position:absolute;left:22%;top:2%;width:56%;height:32%;border-radius:48% 48% 30% 30%;' +
        'background:linear-gradient(145deg,#554638,#211b17 72%);clip-path:polygon(50% 0,100% 55%,82% 100%,18% 100%,0 55%);';
      const face = el('div');
      face.style.cssText =
        'position:absolute;left:37%;top:17%;width:27%;height:18%;border-radius:45%;background:linear-gradient(120deg,#9b8065,#3c3027);';
      const body = el('div');
      body.style.cssText =
        'position:absolute;left:12%;right:12%;top:32%;bottom:0;border-radius:48% 48% 8% 8%;' +
        'background:linear-gradient(100deg,#514335,#171411 70%);clip-path:polygon(30% 0,70% 0,100% 100%,0 100%);';
      const necklace = el('div');
      necklace.style.cssText =
        'position:absolute;left:49%;top:36%;width:13px;height:13px;border-radius:50%;' +
        'background:radial-gradient(circle at 35% 30%,#fff7b5 0%,#f5cf55 28%,#9b6415 75%);' +
        'box-shadow:0 0 8px 4px #f4cb5588,0 0 24px 8px #e4ad3777;';
      silhouette.append(hood,face,body,necklace);
      portraitCol.append(silhouette);
  
      }
    
    const center = el('div');
    center.style.cssText =
      'grid-column:2;grid-row:1;display:flex;flex-direction:column;align-items:center;' +
      'justify-content:center;gap:clamp(7px,1.25vh,14px);padding:clamp(10px,2vw,28px);' +
      'padding-bottom:clamp(10px,2vh,24px);box-sizing:border-box;min-height:0;overflow:hidden;z-index:2;';

    const eyebrow = el('p', undefined, 'ENCONTRO INESPERADO');
    eyebrow.style.cssText = 'margin:0;color:#d6b66b;font-size:11px;font-weight:900;letter-spacing:.2em;text-shadow:0 2px 8px #000;';
    const heading = el('h2', undefined, 'Um homem ferido');
    heading.style.cssText =
      'margin:0;color:#f3e7d1;font-family:Georgia,"Times New Roman",serif;' +
      'font-size:clamp(24px,4vw,38px);text-align:center;text-shadow:0 3px 12px #000;';
    const description = el('p');
    description.style.cssText =
      'width:min(680px,100%);margin:0;padding:clamp(14px,2vw,22px);box-sizing:border-box;' +
      'background:#211b16dd;border:1px solid #8b7047;color:#eadfc9;' +
      'font:clamp(14px,1.5vw,18px)/1.65 Georgia,"Times New Roman",serif;text-align:center;box-shadow:0 10px 30px #0008;';
    description.textContent =
      'À margem do caminho, um homem está caído, com a roupa rasgada e a respiração pesada. ' +
      'Ele ergue os olhos por um instante, mas não parece ter forças para pedir ajuda. ' +
      'Entre os rasgos do tecido, algo dourado reflete a luz das tochas: um colar antigo, bonito demais para alguém que aparenta não ter mais nada.';

    const actions = el('div');
    actions.style.cssText = 'display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;width:min(700px,100%);';
    const buttonStyle =
      'min-height:48px;padding:12px 16px;border:1px solid #b89558;background:linear-gradient(180deg,#51402b,#2a2118);' +
      'color:#f4e6ca;font-weight:900;font-size:clamp(13px,1.3vw,16px);cursor:pointer;box-shadow:inset 0 1px 0 #fff2,0 5px 14px #0008;';
    const help = el('button', undefined, 'Ajudar o homem');
    help.type = 'button';
    help.style.cssText = buttonStyle + 'border-color:#c5a45e;background:linear-gradient(180deg,#80622e,#493319);';
    help.addEventListener('click', () => { if (this.campaign.helpWoundedStranger()) this.render(); });
    const steal = el('button', undefined, 'Furtar o colar');
    steal.type = 'button';
    steal.style.cssText = buttonStyle + 'border-color:#8b5cf6;background:linear-gradient(180deg,#49336f,#241936);';
    steal.addEventListener('click', () => {
      if (this.campaign.stealWoundedStrangerNecklace()) this.render();
    });
    const ignore = el('button', undefined, 'Ignorar e seguir');
    ignore.type = 'button';
    ignore.style.cssText = buttonStyle + 'border-color:#786b5b;background:linear-gradient(180deg,#403a33,#211e1a);';
    ignore.addEventListener('click', () => { if (this.campaign.ignoreWoundedStranger()) this.render(); });
    actions.append(help,steal,ignore);
    center.append(eyebrow,heading,description,actions);

    const speechBackground = el('div');
    speechBackground.style.cssText =
      'position:absolute;left:0;right:0;bottom:0;height:clamp(86px,13vh,124px);' +
      'background:#eee6d7;border:3px solid #302317;box-shadow:0 -4px 16px #0009;z-index:1;pointer-events:none;';
    const speech = this.buildMerchantSpeech(
      'Peço-lhe sua ajuda... Um dia já fui forte, mas hoje nem sei quanto ainda consigo resistir.',
    );
    speech.style.cssText += 'color:#2b2117;font-size:clamp(14px,1.35vw,19px);';
    stage.append(speechBackground,portraitCol,center,speech);
    this.woundedStrangerModal.replaceChildren(stage);
  }

  private renderOracle(): void {
    if (!this.campaign.hasPendingOracle) {
      this.oracleActionPending = false;
      this.oracleModal.hidden = true;
      this.oracleModal.style.display = 'none';
      this.oracleModal.replaceChildren();
      return;
    }

    this.oracleModal.hidden = false;
    this.oracleModal.style.cssText =
      'position:fixed;inset:0;z-index:5100;display:block;box-sizing:border-box;' +
      'background:rgba(3,10,18,.64);pointer-events:auto;';

    const stage = el('div', 'oracle-stage');
    stage.style.cssText =
      'position:absolute;inset:0;display:grid;' +
      'grid-template-columns:minmax(135px,29%) minmax(0,1fr);' +
      'grid-template-rows:minmax(0,1fr) auto;' +
      'background:radial-gradient(ellipse at 72% 35%,#174b5b99 0%,#071b2c66 48%,transparent 78%);';

    const speechBackground = el('div', 'oracle-speech-background');
    speechBackground.style.cssText =
      'position:absolute;left:0;right:0;bottom:0;height:clamp(104px,16vh,146px);' +
      'box-sizing:border-box;background:#e9f1ef;' +
      'border:3px solid #173d4b;box-shadow:0 -4px 16px #0009,inset 0 0 0 1px #fff8;' +
      'z-index:1;pointer-events:none;';

    // Placeholder visual temporário: criatura abissal já existente no projeto.
    const portraitCol = el('div');
    portraitCol.style.cssText =
      'grid-row:1 / -1;display:flex;align-items:flex-end;justify-content:center;' +
      'min-width:0;padding:0 0 0 clamp(2px,1vw,10px);pointer-events:none;z-index:2;';
    const portrait = el('img') as HTMLImageElement;
    portrait.src = npcSpriteUrls['../assets/sprites/npcs/oraculo.png'] ?? '';
    portrait.alt = 'Figura provisória do Oráculo das Profundezas';
    portrait.style.cssText =
      'display:block;width:min(100%,390px);height:auto;max-height:86vh;' +
      'object-fit:contain;object-position:bottom center;' +
      'filter:drop-shadow(0 10px 22px #000e) saturate(.8);';
    portraitCol.append(portrait);

    const center = el('div');
    center.style.cssText =
      'grid-column:2;grid-row:1;min-width:0;min-height:0;display:flex;flex-direction:column;' +
      'align-items:stretch;justify-content:center;gap:clamp(8px,1.5vh,14px);' +
      'padding:clamp(10px,2vw,26px);padding-bottom:clamp(112px,17vh,154px);' +
      'box-sizing:border-box;overflow:auto;z-index:2;';

    const heading = el('div');
    heading.style.cssText = 'text-align:center;flex:0 0 auto;';
    const eyebrow = el('p', undefined, 'ENCONTRO RARO');
    eyebrow.style.cssText =
      'margin:0 0 5px;color:#9ce4e8;font-size:11px;font-weight:900;letter-spacing:.18em;' +
      'text-shadow:0 2px 5px #00131c;';
    const title = el('h2', undefined, 'Oráculo das Profundezas');
    title.style.cssText =
      'margin:0;color:#e5fbff;font-family:Georgia,"Times New Roman",serif;' +
      'font-size:clamp(20px,3vw,30px);text-shadow:0 3px 9px #00131c;';
    heading.append(eyebrow,title);

    const options = this.campaign.getOracleSacrificeOptions();
    const slotLabels: Record<string,string> = {
      chest:'Peitoral', boots:'Botas', helmet:'Capacete', amulet:'Amuleto',
      weapon:'Arma', 'off-hand':'Mão secundária', ring:'Anel',
    };
    const waitingForLeader = this.cooperativeMode && !this.cooperativeLeader;
    const heroes = Array.from(new Map(options.map((option) => [
      option.heroUid,
      { uid: option.heroUid, name: option.heroName, level: option.heroLevel },
    ])).values());

    // Primeiro escolhe o herói; só depois exibe os equipamentos daquele personagem.
    if (this.oracleSelectedHeroUid && !heroes.some((hero) => hero.uid === this.oracleSelectedHeroUid)) {
      this.oracleSelectedHeroUid = null;
    }
    const selectedHero = heroes.find((hero) => hero.uid === this.oracleSelectedHeroUid) ?? null;
    const heroOptions = selectedHero
      ? options.filter((option) => option.heroUid === selectedHero.uid)
      : [];

    const contentPanel = el('div');
    contentPanel.style.cssText =
      'display:flex;flex-direction:column;gap:10px;width:100%;max-width:760px;min-width:0;' +
      'max-height:min(62vh,620px);margin:0 auto;padding:12px;box-sizing:border-box;' +
      'background:rgba(4,25,36,.78);border:1px solid #4d8996;box-shadow:0 8px 24px #0008;';

    if (options.length === 0) {
      const empty = el('div', undefined,
        'Nenhum equipamento permanente vestido pode ser oferecido. Você pode recusar e seguir viagem.');
      empty.style.cssText =
        'padding:16px;text-align:center;color:#d8edf0;line-height:1.5;';
      contentPanel.append(empty);
    } else if (!selectedHero) {
      const instruction = el('p', undefined, 'Escolha qual personagem fará o sacrifício:');
      instruction.style.cssText = 'margin:0;color:#d8edf0;text-align:center;font-weight:700;';
      const heroList = el('div');
      heroList.style.cssText =
        'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));' +
        'gap:10px;overflow-y:auto;min-height:0;padding:3px;';
      for (const hero of heroes) {
        const count = options.filter((option) => option.heroUid === hero.uid).length;
        const button = el('button');
        button.type = 'button';
        button.disabled = waitingForLeader;
        button.style.cssText =
          'display:flex;flex-direction:column;gap:7px;min-width:0;padding:16px;text-align:left;' +
          'background:linear-gradient(180deg,#17495aee,#092a3aee);border:1px solid #65b9c4;' +
          'box-shadow:inset 0 1px 0 #d9ffff33,0 4px 12px #0007;color:#effdff;' +
          'cursor:'+(button.disabled?'not-allowed':'pointer')+';opacity:'+(button.disabled?'.55':'1')+';';
        const name = el('strong', undefined, hero.name);
        name.style.cssText = 'color:#9ce4e8;font-size:16px;';
        const level = el('span', undefined, 'Nível '+hero.level);
        level.style.cssText = 'font-size:13px;';
        const equipment = el('small', undefined, count+' equipamento(s) disponível(is)');
        equipment.style.cssText = 'color:#f2d99b;font-size:11px;';
        button.append(name,level,equipment);
        button.addEventListener('click', () => {
          if (waitingForLeader) return;
          this.oracleSelectedHeroUid = hero.uid;
          this.renderOracle();
        });
        heroList.append(button);
      }
      contentPanel.append(instruction,heroList);
    } else {
      const selectedHeading = el('div');
      selectedHeading.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';
      const selectedName = el('strong', undefined, selectedHero.name+' · Nv. '+selectedHero.level);
      selectedName.style.cssText = 'color:#9ce4e8;font-size:14px;';
      const back = el('button', undefined, '← Trocar personagem');
      back.type = 'button';
      back.disabled = this.oracleActionPending || waitingForLeader;
      back.style.cssText =
        'padding:7px 10px;border:1px solid #9ac5ca;background:#254653;color:#e2f3f4;' +
        'font-weight:800;font-size:11px;cursor:pointer;';
      back.addEventListener('click', () => {
        if (this.oracleActionPending || waitingForLeader) return;
        this.oracleSelectedHeroUid = null;
        this.renderOracle();
      });
      selectedHeading.append(selectedName,back);

      const instruction = el('p', undefined, 'Escolha um equipamento para destruir permanentemente:');
      instruction.style.cssText = 'margin:0;color:#d8edf0;font-size:12px;';
      const list = el('div');
      list.style.cssText =
        'display:flex;flex-direction:column;gap:8px;min-height:0;max-height:min(39vh,390px);' +
        'overflow-y:auto;overscroll-behavior:contain;padding:3px 7px 3px 3px;scrollbar-gutter:stable;';
      for (const option of heroOptions) {
        const button = el('button');
        button.type = 'button';
        button.disabled = this.oracleActionPending || !this.onOracleSacrifice || waitingForLeader;
        button.style.cssText =
          'display:flex;flex-direction:column;gap:4px;flex:0 0 auto;min-width:0;padding:11px 13px;text-align:left;' +
          'background:linear-gradient(180deg,#17495aee,#092a3aee);border:1px solid #65b9c4;' +
          'box-shadow:inset 0 1px 0 #d9ffff33,0 4px 12px #0007;color:#effdff;' +
          'cursor:'+(button.disabled?'not-allowed':'pointer')+';opacity:'+(button.disabled?'.55':'1')+';';
        const item = el('strong', undefined, option.itemName);
        item.style.cssText = 'font-size:15px;overflow-wrap:anywhere;';
        const slot = el('small', undefined, slotLabels[option.slot] ?? option.slot);
        slot.style.cssText = 'color:#a9cbd2;font-size:11px;';
        const reward = el('small', undefined, 'Sacrificar → +1 nível · +3 atributos');
        reward.style.cssText = 'margin-top:3px;color:#f2d99b;font-size:10px;font-weight:800;';
        button.append(item,slot,reward);
        button.addEventListener('click', async () => {
          if (this.oracleActionPending || !this.onOracleSacrifice || waitingForLeader) return;
          const confirmed = window.confirm(
            'Sacrificar '+option.itemName+' de '+option.heroName+'? O item será destruído permanentemente. '+
            option.heroName+' receberá 1 nível e 3 pontos de atributo.',
          );
          if (!confirmed) return;
          this.oracleActionPending = true;
          button.disabled = true;
          button.textContent = 'O Oráculo está realizando a troca...';
          try {
            const saved = await this.onOracleSacrifice!(option.classId, option.persistentItemId);
            if (saved && this.campaign.sacrificeOracleItem(option.heroUid, option.instanceId, option.slot)) {
              this.oracleSelectedHeroUid = null;
              this.render();
              return;
            }
          } catch (error) {
            console.error('Falha inesperada ao concluir o sacrifício do Oráculo:', error);
          }
          this.oracleActionPending = false;
          window.alert('Não foi possível concluir o sacrifício. O item foi mantido; tente novamente.');
          this.renderOracle();
        });
        list.append(button);
      }
      contentPanel.append(selectedHeading,instruction,list);
    }

    const decline = el('button', undefined, waitingForLeader
      ? 'Aguardando o líder do grupo...'
      : 'Recusar a oferta e continuar');
    decline.type = 'button';
    decline.disabled = this.oracleActionPending || waitingForLeader;
    decline.style.cssText =
      'align-self:center;width:min(360px,100%);padding:11px 16px;' +
      'border:1px solid #9ac5ca;background:linear-gradient(180deg,#254653,#102d3a);' +
      'color:#e2f3f4;font-weight:900;font-size:13px;cursor:'+(decline.disabled?'not-allowed':'pointer')+';' +
      'opacity:'+(decline.disabled?'.6':'1')+';box-shadow:0 4px 12px #0007;';
    decline.addEventListener('click', () => {
      if (waitingForLeader || this.oracleActionPending) return;
      this.oracleSelectedHeroUid = null;
      if (this.campaign.continueAfterOracle()) this.render();
    });

    center.append(heading,contentPanel,decline);

    const bubble = this.buildMerchantSpeech(
      'O abismo sempre cobra um preço. Entregue uma relíquia, e concederei ao seu portador o poder de mais um nível.',
    );
    bubble.style.cssText +=
      'color:#173d4b;font-size:clamp(15px,1.45vw,21px);' +
      'padding:clamp(14px,2vh,22px) clamp(18px,2.4vw,36px);' +
      'align-self:stretch;display:flex;align-items:center;';

    stage.append(speechBackground,portraitCol,center,bubble);
    this.oracleModal.replaceChildren(stage);
  }

  /** Balão de fala estilo JRPG / Persona (base da tela). */
  private buildMerchantSpeech(text: string): HTMLElement {
    const bubble = el('div', 'merchant-speech');
    bubble.style.cssText =
      'grid-column:1 / -1;grid-row:2;position:relative;z-index:3;' +
      'width:100%;box-sizing:border-box;align-self:end;' +
      'margin:0;padding:clamp(14px,2vh,22px) clamp(18px,2.4vw,36px);' +
      'background:transparent;color:#1a120c;' +
      'font-family:Georgia,"Times New Roman",serif;' +
      'font-size:clamp(17px,1.65vw,23px);line-height:1.4;font-weight:700;';

    const tail = el('div');
    tail.style.cssText =
      'display:none;';
    const tailInner = el('div');
    tailInner.style.cssText = 'display:none;';

    const line = el('p', undefined, text);
    line.style.cssText = 'position:relative;margin:0;max-width:100%;';
    bubble.append(tail, tailInner, line);
    return bubble;
  }

  /** Aviso dos golpes de chefe anunciados (some quando são resolvidos ou cancelados). */
  private renderTelegraphs(): void {
    const pending = this.state.pendingTelegraphs;
    this.telegraphBox.hidden = pending.length === 0;
    if (pending.length === 0) return;

    const lines = pending.map((intent) => {
      const line = el('p', 'telegraph-line');
      line.append(
        el('strong', undefined, `⚠ ${intent.bossName} está preparando ${intent.attackName}!`),
        document.createTextNode(
          ` As casas em vermelho serão atingidas (${intent.damage} de dano, ${intent.cells.length} casas).`,
        ),
      );
      return line;
    });
    const hint = el(
      'p',
      'telegraph-hint',
      'Mova um herói para fora da área antes da resolução — ou passe a vez e aceite o golpe.',
    );
    this.telegraphBox.replaceChildren(...lines, hint);
  }

  /** Banner de fim de andar/campanha e botão "Avançar" (só visível com o andar concluído). */
  private renderCampaignEnd(status: CampaignStatus, floor: number): void {
    this.bannerEl.hidden = status === 'fighting';
    this.advanceButton.hidden = true;

    switch (status) {
      case 'fighting':
        break;
      case 'floor-cleared':
        this.bannerEl.className = 'banner banner--cleared';
        this.bannerEl.textContent = this.campaign.isWandererVictory
          ? 'O Peregrino Esquecido foi derrotado! Faça a extração para garantir o Anel do Peregrino.'
          : `Andar ${floor} concluído! Todos os monstros foram derrotados.`;
        this.advanceButton.textContent = `Avançar para o andar ${floor + 1}`;
        break;
      case 'completed':
        this.bannerEl.className = 'banner banner--completed';
        this.bannerEl.textContent =
          'Campanha de teste concluída! O Ídolo do Abismo foi derrotado e todos os 10 andares foram vencidos.';
        break;
      case 'defeated':
        this.bannerEl.className = 'banner banner--defeat';
        this.bannerEl.textContent = `Derrota! Todos os heróis foram derrotados. A campanha terminou no andar ${floor}.`;
        break;
    }
  }


  /** Painel de atributos e progresso do herói selecionado. */
  private renderCharacterStats(selected: Unit | null): void {
    if (!selected || selected.definition.team !== 'hero' || !selected.progression) {
      this.characterStatsBox.hidden = true;
      this.attributesButton.hidden = true;
      this.characterStatsBox.replaceChildren();
      return;
    }

    const p = selected.progression;
    const needed = xpRequiredForNextLevel(p.level);
    const ratio = Math.max(0, Math.min(1, p.xp / needed));
    const header = el('div', 'character-stats__header');
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;';
    header.append(
      el('h2', undefined, selected.definition.name),
      el('strong', undefined, `NÍVEL ${p.level}`),
    );

    const xpRow = el('div', 'character-stats__xp-row');
    xpRow.style.cssText = 'display:flex;justify-content:space-between;gap:8px;font-size:0.85rem;margin:6px 0;';
    xpRow.append(
      el('span', undefined, 'Experiência'),
      el('strong', undefined, `${p.xp} / ${needed} XP`),
    );
    const xpFill = el('div', 'character-stats__xp-fill');
    xpFill.style.cssText = `height:100%;width:${ratio * 100}%;background:#a78bfa;border-radius:inherit;transition:width 160ms ease;`;
    const xpBar = el('div', 'character-stats__xp-bar');
    xpBar.style.cssText = 'height:9px;background:#272536;border:1px solid #4b465e;border-radius:6px;overflow:hidden;';
    xpBar.append(xpFill);
    const remaining = el('p', 'character-stats__remaining', `Faltam ${Math.max(0, needed - p.xp)} XP para o próximo nível`);
    remaining.style.cssText = 'font-size:0.78rem;opacity:0.8;margin:5px 0 10px;';

    const stats = el('div', 'character-stats__grid');
    stats.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;';
    const values: Array<[string, string]> = [
      ['PV', `${selected.hp} / ${selected.maxHp}`],
      ['Dano', String(selected.damage)],
    ];
    for (const [label, value] of values) {
      const tile = el('div', 'character-stats__tile');
      tile.style.cssText = 'background:#171923;border:1px solid #343746;padding:7px 9px;border-radius:4px;display:flex;justify-content:space-between;gap:6px;';
      tile.append(el('span', undefined, label), el('strong', undefined, value));
      stats.append(tile);
    }

    const pointsTitle = el('h3', undefined, `Distribuir atributos · ${p.unspentAttributePoints} ponto(s)`);
    pointsTitle.style.cssText = 'font-size:0.95rem;margin:12px 0 6px;';
    const quickAmounts = el('div', 'character-stats__quick-amounts');
    quickAmounts.style.cssText = 'display:flex;justify-content:flex-end;gap:6px;margin:0 0 8px;';
    for (const amount of [10, 50, 100]) {
      const quickButton = el('button', 'btn-attribute-batch', `+ ${amount}`);
      quickButton.type = 'button';
      quickButton.disabled = this.attributeSavePending || p.unspentAttributePoints < 1 || this.state.phase !== 'player' || selected.hp <= 0;
      quickButton.title = `Selecionar ${amount} ponto(s) para o próximo atributo escolhido`;
      quickButton.style.cssText = 'min-width:54px;padding:5px 9px;border:1px solid #8b7be8;border-radius:4px;background:#342c57;color:#fff;font-weight:700;cursor:pointer;';
      quickButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.pendingAttributeBatch = amount;
        quickAmounts.querySelectorAll('button').forEach((button) => {
          (button as HTMLButtonElement).style.background = button === quickButton ? '#6d5bb2' : '#342c57';
        });
      });
      quickAmounts.append(quickButton);
    }
    const attributes = el('div', 'character-stats__attributes');
    attributes.style.cssText = 'display:grid;gap:6px;';
    const attributeRows: Array<{ key: AttributeName; label: string; value: number; effect: string }> = [
      { key: 'strength', label: 'Força', value: p.attributes.strength, effect: '+1 dano por ponto' },
      { key: 'vitality', label: 'Vitalidade', value: p.attributes.vitality, effect: '+5 PV máximos por ponto' },
      { key: 'defense', label: 'Defesa', value: p.attributes.defense, effect: '−1 dano recebido por ponto (mín. 1)' },
    ];
    for (const attribute of attributeRows) {
      const row = el('div', 'character-stats__attribute-row');
      row.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:8px;background:#171923;border:1px solid #343746;padding:8px 9px;border-radius:4px;';
      const info = el('div');
      info.append(el('strong', undefined, attribute.label), el('div', undefined, attribute.effect));
      info.lastElementChild && ((info.lastElementChild as HTMLElement).style.cssText = 'font-size:0.72rem;opacity:0.72;margin-top:2px;');
      row.append(info, el('strong', undefined, String(attribute.value)));
      const add = el('button', 'btn-attribute', '+');
      add.type = 'button';
      add.title = `Adicionar 1 ponto em ${attribute.label}`;
      add.setAttribute('aria-label', add.title);
      add.disabled = this.attributeSavePending || p.unspentAttributePoints < 1 || this.state.phase !== 'player' || selected.hp <= 0;
      add.style.cssText = 'min-width:34px;height:32px;border:1px solid #8b7be8;border-radius:4px;background:#342c57;color:#fff;font-weight:700;cursor:pointer;';
      add.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const requestedPoints = Math.min(this.pendingAttributeBatch ?? 1, selected.progression?.unspentAttributePoints ?? 0);
        this.pendingAttributeBatch = null;
        if (requestedPoints < 1 || this.attributeSavePending) return;
        this.attributeSavePending = true;
        this.render();
        void (async () => {
          try {
            const saved = this.onAllocateAttribute
              ? await this.onAllocateAttribute(selected.definition.id, attribute.key, requestedPoints)
              : true;
            if (!saved) {
              window.alert('Não foi possível salvar os atributos. Nenhum ponto foi consumido.');
              return;
            }
            if (!this.state.applyPersistedAttributeAllocation(selected.uid, attribute.key, requestedPoints)) {
              window.alert('Os atributos foram salvos, mas a interface mudou durante a operação. Recarregue a tela para sincronizar.');
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Erro desconhecido.';
            window.alert('Falha ao salvar atributos: ' + message);
          } finally {
            this.attributeSavePending = false;
            this.render();
          }
        })();
      });
      row.append(add);
      attributes.append(row);
    }

    this.attributesButton.hidden = this.cooperativeMode;
    this.attributesButton.textContent = 'Atributos · ' + selected.definition.name;
    this.attributesButton.style.cssText = 'width:100%;padding:9px;background:#342c57;border:1px solid #8b7be8;color:#fff;font-weight:800;cursor:pointer;';
    this.characterStatsBox.hidden = false;
    this.characterStatsBox.style.cssText = 'padding:12px;margin:8px 0;background:#20212b;border:1px solid #4b465e;border-radius:5px;color:#f3f0ff;';
    this.characterStatsBox.replaceChildren(header, xpRow, xpBar, remaining, stats, pointsTitle, quickAmounts, attributes);
    this.attributesModal.style.display = this.attributesOpen ? 'flex' : 'none';
    this.attributesModal.hidden = !this.attributesOpen;
  }

  /** Mostra nome, descrição, disponibilidade e controles da habilidade do herói selecionado. */
  private renderAbility(selected: Unit | null, canAct: boolean): void {
    const ability = selected?.definition.ability ?? null;
    if (!selected || !ability || !canAct) {
      this.abilityBox.hidden = true;
      this.specialConfirmModal.hidden = true;
      this.specialConfirmModal.style.display = 'none';
      return;
    }

    const used = selected.abilityUsed;
    const targeting = this.state.targeting;

    // A habilidade fica acessível pelo botão sobre o retrato; a caixa textual não ocupa mais o painel.
    this.abilityBox.hidden = true;
    this.abilityNameEl.textContent = ability.name;
    this.abilityStatusEl.textContent = used ? 'Já utilizada' : 'Disponível';
    this.abilityStatusEl.className = `ability-status ability-status--${used ? 'used' : 'ready'}`;
    this.abilityDescEl.textContent = ability.description;

    // Escolhendo alvo: instrução do passo atual + Confirmar/Cancelar. Senão: botão "Usar".
    const targetReady = targeting !== null && this.state.canConfirmAbility;
    this.useButton.hidden = targeting !== null;
    this.useButton.disabled = !this.state.canUseAbility(selected);
    this.confirmButton.hidden = !targetReady;
    this.confirmButton.disabled = !targetReady;
    this.cancelButton.hidden = !targetReady;
    this.specialConfirmText.textContent = this.state.targetingHint;
    // A janela só aparece depois que o jogador escolhe um alvo/área válida.
    this.specialConfirmModal.hidden = !targetReady;
    this.specialConfirmModal.style.display = targetReady ? 'flex' : 'none';

    if (targeting) {
      this.abilityHintEl.textContent = 'Escolha o alvo no tabuleiro e confirme aqui.';
    } else if (used) {
      this.abilityHintEl.textContent = 'Esta habilidade já foi usada neste combate.';
    } else {
      this.abilityHintEl.textContent = 'Usar a habilidade substitui o movimento deste turno.';
    }

    const notice = this.state.notice;
    this.noticeEl.hidden = notice === null;
    this.noticeEl.textContent = notice ?? '';
  }

  private createUnitCard(unit: Unit): HTMLElement {
    const def = unit.definition;
    const isHero = def.team === 'hero';
    const alive = unit.hp > 0;

    let card: HTMLElement;
    if (isHero) {
      const heroCard = el('div', 'unit-card');
      heroCard.setAttribute('role', 'button');
      heroCard.setAttribute('aria-label', `Selecionar ${def.name}`);
      heroCard.setAttribute('aria-pressed', String(unit.uid === this.state.selectedUid));
      heroCard.setAttribute('aria-disabled', String(!alive || this.state.phase !== 'player'));
      heroCard.tabIndex = alive && this.state.phase === 'player' ? 0 : -1;
      heroCard.addEventListener('click', () => {
        if (alive && this.state.phase === 'player') this.state.toggleSelection(unit.uid);
      });
      heroCard.addEventListener('keydown', (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && alive && this.state.phase === 'player') {
          event.preventDefault();
          event.stopPropagation();
          this.state.toggleSelection(unit.uid);
        }
      });
      card = heroCard;
    } else {
      card = el('div', 'unit-card');
    }

    if (!alive) {
      card.classList.add('dead');
    } else if (unit.uid === this.state.selectedUid) {
      card.classList.add('selected');
    }

    const rank: EncounterType = isHero ? 'normal' : (def.rank ?? 'normal');
    const badgeClass = isHero ? 'badge' : rank === 'normal' ? 'badge badge--monster' : `badge badge--monster badge--${rank}`;
    const badge = el('span', badgeClass, def.symbol);
    badge.style.background = cssColor(def.color);
    const heroPortraits: Record<string, string> = {
      warrior: warriorPortrait,
      assassin: assassinPortrait,
      archer: archerPortrait,
      mage: magePortrait,
      cleric: clericPortrait,
    };
    let portrait: HTMLImageElement | null = null;
    if (isHero) {
      portrait = document.createElement('img');
      portrait.className = 'battle-hero-portrait';
      portrait.alt = def.name;
      portrait.src = heroPortraits[def.id] ?? '';
    }

    const name = el('span', 'unit-name', def.name);
    if (rank !== 'normal') name.append(el('span', `unit-rank unit-rank--${rank}`, RANK_LABEL[rank]));

    const top = el('div', 'unit-top');
    if (isHero) top.append(name, el('span', 'unit-hp', `PV ${unit.hp}/${unit.maxHp}`));
    else top.append(name);

    const fill = el('div', 'hp-fill');
    const ratio = Math.max(0, Math.min(1, unit.hp / unit.maxHp));
    fill.style.width = `${ratio * 100}%`;
    if (ratio <= 0.25) {
      fill.classList.add('hp-fill--low');
    } else if (ratio <= 0.5) {
      fill.classList.add('hp-fill--mid');
    }
    const bar = el('div', 'hp-bar');
    bar.append(fill);

    const info = el('div', 'unit-info');
    if (isHero) info.append(top, bar, el('div', 'unit-stats', this.statsText(unit, alive)));
    else info.append(top, el('div', 'unit-stats', this.statsText(unit, alive)));

    if (isHero && unit.uid === this.state.selectedUid && this.state.phase === 'player' && unit.hp > 0 && def.ability) {
      const portraitWrap = el('div', 'hero-portrait-wrap');
      portraitWrap.append(portrait ?? badge, this.useButton);
      this.useButton.classList.add('hero-special-button');
      this.useButton.textContent = 'HAB.';
      this.useButton.title = `${def.ability.name}: ${def.ability.description}`;
      this.useButton.setAttribute('aria-label', `Usar habilidade especial: ${def.ability.name}`);
      this.useButton.addEventListener('pointerdown', (event) => event.stopPropagation());
      this.useButton.addEventListener('click', (event) => event.stopPropagation());
      card.append(portraitWrap, info);
    } else {
      card.append(portrait ?? badge, info);
    }
    return card;
  }

  private statsText(unit: Unit, alive: boolean): string {
    if (!alive) return 'Derrotado';
    const def = unit.definition;
    let text = `Dano ${unit.damage} · Mov ${def.movement}`;
    if (def.ability) {
      text += ` · ${def.ability.name}: ${unit.abilityUsed ? 'usada' : 'pronta'}`;
    }
    if (unit.stunned) text += ' · Atordoado';
    if ((unit.sinfulChainsTurns ?? 0) > 0) text += ' · Correntes do Pecado';
    return text;
  }
}