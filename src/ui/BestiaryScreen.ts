import { CAMPAIGN_FLOORS } from '../game/data/encounters';
import type { UnitDefinition } from '../game/types';
import { bestiaryNextKillThreshold, bestiaryXpLevelForKills } from '../game/core/progression';

export interface BestiaryRecord {
  monster_id: string;
  first_seen_floor: number;
  kill_count: number;
}

const REGIONS = [
  { name: 'Culto do Abismo', start: 1, end: 10 },
  { name: 'Reino da Noite', start: 11, end: 20 },
  { name: 'Mitologia e Submundo', start: 21, end: 30 },
  { name: 'País das Maravilhas', start: 31, end: 40 },
  { name: 'Folclore Brasileiro', start: 41, end: 50 },
  { name: 'Deserto das Mil Noites', start: 51, end: 60 },
  { name: 'Ciência Proibida', start: 61, end: 70 },
  { name: 'Reino de Oz', start: 71, end: 80 },
  { name: 'Folclore Japonês', start: 81, end: 90 },
] as const;

const SPRITES = import.meta.glob('../assets/sprites/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const SPRITE_ALIASES: Record<string, string> = {
  'the-seventh': 'o-setimo',
  'giant-caterpillar': 'giant-catterpillar',
  'cheshire-cat': 'chesire-cat',
  gorgon: 'medusa',
};

const RANK_LABELS: Record<string, string> = {
  normal: 'CRIATURA COMUM',
  'mini-boss': 'MINI-CHEFE',
  boss: 'CHEFE PRINCIPAL',
};

const DIRECTION_LABELS: Record<string, string> = {
  orthogonal: 'Ortogonal (frente, trás e laterais)',
  diagonal: 'Diagonal',
  facing: 'Direção para a qual está virado',
};

const SPECIAL_BEHAVIORS: Record<string, string> = {
  'cheshire-cat': 'Desaparece e reaparece em outra posição durante o combate, podendo surgir atrás de um herói.',
  cuca: 'Invoca criaturas auxiliares. Elas continuam retornando enquanto a própria Cuca permanecer viva.',
  'wizard-of-oz': 'Altera a formação do grupo periodicamente, trocando a posição dos heróis.',
  'yamata-no-orochi': 'Executa uma varredura frontal e pode atingir diretamente os pontos de vida dos heróis.',
};

function monstersForRegion(start: number, end: number): UnitDefinition[] {
  const unique = new Map<string, UnitDefinition>();
  for (const floor of CAMPAIGN_FLOORS) {
    if (floor.floor < start || floor.floor > end) continue;
    for (const monster of floor.monsters) {
      if (!unique.has(monster.id)) unique.set(monster.id, monster);
    }
  }
  return [...unique.values()];
}

function spriteFor(monster: UnitDefinition): string | undefined {
  const filename = SPRITE_ALIASES[monster.id] ?? monster.id;
  return SPRITES[`../assets/sprites/${filename}.png`];
}

export class BestiaryScreen {
  private selectedRegion = 0;
  private selectedMonsterId: string | null = null;
  private readonly records = new Map<string, BestiaryRecord>();
  private readonly root: HTMLElement;
  private readonly onBack: () => void;

  constructor(root: HTMLElement, records: readonly BestiaryRecord[], onBack: () => void) {
    this.root = root;
    this.onBack = onBack;
    for (const record of records) this.records.set(record.monster_id, record);
    this.render();
  }

  private render(): void {
    const page = document.createElement('main');
    page.className = 'bestiary-screen';
    const style = document.createElement('style');
    style.textContent = `
      .bestiary-screen{min-height:100dvh;box-sizing:border-box;padding:clamp(14px,3vw,32px);color:#eadbb9;background:radial-gradient(ellipse at top,#463725 0,#211b17 48%,#100f0e 100%);font-family:Georgia,serif}
      .bestiary-shell{width:min(1180px,100%);margin:0 auto;border:1px solid #8b7048;border-radius:9px;padding:clamp(14px,2.5vw,28px);background:linear-gradient(135deg,rgba(54,43,31,.97),rgba(28,24,21,.98));box-shadow:0 20px 70px #0009,inset 0 0 35px #0005}
      .bestiary-top{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;border-bottom:1px solid #80643e;padding-bottom:18px}
      .bestiary-kicker{margin:0 0 7px;color:#c39b5c;font:700 .68rem Arial,sans-serif;letter-spacing:.2em}
      .bestiary-title{margin:0;color:#f5d99b;font-size:clamp(1.45rem,4vw,2.5rem);letter-spacing:.05em;text-shadow:2px 3px #160f09}
      .bestiary-subtitle{margin:8px 0 0;color:#c2b08d;font: .88rem/1.5 Arial,sans-serif}
      .bestiary-back,.bestiary-region,.bestiary-creature{border:1px solid #80643e;background:linear-gradient(#4a3928,#2b241d);color:#eadbb9;cursor:pointer}
      .bestiary-back{padding:10px 15px;border-radius:5px;font:700 .75rem Arial,sans-serif;letter-spacing:.08em}
      .bestiary-regions{display:flex;gap:7px;overflow-x:auto;padding:16px 0 13px;scrollbar-color:#80643e #211b17}
      .bestiary-region{flex:0 0 auto;padding:9px 12px;border-radius:4px;font:700 .7rem Arial,sans-serif}
      .bestiary-region.active{border-color:#e4bd72;background:linear-gradient(#80603a,#4a3520);color:#fff0c6;box-shadow:0 0 0 1px #d0a45d55}
      .bestiary-content{display:grid;grid-template-columns:minmax(230px,.82fr) minmax(0,1.5fr);gap:18px;margin-top:8px}
      .bestiary-list,.bestiary-detail{min-width:0;border:1px solid #6e583a;border-radius:6px;background:rgba(13,12,11,.35)}
      .bestiary-list{padding:12px}
      .bestiary-section-title{margin:0 0 10px;color:#d9b875;font:700 .7rem Arial,sans-serif;letter-spacing:.14em}
      .bestiary-creatures{display:grid;gap:7px}
      .bestiary-creature{display:flex;align-items:center;gap:10px;text-align:left;width:100%;min-width:0;padding:8px;border-radius:4px}
      .bestiary-creature.active{border-color:#e0b86e;background:#59432a}
      .bestiary-creature:disabled{cursor:default;opacity:.7}
      .bestiary-thumb{width:42px;height:42px;flex:0 0 42px;display:grid;place-items:center;background:#171411;border:1px solid #665034;border-radius:3px;color:#d7bb82;font-size:1.4rem;overflow:hidden}
      .bestiary-thumb img{width:100%;height:100%;object-fit:contain;image-rendering:pixelated}
      .bestiary-thumb.locked img{filter:brightness(0) grayscale(1);opacity:.85}
      .bestiary-thumb.locked{color:#171411;background:#28231d}
      .bestiary-creature-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#eadbb9;font:700 .82rem Arial,sans-serif}
      .bestiary-creature-meta{display:block;margin-top:4px;color:#b29b75;font: .68rem Arial,sans-serif}
      .bestiary-detail{padding:clamp(14px,2.5vw,24px);min-height:350px}
      .bestiary-empty{height:100%;min-height:300px;display:grid;place-content:center;text-align:center;color:#bba783;font: .9rem/1.6 Arial,sans-serif}
      .bestiary-monster-heading{display:flex;align-items:center;gap:18px;padding-bottom:16px;border-bottom:1px solid #59452e}
      .bestiary-portrait{width:clamp(88px,15vw,150px);height:clamp(88px,15vw,150px);flex:0 0 auto;display:grid;place-items:center;background:radial-gradient(circle,#51402c,#1b1712 70%);border:1px solid #9a7847;border-radius:5px}
      .bestiary-portrait img{width:90%;height:90%;object-fit:contain;image-rendering:pixelated}
      .bestiary-monster-name{margin:0;color:#f3d69a;font-size:clamp(1.2rem,3vw,1.8rem)}
      .bestiary-rank{margin:8px 0 0;color:#c69d5d;font:700 .68rem Arial,sans-serif;letter-spacing:.12em}
      .bestiary-stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:17px 0}
      .bestiary-stat{padding:11px;border:1px solid #58452e;background:#211c17;border-radius:4px}
      .bestiary-stat span{display:block;color:#b39b75;font: .66rem Arial,sans-serif;letter-spacing:.08em}
      .bestiary-stat strong{display:block;margin-top:5px;color:#f0d49b;font:700 1.05rem Arial,sans-serif}
      .bestiary-lore{color:#c8b797;font: .86rem/1.6 Arial,sans-serif}
      .bestiary-lore h3{margin:17px 0 7px;color:#d8b875;font-size:.76rem;letter-spacing:.1em}
      .bestiary-lore p{margin:5px 0}
      .bestiary-footer{margin-top:16px;padding-top:12px;border-top:1px solid #59452e;color:#a99370;font: .7rem Arial,sans-serif}
      @media(max-width:700px){.bestiary-content{grid-template-columns:1fr}.bestiary-creatures{grid-template-columns:repeat(2,minmax(0,1fr))}.bestiary-creature{align-items:center}.bestiary-detail{min-height:300px}}
      @media(max-width:430px){.bestiary-creatures{grid-template-columns:1fr}.bestiary-monster-heading{align-items:flex-start}.bestiary-stats{grid-template-columns:1fr 1fr}}
    `;

    const shell = document.createElement('section');
    shell.className = 'bestiary-shell';
    const header = document.createElement('header');
    header.className = 'bestiary-top';
    const intro = document.createElement('div');
    const kicker = document.createElement('p');
    kicker.className = 'bestiary-kicker';
    kicker.textContent = 'KILL CULT MMO · TOMO I';
    const title = document.createElement('h1');
    title.className = 'bestiary-title';
    title.textContent = 'BESTIÁRIO';
    const subtitle = document.createElement('p');
    subtitle.className = 'bestiary-subtitle';
    subtitle.textContent = 'Registro das criaturas que habitam as profundezas.';
    intro.append(kicker, title, subtitle);
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'bestiary-back';
    back.textContent = '← VOLTAR À BASE';
    back.addEventListener('click', this.onBack);
    header.append(intro, back);

    const discoveredCount = this.records.size;
    const allCount = CAMPAIGN_FLOORS.reduce((ids, floor) => {
      floor.monsters.forEach((monster) => ids.add(monster.id));
      return ids;
    }, new Set<string>()).size;
    const summary = document.createElement('p');
    summary.className = 'bestiary-subtitle';
    summary.textContent = `CRIATURAS DESCOBERTAS: ${discoveredCount} / ${allCount}`;

    const regionNav = document.createElement('nav');
    regionNav.className = 'bestiary-regions';
    REGIONS.forEach((region, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'bestiary-region' + (index === this.selectedRegion ? ' active' : '');
      button.textContent = `${index + 1}. ${region.name}`;
      button.addEventListener('click', () => {
        this.selectedRegion = index;
        this.selectedMonsterId = null;
        this.render();
      });
      regionNav.append(button);
    });

    const content = document.createElement('div');
    content.className = 'bestiary-content';
    const listPanel = document.createElement('aside');
    listPanel.className = 'bestiary-list';
    const listTitle = document.createElement('h2');
    listTitle.className = 'bestiary-section-title';
    listTitle.textContent = 'CATÁLOGO DA REGIÃO';
    const creatureList = document.createElement('div');
    creatureList.className = 'bestiary-creatures';
    const region = REGIONS[this.selectedRegion];
    const monsters = monstersForRegion(region.start, region.end);
    if (this.selectedMonsterId && !monsters.some((monster) => monster.id === this.selectedMonsterId && this.records.has(monster.id))) {
      this.selectedMonsterId = null;
    }
    monsters.forEach((monster) => {
      const record = this.records.get(monster.id);
      const unlocked = Boolean(record);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'bestiary-creature' + (this.selectedMonsterId === monster.id ? ' active' : '');
      button.disabled = !unlocked;
      const thumb = document.createElement('span');
      thumb.className = 'bestiary-thumb' + (unlocked ? '' : ' locked');
      const sprite = spriteFor(monster);
      if (sprite) {
        const image = document.createElement('img');
        image.src = sprite;
        image.alt = unlocked ? monster.name : 'Criatura ainda não descoberta';
        thumb.append(image);
      } else {
        thumb.textContent = unlocked ? monster.symbol : '✦';
      }
      const labels = document.createElement('span');
      labels.style.minWidth = '0';
      const name = document.createElement('span');
      name.className = 'bestiary-creature-name';
      name.textContent = unlocked ? monster.name : '???';
      const meta = document.createElement('span');
      meta.className = 'bestiary-creature-meta';
      meta.textContent = unlocked ? `${record?.kill_count ?? 0} abates` : 'Registro bloqueado';
      labels.append(name, meta);
      button.append(thumb, labels);
      if (unlocked) button.addEventListener('click', () => {
        this.selectedMonsterId = monster.id;
        this.render();
      });
      creatureList.append(button);
    });
    listPanel.append(listTitle, creatureList);

    const detail = document.createElement('section');
    detail.className = 'bestiary-detail';
    const selected = monsters.find((monster) => monster.id === this.selectedMonsterId);
    if (!selected || !this.records.has(selected.id)) {
      const empty = document.createElement('div');
      empty.className = 'bestiary-empty';
      empty.textContent = 'Selecione uma criatura descoberta para consultar seus registros.\nAs silhuetas ainda bloqueadas aguardam seu primeiro encontro.';
      detail.append(empty);
    } else {
      const record = this.records.get(selected.id)!;
      const heading = document.createElement('div');
      heading.className = 'bestiary-monster-heading';
      const portrait = document.createElement('div');
      portrait.className = 'bestiary-portrait';
      const sprite = spriteFor(selected);
      if (sprite) {
        const image = document.createElement('img');
        image.src = sprite;
        image.alt = selected.name;
        portrait.append(image);
      } else portrait.textContent = selected.symbol;
      const nameBlock = document.createElement('div');
      const name = document.createElement('h2');
      name.className = 'bestiary-monster-name';
      name.textContent = selected.name;
      const rank = document.createElement('p');
      rank.className = 'bestiary-rank';
      rank.textContent = RANK_LABELS[selected.rank ?? 'normal'];
      nameBlock.append(name, rank);
      heading.append(portrait, nameBlock);
      detail.append(heading);

      if (record.kill_count > 0) {
      const stats = document.createElement('div');
      stats.className = 'bestiary-stats';
      const stat = (label: string, value: string | number): HTMLElement => {
        const box = document.createElement('div');
        box.className = 'bestiary-stat';
        const caption = document.createElement('span');
        caption.textContent = label;
        const strong = document.createElement('strong');
        strong.textContent = String(value);
        box.append(caption, strong);
        return box;
      };
      stats.append(
        stat('PONTOS DE VIDA', selected.maxHp.toLocaleString('pt-BR')),
        stat('DANO BASE', selected.damage.toLocaleString('pt-BR')),
        stat('MOVIMENTO', `${selected.movement} casa(s)`),
        stat('ALCANCE', `${selected.attack.range} casa(s)`),
      );

      const lore = document.createElement('div');
      lore.className = 'bestiary-lore';
      const behaviorTitle = document.createElement('h3');
      behaviorTitle.textContent = 'PADRÃO DE COMBATE';
      const behavior = document.createElement('p');
      behavior.textContent = `Ataque ${DIRECTION_LABELS[selected.attack.directions] ?? selected.attack.directions.toLowerCase()}.`;
      const discovered = document.createElement('p');
      discovered.textContent = `Primeiro encontro registrado no andar ${record.first_seen_floor}.`;
      lore.append(behaviorTitle, behavior, discovered);
      const specialBehavior = SPECIAL_BEHAVIORS[selected.id];
      if (specialBehavior) {
        const specialBehaviorTitle = document.createElement('h3');
        specialBehaviorTitle.textContent = 'COMPORTAMENTO ESPECIAL';
        const specialBehaviorText = document.createElement('p');
        specialBehaviorText.textContent = specialBehavior;
        lore.append(specialBehaviorTitle, specialBehaviorText);
      }
      if (selected.telegraph?.attacks.length) {
        const specialTitle = document.createElement('h3');
        specialTitle.textContent = 'HABILIDADES CONHECIDAS';
        lore.append(specialTitle);
        selected.telegraph.attacks.forEach((attack) => {
          const line = document.createElement('p');
          line.textContent = `${attack.name}: causa ${attack.damage} de dano em uma área anunciada antes do golpe.`;
          lore.append(line);
        });
      }
      detail.append(stats, lore);
      } else {
        const firstEncounter = document.createElement('div');
        firstEncounter.className = 'bestiary-lore';
        const hint = document.createElement('p');
        hint.textContent = `Primeiro encontro registrado no andar ${record.first_seen_floor}. Derrote esta criatura para revelar seus atributos e seu padrão de combate.`;
        firstEncounter.append(hint);
        detail.append(firstEncounter);
      }
      const footer = document.createElement('div');
      footer.className = 'bestiary-footer';
      const xpLevel = bestiaryXpLevelForKills(record.kill_count);
      const xpBonus = xpLevel * 20;
      const nextThreshold = bestiaryNextKillThreshold(record.kill_count);
      const bonus = document.createElement('div');
      bonus.className = 'bestiary-footer';
      bonus.textContent = xpLevel >= 10
        ? `BÔNUS DE XP: +200% · NÍVEL 10/10 (LIMITE MÁXIMO)`
        : `BÔNUS DE XP: +${xpBonus}% · NÍVEL ${xpLevel}/10 · PRÓXIMO NÍVEL: ${nextThreshold!.toLocaleString('pt-BR')} ABATES`;
      footer.textContent = `ABATES REGISTRADOS: ${record.kill_count.toLocaleString('pt-BR')}`;
      detail.append(bonus, footer);
    }
    content.append(listPanel, detail);
    shell.append(header, summary, regionNav, content);
    page.append(style, shell);
    this.root.replaceChildren(page);
  }
}
