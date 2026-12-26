import type { EquipmentSlot, HeroProgression, InventoryItem, ItemDefinition, Unit } from '../types';
import { ITEM_DEFINITIONS } from '../data/items';

export const BESTIARY_XP_MAX_LEVEL = 10;
export const BESTIARY_XP_KILL_THRESHOLDS = [100, 150, 225, 338, 507, 761, 1142, 1713, 2570, 3855] as const;
const bestiaryKillCounts = new Map<string, number>();

/** Carrega os abates persistidos antes de iniciar uma batalha. */
export function loadBestiaryKillCounts(records: readonly { monster_id: string; kill_count: number }[]): void {
  bestiaryKillCounts.clear();
  for (const record of records) {
    if (typeof record.monster_id === 'string' && Number.isFinite(record.kill_count)) {
      bestiaryKillCounts.set(record.monster_id, Math.max(0, Math.floor(record.kill_count)));
    }
  }
}

/** Inclui imediatamente o abate atual, para que o marco seja aplicado já nesse abate. */
export function registerBestiaryKill(monsterId: string): number {
  const count = (bestiaryKillCounts.get(monsterId) ?? 0) + 1;
  bestiaryKillCounts.set(monsterId, count);
  return count;
}

export function bestiaryXpLevelForKills(killCount: number): number {
  let level = 0;
  for (const threshold of BESTIARY_XP_KILL_THRESHOLDS) {
    if (killCount < threshold) break;
    level += 1;
  }
  return Math.min(BESTIARY_XP_MAX_LEVEL, level);
}

export function bestiaryXpMultiplierForKills(killCount: number): number {
  return 1 + bestiaryXpLevelForKills(killCount) * 0.2;
}

export function bestiaryNextKillThreshold(killCount: number): number | null {
  return BESTIARY_XP_KILL_THRESHOLDS.find((threshold) => threshold > killCount) ?? null;
}

export const ATTRIBUTE_POINTS_PER_LEVEL = 3;
export const BASE_XP_TO_NEXT_LEVEL = 100;
export const XP_INCREASE_PER_LEVEL = 0.02;
export const CLASS_MULTIPLIERS: Record<string, { damage: number; hp: number; defense: number }> = {
  warrior: { damage: 1, hp: 1.5, defense: 1.4 },
  mage: { damage: 1.35, hp: 0.75, defense: 0.65 },
  cleric: { damage: 0.85, hp: 1.15, defense: 1 },
  assassin: { damage: 1.25, hp: 0.85, defense: 0.75 },
  archer: { damage: 1.15, hp: 0.9, defense: 0.8 },
};
export function createHeroProgression(): HeroProgression {
  return { level: 1, xp: 0, unspentAttributePoints: 0, attributes: { strength: 0, vitality: 0, defense: 0 } };
}
/** XP exigido para avançar do nível atual; começa em 100 e cresce 2% composto por nível. */
export function xpRequiredForNextLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  return Math.round(BASE_XP_TO_NEXT_LEVEL * (1 + XP_INCREASE_PER_LEVEL) ** (safeLevel - 1));
}

/** Penalidade por morte: 10% da barra do nível atual, sem nunca remover níveis. */
export function applyDeathXpPenalty(hero: Unit): number {
  const progression = hero.progression;
  if (!progression) return 0;
  const penalty = Math.ceil(xpRequiredForNextLevel(progression.level) * 0.1);
  const lost = Math.min(progression.xp, penalty);
  progression.xp -= lost;
  return lost;
}
export function xpRewardForMonster(monster: Unit): number {
  // Chefes devem ser recompensas melhores, sem causar saltos enormes de nível.
  const multiplier = monster.definition.rank === 'boss' ? 2.5 : monster.definition.rank === 'mini-boss' ? 1.5 : 1;
  return Math.max(10, Math.round((monster.definition.maxHp + monster.definition.damage * 3) * multiplier));
}
export function awardKillXp(hero: Unit, monster: Unit): number {
  if (hero.definition.team !== 'hero' || !hero.progression) return 0;
  const p = hero.progression;
  const killCount = registerBestiaryKill(monster.definition.id);
  const gained = Math.round(xpRewardForMonster(monster) * bestiaryXpMultiplierForKills(killCount));
  p.xp += gained;
  while (p.xp >= xpRequiredForNextLevel(p.level)) {
    p.xp -= xpRequiredForNextLevel(p.level);
    p.level += 1;
    p.unspentAttributePoints += ATTRIBUTE_POINTS_PER_LEVEL;
  }
  return gained;
}
export type AttributeName = keyof HeroProgression['attributes'];
export function allocateAttributePoint(hero: Unit, attribute: AttributeName, points = 1): boolean {
  const p = hero.progression;
  if (!p || !Number.isInteger(points) || points < 1 || p.unspentAttributePoints < points) return false;
  p.attributes[attribute] += points;
  p.unspentAttributePoints -= points;
  return true;
}

/** Inventário do jogador. O item permanece registrado mesmo quando equipado por um personagem. */
export class PlayerInventory {
  private readonly itemsByInstance = new Map<string, InventoryItem>();
  private readonly available = new Set<string>();
  private nextId = 1;
  get items(): readonly InventoryItem[] { return [...this.available].map((id) => this.itemsByInstance.get(id)!).filter(Boolean); }
  /** Todos os itens da conta, inclusive os atualmente equipados. */
  get allItems(): readonly InventoryItem[] { return [...this.itemsByInstance.values()]; }
  /** Filtra itens disponíveis pela faixa de andares em que foram obtidos (1–10, 11–20, 21–30). */
  filterByRange(range: 1 | 2 | 3 | null): readonly InventoryItem[] {
    if (range === null) return this.items;
    const firstFloor = (range - 1) * 10 + 1;
    const lastFloor = range * 10;
    return this.items.filter((item) => item.obtainedAtFloor !== undefined
      && item.obtainedAtFloor >= firstFloor && item.obtainedAtFloor <= lastFloor);
  }
  /** IDs de todos os itens, inclusive os que estão equipados. */
  get instanceIds(): readonly string[] { return [...this.itemsByInstance.keys()]; }
  /**
   * Remove itens adquiridos depois do marco de persistência, desfazendo bônus de qualquer
   * equipamento temporário antes de apagar seus registros.
   */
  removeItemsExcept(keepIds: ReadonlySet<string>, heroes: readonly Unit[]): void {
    for (const [instanceId] of this.itemsByInstance) {
      if (keepIds.has(instanceId)) continue;
      for (const hero of heroes) {
        for (const [slot, equippedId] of Object.entries(hero.equipment ?? {}) as [EquipmentSlot, string][]) {
          if (equippedId === instanceId) this.unequip(hero, slot);
        }
      }
      this.available.delete(instanceId);
      this.itemsByInstance.delete(instanceId);
    }
  }
  add(definitionId: string, obtainedAtFloor?: number, persistentId?: string): InventoryItem {
    const item: InventoryItem = { instanceId: `item-${this.nextId++}`, definitionId, ...(persistentId ? { persistentId } : {}), ...(obtainedAtFloor === undefined ? {} : { obtainedAtFloor }) };
    this.itemsByInstance.set(item.instanceId, item);
    this.available.add(item.instanceId);
    return item;
  }
  has(instanceId: string): boolean { return this.available.has(instanceId); }
  clear(): void { this.itemsByInstance.clear(); this.available.clear(); this.nextId = 1; }
  equip(hero: Unit, instanceId: string, definitions: Readonly<Record<string, ItemDefinition>>): boolean {
    if (hero.definition.team !== 'hero' || !hero.progression || !this.available.has(instanceId)) return false;
    const item = this.itemsByInstance.get(instanceId)!;
    const definition = definitions[item.definitionId];
    if (!definition || hero.progression.level < (definition.minLevel ?? 1)) return false;
    if (definition.allowedClasses && !definition.allowedClasses.includes(hero.definition.id as 'warrior' | 'assassin' | 'mage' | 'cleric' | 'archer')) return false;
    if (definition.slot === 'off-hand' && hero.definition.id === 'archer') return false;
    hero.equipment ??= {};
    const oldId = hero.equipment[definition.slot];
    if (oldId) {
      const oldItem = this.itemsByInstance.get(oldId);
      const oldDefinition = oldItem ? definitions[oldItem.definitionId] : undefined;
      if (oldDefinition) applyEquipmentBonuses(hero, oldDefinition, -1);
      this.available.add(oldId);
    }
    this.available.delete(instanceId);
    hero.equipment[definition.slot] = instanceId;
    applyEquipmentBonuses(hero, definition, 1);
    return true;
  }
  /** Destrói definitivamente um item equipado e remove seus bônus do herói. */
  destroyEquippedItem(hero: Unit, slot: EquipmentSlot, definitions: Readonly<Record<string, ItemDefinition>> = ITEM_DEFINITIONS): boolean {
    const id = hero.equipment?.[slot];
    if (!id || !this.itemsByInstance.has(id)) return false;
    const item = this.itemsByInstance.get(id)!;
    const definition = definitions[item.definitionId];
    if (definition) applyEquipmentBonuses(hero, definition, -1);
    delete hero.equipment![slot];
    this.available.delete(id);
    this.itemsByInstance.delete(id);
    return true;
  }
  unequip(hero: Unit, slot: EquipmentSlot, definitions: Readonly<Record<string, ItemDefinition>> = ITEM_DEFINITIONS): boolean {
    const id = hero.equipment?.[slot];
    if (!id || !this.itemsByInstance.has(id)) return false;
    const item = this.itemsByInstance.get(id)!;
    const definition = definitions[item.definitionId];
    if (definition) applyEquipmentBonuses(hero, definition, -1);
    delete hero.equipment![slot];
    this.available.add(id);
    return true;
  }
  definitionOf(instanceId: string): string | null { return this.itemsByInstance.get(instanceId)?.definitionId ?? null; }
  persistentIdOf(instanceId: string): string | null { return this.itemsByInstance.get(instanceId)?.persistentId ?? null; }
  restoreEquipment(hero: Unit, instanceId: string, slot: EquipmentSlot): boolean {
    const item = this.itemsByInstance.get(instanceId);
    if (!item || ITEM_DEFINITIONS[item.definitionId]?.slot !== slot) return false;
    return this.equip(hero, instanceId, ITEM_DEFINITIONS);
  }
  specialBonusesFor(hero: Unit): { defensePercent: number; lifestealPercent: number; ignoreFirstHitPerEncounter: boolean } {
    let defensePercent = 0;
    let lifestealPercent = 0;
    let ignoreFirstHitPerEncounter = false;
    for (const instanceId of Object.values(hero.equipment ?? {})) {
      if (!instanceId) continue;
      const item = this.itemsByInstance.get(instanceId);
      const definition = item ? ITEM_DEFINITIONS[item.definitionId] : undefined;
      if (!definition) continue;
      defensePercent += definition.defensePercent ?? 0;
      lifestealPercent += definition.lifestealPercent ?? 0;
      ignoreFirstHitPerEncounter ||= definition.ignoreFirstHitPerEncounter ?? false;
    }
    return { defensePercent: Math.min(100, defensePercent), lifestealPercent: Math.min(100, lifestealPercent), ignoreFirstHitPerEncounter };
  }
  exportSnapshot(): Record<string, unknown> {
    return {
      items: this.allItems.map((item) => ({ ...item })),
      available: [...this.available],
      nextId: this.nextId,
    };
  }
  restoreSnapshot(snapshot: unknown): boolean {
    if (!snapshot || typeof snapshot !== 'object') return false;
    const saved = snapshot as Record<string, unknown>;
    if (!Array.isArray(saved.items) || !Array.isArray(saved.available)) return false;
    this.clear();
    for (const raw of saved.items) {
      if (!raw || typeof raw !== 'object') return false;
      const item = raw as InventoryItem;
      if (typeof item.instanceId !== 'string' || !ITEM_DEFINITIONS[item.definitionId]) return false;
      this.itemsByInstance.set(item.instanceId, { ...item });
    }
    for (const id of saved.available) if (typeof id === 'string' && this.itemsByInstance.has(id)) this.available.add(id);
    this.nextId = Number.isInteger(saved.nextId) && Number(saved.nextId) > 0 ? Number(saved.nextId) : this.itemsByInstance.size + 1;
    return true;
  }
  sell(instanceId: string, definitions: Readonly<Record<string, ItemDefinition>> = ITEM_DEFINITIONS): number {
    if (!this.available.has(instanceId)) return 0;
    const item = this.itemsByInstance.get(instanceId);
    const definition = item ? definitions[item.definitionId] : undefined;
    if (!item || !definition) return 0;
    this.available.delete(instanceId);
    this.itemsByInstance.delete(instanceId);
    return definition.sellPrice;
  }
}

function applyEquipmentBonuses(hero: Unit, item: ItemDefinition, direction: 1 | -1): void {
  if (item.bonuses.strength) hero.damage = Math.max(1, hero.damage + item.bonuses.strength * direction);
  if (item.bonuses.defense && hero.progression) {
    hero.progression.attributes.defense = Math.max(0, hero.progression.attributes.defense + item.bonuses.defense * direction);
  }
  if (item.bonuses.vitality) {
    const delta = item.bonuses.vitality * direction;
    hero.maxHp = Math.max(1, hero.maxHp + delta);
    hero.hp = Math.min(hero.maxHp, Math.max(0, hero.hp + delta));
  }
}
