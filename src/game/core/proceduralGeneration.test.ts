import { describe, expect, it } from 'vitest';
import { CAMPAIGN_FLOORS } from '../data/encounters';
import { generateProceduralFloors } from './proceduralGeneration';

describe('generateProceduralFloors', () => {
  it('reproduces the same encounters when the expedition seed is the same', () => {
    const first = generateProceduralFloors(CAMPAIGN_FLOORS, 'seed-stable');
    const second = generateProceduralFloors(CAMPAIGN_FLOORS, 'seed-stable');

    expect(first.map((floor) => floor.monsters.map((monster) => monster.id)))
      .toEqual(second.map((floor) => floor.monsters.map((monster) => monster.id)));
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
