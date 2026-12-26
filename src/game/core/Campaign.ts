import { CAMPAIGN_FLOORS, ENCOUNTER_LABELS } from '../data/encounters';
import type { FloorConfig } from '../data/encounters';
import type { BattleSetup } from '../data/battleSetup';
import type { EncounterType, EquipmentSlot, Position, Unit, UnitDefinition } from '../types';
import { buildEncounter, createParty, prepareParty, validateFloor } from './encounter';
import { createUnit } from '../data/battleSetup';
import { HERO_DEFINITIONS } from '../data/heroes';
import { GameState } from './GameState';
import type { ProgressionPersistenceEvent } from './GameState';
import { PlayerInventory } from './progression';
import { ITEM_DEFINITIONS } from '../data/items';
import { createExpeditionGenerationSeed, generateProceduralFloors, PROCEDURAL_GENERATION_VERSION } from './proceduralGeneration';



/**
 * Situação da campanha:
 * - 'fighting': combate em andamento;
 * - 'floor-cleared': o andar foi vencido e o jogador ainda precisa confirmar o avanço;
 * - 'defeated': todos os heróis caíram, a campanha terminou;
 * - 'completed': o último andar (o chefe principal) foi vencido.
 */
export type CampaignStatus = 'fighting' | 'floor-cleared' | 'defeated' | 'completed';
export type MerchantService = 'heal' | 'damage' | 'defense' | 'luck';
export const MERCHANT_ENCOUNTER_CHANCE = 0.05;
export const ORACLE_ENCOUNTER_CHANCE = 0.01;
export const WOUNDED_STRANGER_ENCOUNTER_CHANCE = 0.01;

export interface OracleSacrificeOption {
  heroUid: string;
  classId: string;
  heroName: string;
  heroLevel: number;
  instanceId: string;
  persistentItemId: string;
  itemName: string;
  slot: EquipmentSlot;
}
export const MERCHANT_SERVICE_PRICES: Readonly<Record<MerchantService, number>> = Object.freeze({ heal: 1000, damage: 1500, defense: 1500, luck: 2500 });

/** Multiplicadores fixos de dificuldade para expedições cooperativas. */
export const COOPERATIVE_MONSTER_SCALING = Object.freeze({ hp: 10, damage: 3 });

/**
 * Estado da campanha: andar atual, grupo de heróis e o combate do andar. Não depende do Phaser
 * nem do DOM. A cena e o painel observam `battle` (todo avanço ou reinício passa por ele, via os
 * eventos 'encounter' e 'reset'); a situação da campanha é DERIVADA do resultado do combate,
 * então nunca fica fora de sincronia com ele.
 *
 * O grupo de heróis é criado uma vez por campanha e reaproveitado em todos os andares: o PV
 * é preservado, heróis derrotados continuam derrotados, e a habilidade especial volta a ficar
 * disponível a cada encontro.
 */
export class Campaign {
  /** O combate do andar atual (o mesmo objeto durante toda a campanha). */
  readonly battle: GameState;
  private readonly baseFloors: readonly FloorConfig[];
  private floors: readonly FloorConfig[];
  private readonly proceduralGenerationEnabled: boolean;
  private generationSeed: string | null = null;
  private floorIndex = 0;
  private cooperativeMode: boolean;
  private readonly onProgressionDiscovery?: (event: ProgressionPersistenceEvent) => void;
  private partyUnits: Unit[];
  private readonly persistedCharacterIds = new Map<string, string>();
  private activePartyUids: string[] = [];
  private readonly rewardedMonsterUids = new Set<string>();
  private readonly rewardMessages: string[] = [];
  private rewardGold = 0;
  private readonly rewardDrops: string[] = [];
  /** Visita e melhorias temporárias do Mercador Errante, válidas só nesta expedição. */
  private merchantPending = false;
  private oraclePending = false;
  private woundedStrangerPending = false;
  private woundedStrangerBattleActive = false;
  private woundedStrangerRewardGranted = false;
  private merchantBuffs = { damagePercent: 0, defensePercent: 0, luckMultiplier: 1 };
  private readonly merchantPurchased = new Set<'damage' | 'defense' | 'luck'>();
  /** Itens já consolidados em extrações anteriores; os novos são temporários até extrair. */
  private retainedItemIds = new Set<string>();
  /** Ouro consolidado em extrações anteriores; o ganho durante a incursão é temporário. */
  private retainedGold = 0;
  lastExpeditionResult: 'extraction' | 'combat_defeat' | 'completed' | null = null;
  lastExtractionRewards: { gold: number; items: { definition_id: string; obtained_at_floor: number }[] } | null = null;

  /** Recompensas obtidas no andar atual, exibidas ao vencer. */
  get victoryRewards(): readonly string[] { return this.rewardMessages; }
  /** Saldo atual: inclui o ouro temporário da incursão até a próxima extração. */
  gold = 0;
  /** Inventário compartilhado do jogador; os equipamentos são referências nos heróis. */
  readonly inventory = new PlayerInventory();

  constructor(
    floors: readonly FloorConfig[] = CAMPAIGN_FLOORS,
    onProgressionEvent?: (event: ProgressionPersistenceEvent) => void,
    cooperativeMode = false,
    generationSeed?: string,
  ) {
    const problems = floors.flatMap((config) => validateFloor(config));
    if (floors.length === 0) problems.push('A campanha precisa de pelo menos um andar.');
    floors.forEach((config, index) => {
      if (config.floor !== index + 1) {
        problems.push(`Andar na posição ${index + 1} está numerado como ${config.floor}.`);
      }
    });
    if (problems.length > 0) {
      throw new Error(`Campanha inválida:\n${problems.join('\n')}`);
    }

    this.baseFloors = floors;
    this.proceduralGenerationEnabled = floors === CAMPAIGN_FLOORS || typeof generationSeed === 'string';
    this.generationSeed = generationSeed ?? (this.proceduralGenerationEnabled ? createExpeditionGenerationSeed() : null);
    this.floors = this.generationSeed ? generateProceduralFloors(this.baseFloors, this.generationSeed) : this.baseFloors;
    this.cooperativeMode = cooperativeMode;
    this.onProgressionDiscovery = onProgressionEvent;
    this.partyUnits = createParty();
    this.retainedItemIds = new Set(this.inventory.instanceIds);
    this.activePartyUids = this.partyUnits.map((hero) => hero.uid);
    this.battle = new GameState(
      () => this.createEncounter(),
      (hero) => {
        const equipmentBonuses = this.inventory.specialBonusesFor(hero);
        return {
          ...equipmentBonuses,
          defensePercent: Math.min(100, equipmentBonuses.defensePercent + this.merchantBuffs.defensePercent),
          damagePercent: this.merchantBuffs.damagePercent,
        };
      },
      (event) => onProgressionEvent?.({ ...event, ...(event.kind === 'kill' || event.kind === 'discover' || event.kind === 'bestiary-kill' ? { floor: this.floorNumber } : {}) }),
    );
    this.battle.subscribe(() => {
      if (!this.woundedStrangerBattleActive) this.collectMonsterRewards();
      if (this.battle.outcome === 'defeat') this.loseExpeditionItems();
      if (this.woundedStrangerBattleActive && this.battle.outcome === 'victory' && !this.woundedStrangerRewardGranted) {
        this.woundedStrangerRewardGranted = true;
        if (!this.inventory.allItems.some((item) => item.definitionId === 'wanderer-ring')) {
          this.inventory.add('wanderer-ring', this.floorNumber);
          this.rewardMessages.push('Anel do Peregrino');
        }
      }
    });
  }

  /** Aplica a progressão permanente carregada do banco aos cinco heróis já criados. */
  loadPersistedCharacters(records: readonly {
    id: string;
    class_id: string;
    level: number;
    xp: number;
    unspent_attribute_points: number;
    strength: number;
    vitality: number;
    defense: number;
  }[]): void {
    for (const record of records) {
      if (record.id) this.persistedCharacterIds.set(record.class_id, record.id);
      const hero = this.partyUnits.find((unit) => unit.definition.id === record.class_id);
      if (!hero?.progression) continue;
      hero.progression.level = Math.max(1, record.level);
      hero.progression.xp = Math.max(0, record.xp);
      hero.progression.unspentAttributePoints = Math.max(0, record.unspent_attribute_points);
      hero.progression.attributes = {
        strength: Math.max(0, record.strength),
        vitality: Math.max(0, record.vitality),
        defense: Math.max(0, record.defense),
      };
      // Reconstitui os bônus permanentes ao carregar a conta na base.
      hero.damage += hero.progression.attributes.strength;
      hero.maxHp += hero.progression.attributes.vitality * 5;
      hero.hp = hero.maxHp;
    }
  }

  /** UID determinístico para representar no tabuleiro o personagem escolhido por cada membro. */
  static cooperativeHeroUid(characterId: string): string {
    return 'coop-' + characterId;
  }

  /**
   * Substitui o grupo local pelo roster real da sala. Cada membro ocupa uma unidade própria,
   * inclusive quando dois jogadores escolheram a mesma classe.
   */
  configureCooperativeParty(
    members: readonly {
      user_id: string;
      character_id: string;
      class_id: string;
      character_level: number;
      character_xp: number;
      unspent_attribute_points: number;
      strength: number;
      vitality: number;
      defense: number;
      equipment: readonly { slot: string; item_definition_id: string }[];
    }[],
    controlledCharacterId: string,
  ): boolean {
    if (members.length < 2 || members.length > 3) return false;
    if (!members.some((member) => member.character_id === controlledCharacterId)) return false;
    if (new Set(members.map((member) => member.character_id)).size !== members.length) return false;

    this.inventory.clear();
    const positions: Position[] = [
      { col: 1, row: 5 },
      { col: 2, row: 5 },
      { col: 3, row: 5 },
    ];
    const nextParty: Unit[] = [];

    for (const [index, member] of members.entries()) {
      const definition = HERO_DEFINITIONS.find((hero) => hero.id === member.class_id);
      if (!definition || !member.character_id) return false;
      const hero = createUnit(definition, positions[index], Campaign.cooperativeHeroUid(member.character_id));
      if (!hero.progression) return false;

      const strength = Math.max(0, Math.trunc(member.strength || 0));
      const vitality = Math.max(0, Math.trunc(member.vitality || 0));
      const defense = Math.max(0, Math.trunc(member.defense || 0));
      hero.progression.level = Math.max(1, Math.trunc(member.character_level || 1));
      hero.progression.xp = Math.max(0, Math.trunc(member.character_xp || 0));
      hero.progression.unspentAttributePoints = Math.max(0, Math.trunc(member.unspent_attribute_points || 0));
      hero.progression.attributes = { strength, vitality, defense };
      hero.damage += strength;
      hero.maxHp += vitality * 5;
      hero.hp = hero.maxHp;

      for (const equipped of member.equipment ?? []) {
        const itemDefinition = ITEM_DEFINITIONS[equipped.item_definition_id];
        if (!itemDefinition || itemDefinition.slot !== equipped.slot) continue;
        const item = this.inventory.add(itemDefinition.id);
        this.inventory.equip(hero, item.instanceId, ITEM_DEFINITIONS);
      }
      nextParty.push(hero);
    }

    this.cooperativeMode = true;
    this.generationSeed = this.proceduralGenerationEnabled ? createExpeditionGenerationSeed() : null;
    this.floors = this.generationSeed ? generateProceduralFloors(this.baseFloors, this.generationSeed) : this.baseFloors;
    this.partyUnits = nextParty;
    this.activePartyUids = nextParty.map((hero) => hero.uid);
    this.floorIndex = 0;
    this.gold = 0;
    this.retainedGold = 0;
    this.retainedItemIds = new Set(this.inventory.instanceIds);
    this.rewardedMonsterUids.clear();
    this.rewardMessages.length = 0;
    this.rewardGold = 0;
    this.rewardDrops.length = 0;
    this.lastExpeditionResult = null;
    this.lastExtractionRewards = null;
    this.resetMerchantState();

    this.battle.loadEncounter(this.createEncounter(), false);
    return this.battle.configureCooperativeMode(Campaign.cooperativeHeroUid(controlledCharacterId));
  }

  /** Snapshot JSON da campanha e do encontro em andamento. */
  exportSnapshot(): Record<string, unknown> {
    return {
      version: 1,
      generationSeed: this.generationSeed,
      generationVersion: this.generationSeed ? PROCEDURAL_GENERATION_VERSION : null,
      cooperativeMode: this.cooperativeMode,
      floorIndex: this.floorIndex,
      activePartyUids: [...this.activePartyUids],
      gold: this.gold,
      retainedGold: this.retainedGold,
      retainedItemIds: [...this.retainedItemIds],
      rewardedMonsterUids: [...this.rewardedMonsterUids],
      rewardMessages: [...this.rewardMessages],
      rewardGold: this.rewardGold,
      rewardDrops: [...this.rewardDrops],
      merchantPending: this.merchantPending,
      oraclePending: this.oraclePending,
      woundedStrangerPending: this.woundedStrangerPending,
      woundedStrangerBattleActive: this.woundedStrangerBattleActive,
      woundedStrangerRewardGranted: this.woundedStrangerRewardGranted,
      merchantBuffs: { ...this.merchantBuffs },
      merchantPurchased: [...this.merchantPurchased],
      inventory: this.inventory.exportSnapshot(),
      battle: this.battle.exportSnapshot(),
    };
  }

  /** Restaura a campanha antes de abrir a cena Phaser. */
  restoreSnapshot(snapshot: unknown, animate = false): boolean {
    if (!snapshot || typeof snapshot !== 'object') return false;
    const saved = snapshot as Record<string, unknown>;
    if (saved.version !== 1 || !Number.isInteger(saved.floorIndex)) return false;
    if (typeof saved.generationSeed === 'string' && saved.generationVersion !== PROCEDURAL_GENERATION_VERSION) return false;
    const floorIndex = Number(saved.floorIndex);
    if (floorIndex < 0 || floorIndex >= this.floors.length) return false;
    if (!Array.isArray(saved.activePartyUids) || saved.activePartyUids.length < 1 || saved.activePartyUids.length > 3) return false;
    const validHeroUids = new Set(this.partyUnits.map((hero) => hero.uid));
    if (saved.activePartyUids.some((uid) => typeof uid !== 'string' || !validHeroUids.has(uid))) return false;
    if (!this.inventory.restoreSnapshot(saved.inventory)) return false;

    this.generationSeed = typeof saved.generationSeed === 'string' ? saved.generationSeed : null;
    this.floors = this.generationSeed ? generateProceduralFloors(this.baseFloors, this.generationSeed) : this.baseFloors;
    this.cooperativeMode = saved.cooperativeMode === true;
    this.floorIndex = floorIndex;
    this.activePartyUids = [...saved.activePartyUids] as string[];
    this.gold = Number.isFinite(saved.gold) ? Math.max(0, Number(saved.gold)) : 0;
    this.retainedGold = Number.isFinite(saved.retainedGold) ? Math.max(0, Number(saved.retainedGold)) : 0;
    this.retainedItemIds = new Set(Array.isArray(saved.retainedItemIds) ? saved.retainedItemIds.filter((id): id is string => typeof id === 'string') : []);
    this.rewardedMonsterUids.clear();
    if (Array.isArray(saved.rewardedMonsterUids)) saved.rewardedMonsterUids.forEach((uid) => { if (typeof uid === 'string') this.rewardedMonsterUids.add(uid); });
    this.rewardMessages.splice(0, this.rewardMessages.length, ...(Array.isArray(saved.rewardMessages) ? saved.rewardMessages.filter((message): message is string => typeof message === 'string') : []));
    this.rewardGold = Number.isFinite(saved.rewardGold) ? Math.max(0, Number(saved.rewardGold)) : 0;
    this.rewardDrops.splice(0, this.rewardDrops.length, ...(Array.isArray(saved.rewardDrops) ? saved.rewardDrops.filter((item): item is string => typeof item === 'string') : []));
    this.merchantPending = saved.merchantPending === true;
    this.oraclePending = saved.oraclePending === true;
    this.woundedStrangerPending = saved.woundedStrangerPending === true;
    this.woundedStrangerBattleActive = saved.woundedStrangerBattleActive === true;
    this.woundedStrangerRewardGranted = saved.woundedStrangerRewardGranted === true;
    const savedMerchantBuffs = saved.merchantBuffs && typeof saved.merchantBuffs === 'object' ? saved.merchantBuffs as Record<string, unknown> : {};
    this.merchantBuffs = {
      damagePercent: Number.isFinite(savedMerchantBuffs.damagePercent) ? Math.max(0, Math.min(100, Number(savedMerchantBuffs.damagePercent))) : 0,
      defensePercent: Number.isFinite(savedMerchantBuffs.defensePercent) ? Math.max(0, Math.min(100, Number(savedMerchantBuffs.defensePercent))) : 0,
      luckMultiplier: Number.isFinite(savedMerchantBuffs.luckMultiplier) ? Math.max(1, Math.min(3, Number(savedMerchantBuffs.luckMultiplier))) : 1,
    };
    this.merchantPurchased.clear();
    if (Array.isArray(saved.merchantPurchased)) for (const service of saved.merchantPurchased) {
      if (service === 'damage' || service === 'defense' || service === 'luck') this.merchantPurchased.add(service);
    }

    this.battle.loadEncounter(this.createEncounter(), false);
    return this.battle.restoreSnapshot(saved.battle, animate);
  }

  /** Recompensas temporárias que serão consolidadas se a extração for aceita pelo servidor. */
  getPendingExtractionRewards(): { gold: number; items: { definition_id: string; obtained_at_floor: number }[] } {
    return {
      gold: Math.max(0, this.gold - this.retainedGold),
      items: this.inventory.allItems
        .filter((item) => !this.retainedItemIds.has(item.instanceId))
        .map((item) => ({ definition_id: item.definitionId, obtained_at_floor: item.obtainedAtFloor ?? this.floorNumber })),
    };
  }

  /** Carrega a carteira e os itens permanentes recebidos do Supabase. */
  loadPersistedInventory(
    records: readonly { id: string; item_definition_id: string; obtained_at_floor: number | null }[],
    gold: number,
    equipped: readonly { character_id: string; inventory_item_id: string; slot: import('../types').EquipmentSlot }[] = [],
  ): void {
    this.inventory.clear();
    for (const record of records) {
      if (ITEM_DEFINITIONS[record.item_definition_id]) {
        this.inventory.add(record.item_definition_id, record.obtained_at_floor ?? undefined, record.id);
      }
    }
    this.gold = Math.max(0, Number.isFinite(gold) ? Math.trunc(gold) : 0);
    this.retainedGold = this.gold;
    this.retainedItemIds = new Set(this.inventory.instanceIds);
    for (const record of equipped) {
      const classId = [...this.persistedCharacterIds.entries()].find(([, id]) => id === record.character_id)?.[0];
      const hero = classId ? this.partyUnits.find((unit) => unit.definition.id === classId) : undefined;
      const instanceId = this.inventory.instanceIds.find((id) => this.inventory.persistentIdOf(id) === record.inventory_item_id);
      if (hero && instanceId) this.inventory.restoreEquipment(hero, instanceId, record.slot);
    }
  }

  /** Atualiza a base permanente da carteira sem apagar ouro temporário ganho nesta expedição. */
  syncPermanentGold(gold: number): void {
    if (!Number.isFinite(gold)) return;
    const temporaryGold = Math.max(0, this.gold - this.retainedGold);
    this.retainedGold = Math.max(0, Math.trunc(gold));
    this.gold = this.retainedGold + temporaryGold;
  }

  /** Estado completo dos equipamentos permanentes, no formato aceito pela RPC do Supabase. */
  getPersistedEquipment(): { character_id: string; inventory_item_id: string; slot: string }[] {
    const result: { character_id: string; inventory_item_id: string; slot: string }[] = [];
    for (const hero of this.partyUnits) {
      const characterId = this.getPersistedCharacterId(hero.definition.id);
      if (!characterId) continue;
      for (const [slot, instanceId] of Object.entries(hero.equipment ?? {})) {
        if (!instanceId) continue;
        const inventoryItemId = this.inventory.persistentIdOf(instanceId);
        if (inventoryItemId) result.push({ character_id: characterId, inventory_item_id: inventoryItemId, slot });
      }
    }
    return result;
  }

  /** ID do registro do personagem no Supabase, associado à classe fixa do herói. */
  getPersistedCharacterId(classId: string): string | null {
    return this.persistedCharacterIds.get(classId) ?? null;
  }

  /** IDs persistidos dos heróis selecionados para a expedição atual. */
  getActivePersistedCharacterIds(): string[] {
    return this.activeParty
      .map((hero) => this.getPersistedCharacterId(hero.definition.id))
      .filter((id): id is string => Boolean(id));
  }

  // ---------- Consultas ----------

  get hasPendingMerchant(): boolean { return this.merchantPending; }
  get hasPendingOracle(): boolean { return this.oraclePending; }
  get hasPendingWoundedStranger(): boolean { return this.woundedStrangerPending; }
  get isWandererVictory(): boolean { return this.woundedStrangerBattleActive && this.battle.outcome === 'victory'; }

  getOracleSacrificeOptions(): OracleSacrificeOption[] {
    const options: OracleSacrificeOption[] = [];
    for (const hero of this.activeParty) {
      if (!hero.progression || hero.progression.level >= 999) continue;
      for (const [slot, instanceId] of Object.entries(hero.equipment ?? {}) as [EquipmentSlot, string][]) {
        if (!instanceId) continue;
        const persistentItemId = this.inventory.persistentIdOf(instanceId);
        const definitionId = this.inventory.definitionOf(instanceId);
        // Relíquia única: o Anel do Peregrino nunca pode ser oferecido ao Oráculo.
        if (definitionId === 'wanderer-ring') continue;
        const itemDefinition = definitionId ? ITEM_DEFINITIONS[definitionId] : undefined;
        if (!persistentItemId || !itemDefinition || itemDefinition.slot !== slot) continue;
        options.push({ heroUid: hero.uid, classId: hero.definition.id, heroName: hero.definition.name, heroLevel: hero.progression.level, instanceId, persistentItemId, itemName: itemDefinition.name, slot });
      }
    }
    return options;
  }
  get activeMerchantBuffs(): Readonly<{ damagePercent: number; defensePercent: number; luckMultiplier: number }> { return { ...this.merchantBuffs }; }
  hasPurchasedMerchantBuff(service: 'damage' | 'defense' | 'luck'): boolean { return this.merchantPurchased.has(service); }

  /** Número do andar atual (1 a `totalFloors`). */
  get floorNumber(): number {
    return this.floorIndex + 1;
  }

  get totalFloors(): number {
    return this.floors.length;
  }

  get floor(): FloorConfig {
    return this.floors[this.floorIndex];
  }

  get encounterType(): EncounterType {
    return this.floor.type;
  }

  get encounterLabel(): string {
    return ENCOUNTER_LABELS[this.floor.type];
  }

  get isLastFloor(): boolean {
    return this.floorIndex === this.floors.length - 1;
  }

  /** Os cinco heróis disponíveis, incluindo os que não foram escolhidos para esta expedição. */
  get party(): readonly Unit[] {
    return this.partyUnits;
  }

  /** Heróis escolhidos para a expedição atual. */
  get activeParty(): readonly Unit[] {
    return this.partyUnits.filter((hero) => this.activePartyUids.includes(hero.uid));
  }

  /** Define de 1 a 3 heróis e suas casas iniciais antes de iniciar a expedição. */
  configureParty(heroUids: readonly string[], positions: Readonly<Record<string, Position>>): boolean {
    if (heroUids.length < 1 || heroUids.length > 3 || new Set(heroUids).size !== heroUids.length) return false;
    const selected = heroUids.map((uid) => this.partyUnits.find((hero) => hero.uid === uid));
    if (selected.some((hero) => !hero || hero.hp <= 0)) return false;
    const occupied = new Set<string>();
    for (const hero of selected as Unit[]) {
      const pos = positions[hero.uid];
      if (!pos || !Number.isInteger(pos.col) || !Number.isInteger(pos.row) || pos.col < 0 || pos.col > 5 || pos.row < 3 || pos.row > 5) return false;
      const key = `${pos.col},${pos.row}`;
      if (occupied.has(key)) return false;
      occupied.add(key);
    }
    this.activePartyUids = [...heroUids];
    for (const hero of selected as Unit[]) {
      const pos = positions[hero.uid];
      hero.position = { col: pos.col, row: pos.row };
    }

    // A cena Phaser sincroniza o encontro ao iniciar. Não emitir evento aqui:
    // o jogo anterior pode estar sendo destruído e ainda ter listeners temporariamente ativos.
    return true;
  }

  /** Formação persistente da equipe escolhida no menu, independente do estado da expedição. */
  exportPartyFormation(): {
    version: 1;
    heroes: { classId: string; position: Position }[];
  } {
    return {
      version: 1,
      heroes: this.activeParty.map((hero) => ({
        classId: hero.definition.id,
        position: { ...hero.position },
      })),
    };
  }

  /** Restaura a última formação salva pelo jogador. */
  restorePartyFormation(snapshot: unknown): boolean {
    if (!snapshot || typeof snapshot !== 'object') return false;
    const saved = snapshot as Record<string, unknown>;
    if (saved.version !== 1 || !Array.isArray(saved.heroes) || saved.heroes.length < 1 || saved.heroes.length > 3) return false;

    const heroUids: string[] = [];
    const positions: Record<string, Position> = {};
    for (const entry of saved.heroes) {
      if (!entry || typeof entry !== 'object') return false;
      const heroData = entry as Record<string, unknown>;
      if (typeof heroData.classId !== 'string') return false;
      const hero = this.partyUnits.find((unit) => unit.definition.id === heroData.classId);
      if (!hero || hero.hp <= 0 || heroUids.includes(hero.uid)) return false;
      if (!heroData.position || typeof heroData.position !== 'object') return false;
      const position = heroData.position as Record<string, unknown>;
      if (!Number.isInteger(position.col) || !Number.isInteger(position.row)) return false;
      heroUids.push(hero.uid);
      positions[hero.uid] = { col: Number(position.col), row: Number(position.row) };
    }
    return this.configureParty(heroUids, positions);
  }

  /** Sincroniza o estado de batalha com a equipe selecionada, antes de a cena assinar eventos. */
  syncActiveEncounter(): void {
    // A cena ainda está sendo criada: atualiza os dados sem emitir evento para listeners antigos.
    this.battle.loadEncounter(this.createEncounter(), false);
  }

  /** Registra as criaturas do encontro somente quando a expedição realmente entra em batalha. */
  registerCurrentEncounterDiscoveries(): void {
    const discovered = new Set<string>();
    for (const monster of this.floor.monsters) {
      if (discovered.has(monster.id)) continue;
      discovered.add(monster.id);
      this.onProgressionDiscovery?.({
        eventId: crypto.randomUUID(),
        kind: 'discover',
        monsterId: monster.id,
        floor: this.floorNumber,
      });
    }
  }

  get status(): CampaignStatus {
    switch (this.battle.outcome) {
      case 'defeat':
        return 'defeated';
      case 'victory':
        return this.woundedStrangerBattleActive ? 'floor-cleared' : this.isLastFloor ? 'completed' : 'floor-cleared';
      case 'ongoing':
        return 'fighting';
    }
  }

  // ---------- Ações ----------

  /**
   * Avança para o próximo andar. Só funciona depois de vencer um andar que não é o último (o
   * jogador precisa pedir). Retorna false em qualquer outro caso, inclusive em cliques repetidos:
   * depois do primeiro avanço a situação volta a 'fighting' e os demais são recusados.
   */
  advance(rollMerchant = true): boolean {
    if (this.status !== 'floor-cleared' || this.woundedStrangerBattleActive) return false;

    this.floorIndex += 1;
    this.rewardedMonsterUids.clear();
    this.rewardMessages.length = 0;
    this.rewardGold = 0;
    this.rewardDrops.length = 0;
    prepareParty(this.activeParty);
    // Encontros aleatórios exclusivos: 5% Mercador e 1% Oráculo, apenas em andares comuns.
    this.merchantPending = false;
    this.oraclePending = false;
    this.woundedStrangerPending = false;
    if (rollMerchant && !this.cooperativeMode && this.floor.type === 'normal') {
      const roll = Math.random();
      this.merchantPending = roll < MERCHANT_ENCOUNTER_CHANCE;
      this.oraclePending = !this.merchantPending
        && roll < MERCHANT_ENCOUNTER_CHANCE + ORACLE_ENCOUNTER_CHANCE
        && this.getOracleSacrificeOptions().length > 0;
      this.woundedStrangerPending = !this.merchantPending && !this.oraclePending
        && this.floorNumber > 10
        && roll >= MERCHANT_ENCOUNTER_CHANCE + ORACLE_ENCOUNTER_CHANCE
        && roll < MERCHANT_ENCOUNTER_CHANCE + ORACLE_ENCOUNTER_CHANCE + WOUNDED_STRANGER_ENCOUNTER_CHANCE;
    }
    this.battle.loadEncounter(this.createEncounter());
    this.registerCurrentEncounterDiscoveries();
    return true;
  }

  /** Pula para qualquer andar e recria o encontro preservando o grupo. */
  debugJumpToFloor(floorNumber: number): boolean {
    if (!Number.isInteger(floorNumber) || floorNumber < 1 || floorNumber > this.totalFloors) return false;
    this.floorIndex = floorNumber - 1;
    this.resetMerchantState();
    this.oraclePending = false;
    this.rewardedMonsterUids.clear();
    this.rewardMessages.length = 0;
    this.rewardGold = 0;
    this.rewardDrops.length = 0;
    prepareParty(this.activeParty);
    this.battle.loadEncounter(this.createEncounter());
    this.registerCurrentEncounterDiscoveries();
    return true;
  }

  /** Substitui os inimigos do andar atual pelos selecionados no painel de desenvolvimento. */
  debugSetMonsters(monsters: readonly UnitDefinition[]): boolean {
    if (monsters.length < 1 || monsters.length > 12 || monsters.some((m) => m.team !== 'monster')) return false;
    const config: FloorConfig = {
      ...this.floor,
      type: monsters.some((m) => m.rank === 'boss') ? 'boss' : monsters.some((m) => m.rank === 'mini-boss') ? 'mini-boss' : 'normal',
      monsters,
      obstacles: [],
    };
    // A configuração customizada é validada pelo construtor do encontro; o tipo acompanha o chefe escolhido.
    try {
      const setup = buildEncounter(config, this.activeParty, this.cooperativeMode
      ? COOPERATIVE_MONSTER_SCALING
      : { hp: 1, damage: 1 });
      this.battle.loadEncounter({ ...setup, title: `DEV — Andar ${this.floorNumber}: encontro personalizado` });
      return true;
    } catch {
      return false;
    }
  }

  /** Abre o encontro do Mercador Errante manualmente, apenas para testes de Game Master. */
  debugSimulateMerchant(): void {
    this.resetMerchantState();
    this.oraclePending = false;
    this.merchantPending = true;
    this.battle.notifyExternalStateChange();
  }

  /** Abre o encontro do Oráculo manualmente, apenas para testes de Game Master. */
  debugSimulateOracle(): void {
    this.resetMerchantState();
    this.oraclePending = true;
    this.battle.notifyExternalStateChange();
  }

  /** Abre o encontro do homem ferido manualmente, apenas para testes de Game Master. */
  debugSimulateWoundedStranger(): void {
    this.resetMerchantState();
    this.woundedStrangerBattleActive = false;
    this.woundedStrangerRewardGranted = false;
    this.woundedStrangerPending = true;
    this.battle.notifyExternalStateChange();
  }

  /** Rouba o colar e revela o Peregrino Esquecido, iniciando o combate secreto. */
  stealWoundedStrangerNecklace(): boolean {
    if (!this.woundedStrangerPending || this.woundedStrangerBattleActive) return false;
    this.woundedStrangerPending = false;
    this.woundedStrangerBattleActive = true;
    this.woundedStrangerRewardGranted = false;
    this.rewardMessages.length = 0;
    // O combate secreto usa uma arena própria; reposiciona a equipe sem alterar PV ou equipamentos.
    this.activeParty.forEach((hero, index) => { hero.position = { col: index + 1, row: 5 }; });
    this.battle.loadEncounter(this.createWandererEncounter());
    return true;
  }

  /** Ajuda o homem ferido e recebe a recompensa única deste encontro. */
  helpWoundedStranger(): boolean {
    if (!this.woundedStrangerPending) return false;
    this.gold += 500;
    this.woundedStrangerPending = false;
    this.battle.notifyExternalStateChange();
    return true;
  }

  /** Ignora o homem ferido e encerra o evento sem qualquer recompensa ou penalidade. */
  ignoreWoundedStranger(): boolean {
    if (!this.woundedStrangerPending) return false;
    this.woundedStrangerPending = false;
    this.battle.notifyExternalStateChange();
    return true;
  }

  /** Atualiza o estado local somente depois da confirmação atômica do servidor. */
  sacrificeOracleItem(heroUid: string, instanceId: string, slot: EquipmentSlot): boolean {
    if (!this.oraclePending) return false;
    const hero = this.activeParty.find((candidate) => candidate.uid === heroUid);
    const option = this.getOracleSacrificeOptions().find((candidate) => candidate.heroUid === heroUid && candidate.instanceId === instanceId && candidate.slot === slot);
    if (!hero?.progression || !option || hero.progression.level >= 999) return false;
    if (!this.inventory.destroyEquippedItem(hero, slot)) return false;
    hero.progression.level += 1;
    hero.progression.unspentAttributePoints += 3;
    this.oraclePending = false;
    this.battle.notifyExternalStateChange();
    return true;
  }

  continueAfterOracle(): boolean {
    if (!this.oraclePending) return false;
    this.oraclePending = false;
    this.battle.notifyExternalStateChange();
    return true;
  }

  /** Compra um serviço do mercador. Os três bônus são únicos por expedição; cura é instantânea. */
  buyMerchantService(service: MerchantService): boolean {
    if (!this.merchantPending) return false;
    const price = MERCHANT_SERVICE_PRICES[service];
    if (!price || this.gold < price) return false;
    if (service !== 'heal' && this.merchantPurchased.has(service)) return false;
    this.gold -= price;
    if (service === 'heal') {
      for (const hero of this.activeParty) hero.hp = hero.maxHp;
    } else {
      this.merchantPurchased.add(service);
      if (service === 'damage') this.merchantBuffs.damagePercent = 20;
      if (service === 'defense') this.merchantBuffs.defensePercent = 20;
      if (service === 'luck') this.merchantBuffs.luckMultiplier = 1.3;
    }
    this.battle.notifyExternalStateChange();
    return true;
  }

  /** Fecha a visita ao mercador e libera o combate do andar atual. */
  continueAfterMerchant(): boolean {
    if (!this.merchantPending) return false;
    this.merchantPending = false;
    this.battle.notifyExternalStateChange();
    return true;
  }

  private resetMerchantState(): void {
    this.merchantPending = false;
    this.oraclePending = false;
    this.woundedStrangerPending = false;
    this.merchantBuffs = { damagePercent: 0, defensePercent: 0, luckMultiplier: 1 };
    this.merchantPurchased.clear();
  }

  debugAddGold(amount: number): void {
    if (Number.isFinite(amount)) this.gold = Math.max(0, this.gold + Math.trunc(amount));
  }

  debugAddItem(definitionId: string): boolean {
    if (!ITEM_DEFINITIONS[definitionId]) return false;
    this.inventory.add(definitionId, this.floorNumber);
    return true;
  }

  debugSetHeroLevel(uid: string, level: number): boolean {
    const hero = this.partyUnits.find((unit) => unit.uid === uid);
    if (!hero?.progression || !Number.isInteger(level) || level < 1 || level > 999) return false;
    const p = hero.progression;
    const gained = Math.max(0, level - p.level);
    p.level = level;
    p.xp = 0;
    p.unspentAttributePoints += gained * 3;
    return true;
  }

  debugToggleExtraction(enabled: boolean): void {
    this.debugExtractionEnabled = enabled;
  }

  debugExtractionEnabled = false;

  /** Extração manual após concluir um marco de 5 andares (ex.: andar 5). */
  get canExtract(): boolean {
    return this.isWandererVictory || ((this.status === 'floor-cleared' || this.status === 'completed') && (this.debugExtractionEnabled || this.floorNumber % 5 === 0));
  }

  /** Consolida os itens obtidos e retorna à base ao extrair em um marco válido. */
  extract(): boolean {
    if (!this.canExtract) return false;
    const extractionRewards = this.getPendingExtractionRewards();
    this.retainedItemIds = new Set(this.inventory.instanceIds);
    this.retainedGold = this.gold;
    this.restart(false);
    this.lastExtractionRewards = extractionRewards;
    this.lastExpeditionResult = 'extraction';
    return true;
  }

  /** Descarta os itens e o ouro obtidos desde a última extração. */
  loseExpeditionItems(): void {
    if (this.battle.outcome === 'defeat' && this.lastExpeditionResult === null) this.lastExpeditionResult = 'combat_defeat';
    this.inventory.removeItemsExcept(this.retainedItemIds, this.partyUnits);
    this.gold = this.retainedGold;
    this.resetMerchantState();
  }

  private collectMonsterRewards(): void {
    for (const monster of this.battle.roster) {
      if (monster.definition.team !== 'monster' || monster.hp > 0 || this.rewardedMonsterUids.has(monster.uid)) continue;
      this.rewardedMonsterUids.add(monster.uid);

      const rank = monster.definition.rank ?? 'normal';
      const baseReward = rank === 'boss' ? 100 : rank === 'mini-boss' ? 35 : 5;
      const reward = Math.floor(baseReward * this.merchantBuffs.luckMultiplier);
      this.gold += reward;
      this.rewardGold += reward;
      const drops: string[] = [];
      const tierStart = Math.floor((this.floorNumber - 1) / 10) * 10 + 1;
      const classIds = new Set(this.activeParty.map((hero) => hero.definition.id));
      const tierItems = Object.values(ITEM_DEFINITIONS).filter((item) => item.minLevel === tierStart);
      // Cada faixa libera somente duas categorias de equipamento para drops.
      // A faixa 1 já inclui arma; nas faixas seguintes a combinação varia.
      const tierDropSlots: Record<number, readonly string[]> = {
        1: ['weapon', 'boots'],
        11: ['helmet', 'off-hand'],
        21: ['weapon', 'chest'],
        31: ['boots', 'helmet'],
        41: ['weapon', 'off-hand'],
        51: ['chest', 'helmet'],
        61: ['boots', 'weapon'],
        71: ['helmet', 'off-hand'],
        81: ['chest', 'weapon'],
      };
      const eligibleSlots = tierDropSlots[tierStart] ?? tierDropSlots[81];
      const addRandomDrop = (rarity: 'common' | 'rare' | 'epic' | 'legendary'): void => {
        // A última faixa regular disponível continua valendo nos andares 91–99.
        const eligibleTier = tierItems.some((item) => item.rarity === rarity)
          ? tierStart
          : tierStart > 1 ? tierStart - 10 : tierStart;
        const pool = Object.values(ITEM_DEFINITIONS).filter((item) =>
          item.minLevel === eligibleTier &&
          item.rarity === rarity &&
          (rarity === 'legendary' || eligibleSlots.includes(item.slot)) &&
          (!item.allowedClasses || item.allowedClasses.some((classId) => classIds.has(classId))),
        );
        if (pool.length === 0) return;
        const chosen = pool[Math.floor(Math.random() * pool.length)];
        const instance = this.inventory.add(chosen.id, this.floorNumber);
        drops.push(ITEM_DEFINITIONS[instance.definitionId]?.name ?? chosen.name);
      };

      // Monstros comuns podem deixar equipamentos de qualquer uma das três raridades.
      // Cada chance é independente, então um monstro pode deixar mais de um item.
      if (rank === 'normal') {
        if (Math.random() < 0.05 * this.merchantBuffs.luckMultiplier) addRandomDrop('common');
        if (Math.random() < 0.025 * this.merchantBuffs.luckMultiplier) addRandomDrop('rare');
        if (Math.random() < 0.01 * this.merchantBuffs.luckMultiplier) addRandomDrop('epic');
      }

      // Lendários são exclusivos dos chefes principais e têm chance de 1%.
      if (rank === 'boss' && this.floorNumber % 10 === 0) {
        if (Math.random() < 0.01 * this.merchantBuffs.luckMultiplier) addRandomDrop('legendary');
      }

      this.rewardDrops.push(...drops);
      this.rewardMessages.splice(0, this.rewardMessages.length,
        this.rewardDrops.length
          ? `${this.rewardGold} moedas de ouro + ${this.rewardDrops.join(', ')}`
          : `${this.rewardGold} moedas de ouro`,
      );
    }
  }

  /** Vende um item disponível no inventário e credita seu preço de venda. */
  sellInventoryItem(instanceId: string): number {
    const value = this.inventory.sell(instanceId);
    if (value > 0) this.gold += value;
    return value;
  }

  /** Reinicia uma expedição no andar 1 sem apagar níveis, XP ou atributos permanentes. */
  restart(notify = true): void {
    // Reiniciar sem extrair equivale a abandonar a incursão: drops recentes são perdidos.
    this.loseExpeditionItems();
    this.floorIndex = 0;
    this.generationSeed = this.proceduralGenerationEnabled ? createExpeditionGenerationSeed() : null;
    this.floors = this.generationSeed ? generateProceduralFloors(this.baseFloors, this.generationSeed) : this.baseFloors;
    this.lastExpeditionResult = null;
    this.lastExtractionRewards = null;
    this.woundedStrangerBattleActive = false;
    this.woundedStrangerRewardGranted = false;
    this.woundedStrangerPending = false;
    this.rewardedMonsterUids.clear();
    this.rewardMessages.length = 0;
    this.rewardGold = 0;
    this.rewardDrops.length = 0;
    for (const hero of this.partyUnits) {
      hero.hp = hero.maxHp;
      hero.abilityUsed = false;
      hero.stunned = false;
      hero.petrified = false;
    }

    if (this.activePartyUids.length === 0) this.activePartyUids = this.partyUnits.slice(0, 3).map((hero) => hero.uid);

    // Heróis derrotados deixam de ocupar casas durante o combate. Por isso, dois ou mais
    // podem terminar sobre a mesma posição. Antes de reconstruir o encontro, reposicionamos
    // a equipe ativa em casas iniciais distintas para evitar um encontro inválido no reset.
    this.activeParty.forEach((hero, index) => {
      hero.position = { col: index + 1, row: 5 };
    });

    this.battle.reset(notify);
    this.retainedItemIds = new Set(this.inventory.instanceIds);
    this.retainedGold = this.gold;
  }

  // ---------- Internos ----------

  /** Encontro do andar atual, com o grupo atual. Usado pelo GameState ao iniciar e reiniciar. */
  private createEncounter(): BattleSetup {
    if (this.woundedStrangerBattleActive) return this.createWandererEncounter();
    const config = this.floor;
    const setup = buildEncounter(config, this.activeParty, this.cooperativeMode ? COOPERATIVE_MONSTER_SCALING : { hp: 1, damage: 1 });
    return {
      ...setup,
      title: `Andar ${config.floor}/${this.floors.length} — ${ENCOUNTER_LABELS[config.type]}: ${config.name}`,
      floor: config.floor,
    };
  }

  /** Encontro secreto independente do andar atual; floor 0 evita ativar mecânicas de chefes regulares. */
  private createWandererEncounter(): BattleSetup {
    const pilgrim: UnitDefinition = {
      id: 'forgotten-pilgrim',
      name: 'O Peregrino Esquecido',
      team: 'monster',
      symbol: '✦',
      color: 0x8b5cf6,
      maxHp: 26000,
      damage: 245,
      movement: 1,
      attack: { directions: 'orthogonal', range: 2 },
      rank: 'boss',
      size: { width: 2, height: 2 },
      telegraph: {
        cooldownTurns: 1,
        attacks: [
          { id: 'judgment-cross', name: 'Julgamento', pattern: 'cross', targeting: 'lowest-hp-hero', damage: 320 },
          { id: 'blood-row', name: 'Dívida de Sangue', pattern: 'row', targeting: 'nearest-hero', damage: 380 },
          { id: 'last-testament', name: 'Último Testamento', pattern: 'column', targeting: 'lowest-hp-hero', damage: 460 },
        ],
      },
    };
    const boss = createUnit(pilgrim, { col: 2, row: 0 }, `wanderer-${this.floorNumber}`);
    return {
      units: [...this.activeParty, boss],
      obstacles: [],
      title: 'ENCONTRO SECRETO — O Peregrino Esquecido',
      floor: 0,
    };
  }
}
