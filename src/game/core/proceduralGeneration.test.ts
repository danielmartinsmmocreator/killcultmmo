import { describe, expect, it } from 'vitest';
import { CAMPAIGN_FLOORS } from '../data/encounters';
import { generateProceduralFloors } from './proceduralGeneration';

describe('generateProceduralFloors', () => {
  it('reproduces the same encounters when the expedition seed is the same', () => {
    const first = generateProceduralFloors(CAMPAIGN_FLOORS, 'seed-stable');
    const second = generateProceduralFloors(CAMPAIGN_FLOORS, 'seed-stable');

    expect(first.map((floor) => ({ monsters: floor.monsters.map((monster) => monster.id), spawns: floor.monsterSpawns })))
      .toEqual(second.map((floor) => ({ monsters: floor.monsters.map((monster) => monster.id), spawns: floor.monsterSpawns })));
  });

  it('varies ordinary floors when the expedition seed changes', () => {
    const first = generateProceduralFloors(CAMPAIGN_FLOORS, 'seed-one');
    const second = generateProceduralFloors(CAMPAIGN_FLOORS, 'seed-two');
    const changedFloors = first.filter((floor, index) =>
      floor.type === 'normal' &&
      floor.monsters.some((monster, monsterIndex) =>
        monster.id !== second[index].monsters[monsterIndex]?.id,
      ),
    );

    expect(changedFloors.length).toBeGreaterThan(0);
  });

  it('randomizes ordinary monster positions deterministically without overlaps or obstacles', () => {
    const first = generateProceduralFloors(CAMPAIGN_FLOORS, 'spawn-seed-one');
    const second = generateProceduralFloors(CAMPAIGN_FLOORS, 'spawn-seed-two');
    const normalFloors = first.filter((floor) => floor.type === 'normal');

    expect(normalFloors.some((floor, index) =>
      JSON.stringify(floor.monsterSpawns) !== JSON.stringify(second.filter((entry) => entry.type === 'normal')[index]?.monsterSpawns),
    )).toBe(true);

    for (const floor of normalFloors) {
      expect(floor.monsterSpawns).toHaveLength(floor.monsters.length);
      const occupied = new Set(floor.obstacles.map((cell) => `${cell.col},${cell.row}`));
      for (const [index, spawn] of (floor.monsterSpawns ?? []).entries()) {
        const size = floor.monsters[index].size ?? { width: 1, height: 1 };
        for (let col = spawn.col; col < spawn.col + size.width; col += 1) {
          for (let row = spawn.row; row < spawn.row + size.height; row += 1) {
            const key = `${col},${row}`;
            expect(occupied.has(key)).toBe(false);
            occupied.add(key);
          }
        }
      }
    }
  });

  it('does not alter mini-boss or boss encounters', () => {
    const generated = generateProceduralFloors(CAMPAIGN_FLOORS, 'seed-bosses');

    CAMPAIGN_FLOORS.forEach((floor, index) => {
      if (floor.type !== 'normal') {
        expect(generated[index]).toBe(floor);
      }
    });
  });

  it('keeps the monster count and obstacles of every floor', () => {
    const generated = generateProceduralFloors(CAMPAIGN_FLOORS, 'seed-layout');

    CAMPAIGN_FLOORS.forEach((floor, index) => {
      expect(generated[index].monsters).toHaveLength(floor.monsters.length);
      expect(generated[index].obstacles).toEqual(floor.obstacles);
    });
  });
});
