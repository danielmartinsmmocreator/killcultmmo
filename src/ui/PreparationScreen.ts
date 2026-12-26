import type { Campaign } from '../game/core/Campaign';
import type { EquipmentSlot, Position, Unit } from '../game/types';
import { ITEM_DEFINITIONS } from '../game/data/items';
import { CAMPAIGN_FLOORS } from '../game/data/encounters';
import { CLASS_MULTIPLIERS } from '../game/core/progression';
import { MONSTER_DEFINITIONS, HARPY, SATYR, CYCLOPS, GORGON, MINOTAUR, UNDERWORLD_HOUND, UNDERWORLD_WRAITH, CARD_SOLDIER, WHITE_RABBIT, GIANT_CATERPILLAR, MAD_MUSHROOM, THORN_PLANT } from '../game/data/monsters';
import { GOBLIN_CHIEF, ABYSS_IDOL, CRIMSON_COUNTESS, DRACULA, MEDUSA, HADES, CHESHIRE_CAT, QUEEN_OF_HEARTS } from '../game/data/bosses';
import warriorSprite from '../assets/sprites/warrior.png';
import assassinSprite from '../assets/sprites/assassin.png';
import archerSprite from '../assets/sprites/archer.png';
import mageSprite from '../assets/sprites/mage.png';
import clericSprite from '../assets/sprites/cleric.png';
const PORTRAITS = import.meta.glob('../assets/portraits/*', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const PLAYER_ICONS = import.meta.glob('../assets/icons/*', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const ITEM_ATLASES = import.meta.glob('../assets/sprites/items/item-atlas-faixa-*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

function itemSpriteIndex(name: string, slot: EquipmentSlot): number {
  const value = name.toLocaleLowerCase('pt-BR');
  if (slot === 'chest') return 13;
  if (slot === 'boots') return 14;
  if (slot === 'helmet') return 15;
  if (slot === 'amulet') return 12;
  if (value.includes('segunda adaga') || value.includes('punhal')) return 3;
  if (value.includes('espada')) return 0;
  if (value.includes('machado')) return 1;
  if (value.includes('adaga')) return 2;
  if (value.includes('varinha')) return 4;
  if (value.includes('cajado')) return 5;
  if (value.includes('luva')) return 6;
  if (value.includes('turíbulo') || value.includes('turibulo')) return 7;
  if (value.includes('arco curto')) return 8;
  if (value.includes('arco')) return 9;
  if (value.includes('escudo')) return 10;
  if (value.includes('grimório') || value.includes('grimorio')) return 11;
  if (value.includes('relicário') || value.includes('relicario')) return 12;
  return -1;
}

function itemSlotGlyph(slot: EquipmentSlot): string {
  const glyphs: Record<EquipmentSlot, string> = {
    chest: '🛡️', boots: '🥾', helmet: '⛑️', amulet: '📿',
    weapon: '⚔️', 'off-hand': '📘', ring: '💍',
  };
  return glyphs[slot];
}

const CLASS_PORTRAITS: Record<string, string> = Object.fromEntries(Object.entries(PORTRAITS).map(([path, url]) => [path.split('/').pop()?.replace(/^portrait-/, '').replace(/\.[^.]+$/, ''), url]));

const HERO_SPRITES: Record<string, string> = {
  warrior: warriorSprite,
  assassin: assassinSprite,
  archer: archerSprite,
  mage: mageSprite,
  cleric: clericSprite,
};


const SLOTS: Array<{ id: EquipmentSlot; label: string }> = [
  { id: 'chest', label: 'Peitoral' }, { id: 'boots', label: 'Bota' },
  { id: 'helmet', label: 'Capacete' }, { id: 'amulet', label: 'Amuleto' },
  { id: 'weapon', label: 'Arma' }, { id: 'off-hand', label: 'Mão secundária' },
  { id: 'ring', label: 'Anel' },
];
const STYLE = {
  card: 'padding:12px;border:1px solid #394150;border-radius:10px;background:#151d2b;color:#f3f4f6;',
  button: 'padding:10px;border:1px solid #475569;border-radius:8px;background:#202b3d;color:#f3f4f6;cursor:pointer;',
};

export class PreparationScreen {
  private selectedHero: Unit;
  private readonly selectedUids = new Set<string>();
  private readonly positions = new Map<string, Position>();
  private readonly root: HTMLElement;
  private readonly campaign: Campaign;
  private readonly onStart: () => void;
  private readonly playerNickname: string;
  private readonly onEquipmentChange?: () => Promise<boolean>;
  private readonly onSellItem?: (instanceId: string) => Promise<number>;
  private readonly onSignOut?: () => Promise<void>;
  private readonly maxUnlockedSkipRange: number;
  private readonly onSkipRange?: (range: number, cost: number) => Promise<boolean>;
  private readonly isGameMaster: boolean;
  private readonly highestFloor: number;
  private readonly onOpenGuilds?: () => void;
  private readonly onOpenExpeditions?: () => void;
  private readonly onOpenBestiary?: () => void;
  private readonly onAllocateBaseAttribute?: (classId: string, attribute: 'strength' | 'vitality' | 'defense') => Promise<boolean>;
  private readonly onResetBaseAttributes?: (classId: string) => Promise<boolean>;
  private readonly onBuyBaseAttributePoint?: (classId: string) => Promise<boolean>;
  private readonly onSetHeroLevel?: (classId: string, level: number) => Promise<boolean>;
  private message = '';
  private inventoryOpen = false;
  private inventoryView: 'character' | 'catalog' = 'character';
  private inventoryRangeFilter: number | null | 'unknown' = null;
  private inventoryRarityFilter: 'all' | 'common' | 'rare' | 'epic' | 'legendary' | 'mythic' = 'all';
  private inventorySort: 'strength-desc' | 'strength-asc' | 'floor-desc' | 'floor-asc' | 'rarity-desc' | 'rarity-asc' = 'strength-desc';
  private saleSelectionMode = false;
  private readonly selectedSaleItems = new Set<string>();
  private devPanelOpen = false;

  constructor(root: HTMLElement, campaign: Campaign, onStart: () => void, playerNickname = 'JOGADOR', onEquipmentChange?: () => Promise<boolean>, onSellItem?: (instanceId: string) => Promise<number>, onSignOut?: () => Promise<void>, maxUnlockedSkipRange = 0, onSkipRange?: (range: number, cost: number) => Promise<boolean>, isGameMaster = false, onAllocateBaseAttribute?: (classId: string, attribute: 'strength' | 'vitality' | 'defense') => Promise<boolean>, onResetBaseAttributes?: (classId: string) => Promise<boolean>, onBuyBaseAttributePoint?: (classId: string) => Promise<boolean>, highestFloor = 1, onOpenGuilds?: () => void, onOpenExpeditions?: () => void, onOpenBestiary?: () => void, onSetHeroLevel?: (classId: string, level: number) => Promise<boolean>) {
    this.root = root;
    this.campaign = campaign;
    this.onStart = onStart;
    this.playerNickname = playerNickname;
    this.onEquipmentChange = onEquipmentChange;
    this.onSellItem = onSellItem;
    this.onSignOut = onSignOut;
    this.maxUnlockedSkipRange = Math.max(0, Math.min(10, Math.floor(maxUnlockedSkipRange)));
    this.onSkipRange = onSkipRange;
    this.isGameMaster = isGameMaster;
    this.highestFloor = Math.max(1, Math.min(100, Math.floor(highestFloor)));
    this.onOpenGuilds = onOpenGuilds;
    this.onOpenExpeditions = onOpenExpeditions;
    this.onOpenBestiary = onOpenBestiary;
    this.onAllocateBaseAttribute = onAllocateBaseAttribute;
    this.onResetBaseAttributes = onResetBaseAttributes;
    this.onBuyBaseAttributePoint = onBuyBaseAttributePoint;
    this.onSetHeroLevel = onSetHeroLevel;
    const available = campaign.party.filter((hero) => hero.hp > 0);
    const initialParty = campaign.activeParty.filter((hero) => hero.hp > 0).slice(0, 3);
    for (const hero of initialParty) this.selectedUids.add(hero.uid);
    if (this.selectedUids.size === 0) available.slice(0, 3).forEach((hero) => this.selectedUids.add(hero.uid));
    this.selectedHero = available.find((hero) => this.selectedUids.has(hero.uid)) ?? available[0] ?? campaign.party[0];
    available.forEach((hero, index) => {
      const position = hero.position;
      this.positions.set(hero.uid,
        position && Number.isInteger(position.col) && Number.isInteger(position.row) &&
        position.col >= 0 && position.col <= 5 && position.row >= 3 && position.row <= 5
          ? { col: position.col, row: position.row }
          : { col: index % 6, row: 5 },
      );
    });
    this.render();
  }

  private confirmInGame(titleText: string, messageText: string, confirmText = 'Confirmar'): Promise<boolean> {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'prep-modal';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(3,7,18,.82);backdrop-filter:blur(4px);';
      const card = document.createElement('div');
      card.className = 'prep-modal-card';
      card.style.cssText = 'width:min(440px,100%);padding:22px;border:1px solid #64748b;border-radius:12px;background:linear-gradient(145deg,#1b2638,#101723);color:#f3f4f6;box-shadow:0 24px 80px rgba(0,0,0,.65);';
      const title = document.createElement('h2');
      title.textContent = titleText;
      title.style.cssText = 'margin:0 0 12px;font-size:1.25rem;color:#f8fafc;';
      const message = document.createElement('p');
      message.textContent = messageText;
      message.style.cssText = 'margin:0 0 22px;color:#cbd5e1;line-height:1.5;';
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Cancelar';
      cancel.style.cssText = STYLE.button;
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.textContent = confirmText;
      confirm.style.cssText = STYLE.button + 'border-color:#8b5cf6;background:#6d28d9;font-weight:700;';
      let finished = false;
      const finish = (accepted: boolean) => {
        if (finished) return;
        finished = true;
        overlay.remove();
        resolve(accepted);
      };
      cancel.addEventListener('click', () => finish(false));
      confirm.addEventListener('click', () => finish(true));
      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) finish(false);
      });
      actions.append(cancel, confirm);
      card.append(title, message, actions);
      overlay.append(card);
      document.body.append(overlay);
      confirm.focus();
    });
  }

  private openAttributesModal(hero: Unit, goldBalance: HTMLElement, levelLine: HTMLElement, worldLevel: number): void {
    const progression = hero.progression;
    if (!progression) return;

    const modal = document.createElement('div');
    modal.className = 'prep-modal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:10020;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(3,7,18,.84);backdrop-filter:blur(4px);';
    const dialog = document.createElement('div');
    dialog.className = 'prep-modal-card';
    dialog.style.cssText = 'box-sizing:border-box;width:min(820px,100%);max-height:calc(100dvh - 32px);overflow:auto;padding:clamp(16px,3vw,26px);border:2px solid #76502f;border-radius:4px;background:#160d1a;color:#ffe16b;font-family:"Press Start 2P",monospace;box-shadow:0 18px 60px #000c;';
    const title = document.createElement('h2');
    title.textContent = 'Atributos · ' + hero.definition.name;
    title.style.cssText = 'margin:0 0 8px;font-size:clamp(15px,2.4vw,24px);line-height:1.8;color:#ffe16b;';
    const level = document.createElement('p');
    level.style.cssText = 'margin:0 0 16px;font-size:clamp(9px,1.3vw,13px);line-height:1.8;color:#ffe16b;';
    const content = document.createElement('div');
    content.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(12px,2vw,24px);';
    const attributes = document.createElement('div');
    attributes.style.cssText = 'display:grid;align-content:start;gap:9px;min-width:0;';
    const combat = document.createElement('div');
    combat.style.cssText = 'display:grid;align-content:start;gap:9px;min-width:0;';
    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:18px;';
    const note = document.createElement('p');
    note.textContent = 'A distribuição, compra e redefinição só podem ser feitas na base. O ouro temporário da expedição não pode ser usado.';
    note.style.cssText = 'margin:14px 0 0;color:#cbd5e1;font:12px/1.6 system-ui,sans-serif;';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Fechar';
    close.style.cssText = STYLE.button + 'font-family:inherit;font-size:10px;padding:9px 12px;';
    close.addEventListener('click', () => modal.remove());

    const multiplier = CLASS_MULTIPLIERS[hero.definition.id] ?? { damage: 1, hp: 1, defense: 1 };
    const attributeRows: Array<{ label: string; key: 'strength' | 'vitality' | 'defense' }> = [
      { label: 'Força', key: 'strength' },
      { label: 'Vitalidade', key: 'vitality' },
      { label: 'Defesa', key: 'defense' },
    ];
    const makeMetric = (label: string, value: string, large = false): HTMLElement => {
      const row = document.createElement('div');
      row.style.cssText = 'box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:48px;padding:10px;background:#101723;color:#ffe16b;';
      const name = document.createElement('span');
      name.textContent = label;
      name.style.cssText = 'font-size:clamp(9px,1.2vw,13px);line-height:1.6;overflow-wrap:anywhere;';
      const amount = document.createElement('strong');
      amount.textContent = value;
      amount.style.cssText = 'font-size:' + (large ? 'clamp(17px,2.2vw,24px)' : 'clamp(12px,1.5vw,17px)') + ';white-space:nowrap;';
      row.append(name, amount);
      return row;
    };
    const buy = document.createElement('button');
    buy.type = 'button';
    buy.textContent = 'Comprar 1 ponto · 10.000 ouro';
    buy.style.cssText = STYLE.button + 'font-family:inherit;font-size:9px;line-height:1.8;';
    const resetCost = progression.level * 200;
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Redefinir atributos · ' + resetCost.toLocaleString('pt-BR') + ' ouro';
    reset.style.cssText = STYLE.button + 'font-family:inherit;font-size:9px;line-height:1.8;';
    const refresh = (): void => {
      level.textContent = 'Nível ' + progression.level + ' · ' + progression.unspentAttributePoints + ' ponto(s) disponíveis';
      attributes.replaceChildren();
      for (const attribute of attributeRows) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:48px;padding:8px;background:#101723;color:#ffe16b;';
        const label = document.createElement('strong');
        label.textContent = attribute.label;
        label.style.cssText = 'font-size:clamp(9px,1.2vw,13px);';
        const value = document.createElement('strong');
        value.textContent = String(progression.attributes[attribute.key]);
        value.style.cssText = 'font-size:clamp(13px,1.7vw,19px);';
        const add = document.createElement('button');
        add.type = 'button';
        add.textContent = '+1';
        add.style.cssText = STYLE.button + 'padding:6px 10px;font-family:inherit;font-size:10px;min-width:48px;';
        add.disabled = progression.unspentAttributePoints < 1 || !this.onAllocateBaseAttribute;
        add.addEventListener('click', async () => {
          add.disabled = true;
          const saved = await this.onAllocateBaseAttribute?.(hero.definition.id, attribute.key);
          if (!saved) { add.disabled = false; return; }
          progression.unspentAttributePoints = Math.max(0, progression.unspentAttributePoints - 1);
          progression.attributes[attribute.key] += 1;
          if (attribute.key === 'strength') hero.damage += 1;
          else if (attribute.key === 'vitality') {
            hero.maxHp += 5;
            hero.hp = Math.min(hero.maxHp, hero.hp + 5);
          }
          refresh();
        });
        row.append(label, value, add);
        attributes.append(row);
      }
      combat.replaceChildren(
        makeMetric('Dano', String(Math.round(hero.damage * multiplier.damage)), true),
        makeMetric('Vida', hero.hp + '/' + hero.maxHp),
        makeMetric('Redução dano', String(Math.floor(progression.attributes.defense * multiplier.defense / 2))),
      );
      buy.disabled = this.campaign.gold < 10000 || !this.onBuyBaseAttributePoint;
      reset.disabled = this.campaign.gold < resetCost || !this.onResetBaseAttributes;
    };
    buy.addEventListener('click', async () => {
      if (!(await this.confirmInGame('Comprar ponto de atributo', 'Deseja comprar 1 ponto de atributo para ' + hero.definition.name + ' por 10.000 ouro?', 'Comprar por 10.000 ouro'))) return;
      buy.disabled = true;
      const saved = await this.onBuyBaseAttributePoint?.(hero.definition.id);
      if (!saved) { refresh(); return; }
      this.campaign.gold = Math.max(0, this.campaign.gold - 10000);
      goldBalance.textContent = '🪙 Ouro disponível: ' + this.campaign.gold.toLocaleString('pt-BR');
      levelLine.textContent = 'ANDAR MÁXIMO ' + this.highestFloor + ' · NÍVEL MUNDIAL ' + worldLevel + ' · OURO ' + this.campaign.gold.toLocaleString('pt-BR');
      progression.unspentAttributePoints += 1;
      refresh();
    });
    reset.addEventListener('click', async () => {
      if (!(await this.confirmInGame('Redefinir atributos', 'Deseja redefinir os atributos de ' + hero.definition.name + ' por ' + resetCost.toLocaleString('pt-BR') + ' ouro? Os pontos gastos voltarão para a reserva.', 'Redefinir'))) return;
      reset.disabled = true;
      const saved = await this.onResetBaseAttributes?.(hero.definition.id);
      if (!saved) { refresh(); return; }
      this.campaign.gold = Math.max(0, this.campaign.gold - resetCost);
      goldBalance.textContent = '🪙 Ouro disponível: ' + this.campaign.gold.toLocaleString('pt-BR');
      levelLine.textContent = 'ANDAR MÁXIMO ' + this.highestFloor + ' · NÍVEL MUNDIAL ' + worldLevel + ' · OURO ' + this.campaign.gold.toLocaleString('pt-BR');
      const refunded = progression.attributes.strength + progression.attributes.vitality + progression.attributes.defense;
      hero.damage = Math.max(0, hero.damage - progression.attributes.strength);
      hero.maxHp = Math.max(1, hero.maxHp - progression.attributes.vitality * 5);
      hero.hp = Math.min(hero.hp, hero.maxHp);
      progression.attributes = { strength: 0, vitality: 0, defense: 0 };
      progression.unspentAttributePoints += refunded;
      refresh();
    });

    footer.append(buy, reset, close);
    content.append(attributes, combat);
    dialog.append(title, level, content, footer, note);
    modal.append(dialog);
    modal.addEventListener('click', (event) => { if (event.target === modal) modal.remove(); });
    const responsive = document.createElement('style');
    responsive.textContent = '@media(max-width:560px){.prep-attributes-content{grid-template-columns:1fr!important}.prep-attributes-dialog{padding:14px!important}}';
    content.className = 'prep-attributes-content';
    dialog.classList.add('prep-attributes-dialog');
    modal.append(responsive);
    document.body.append(modal);
    refresh();
  }

  private async persistEquipmentChange(): Promise<void> {
    if (!this.onEquipmentChange) return;
    const saved = await this.onEquipmentChange();
    if (!saved) {
      window.alert('Não foi possível salvar os equipamentos. A página será recarregada para recuperar o estado confirmado pelo servidor.');
      window.location.reload();
    }
  }

  private render(): void {
    // A renderização recria o conteúdo da tela; preserve a rolagem do inventário e da página.
    const pageScrollTop = window.scrollY;
    const inventoryScrollTop = this.root.querySelector<HTMLElement>('.inventory-items-scroll')?.scrollTop ?? 0;
    const page = document.createElement('main');
    page.className = 'preparation-screen';
    page.style.cssText = '';
    const devButton = document.createElement('button');
    devButton.type = 'button';
    devButton.textContent = '👑';
    devButton.className = 'prep-gm-crown';
    devButton.title = 'Ferramentas de Game Master';
    devButton.setAttribute('aria-label', 'Abrir ferramentas de Game Master');
    devButton.style.cssText = 'display:inline-grid!important;place-items:center;width:34px;height:34px;margin-top:8px;';
    const goldBalance = document.createElement('div');
    goldBalance.textContent = `🪙 Ouro disponível: ${this.campaign.gold}`;
    goldBalance.style.cssText = 'display:inline-flex;align-items:center;padding:8px 12px;margin:0 0 12px;border:1px solid #a16207;border-radius:9px;background:#422006;color:#fde68a;font-weight:800;';
    const profile=document.createElement('section'); profile.className='prep-profile';
    const iconFiles=Object.entries(PLAYER_ICONS).sort(([a],[b])=>a.localeCompare(b, undefined, { numeric: true }));
    const selectedIconKey = localStorage.getItem('killcult-player-cosmetic');
    const legacyIconIndex = Number(localStorage.getItem('killcult-player-icon') || '1') - 1;
    const selectedIcon = iconFiles.find(([path]) => path.split('/').pop() === selectedIconKey) ?? iconFiles[Math.max(0, Math.min(iconFiles.length - 1, legacyIconIndex))];
    const avatar=document.createElement('img'); avatar.className='prep-avatar'; avatar.alt='Cosmético de perfil equipado'; avatar.src=selectedIcon?.[1]||'';
    const profileInfo=document.createElement('div'); const playerName=document.createElement('strong'); playerName.textContent=this.playerNickname; playerName.style.cssText='display:block;color:#ffe16b;font-size:clamp(1.1rem,2vw,1.8rem);letter-spacing:.08em;';
    const worldLevel=this.campaign.party.reduce((sum,hero)=>sum+(hero.progression?.level??1),0); const levelLine=document.createElement('div'); levelLine.textContent=`ANDAR MÁXIMO ${this.highestFloor} · NÍVEL MUNDIAL ${worldLevel} · OURO ${this.campaign.gold.toLocaleString('pt-BR')}`; levelLine.style.cssText='color:#ffe16b;font-size:.75rem;margin-top:5px;';
    const settings=document.createElement('button'); settings.type='button'; settings.textContent='⚙ Configurações'; settings.style.cssText=STYLE.button+'margin-top:6px;padding:5px 10px;';
    const settingsModal=document.createElement('div'); settingsModal.className='prep-modal'; settingsModal.hidden=true;
    const settingsCard=document.createElement('div'); settingsCard.className='prep-modal-card';
    const settingsTitle=document.createElement('h2'); settingsTitle.textContent='Configurações';
    const settingsHint=document.createElement('p'); settingsHint.className='prep-settings-hint'; settingsHint.textContent='Gerencie seu perfil e sua sessão.';
    const customizeProfile=document.createElement('button'); customizeProfile.type='button'; customizeProfile.className='prep-settings-action'; customizeProfile.textContent='Personalizar perfil';
    const cosmeticTitle=document.createElement('h3'); cosmeticTitle.className='prep-cosmetic-title'; cosmeticTitle.textContent='Cosméticos disponíveis';
    const cosmeticHint=document.createElement('p'); cosmeticHint.className='prep-settings-hint'; cosmeticHint.textContent='Somente cosméticos adicionados oficialmente ao jogo aparecem aqui.';
    const iconGrid=document.createElement('div'); iconGrid.className='prep-icons'; iconGrid.hidden=true;
    iconFiles.forEach(([path,url],index)=>{const cosmetic=document.createElement('button');cosmetic.type='button';cosmetic.className='prep-cosmetic-option';cosmetic.title='Equipar cosmético '+(index+1);const img=document.createElement('img');img.src=url;img.alt='Cosmético '+(index+1);const name=document.createElement('span');name.textContent=path.split('/').pop()?.replace(/\.[^.]+$/,'').replace(/[-_]/g,' ')||'Cosmético';cosmetic.append(img,name);cosmetic.addEventListener('click',()=>{localStorage.setItem('killcult-player-cosmetic',path.split('/').pop()||'');avatar.src=url;});iconGrid.append(cosmetic);});
    const signOut=document.createElement('button');signOut.type='button';signOut.className='prep-signout-button';signOut.textContent='Sair da conta';signOut.addEventListener('click',()=>{void this.onSignOut?.();});
    const closeSettings=document.createElement('button');closeSettings.type='button';closeSettings.textContent='Fechar';closeSettings.style.cssText=STYLE.button+'margin-top:12px;';
    customizeProfile.addEventListener('click',()=>{iconGrid.hidden=!iconGrid.hidden;cosmeticTitle.hidden=!iconGrid.hidden;cosmeticHint.hidden=!iconGrid.hidden;});
    closeSettings.addEventListener('click',()=>settingsModal.hidden=true);
    settingsModal.addEventListener('click',e=>{if(e.target===settingsModal)settingsModal.hidden=true;});
    settings.addEventListener('click',()=>settingsModal.hidden=false);
    settingsCard.append(settingsTitle,settingsHint,customizeProfile,cosmeticTitle,cosmeticHint,iconGrid,signOut,closeSettings);
    settingsModal.append(settingsCard);
    profileInfo.append(playerName,levelLine,settings);
    if (this.isGameMaster) profileInfo.append(devButton);
    profile.append(avatar,profileInfo);
    page.append(profile,settingsModal);

    const devPanel = document.createElement('section');
    devPanel.hidden = true;
    devPanel.style.cssText = 'position:fixed;top:12px;left:12px;z-index:10000;box-sizing:border-box;width:min(680px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;display:none;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;margin:0;padding:12px;border:1px solid #8b7be8;border-radius:10px;background:#111827;box-shadow:0 16px 48px #000d;';
    const devFeedback = document.createElement('p');
    devFeedback.style.cssText = 'grid-column:1/-1;margin:0;color:#c4b5fd;font-size:.85rem;';
    const devDialog = document.createElement('div');
    devDialog.style.cssText = 'position:fixed;inset:0;z-index:2000;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,23,.82);';
    const devDialogCard = document.createElement('form');
    devDialogCard.style.cssText = 'width:min(520px,100%);padding:16px;border:1px solid #8b7be8;border-radius:10px;background:#0f172a;color:#f8fafc;box-shadow:0 20px 70px #000a;';
    const devDialogTitle = document.createElement('h2');
    devDialogTitle.style.cssText = 'margin:0 0 10px;font-size:1.1rem;';
    const devDialogHint = document.createElement('p');
    devDialogHint.style.cssText = 'margin:0 0 10px;color:#cbd5e1;font-size:.85rem;white-space:pre-wrap;max-height:22vh;overflow:hidden;';
    const devDialogInput = document.createElement('input');
    devDialogInput.style.cssText = 'box-sizing:border-box;width:100%;padding:10px;border:1px solid #64748b;border-radius:7px;background:#111827;color:white;margin-bottom:12px;';
    const devDialogActions = document.createElement('div');
    devDialogActions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
    const devCancel = document.createElement('button');
    devCancel.type = 'button'; devCancel.textContent = 'Cancelar'; devCancel.style.cssText = STYLE.button;
    const devConfirm = document.createElement('button');
    devConfirm.type = 'submit'; devConfirm.textContent = 'Confirmar'; devConfirm.style.cssText = STYLE.button + 'background:#5b21b6;';
    devDialogActions.append(devCancel, devConfirm);
    devDialogCard.append(devDialogTitle, devDialogHint, devDialogInput, devDialogActions);
    devDialog.append(devDialogCard);
    page.append(devPanel, devDialog);
    let dialogCallback: ((value: string) => void) | null = null;
    const askDev = (title: string, initial: string, callback: (value: string) => void, hint = '', inputType = 'text'): void => {
      devDialogTitle.textContent = title;
      devDialogHint.textContent = hint;
      devDialogHint.hidden = !hint;
      devDialogInput.type = inputType;
      devDialogInput.value = initial;
      dialogCallback = callback;
      devDialog.style.display = 'flex';
      devDialogInput.focus();
      devDialogInput.select();
    };
    const closeDevDialog = (): void => { devDialog.style.display = 'none'; dialogCallback = null; };
    devCancel.addEventListener('click', closeDevDialog);
    devDialog.addEventListener('click', (event) => { if (event.target === devDialog) closeDevDialog(); });
    devDialogCard.addEventListener('submit', (event) => {
      event.preventDefault();
      const callback = dialogCallback;
      const value = devDialogInput.value;
      closeDevDialog();
      callback?.(value);
    });
    if (this.isGameMaster) {
      devButton.addEventListener('click', () => {
        this.devPanelOpen = !this.devPanelOpen;
        devPanel.hidden = !this.devPanelOpen;
        devPanel.style.display = this.devPanelOpen ? 'grid' : 'none';
        devFeedback.textContent = 'Acesso autorizado · Game Master.';
      });
    }
    const devAction = (label: string, action: () => void): void => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = STYLE.button + 'text-align:left;font-weight:700;';
      button.addEventListener('click', action);
      devPanel.append(button);
    };
    devAction('Pular para andar…', () => askDev('Pular para andar', String(this.campaign.floorNumber), (raw) => {
      const floor = Number(raw);
      if (!this.campaign.debugJumpToFloor(floor)) devFeedback.textContent = 'Número de andar inválido.';
      else { devFeedback.textContent = `Campanha movida para o andar ${floor}.`; this.render(); }
    }, `Informe um andar entre 1 e ${this.campaign.totalFloors}.`, 'number'));
    devAction('Adicionar ouro…', () => askDev('Adicionar ou remover ouro', '100', (raw) => {
      const amount = Number(raw);
      if (!Number.isFinite(amount)) { devFeedback.textContent = 'Quantidade inválida.'; return; }
      this.campaign.debugAddGold(amount);
      devFeedback.textContent = `Ajuste de ouro aplicado: ${amount}.`;
      this.render();
    }, 'Use um número negativo para remover ouro.', 'number'));
    devAction('Adicionar item…', () => askDev('Adicionar item ao inventário', '', (id) => {
      if (!id.trim()) return;
      if (!this.campaign.debugAddItem(id.trim())) devFeedback.textContent = 'ID de item inválido.';
      else { devFeedback.textContent = `Item ${id.trim()} adicionado.`; this.render(); }
    }, 'IDs disponíveis:\\n' + Object.keys(ITEM_DEFINITIONS).join(', ')));
    devAction('Curar todos os heróis', () => { this.campaign.battle.debugHealHeroes(); devFeedback.textContent = 'Heróis curados.'; this.render(); });
    devAction('Definir nível do herói…', () => {
      const hero = this.campaign.party.find((unit) => unit.uid === this.selectedHero.uid);
      if (!hero) return;
      askDev(`Nível de ${hero.definition.name}`, String(hero.progression?.level ?? 1), async (raw) => {
        const level = Number(raw);
        if (!Number.isInteger(level) || level < 1 || level > 999) { devFeedback.textContent = 'Nível inválido.'; return; }
        devFeedback.textContent = 'Salvando nível e pontos no servidor...';
        const saved = await this.onSetHeroLevel?.(hero.definition.id, level);
        if (!saved) { devFeedback.textContent = 'Não foi possível salvar o nível. Nenhuma alteração local foi aplicada.'; return; }
        if (!this.campaign.debugSetHeroLevel(hero.uid, level)) { devFeedback.textContent = 'Nível inválido.'; return; }
        devFeedback.textContent = `Nível de ${hero.definition.name} atualizado e sincronizado.`;
        this.render();
      }, 'Informe um nível entre 1 e 999.', 'number');
    });
    devAction('Escolher monstros/chefes…', () => {
      const catalog = [...MONSTER_DEFINITIONS, HARPY, SATYR, CYCLOPS, GORGON, MINOTAUR, UNDERWORLD_HOUND, UNDERWORLD_WRAITH, CARD_SOLDIER, WHITE_RABBIT, GIANT_CATERPILLAR, MAD_MUSHROOM, THORN_PLANT, GOBLIN_CHIEF, ABYSS_IDOL, CRIMSON_COUNTESS, DRACULA, MEDUSA, HADES, CHESHIRE_CAT, QUEEN_OF_HEARTS];
      askDev('Escolher monstros e chefes', this.campaign.floor.monsters.map((m) => m.id).join(','), (raw) => {
        const selected = raw.split(',').map((id) => catalog.find((m) => m.id === id.trim())).filter((m): m is typeof catalog[number] => Boolean(m));
        if (!this.campaign.debugSetMonsters(selected)) devFeedback.textContent = 'Seleção inválida. Confira os IDs e a quantidade (1–12).';
        else { devFeedback.textContent = 'Encontro personalizado aplicado.'; this.render(); }
      }, 'Digite IDs separados por vírgula:\\n' + catalog.map((m) => `${m.id} — ${m.name}`).join('\\n'));
    });
    devAction('Forçar vitória', () => { this.campaign.battle.debugSetOutcome('victory'); devFeedback.textContent = 'Vitória forçada.'; this.render(); });
    devAction('Forçar derrota', () => { this.campaign.battle.debugSetOutcome('defeat'); devFeedback.textContent = 'Derrota forçada.'; this.render(); });
    const extractionLabel = document.createElement('label');
    extractionLabel.style.cssText = 'display:flex;align-items:center;gap:8px;color:#e2e8f0;font-size:.9rem;';
    const extractionToggle = document.createElement('input');
    extractionToggle.type = 'checkbox';
    extractionToggle.checked = this.campaign.debugExtractionEnabled;
    extractionToggle.addEventListener('change', () => this.campaign.debugToggleExtraction(extractionToggle.checked));
    extractionLabel.append(extractionToggle, document.createTextNode('Permitir extração fora dos marcos'));
    devPanel.append(extractionLabel, devFeedback);
    page.append(devPanel);

    const columns = document.createElement('div');
    columns.className='prep-layout'; columns.style.cssText='';
    const left = document.createElement('section');
    left.className='prep-menu'; left.style.cssText='';
    const gameTitle = document.createElement('h1');
    gameTitle.className = 'prep-game-title';
    gameTitle.textContent = 'KILLcult MMO';
    const rosterTitle = document.createElement('h2');
    rosterTitle.textContent = 'MENU';
    rosterTitle.style.cssText = 'margin:0 0 6px;font-size:1.15rem;';
    const rosterHint = document.createElement('p');
    rosterHint.textContent = '';
    rosterHint.style.cssText = 'color:#94a3b8;font-size:.85rem;line-height:1.4;margin:0 0 12px;';
    const roster = document.createElement('div');
    roster.className = 'prep-menu-grid';
    roster.style.cssText = '';

    const multiplayerMenu = document.createElement('div');
    multiplayerMenu.className = 'prep-multiplayer-overlay';
    multiplayerMenu.style.cssText = 'position:fixed;inset:0;z-index:5000;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(3,7,18,.82);backdrop-filter:blur(5px);';
    multiplayerMenu.hidden = true;

    const multiplayerBox = document.createElement('section');
    multiplayerBox.style.cssText = 'box-sizing:border-box;width:min(420px,100%);display:grid;gap:12px;padding:24px;border:1px solid #8b7355;border-radius:12px;background:linear-gradient(145deg,#252333,#141722);color:#f8fafc;box-shadow:0 24px 80px rgba(0,0,0,.7);';

    const multiplayerTitle = document.createElement('h2');
    multiplayerTitle.textContent = 'MULTIPLAYER';
    multiplayerTitle.style.cssText = 'margin:0;text-align:center;color:#ffe16b;letter-spacing:.12em;font-size:1.35rem;';

    const multiplayerHint = document.createElement('p');
    multiplayerHint.textContent = 'Escolha como deseja interagir com outros jogadores.';
    multiplayerHint.style.cssText = 'margin:0 0 6px;text-align:center;color:#cbd5e1;font-size:.9rem;line-height:1.5;';

    const openMultiplayerOption = (label: string, action: () => void): HTMLButtonElement => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = STYLE.button + 'width:100%;min-height:46px;font-weight:800;letter-spacing:.04em;';
      button.addEventListener('click', action);
      return button;
    };

    const closeMultiplayer = openMultiplayerOption('VOLTAR', () => {
      multiplayerMenu.hidden = true;
      multiplayerMenu.style.display = 'none';
    });
    closeMultiplayer.style.cssText += 'margin-top:6px;background:#171d29;color:#cbd5e1;';

    multiplayerBox.append(
      multiplayerTitle,
      multiplayerHint,
      openMultiplayerOption('GUILD', () => this.onOpenGuilds?.()),
      openMultiplayerOption('EXPEDIÇÕES', () => this.onOpenExpeditions?.()),
      openMultiplayerOption('PVP · EM BREVE', () => {
        multiplayerMenu.hidden = true;
        multiplayerMenu.style.display = 'none';
        this.message = 'PvP · EM BREVE';
        this.render();
      }),
      closeMultiplayer,
    );
    multiplayerMenu.append(multiplayerBox);
    multiplayerMenu.addEventListener('click', (event) => {
      if (event.target === multiplayerMenu) {
        multiplayerMenu.hidden = true;
        multiplayerMenu.style.display = 'none';
      }
    });

    for (const label of ['Multiplayer', 'Bestiário', 'Itens', 'Mercado Global', 'Eventos', 'Configuração']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', () => {
        if (label === 'Multiplayer') {
          multiplayerMenu.hidden = false;
          multiplayerMenu.style.display = 'flex';
        } else if (label === 'Bestiário') {
          this.onOpenBestiary?.();
        } else if (label === 'Itens') {
          this.inventoryView = 'catalog';
          this.inventoryOpen = true;
          this.render();
        } else if (label === 'Configuração') {
          settingsModal.hidden = false;
        } else {
          this.message = label + ' · EM BREVE';
          this.render();
        }
      });
      roster.append(button);
    }
    
    const skipRange = document.createElement('section');
    skipRange.className = 'prep-skip-range';
    let selectedSkipRange = Math.max(2, this.maxUnlockedSkipRange);
    const skipTitle = document.createElement('strong');
    skipTitle.textContent = 'PULAR ANDAR';
    const skipControls = document.createElement('div');
    skipControls.className = 'prep-skip-controls';
    const previousRange = document.createElement('button');
    previousRange.type = 'button'; previousRange.textContent = '▲';
    const rangeLabel = document.createElement('strong');
    const nextRange = document.createElement('button');
    nextRange.type = 'button'; nextRange.textContent = '▼';
    const skipCost = document.createElement('span');
    const skipConfirm = document.createElement('button');
    skipConfirm.type = 'button'; skipConfirm.className = 'prep-skip-confirm'; skipConfirm.textContent = 'PULAR PARA A FAIXA';
    const calculateSkipCost = (range: number): number => {
      const lastFloor = Math.min(CAMPAIGN_FLOORS.length, (range - 1) * 10);
      const expectedGold = CAMPAIGN_FLOORS.filter((config) => config.floor <= lastFloor)
        .reduce((sum, config) => sum + config.monsters.reduce((floorGold, monster) => {
          const rank = monster.rank ?? 'normal';
          return floorGold + (rank === 'boss' ? 100 : rank === 'mini-boss' ? 35 : 5);
        }, 0), 0);
      return expectedGold * 3;
    };
    const updateSkipControls = (): void => {
      const unlocked = this.maxUnlockedSkipRange >= 2;
      rangeLabel.textContent = 'FAIXA ' + selectedSkipRange;
      skipCost.textContent = calculateSkipCost(selectedSkipRange).toLocaleString('pt-BR') + ' ouro';
      previousRange.disabled = !unlocked || selectedSkipRange <= 2;
      nextRange.disabled = !unlocked || selectedSkipRange >= this.maxUnlockedSkipRange;
      skipConfirm.disabled = !unlocked || !this.onSkipRange;
      skipConfirm.title = unlocked ? 'Pular para a faixa selecionada' : 'Derrote o chefe de uma faixa para liberar o salto até a faixa anterior';
    };
    previousRange.addEventListener('click', () => { selectedSkipRange = Math.max(2, selectedSkipRange - 1); updateSkipControls(); });
    nextRange.addEventListener('click', () => { selectedSkipRange = Math.min(this.maxUnlockedSkipRange, selectedSkipRange + 1); updateSkipControls(); });
    skipConfirm.addEventListener('click', async () => {
      if (!this.onSkipRange || selectedSkipRange < 2 || selectedSkipRange > this.maxUnlockedSkipRange) return;
      const cost = calculateSkipCost(selectedSkipRange);
      if (this.campaign.gold < cost) { window.alert('Ouro permanente insuficiente para pular para essa faixa.'); return; }
      if (!window.confirm('Pular para a faixa ' + selectedSkipRange + ' por ' + cost.toLocaleString('pt-BR') + ' ouro?')) return;
      skipConfirm.disabled = true;
      const succeeded = await this.onSkipRange(selectedSkipRange, cost);
      if (succeeded) window.location.reload();
      else updateSkipControls();
    });
    skipControls.append(previousRange, rangeLabel, nextRange, skipCost);
    skipRange.append(skipTitle, skipControls, skipConfirm);
    updateSkipControls();
    left.append(gameTitle, rosterTitle, roster, skipRange);
    page.append(multiplayerMenu);

    const right = document.createElement('div');
    right.className='prep-right'; right.style.cssText='';
    const boardCard = document.createElement('section');
    boardCard.style.cssText=''; boardCard.className='prep-board';
    const board = document.createElement('div');
    board.className = 'prep-board-grid';
    board.style.cssText='';
    for (let row = 3; row < 6; row++) for (let col = 0; col < 6; col++) {
      const occupant = [...this.selectedUids].map((uid) => this.campaign.party.find((hero) => hero.uid === uid)!).find((hero) => {
        const pos = this.positions.get(hero.uid);
        return pos?.col === col && pos?.row === row;
      });
      const cell = document.createElement('button');
      cell.type = 'button';
      if (occupant?.uid === this.selectedHero.uid) cell.classList.add('prep-board-selected');
      cell.title = occupant ? `${occupant.definition.name} · clique para ver equipamentos e inventário` : `Coluna ${col + 1}, linha ${row + 1}`;
      cell.style.cssText = `display:flex;align-items:center;justify-content:center;aspect-ratio:1;overflow:hidden;padding:2px;border:1px solid ${occupant?.uid === this.selectedHero.uid ? '#facc15' : occupant ? '#8b5cf6' : '#394150'};border-radius:6px;background:${occupant ? '#293449' : '#263244'};color:white;font-weight:800;cursor:pointer;`;
      if (occupant) {
        const sprite = HERO_SPRITES[occupant.definition.id];
        if (sprite) {
          const image = document.createElement('img');
          image.src = sprite;
          image.alt = occupant.definition.name;
          image.draggable = false;
          image.style.cssText = 'display:block;width:100%;height:100%;max-width:64px;max-height:64px;object-fit:contain;pointer-events:none;image-rendering:pixelated;';
          cell.append(image);
        } else {
          cell.textContent = occupant.definition.name.slice(0, 2).toUpperCase();
        }
      } else {
        cell.textContent = '·';
      }
      cell.disabled = false;
      cell.addEventListener('click', () => {
        // Clicar no sprite seleciona esse herói; o painel de equipamento/inventário acompanha a seleção.
        if (occupant) {
          this.selectedHero = occupant;
          this.message = '';
          this.render();
          return;
        }
        const collision = [...this.selectedUids].map((uid) => this.positions.get(uid)).some((pos) => pos && pos.col === col && pos.row === row && !(pos.col === this.positions.get(this.selectedHero.uid)?.col && pos.row === this.positions.get(this.selectedHero.uid)?.row));
        if (collision) { this.message = 'Essa casa já está ocupada por outro herói.'; this.render(); return; }
        this.positions.set(this.selectedHero.uid, { col, row });
        this.message = '';
        this.render();
      });
      board.append(cell);
    }
    boardCard.append(board);
    right.append(boardCard);
    const heroStrip=document.createElement('section');heroStrip.className='prep-heroes';
    for(const hero of this.campaign.party){const chosen=this.selectedUids.has(hero.uid);const card=document.createElement('article');card.className='prep-hero';card.style.borderColor=chosen?'#ffe16b':'#80664e';
      const portrait=document.createElement('img');portrait.src=CLASS_PORTRAITS[hero.definition.id]||HERO_SPRITES[hero.definition.id];portrait.alt=hero.definition.name;portrait.title=hero.definition.name;portrait.addEventListener('click',()=>{this.selectedHero=hero;this.render();});card.append(portrait);
      const title=document.createElement('div');title.className='prep-hero-title';const className=document.createElement('span');className.textContent=hero.definition.name+' ·';const level=document.createElement('span');level.textContent='Nv. '+(hero.progression?.level??1);title.append(className,document.createElement('br'),level);card.append(title);
      const actions=document.createElement('div');actions.className='prep-hero-actions';
      const add=document.createElement('button');add.type='button';add.textContent=chosen?'Remover':'Adicionar';add.style.cssText=STYLE.button;add.disabled=hero.hp<=0||(!chosen&&this.selectedUids.size>=3);add.addEventListener('click',()=>{if(chosen){if(this.selectedUids.size>1)this.selectedUids.delete(hero.uid);else this.message='A equipe precisa ter pelo menos um herói.';}else{this.selectedUids.add(hero.uid);this.selectedHero=hero;const pos=this.findFreePosition();if(pos)this.positions.set(hero.uid,pos);}this.render();});
      const inv=document.createElement('button');inv.type='button';inv.textContent='Inventário';inv.style.cssText=STYLE.button;inv.addEventListener('click',()=>{this.selectedHero=hero;this.inventoryView='character';this.inventoryOpen=true;this.render();});
      const attrs=document.createElement('button');attrs.type='button';attrs.textContent='Atributos';attrs.style.cssText=STYLE.button;attrs.addEventListener('click',()=>{this.selectedHero=hero;this.openAttributesModal(hero,goldBalance,levelLine,worldLevel);});
      actions.append(add,inv,attrs);card.append(actions);heroStrip.append(card);
    }
    right.append(heroStrip);

    const equipmentCard = document.createElement('section');
    equipmentCard.className = 'inventory-window-content inventory-content-layout';
    equipmentCard.style.cssText = STYLE.card + 'display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:hidden;';
    const equipmentTitle = document.createElement('h2');
    equipmentTitle.textContent = this.inventoryView === 'catalog' ? 'Catálogo de itens' : `Equipamentos · ${this.selectedHero.definition.name}`;
    equipmentTitle.style.cssText = 'margin:0 0 10px;font-size:1.15rem;';
    const slots = document.createElement('div');
    slots.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;';
    if (this.inventoryView === 'character') for (const slot of SLOTS) {
      const card = document.createElement('div');
      card.style.cssText = 'padding:8px;border:1px dashed #475569;border-radius:7px;background:#101723;';
      const equippedId = this.selectedHero.equipment?.[slot.id];
      const name = equippedId ? (ITEM_DEFINITIONS[this.campaign.inventory.definitionOf(equippedId) ?? '']?.name ?? 'Item') : 'Vazio';
      const label = document.createElement('div');
      label.textContent = slot.label;
      label.style.cssText = 'font-size:.75rem;color:#94a3b8;';
      const value = document.createElement('strong');
      value.textContent = name;
      value.style.cssText = 'font-size:.85rem;';
      card.append(label, value);
      if (equippedId) {
        const remove = document.createElement('button');
        remove.type = 'button'; remove.textContent = 'Remover'; remove.style.cssText = STYLE.button + 'display:block;margin-top:6px;padding:5px 8px;font-size:.75rem;';
        remove.addEventListener('click', () => { if (this.campaign.inventory.unequip(this.selectedHero, slot.id)) { this.render(); void this.persistEquipmentChange(); } });
        card.append(remove);
      }
      slots.append(card);
    }
    const inventoryTitle = document.createElement('h3');
    inventoryTitle.textContent = this.inventoryView === 'catalog' ? 'Itens disponíveis para administração' : 'Itens disponíveis para este personagem';
    inventoryTitle.style.cssText = 'font-size:.9rem;margin:14px 0 8px;color:#cbd5e1;';
    const filterGrid = document.createElement('div');
    filterGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:7px;margin-bottom:10px;';
    const makeFilter = (label: string, value: string, options: Array<{ value: string; label: string }>, onChange: (value: string) => void): HTMLSelectElement => {
      const wrapper = document.createElement('label');
      wrapper.style.cssText = 'display:grid;gap:4px;color:#94a3b8;font-size:.72rem;font-weight:700;';
      const caption = document.createElement('span');
      caption.textContent = label;
      const select = document.createElement('select');
      select.setAttribute('aria-label', label);
      select.style.cssText = STYLE.button + 'width:100%;min-width:0;padding:8px;font-size:.78rem;';
      for (const option of options) {
        const element = document.createElement('option');
        element.value = option.value;
        element.textContent = option.label;
        select.append(element);
      }
      select.value = value;
      select.addEventListener('change', () => onChange(select.value));
      wrapper.append(caption, select);
      filterGrid.append(wrapper);
      return select;
    };
    makeFilter('Faixa', this.inventoryRangeFilter === null ? 'all' : String(this.inventoryRangeFilter), [
      { value: 'all', label: 'Todas as faixas' },
      ...Array.from({ length: 10 }, (_, index) => ({
        value: String(index + 1),
        label: `Faixa ${index + 1} · Andares ${index * 10 + 1}–${(index + 1) * 10}`,
      })),
      { value: 'unknown', label: 'Origem desconhecida' },
    ], (value) => {
      this.inventoryRangeFilter = value === 'all' ? null : value === 'unknown' ? 'unknown' : Number(value);
      this.render();
    });
    makeFilter('Raridade', this.inventoryRarityFilter, [
      { value: 'all', label: 'Todas as raridades' },
      { value: 'common', label: 'Comum' },
      { value: 'rare', label: 'Raro' },
      { value: 'epic', label: 'Épico' },
      { value: 'legendary', label: 'Lendário' },
      { value: 'mythic', label: 'Mítico' },
    ], (value) => {
      this.inventoryRarityFilter = value as typeof this.inventoryRarityFilter;
      this.render();
    });
    makeFilter('Organizar por', this.inventorySort, [
      { value: 'strength-desc', label: 'Força · maior primeiro' },
      { value: 'strength-asc', label: 'Força · menor primeiro' },
      { value: 'floor-desc', label: 'Faixa · mais alta primeiro' },
      { value: 'floor-asc', label: 'Faixa · mais baixa primeiro' },
      { value: 'rarity-desc', label: 'Raridade · maior primeiro' },
      { value: 'rarity-asc', label: 'Raridade · menor primeiro' },
    ], (value) => {
      this.inventorySort = value as typeof this.inventorySort;
      this.render();
    });
    const items = document.createElement('div');
    items.className = 'wood-scroll inventory-items-scroll';
    items.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));grid-auto-rows:max-content;align-items:stretch;align-content:start;gap:8px;min-width:0;overflow-y:auto;max-height:min(54dvh,560px);padding:2px 10px 16px 2px;box-sizing:border-box;';
    const equippedItemIds = new Set(this.campaign.party.flatMap((hero) => Object.values(hero.equipment ?? {}).filter((id): id is string => Boolean(id))));
    const filteredItems = [...this.campaign.inventory.items]
      .filter((item) => {
        const def = ITEM_DEFINITIONS[item.definitionId];
        if (!def) return false;
        // O catálogo administra somente itens livres; equipamentos ficam exclusivamente no inventário do personagem.
        if (this.inventoryView === 'catalog' && equippedItemIds.has(item.instanceId)) return false;
        if (this.inventoryView === 'character') {
          if ((this.selectedHero.progression?.level ?? 1) < (def.minLevel ?? 1)) return false;
          if (def.allowedClasses && !def.allowedClasses.includes(this.selectedHero.definition.id as 'warrior'|'assassin'|'mage'|'cleric'|'archer')) return false;
        }
        if (this.inventoryRarityFilter !== 'all' && (def.rarity ?? 'common') !== this.inventoryRarityFilter) return false;
        if (this.inventoryRangeFilter === 'unknown' && item.obtainedAtFloor !== undefined) return false;
        if (typeof this.inventoryRangeFilter === 'number') {
          if (item.obtainedAtFloor === undefined) return false;
          const firstFloor = (this.inventoryRangeFilter - 1) * 10 + 1;
          if (item.obtainedAtFloor < firstFloor || item.obtainedAtFloor > firstFloor + 9) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const floorA = a.obtainedAtFloor ?? 0;
        const floorB = b.obtainedAtFloor ?? 0;
        const strengthA = ITEM_DEFINITIONS[a.definitionId]?.bonuses.strength ?? 0;
        const strengthB = ITEM_DEFINITIONS[b.definitionId]?.bonuses.strength ?? 0;
        const rarityOrder: Record<string, number> = { common: 0, rare: 1, epic: 2, legendary: 3, mythic: 4 };
        const rarityA = rarityOrder[ITEM_DEFINITIONS[a.definitionId]?.rarity ?? 'common'] ?? 0;
        const rarityB = rarityOrder[ITEM_DEFINITIONS[b.definitionId]?.rarity ?? 'common'] ?? 0;
        switch (this.inventorySort) {
          case 'strength-desc': return strengthB - strengthA || floorB - floorA || rarityB - rarityA;
          case 'strength-asc': return strengthA - strengthB || floorB - floorA || rarityB - rarityA;
          case 'floor-desc': return floorB - floorA || strengthB - strengthA || rarityB - rarityA;
          case 'floor-asc': return floorA - floorB || strengthB - strengthA || rarityB - rarityA;
          case 'rarity-desc': return rarityB - rarityA || floorB - floorA || strengthB - strengthA;
          case 'rarity-asc': return rarityA - rarityB || floorB - floorA || strengthB - strengthA;
        }
        return 0;
      });
    items.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));align-content:start;align-items:start;gap:10px;min-height:0;max-height:min(54dvh,560px);overflow-y:auto;overscroll-behavior:contain;padding:2px 10px 20px 2px;box-sizing:border-box;';
    const saleToolbar = document.createElement('div');
    saleToolbar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0;padding:10px;border:1px solid #475569;border-radius:9px;background:#111c2d;';
    const saleModeButton = document.createElement('button');
    saleModeButton.type = 'button';
    saleModeButton.textContent = this.saleSelectionMode ? 'Cancelar seleção' : 'Selecionar itens para vender';
    saleModeButton.style.cssText = STYLE.button + 'background:#713f12;border-color:#a16207;';
    saleModeButton.addEventListener('click', () => {
      this.saleSelectionMode = !this.saleSelectionMode;
      this.selectedSaleItems.clear();
      this.render();
    });
    saleToolbar.append(saleModeButton);
    if (this.saleSelectionMode) {
      const eligibleItems = filteredItems.filter((entry) => !equippedItemIds.has(entry.instanceId));
      const selectedCount = this.selectedSaleItems.size;
      const totalValue = eligibleItems
        .filter((entry) => this.selectedSaleItems.has(entry.instanceId))
        .reduce((sum, entry) => sum + (ITEM_DEFINITIONS[entry.definitionId]?.sellPrice ?? 0), 0);
      const selectAll = document.createElement('button');
      selectAll.type = 'button';
      selectAll.textContent = 'Selecionar todos';
      selectAll.style.cssText = STYLE.button;
      selectAll.addEventListener('click', () => {
        for (const entry of eligibleItems) this.selectedSaleItems.add(entry.instanceId);
        this.render();
      });
      const clearSelection = document.createElement('button');
      clearSelection.type = 'button';
      clearSelection.textContent = 'Limpar';
      clearSelection.style.cssText = STYLE.button;
      clearSelection.addEventListener('click', () => {
        this.selectedSaleItems.clear();
        this.render();
      });
      const selectionSummary = document.createElement('strong');
      selectionSummary.textContent = selectedCount + ' selecionado(s) · ' + totalValue.toLocaleString('pt-BR') + ' ouro';
      selectionSummary.style.cssText = 'color:#fde68a;font-size:.82rem;flex:1 1 100%;';
      const sellSelected = document.createElement('button');
      sellSelected.type = 'button';
      sellSelected.textContent = 'Vender selecionados (' + selectedCount + ')';
      sellSelected.disabled = selectedCount === 0 || !this.onSellItem;
      sellSelected.style.cssText = STYLE.button + 'background:#7f1d1d;border-color:#b91c1c;font-weight:800;opacity:' + (sellSelected.disabled ? '.45' : '1') + ';';
      sellSelected.addEventListener('click', async () => {
        const selected = eligibleItems.filter((entry) => this.selectedSaleItems.has(entry.instanceId));
        if (!selected.length) return;
        const expected = selected.reduce((sum, entry) => sum + (ITEM_DEFINITIONS[entry.definitionId]?.sellPrice ?? 0), 0);
        if (!(await this.confirmInGame('Vender itens selecionados', 'Deseja vender ' + selected.length + ' item(ns) por aproximadamente ' + expected.toLocaleString('pt-BR') + ' ouro? Itens equipados não serão vendidos.', 'Vender itens'))) return;
        sellSelected.disabled = true;
        sellSelected.textContent = 'Vendendo...';
        let soldCount = 0;
        let earnedGold = 0;
        const failed: string[] = [];
        for (const entry of selected) {
          const value = this.onSellItem ? await this.onSellItem(entry.instanceId) : 0;
          if (value > 0) {
            soldCount += 1;
            earnedGold += value;
            this.selectedSaleItems.delete(entry.instanceId);
          } else {
            failed.push(ITEM_DEFINITIONS[entry.definitionId]?.name ?? 'Item');
          }
        }
        this.message = soldCount > 0
          ? soldCount + ' item(ns) vendido(s) por ' + earnedGold.toLocaleString('pt-BR') + ' ouro.' + (failed.length ? ' ' + failed.length + ' não puderam ser vendidos e continuam no inventário.' : '')
          : 'Nenhum item foi vendido. Os itens continuam no inventário.';
        if (failed.length === 0) this.selectedSaleItems.clear();
        this.saleSelectionMode = failed.length > 0;
        this.render();
      });
      saleToolbar.append(selectAll, clearSelection, selectionSummary, sellSelected);
    }
    for (const item of filteredItems) {
      const def = ITEM_DEFINITIONS[item.definitionId];
      if (!def) continue;
      const rarity = def.rarity ?? 'common';
      const rarityLabels: Record<string, string> = { common: 'COMUM', rare: 'RARO', epic: 'ÉPICO', legendary: 'LENDÁRIO', mythic: 'MÍTICO' };
      const rarityColors: Record<string, string> = { common: '#94a3b8', rare: '#c084fc', epic: '#fbbf24', legendary: '#fb923c', mythic: '#22d3ee' };
      const card = document.createElement('button');
      card.type = 'button';
      card.title = def.name + ' · Clique para ver detalhes';
      card.setAttribute('aria-label', def.name + ' · ' + (rarityLabels[rarity] ?? 'COMUM') + ' · Ver detalhes');
      card.style.cssText = 'position:relative;z-index:0;width:100%;min-width:0;min-height:120px;height:auto;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:6px;padding:9px 6px;border:1px solid ' + rarityColors[rarity] + ';border-radius:9px;background:linear-gradient(160deg,#263449,#111827);color:#f8fafc;cursor:pointer;text-align:center;';
      const iconFrame = document.createElement('span');
      iconFrame.style.cssText = 'position:relative;width:68px;height:68px;display:flex;align-items:center;justify-content:center;border:1px solid #475569;border-radius:7px;background:#0b1220;image-rendering:pixelated;';
      const equippedInstanceId = this.inventoryView === 'character' ? this.selectedHero.equipment?.[def.slot] : undefined;
      const equippedDefinitionId = equippedInstanceId
        ? this.campaign.inventory.definitionOf(equippedInstanceId)
        : undefined;
      const equippedDefinition = equippedDefinitionId ? ITEM_DEFINITIONS[equippedDefinitionId] : undefined;
      const equippedBonuses = equippedDefinition?.bonuses ?? {};
      const statKeys = ['strength', 'vitality', 'defense'] as const;
      const statDifferences = statKeys.map((key) => (def.bonuses[key] ?? 0) - (equippedBonuses[key] ?? 0));
      const specialDifferences = [
        (def.defensePercent ?? 0) - (equippedDefinition?.defensePercent ?? 0),
        (def.lifestealPercent ?? 0) - (equippedDefinition?.lifestealPercent ?? 0),
        Number(Boolean(def.ignoreFirstHitPerEncounter)) - Number(Boolean(equippedDefinition?.ignoreFirstHitPerEncounter)),
      ];
      const isUpgrade = !equippedDefinition
        || (statDifferences.every((difference) => difference >= 0)
          && specialDifferences.every((difference) => difference >= 0)
          && [...statDifferences, ...specialDifferences].some((difference) => difference > 0));
      if (this.inventoryView === 'character' && isUpgrade) {
        const upgradeArrow = document.createElement('span');
        upgradeArrow.textContent = '↑';
        upgradeArrow.setAttribute('aria-label', 'Melhoria em relação ao item equipado');
        upgradeArrow.style.cssText = 'position:absolute;top:-7px;right:-7px;z-index:2;width:25px;height:25px;display:flex;align-items:center;justify-content:center;border:2px solid #14532d;border-radius:50%;background:#16a34a;color:#fff;font-size:19px;font-weight:1000;line-height:1;text-shadow:0 1px 2px #14532d;box-shadow:0 2px 7px #000a;';
        iconFrame.append(upgradeArrow);
      }
      const iconIndex = itemSpriteIndex(def.name, def.slot);
      if (iconIndex >= 0) {
        const sprite = document.createElement('span');
        const spriteX = (iconIndex % 4) * 64;
        const spriteY = Math.floor(iconIndex / 4) * 64;
        const itemTier = Math.max(1, Math.min(9, Math.floor(((def.minLevel ?? 1) - 1) / 10) + 1));
        const itemAtlasPath = '../assets/sprites/items/item-atlas-faixa-' + itemTier + '.png';
        const itemAtlas = ITEM_ATLASES[itemAtlasPath] ?? ITEM_ATLASES['../assets/sprites/items/item-atlas-faixa-2.png'] ?? ITEM_ATLASES['../assets/sprites/items/item-atlas-faixa-1.png'];
        sprite.style.cssText = 'display:block;width:64px;height:64px;background-image:url("' + itemAtlas + '");background-repeat:no-repeat;background-size:256px 256px;background-position:' + (-spriteX) + 'px ' + (-spriteY) + 'px;image-rendering:pixelated;filter:saturate(1.08) brightness(1.06);';
        iconFrame.append(sprite);
      } else {
        const glyph = document.createElement('span');
        glyph.textContent = itemSlotGlyph(def.slot);
        glyph.style.cssText = 'font-size:38px;line-height:1;filter:drop-shadow(0 2px 2px #000);';
        iconFrame.append(glyph);
      }
      const name = document.createElement('span');
      name.textContent = def.name;
      name.style.cssText = 'font-size:.72rem;line-height:1.2;font-weight:800;overflow-wrap:anywhere;min-height:2.4em;';
      const rarityTag = document.createElement('span');
      rarityTag.textContent = rarityLabels[rarity] ?? 'COMUM';
      rarityTag.style.cssText = 'font-size:.58rem;font-weight:900;letter-spacing:.04em;color:' + rarityColors[rarity] + ';';
      card.append(iconFrame, name, rarityTag);
      const isSelectedForSale = this.selectedSaleItems.has(item.instanceId);
      if (this.saleSelectionMode) {
        card.style.border = isSelectedForSale ? '2px solid #facc15' : '1px solid ' + rarityColors[rarity];
        card.style.background = isSelectedForSale ? 'linear-gradient(160deg,#574313,#1f2937)' : 'linear-gradient(160deg,#263449,#111827)';
        const selectionMark = document.createElement('span');
        selectionMark.textContent = isSelectedForSale ? '✓ Selecionado' : (equippedItemIds.has(item.instanceId) ? 'Equipado' : 'Selecionar');
        selectionMark.style.cssText = 'font-size:.62rem;font-weight:900;color:' + (isSelectedForSale ? '#fde68a' : equippedItemIds.has(item.instanceId) ? '#94a3b8' : '#cbd5e1') + ';';
        card.append(selectionMark);
        card.disabled = equippedItemIds.has(item.instanceId);
        card.style.opacity = card.disabled ? '.45' : '1';
      }
      card.addEventListener('click', () => {
        if (this.saleSelectionMode) {
          if (equippedItemIds.has(item.instanceId)) return;
          if (this.selectedSaleItems.has(item.instanceId)) this.selectedSaleItems.delete(item.instanceId);
          else this.selectedSaleItems.add(item.instanceId);
          this.render();
          return;
        }
        const detailModal = document.createElement('div');
        detailModal.className = 'prep-modal';
        detailModal.style.cssText = 'position:fixed;inset:0;z-index:10020;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,23,.84);backdrop-filter:blur(4px);';
        const detailCard = document.createElement('section');
        detailCard.style.cssText = 'width:min(420px,100%);max-height:none;overflow:hidden;padding:clamp(8px,1.5vw,18px);border:1px solid ' + rarityColors[rarity] + ';border-radius:12px;background:linear-gradient(160deg,#1e293b,#0b1220);color:#f8fafc;box-shadow:0 20px 70px #000b;';
        const detailHeader = document.createElement('div');
        detailHeader.style.cssText = 'display:flex;align-items:center;gap:12px;margin-bottom:14px;';
        const largeIcon = iconFrame.cloneNode(true) as HTMLElement;
        largeIcon.style.cssText += 'width:76px;height:76px;flex:0 0 76px;';
        const heading = document.createElement('div');
        const detailName = document.createElement('h3');
        detailName.textContent = def.name;
        detailName.style.cssText = 'margin:0 0 5px;font-size:1.05rem;color:#fff;';
        const detailRarity = document.createElement('strong');
        detailRarity.textContent = rarityLabels[rarity] ?? 'COMUM';
        detailRarity.style.cssText = 'font-size:.72rem;color:' + rarityColors[rarity] + ';letter-spacing:.06em;';
        heading.append(detailName, detailRarity);
        detailHeader.append(largeIcon, heading);
        const detailStats = document.createElement('div');
        detailStats.style.cssText = 'display:grid;gap:8px;margin:12px 0 16px;';
        const addDetail = (label: string, value: string) => {
          const line = document.createElement('div');
          line.style.cssText = 'display:flex;justify-content:space-between;gap:12px;padding:9px 10px;border:1px solid #334155;border-radius:7px;background:#0f172a;';
          const leftLabel = document.createElement('span');
          leftLabel.textContent = label;
          leftLabel.style.cssText = 'color:#94a3b8;font-size:.82rem;';
          const rightValue = document.createElement('strong');
          rightValue.textContent = value;
          rightValue.style.cssText = 'font-size:.82rem;text-align:right;';
          line.append(leftLabel, rightValue);
          detailStats.append(line);
        };
        addDetail('Tipo', SLOTS.find((slot) => slot.id === def.slot)?.label ?? def.slot);
        addDetail('Classe', def.allowedClasses?.map((id) => ({ warrior: 'Guerreiro', assassin: 'Assassino', mage: 'Mago', cleric: 'Clérigo', archer: 'Arqueiro' }[id])).join(', ') ?? 'Todas');
        addDetail('Nível mínimo', String(def.minLevel ?? 1));
        const statLabels: Record<typeof statKeys[number], string> = { strength: 'Força', vitality: 'Vitalidade', defense: 'Defesa' };
        const detailStatKeys = this.inventoryView === 'character' ? statKeys : Object.keys(def.bonuses) as Array<typeof statKeys[number]>;
        for (const key of detailStatKeys) {
          const amount = def.bonuses[key] ?? 0;
          const label = statLabels[key];
          if (this.inventoryView === 'character') {
            const difference = amount - (equippedBonuses[key] ?? 0);
            const comparison = document.createElement('div');
            comparison.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 10px;border:1px solid #334155;border-radius:7px;background:#0f172a;';
            const comparisonLabel = document.createElement('span');
            comparisonLabel.textContent = label;
            comparisonLabel.style.cssText = 'color:#94a3b8;font-size:.82rem;';
            const comparisonValue = document.createElement('strong');
            comparisonValue.textContent = '+' + amount + ' (' + (difference > 0 ? '+' : '') + difference + ')';
            comparisonValue.style.cssText = 'font-size:.82rem;text-align:right;color:' + (difference > 0 ? '#4ade80' : difference < 0 ? '#f87171' : '#cbd5e1') + ';';
            comparison.append(comparisonLabel, comparisonValue);
            detailStats.append(comparison);
          } else {
            addDetail(label, '+' + amount);
          }
        }
        if (def.defensePercent) addDetail('Defesa especial', '+' + def.defensePercent + '%');
        if (def.lifestealPercent) addDetail('Vampirismo', def.lifestealPercent + '%');
        addDetail('Obtenção', item.obtainedAtFloor === undefined ? 'Origem desconhecida' : 'Andar ' + item.obtainedAtFloor);
        addDetail('Venda', def.sellPrice.toLocaleString('pt-BR') + ' ouro');
        const actionRow = document.createElement('div');
        actionRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;';
        if (this.inventoryView === 'character') {
          const canEquip = this.selectedHero.hp > 0
            && (this.selectedHero.progression?.level ?? 1) >= (def.minLevel ?? 1)
            && (!def.allowedClasses || def.allowedClasses.includes(this.selectedHero.definition.id as 'warrior'|'assassin'|'mage'|'cleric'|'archer'));
          const equip = document.createElement('button');
          equip.type = 'button';
          equip.textContent = 'Equipar';
          equip.disabled = !canEquip;
          equip.style.cssText = STYLE.button + 'flex:1;background:#365314;border-color:#65a30d;opacity:' + (canEquip ? '1' : '.45') + ';';
          equip.addEventListener('click', () => {
            if (this.campaign.inventory.equip(this.selectedHero, item.instanceId, ITEM_DEFINITIONS)) {
              detailModal.remove();
              this.render();
              void this.persistEquipmentChange();
            } else {
              this.message = 'Não foi possível equipar esse item.';
              detailModal.remove();
              this.render();
            }
          });
          actionRow.append(equip);
        }
        const sell = document.createElement('button');
        sell.type = 'button';
        sell.textContent = 'Vender';
        sell.style.cssText = STYLE.button + 'flex:1;background:#7f1d1d;border-color:#b91c1c;';
        sell.addEventListener('click', async () => {
          sell.disabled = true;
          sell.textContent = 'Vendendo...';
          const value = this.onSellItem ? await this.onSellItem(item.instanceId) : 0;
          this.message = value > 0 ? def.name + ' vendido por ' + value.toLocaleString('pt-BR') + ' ouro.' : 'Não foi possível vender esse item. Verifique a conexão e tente novamente.';
          detailModal.remove();
          this.render();
        });
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = 'Fechar';
        close.style.cssText = STYLE.button + 'width:100%;';
        close.addEventListener('click', () => detailModal.remove());
        actionRow.append(sell);
        detailCard.append(detailHeader, detailStats, actionRow, close);
        detailModal.append(detailCard);
        detailModal.addEventListener('click', (event) => { if (event.target === detailModal) detailModal.remove(); });
        document.body.append(detailModal);
      });
      items.append(card);
    }
    if (this.inventoryView === 'catalog') {
      equipmentCard.append(equipmentTitle, inventoryTitle, filterGrid, saleToolbar, items);
    } else {
      equipmentCard.append(equipmentTitle, slots, inventoryTitle, filterGrid, saleToolbar, items);
    }
    if (filteredItems.length === 0) {
      const empty = document.createElement('p');
      empty.textContent = 'Nenhum item corresponde aos filtros selecionados.';
      empty.style.cssText = 'color:#94a3b8;font-size:.85rem;margin:4px 0;';
      equipmentCard.append(empty);
    }

    const inventoryButton = document.createElement('button');
    inventoryButton.type = 'button';
    inventoryButton.textContent = 'Inventário e equipamentos';
    inventoryButton.style.cssText = 'width:100%;padding:13px;border:1px solid #8b5cf6;border-radius:8px;background:#2b2341;color:#f5f3ff;font-weight:800;cursor:pointer;';
    const inventoryWindow = document.createElement('div');
    inventoryWindow.className = 'inventory-window';
    inventoryWindow.style.cssText = 'position:fixed;inset:0;z-index:1000;display:none;align-items:center;justify-content:center;overflow:hidden;padding:12px;background:rgba(2,6,23,.78);backdrop-filter:blur(5px);';
    const inventoryDialog = document.createElement('div');
    inventoryDialog.className = 'inventory-dialog';
    inventoryDialog.style.cssText = 'width:min(760px,100%);height:min(90dvh,900px);max-height:calc(100dvh - 24px);display:flex;flex-direction:column;min-height:0;flex:0 1 auto;overflow:hidden;margin:auto;background:#0f172a;border:1px solid #8b5cf6;padding:12px;box-shadow:0 20px 70px #000a;box-sizing:border-box;';
    const inventoryHeader = document.createElement('div');
    inventoryHeader.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;';
    const inventoryWindowTitle = document.createElement('strong');
    inventoryWindowTitle.textContent = this.inventoryView === 'catalog' ? 'Catálogo de itens' : `Inventário · ${this.selectedHero.definition.name} · Nv. ${this.selectedHero.progression?.level ?? 1}`;
    const closeInventory = document.createElement('button');
    closeInventory.type = 'button';
    closeInventory.textContent = 'Fechar ✕';
    closeInventory.style.cssText = STYLE.button;
    const closeWindow = () => { this.inventoryOpen = false; inventoryWindow.style.display = 'none'; document.body.style.overflow = ''; };
    closeInventory.addEventListener('click', closeWindow);
    inventoryWindow.addEventListener('click', (event) => { if (event.target === inventoryWindow) closeWindow(); });
    inventoryHeader.append(inventoryWindowTitle, closeInventory);
    inventoryDialog.append(inventoryHeader, equipmentCard);
    inventoryWindow.append(inventoryDialog);
    inventoryButton.addEventListener('click', () => { this.inventoryOpen = true; document.body.style.overflow = 'hidden'; inventoryWindow.style.display = 'flex'; });
    inventoryButton.hidden=true; right.append(inventoryButton);
    page.append(inventoryWindow);
    columns.append(left, right);
    page.append(columns);

    const footer = document.createElement('section'); footer.className='prep-footer';
    footer.style.cssText = 'margin-top:12px;padding:16px;border:1px solid #394150;border-radius:10px;background:#111827;';
    const summary = document.createElement('p');
    summary.textContent = `${this.selectedUids.size} herói(s) selecionado(s) · Andar inicial: 1 · Máximo por equipe: 3`;
    summary.style.cssText = 'margin:0 0 10px;color:#cbd5e1;';
    const warning = document.createElement('p');
    warning.textContent = this.message || 'A formação pode ser alterada antes de cada expedição.';
    warning.style.cssText = `margin:0 0 12px;color:${this.message ? '#fca5a5' : '#94a3b8'};font-size:.9rem;`;
    const start = document.createElement('button');
    start.type='button'; start.textContent='EXPEDIÇÃO ➜'; start.className='prep-expedition'; start.style.cssText='';
    start.disabled = this.selectedUids.size < 1 || this.selectedUids.size > 3;
    start.addEventListener('click', () => {
      const positions = Object.fromEntries([...this.positions.entries()]);
      const ok = this.campaign.configureParty([...this.selectedUids], positions);
      if (!ok) { this.message = 'Confira a equipe: selecione de 1 a 3 heróis vivos e deixe cada um em uma casa diferente.'; this.render(); return; }
      this.onStart();
    });
    footer.append(summary, warning);
    left.insertBefore(start, skipRange);
    this.root.replaceChildren(page);
    // Recriar a tela após equipar/vender mantém o inventário aberto até o jogador fechá-lo.
    if (this.inventoryOpen) inventoryWindow.style.display = 'flex';
    const refreshedInventoryScroll = this.root.querySelector<HTMLElement>('.inventory-items-scroll');
    if (refreshedInventoryScroll) refreshedInventoryScroll.scrollTop = inventoryScrollTop;
    window.scrollTo(0, pageScrollTop);
  }

  private findFreePosition(): Position | null {
    for (let row = 3; row < 6; row++) for (let col = 0; col < 6; col++) {
      const used = [...this.selectedUids].some((uid) => {
        if (uid === this.selectedHero.uid) return false;
        const pos = this.positions.get(uid);
        return pos?.col === col && pos?.row === row;
      });
      if (!used) return { col, row };
    }
    return null;
  }
}
