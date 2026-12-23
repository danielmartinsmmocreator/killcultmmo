import { afterEach, describe, expect, it, vi } from 'vitest';
import { Campaign } from '../core/Campaign';
import { CAMPAIGN_FLOORS } from '../data/encounters';

afterEach(() => vi.restoreAllMocks());

function clearCurrentFloor(campaign: Campaign): void {
  campaign.battle.debugSetOutcome('victory');
}

function selectThreeHeroes(campaign: Campaign): void {
  const selected = campaign.party.slice(0, 3);
  const positions = Object.fromEntries(selected.map((hero) => [hero.uid, { ...hero.position }]));
  if (!campaign.configureParty(selected.map((hero) => hero.uid), positions)) throw new Error('Não foi possível selecionar os heróis do teste.');
  campaign.syncActiveEncounter();
}

describe('Mercador Errante', () => {
  it('tem 5% de chance de aparecer antes de um andar comum', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.04);
    const campaign = new Campaign(CAMPAIGN_FLOORS.slice(0, 3));

    clearCurrentFloor(campaign);
    expect(campaign.advance()).toBe(true);
    expect(campaign.floorNumber).toBe(2);
    expect(campaign.hasPendingMerchant).toBe(true);
  });

  it('não aparece antes de mini-chefes ou chefes', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.01);
    const campaign = new Campaign(CAMPAIGN_FLOORS.slice(0, 5));

    for (let floor = 1; floor <= 4; floor++) {
      clearCurrentFloor(campaign);
      expect(campaign.advance()).toBe(true);
      if (campaign.floorNumber === 5) expect(campaign.hasPendingMerchant).toBe(false);
      else expect(campaign.hasPendingMerchant).toBe(true);
      if (campaign.hasPendingMerchant) campaign.continueAfterMerchant();
    }
  });

  it('cobra os preços provisórios, cura o grupo e aplica bônus sem acumular', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.04);
    const campaign = new Campaign(CAMPAIGN_FLOORS.slice(0, 3));
    clearCurrentFloor(campaign);
    campaign.advance();
    campaign.debugAddGold(10000);
    const startingGold = campaign.gold;

    for (const hero of campaign.activeParty) hero.hp = 0;
    expect(campaign.buyMerchantService('heal')).toBe(true);
    expect(campaign.gold).toBe(startingGold - 1000);
    expect(campaign.activeParty.every((hero) => hero.hp === hero.maxHp)).toBe(true);

    expect(campaign.buyMerchantService('damage')).toBe(true);
    expect(campaign.buyMerchantService('damage')).toBe(false);
    expect(campaign.buyMerchantService('defense')).toBe(true);
    expect(campaign.buyMerchantService('luck')).toBe(true);
    expect(campaign.activeMerchantBuffs).toEqual({ damagePercent: 20, defensePercent: 20, luckMultiplier: 1.3 });
    expect(campaign.gold).toBe(startingGold - 6500);
  });

  it('persiste a visita e os bônus no snapshot e os remove ao encerrar a expedição', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.04);
    const campaign = new Campaign(CAMPAIGN_FLOORS.slice(0, 3));
    selectThreeHeroes(campaign);
    clearCurrentFloor(campaign);
    campaign.advance();
    campaign.debugAddGold(10000);
    campaign.buyMerchantService('damage');
    campaign.buyMerchantService('luck');

    const resumed = new Campaign(CAMPAIGN_FLOORS.slice(0, 3));
    expect(resumed.restoreSnapshot(campaign.exportSnapshot())).toBe(true);
    expect(resumed.hasPendingMerchant).toBe(true);
    expect(resumed.activeMerchantBuffs).toEqual({ damagePercent: 20, defensePercent: 0, luckMultiplier: 1.3 });
    expect(resumed.hasPurchasedMerchantBuff('damage')).toBe(true);

    resumed.continueAfterMerchant();
    expect(resumed.hasPendingMerchant).toBe(false);
    resumed.restart();
    expect(resumed.activeMerchantBuffs).toEqual({ damagePercent: 0, defensePercent: 0, luckMultiplier: 1 });
  });
});
