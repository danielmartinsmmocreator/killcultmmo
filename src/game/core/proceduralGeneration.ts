import type { FloorConfig } from '../data/encounters';
import type { Position, UnitDefinition } from '../types';
import { SPAWN_SLOTS } from '../data/encounters';
import { footprintCells, footprintFits, positionKey, sizeOf } from './board';

/**
 * Geração procedural determinística. Cada andar comum usa somente monstros da própria faixa
 * e mantém a quantidade original de inimigos, o nome e os obstáculos do encontro.
 * Andares de mini-chefe e chefe principal são devolvidos sem qualquer alteração.
 */
export const PROCEDURAL_GENERATION_VERSION = 1;

function hashSeed(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createRandom(seed: string): () => number {
  let state = hashSeed(seed);
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed nova por expedição; não é usada para sortear os encontros durante a batalha. */
export function createExpeditionGenerationSeed(): string {
  return `kc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function uniqueDefinitions(monsters: readonly UnitDefinition[]): UnitDefinition[] {
  const unique = new Map<string, UnitDefinition>();
  for (const monster of monsters) {
    if (monster.team !== 'monster' || monster.rank === 'boss' || monster.rank === 'mini-boss') continue;
    const key = `${monster.id}:${monster.maxHp}:${monster.damage}`;
    if (!unique.has(key)) unique.set(key, monster);
  }
  return [...unique.values()];
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function candidatesForFloor(
  floor: FloorConfig,
  regionalPool: readonly UnitDefinition[],
): UnitDefinition[] {
  const minHp = Math.min(...floor.monsters.map((monster) => monster.maxHp));
  const maxHp = Math.max(...floor.monsters.map((monster) => monster.maxHp));
  const minDamage = Math.min(...floor.monsters.map((monster) => monster.damage));
  const maxDamage = Math.max(...floor.monsters.map((monster) => monster.damage));

  // Evita que um andar inicial sorteie uma criatura muito acima do padrão de força daquele andar.
  const balanced = regionalPool.filter((monster) =>
    monster.maxHp >= minHp * 0.5 &&
    monster.maxHp <= maxHp * 1.8 &&
    monster.damage >= minDamage * 0.5 &&
    monster.damage <= maxDamage * 1.8,
  );
  return balanced.length >= Math.min(2, floor.monsters.length) ? balanced : [...regionalPool];
}

export function generateProceduralFloors(
  baseFloors: readonly FloorConfig[],
  expeditionSeed: string,
): readonly FloorConfig[] {
  const regionalPools = new Map<number, UnitDefinition[]>();

  for (const floor of baseFloors) {
    const region = Math.floor((floor.floor - 1) / 10);
    const pool = regionalPools.get(region) ?? [];
    pool.push(...floor.monsters);
    regionalPools.set(region, pool);
  }

  for (const [region, monsters] of regionalPools) {
    regionalPools.set(region, uniqueDefinitions(monsters));
  }

  return baseFloors.map((floor) => {
    if (floor.type !== 'normal') return floor;

    const region = Math.floor((floor.floor - 1) / 10);
    const pool = regionalPools.get(region) ?? [];
    if (pool.length < 2 || floor.monsters.length < 1) return floor;

    const random = createRandom(`${expeditionSeed}:floor:${floor.floor}`);
    const candidates = candidatesForFloor(floor, pool);
    const shuffled = shuffle(candidates, random);
    const monsters = Array.from({ length: floor.monsters.length }, (_, index) =>
      shuffled[index % shuffled.length],
    );

    // Impede que o sorteio simplesmente reproduza o mesmo encontro original quando há alternativas.
    const unchanged = monsters.every((monster, index) =>
      monster.id === floor.monsters[index].id &&
      monster.maxHp === floor.monsters[index].maxHp &&
      monster.damage === floor.monsters[index].damage,
    );
    if (unchanged && shuffled.length > floor.monsters.length) {
      monsters[0] = shuffled[floor.monsters.length];
    }

    // Sorteia posições em toda a área válida de surgimento, respeitando obstáculos e criaturas 2x2.
    // A posição é gravada no FloorConfig para continuar igual ao restaurar a mesma expedição.
    const availableSpawns = shuffle(SPAWN_SLOTS, random);
    const occupied = new Set(floor.obstacles.map(positionKey));
    const monsterSpawns: Position[] = [];

    for (const monster of monsters) {
      const size = sizeOf(monster);
      const position = availableSpawns.find((candidate) =>
        footprintFits(candidate, size) &&
        footprintCells(candidate, size).every((cell) => !occupied.has(positionKey(cell))),
      );
      if (!position) break;
      monsterSpawns.push({ col: position.col, row: position.row });
      for (const cell of footprintCells(position, size)) occupied.add(positionKey(cell));
    }

    // Se não houver casas suficientes, mantém o posicionamento tradicional para evitar encontro inválido.
    return monsterSpawns.length === monsters.length
      ? { ...floor, monsters, monsterSpawns }
      : { ...floor, monsters };
  });
}
