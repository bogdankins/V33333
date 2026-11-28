export type PhaseType = 'day' | 'night' | 'gameover';

export type WeatherKind = 'CLEAR' | 'OVERCAST' | 'SNOWFALL' | 'BLIZZARD';

export interface WeatherState {
  current: WeatherKind;
  next: WeatherKind;
  weatherBlend: number; // 0..1 smooth blend toward `next`
  windSpeed: number; // 0..1 normalized wind strength
  windDirX: number; // unit vector X (direction wind blows toward)
  windDirZ: number; // unit vector Z (direction wind blows toward)
  windAngle: number; // radians
  temperatureC: number; // ambient temperature in °C (-15°C drop during BLIZZARD)
}

export type ResourceKind = 'tree' | 'rock' | 'berry' | 'charred_stump';

export type StructureKind = 'wall' | 'tower' | 'tent' | 'trap' | 'shelter';

export type BiomeKind =
  | 'clearing'
  | 'pine_forest'
  | 'rocky_highland'
  | 'meadow_ruins'
  | 'hostile_camp';

export type EnemyKind = 'wolf' | 'alpha' | 'deer' | 'skeleton' | 'spirit';

export type WildlifeAiState = 'IDLE' | 'GRAZE' | 'ALERT' | 'FLEE' | 'STALK';

export type ToolMode =
  | 'axe'
  | 'bow'
  | 'torch'
  | 'flare'
  | 'build_wall'
  | 'build_tower'
  | 'build_tent'
  | 'build_trap'
  | 'build_shelter';

export type AttackType = 'combo' | 'heavy' | 'charging' | 'bow';
export type ImpactMaterial = 'wood' | 'stone' | 'living';

export type CameraPreset = 'firstperson' | 'tactical' | 'close';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type AnimeVrmSkinId = 'girl1' | 'girl2' | 'girl3' | 'girl4';

export type PlayerSkinId =
  | AnimeVrmSkinId
  | 'valkyrie'
  | 'snowmaiden'
  | 'aurora'
  | 'witch'
  | 'pathfinder'
  | 'hunter'
  | 'polar'
  | 'forester'
  | 'wanderer';

export interface PlayerSkinDefinition {
  id: PlayerSkinId;
  name: string;
  subtitle: string;
  gender: 'female' | 'male';
  jacket: string;
  scarf: string;
  trim: string;
  pants: string;
  pack: string;
  accent: string;
  hairColor?: string;
  hairStyle?: 'ponytail' | 'braid';
  vrmUrl?: string;
}

export const ANIME_VRM_SKINS: readonly (PlayerSkinDefinition & { id: AnimeVrmSkinId; vrmUrl: string })[] = [
  {
    id: 'girl1',
    name: 'Акарі',
    subtitle: 'Багряна іскра',
    gender: 'female',
    jacket: '#9c2c44',
    scarf: '#f4e6d8',
    trim: '#f8f1ea',
    pants: '#2b2230',
    pack: '#63342c',
    accent: '#fb7185',
    hairColor: '#e8c28c',
    hairStyle: 'ponytail',
    vrmUrl: '/models/girl1.vrm',
  },
  {
    id: 'girl2',
    name: 'Юкі',
    subtitle: 'Снігова лілія',
    gender: 'female',
    jacket: '#3d7fb0',
    scarf: '#eef6fc',
    trim: '#f7fbff',
    pants: '#24354d',
    pack: '#3a5778',
    accent: '#38bdf8',
    hairColor: '#dce8f5',
    hairStyle: 'braid',
    vrmUrl: '/models/girl2.vrm',
  },
  {
    id: 'girl3',
    name: 'Хіна',
    subtitle: 'Зоряна фіалка',
    gender: 'female',
    jacket: '#684c94',
    scarf: '#eab8cc',
    trim: '#f3ecfa',
    pants: '#262138',
    pack: '#4b3b6b',
    accent: '#c084fc',
    hairColor: '#52344f',
    hairStyle: 'ponytail',
    vrmUrl: '/models/girl3.vrm',
  },
  {
    id: 'girl4',
    name: 'Сора',
    subtitle: 'Лісовий вітер',
    gender: 'female',
    jacket: '#276656',
    scarf: '#d2a264',
    trim: '#e4e8de',
    pants: '#1d2b28',
    pack: '#4c3a28',
    accent: '#34d399',
    hairColor: '#3a2d28',
    hairStyle: 'braid',
    vrmUrl: '/models/girl4.vrm',
  },
] as const;

export const PLAYER_SKINS: readonly PlayerSkinDefinition[] = [
  ...ANIME_VRM_SKINS,
  {
    id: 'valkyrie',
    name: 'Валькірія',
    subtitle: 'Бордо та хутро',
    gender: 'female',
    jacket: '#862b3d',
    scarf: '#dfd3c3',
    trim: '#efe9df',
    pants: '#2c2530',
    pack: '#59372c',
    accent: '#e06378',
    hairColor: '#e4c78d',
    hairStyle: 'braid',
  },
  {
    id: 'snowmaiden',
    name: 'Снігурка',
    subtitle: 'Крижаний блакитний',
    gender: 'female',
    jacket: '#4f8db8',
    scarf: '#f2f7fc',
    trim: '#f7fbff',
    pants: '#2c3d55',
    pack: '#426082',
    accent: '#7dd3fc',
    hairColor: '#f0e2c8',
    hairStyle: 'braid',
  },
  {
    id: 'aurora',
    name: 'Аврора',
    subtitle: 'Перламутр і фіалка',
    gender: 'female',
    jacket: '#634f88',
    scarf: '#d7a8b8',
    trim: '#efeaf7',
    pants: '#282538',
    pack: '#4c3e68',
    accent: '#c084fc',
    hairColor: '#483440',
    hairStyle: 'ponytail',
  },
  {
    id: 'witch',
    name: 'Лісова відьма',
    subtitle: 'Смарагд і мох',
    gender: 'female',
    jacket: '#285a4c',
    scarf: '#b68952',
    trim: '#d6d9ce',
    pants: '#202b28',
    pack: '#4b3828',
    accent: '#34d399',
    hairColor: '#7a3526',
    hairStyle: 'ponytail',
  },
  {
    id: 'pathfinder',
    name: 'Слідопит',
    subtitle: 'Темно-зелений',
    gender: 'male',
    jacket: '#2f5741',
    scarf: '#c8a97e',
    trim: '#d6cfc2',
    pants: '#282d2a',
    pack: '#593d29',
    accent: '#4a9b6c',
  },
  {
    id: 'hunter',
    name: 'Мисливець',
    subtitle: 'Бордовий',
    gender: 'male',
    jacket: '#742833',
    scarf: '#33292c',
    trim: '#d4cabf',
    pants: '#262328',
    pack: '#4b3123',
    accent: '#c84b5d',
  },
  {
    id: 'polar',
    name: 'Полярник',
    subtitle: 'Біло-синій',
    gender: 'male',
    jacket: '#dbe6f2',
    scarf: '#336699',
    trim: '#eef4fa',
    pants: '#25374c',
    pack: '#354f6e',
    accent: '#60a5fa',
  },
  {
    id: 'forester',
    name: 'Лісник',
    subtitle: 'Охра / коричневий',
    gender: 'male',
    jacket: '#9c6631',
    scarf: '#2c4435',
    trim: '#d9cbb4',
    pants: '#332a23',
    pack: '#523622',
    accent: '#d99345',
  },
  {
    id: 'wanderer',
    name: 'Мандрівник',
    subtitle: 'Графітовий',
    gender: 'male',
    jacket: '#3d444e',
    scarf: '#c98838',
    trim: '#cbd5e1',
    pants: '#21252b',
    pack: '#3a332d',
    accent: '#94a3b8',
  },
] as const;

export function isValidPlayerSkinId(value: unknown): value is PlayerSkinId {
  return (
    value === 'girl1' ||
    value === 'girl2' ||
    value === 'girl3' ||
    value === 'girl4' ||
    value === 'valkyrie' ||
    value === 'snowmaiden' ||
    value === 'aurora' ||
    value === 'witch' ||
    value === 'pathfinder' ||
    value === 'hunter' ||
    value === 'polar' ||
    value === 'forester' ||
    value === 'wanderer'
  );
}

export function resolvePlayerSkin(
  skinId?: PlayerSkinId | string | null,
  fallbackSlot = 0
): PlayerSkinDefinition {
  if (isValidPlayerSkinId(skinId)) {
    for (let i = 0; i < PLAYER_SKINS.length; i++) {
      if (PLAYER_SKINS[i].id === skinId) return PLAYER_SKINS[i];
    }
  }
  const idx = ((fallbackSlot % ANIME_VRM_SKINS.length) + ANIME_VRM_SKINS.length) % ANIME_VRM_SKINS.length;
  return ANIME_VRM_SKINS[idx];
}

export type ItemCategory =
  | 'tool'
  | 'weapon'
  | 'structure'
  | 'consumable'
  | 'resource'
  | 'ammo';

export type ItemId =
  | 'wood'
  | 'stone'
  | 'flint'
  | 'berry'
  | 'cooked_berry'
  | 'meat'
  | 'cooked_meat'
  | 'leather'
  | 'coal'
  | 'ration'
  | 'wolf_pelt'
  | 'fang'
  | 'iron_scrap'
  | 'ancient_rune'
  | 'ember_heart'
  | 'arrow'
  | 'flare'
  | 'stone_axe'
  | 'improved_axe'
  | 'warm_cloak'
  | 'runic_axe'
  | 'hunting_bow'
  | 'torch'
  | 'healing_salve'
  | 'wall_kit'
  | 'tower_kit'
  | 'tent_kit'
  | 'trap_kit'
  | 'shelter_kit';

export type CraftCategory = 'all' | 'tools' | 'weapons' | 'structures' | 'consumables';

export interface ItemDefinition {
  id: ItemId;
  name: string;
  shortName: string;
  desc: string;
  category: ItemCategory;
  categoryLabel: string;
  maxStack: number;
  color: string;
  stats: string[];
  damage?: number;
  healHp?: number;
  healHunger?: number;
  warmthDurationSec?: number;
  lightRadius?: number;
  structureKind?: StructureKind;
  toolMode?: ToolMode;
}

export interface InventorySlot {
  itemId: ItemId;
  count: number;
}

export interface CraftRecipe {
  id: string;
  category: Exclude<CraftCategory, 'all'>;
  outputItemId: ItemId;
  outputCount: number;
  ingredients: { itemId: ItemId; count: number }[];
}

export const HOTBAR_SIZE = 10;
export const INVENTORY_SIZE = 28; // 0..9 hotbar (keys 1-9, 0), 10..27 backpack grid (6x3)

export function getHotbarKeyLabel(slotIndex: number): string {
  return slotIndex === 9 ? '0' : String(slotIndex + 1);
}

export const ITEMS: Record<ItemId, ItemDefinition> = {
  stone_axe: {
    id: 'stone_axe',
    name: "Кам'яна сокира",
    shortName: 'Сокира',
    desc: 'Надійна північна сокира для рубки дерев, дроблення каменю та ближнього бою.',
    category: 'tool',
    categoryLabel: 'Інструмент',
    maxStack: 1,
    color: '#cbd5e1',
    stats: ['Шкода в бою: 30', 'Збір ресурсів: 22/удар', 'Дальність: 3.3 м'],
    damage: 30,
    toolMode: 'axe',
  },
  improved_axe: {
    id: 'improved_axe',
    name: 'Посилена сокира',
    shortName: 'Посилена сокира',
    desc: 'Збалансована сокира з залізним обухом, що швидше рубає дерева й видобуває камінь.',
    category: 'tool',
    categoryLabel: 'Інструмент',
    maxStack: 1,
    color: '#9cc4d4',
    stats: ['Швидкість рубання: +50%', 'Шкода в бою: 34'],
    damage: 34,
    toolMode: 'axe',
  },
  warm_cloak: {
    id: 'warm_cloak',
    name: 'Тепла накидка',
    shortName: 'Накидка',
    desc: 'Вовняно-шкіряна накидка сповільнює втрату тепла в нічному лісі.',
    category: 'tool',
    categoryLabel: 'Одяг',
    maxStack: 1,
    color: '#b89270',
    stats: ['Замерзання вночі: −55%'],
  },
  hunting_bow: {
    id: 'hunting_bow',
    name: 'Мисливський лук',
    shortName: 'Лук',
    desc: 'Гнучкий тисовий лук для точних пострілів здалеку. Потребує стріл у наплічнику.',
    category: 'weapon',
    categoryLabel: 'Зброя',
    maxStack: 1,
    color: '#fbbf24',
    stats: ['Шкода стріли: 28', 'Швидкість польоту: 24 м/с', 'Боєприпаси: Стріли'],
    damage: 28,
    toolMode: 'bow',
  },
  torch: {
    id: 'torch',
    name: 'Смолоскип',
    shortName: 'Смолоскип',
    desc: 'Просочений смолою факел. Розганяє нічну темряву та обпікає хижаків у бою.',
    category: 'tool',
    categoryLabel: 'Освітлення',
    maxStack: 1,
    color: '#ff8c38',
    stats: ['Радіус світла: 16 м', 'Вогняна шкода: 22', 'Захист від нічної темряви'],
    damage: 22,
    lightRadius: 16,
    toolMode: 'torch',
  },
  arrow: {
    id: 'arrow',
    name: 'Мисливські стріли',
    shortName: 'Стріли',
    desc: 'Загострені стріли з кременевим наконечником для мисливського лука.',
    category: 'ammo',
    categoryLabel: 'Боєприпаси',
    maxStack: 64,
    color: '#fcd34d',
    stats: ['Додаткова пробивна дія', 'Макс. стос: 64'],
  },
  healing_salve: {
    id: 'healing_salve',
    name: 'Цілюща мазь',
    shortName: 'Мазь',
    desc: 'Трав’яний бальзам північних знахарів. Швидко затягує рани та відновлює сили.',
    category: 'consumable',
    categoryLabel: 'Зілля',
    maxStack: 16,
    color: '#34d399',
    stats: ['Здоров’я: +55 HP', 'Ситість: +25%', 'Миттєве застосування'],
    healHp: 55,
    healHunger: 25,
  },
  berry: {
    id: 'berry',
    name: 'Лісові ягоди',
    shortName: 'Ягоди',
    desc: 'Стигла лісова журавлина й брусниця. Можна їсти сирими або запекти біля Ватри [R].',
    category: 'consumable',
    categoryLabel: 'Їжа',
    maxStack: 64,
    color: '#fb7185',
    stats: ['Здоров’я: +18 HP', 'Ситість: +28%', 'Запікання біля Ватри: [R]'],
    healHp: 18,
    healHunger: 28,
  },
  cooked_berry: {
    id: 'cooked_berry',
    name: 'Печені ягоди',
    shortName: 'Печ. ягоди',
    desc: 'Гарячі печені ягоди з ароматом диму. Втамовують голод і зігрівають у мороз.',
    category: 'consumable',
    categoryLabel: 'Гаряча їжа',
    maxStack: 32,
    color: '#f97316',
    stats: ['Здоров’я: +38 HP', 'Ситість: +56%', 'Тепло від їжі: 45 с'],
    healHp: 38,
    healHunger: 56,
    warmthDurationSec: 45,
  },
  ration: {
    id: 'ration',
    name: 'Сухпайок',
    shortName: 'Сухпайок',
    desc: 'Поживний дорожній пайок для відновлення сил далеко від табору.',
    category: 'consumable',
    categoryLabel: 'Їжа',
    maxStack: 16,
    color: '#d9b879',
    stats: ['Здоров’я: +18 HP', 'Ситість: +65%'],
    healHp: 18,
    healHunger: 65,
  },
  wall_kit: {
    id: 'wall_kit',
    name: "Дерев'яний частокіл",
    shortName: 'Частокіл',
    desc: 'Готові загострені колоди для зведення міцного оборонного частоколу.',
    category: 'structure',
    categoryLabel: 'Споруда',
    maxStack: 10,
    color: '#c98a55',
    stats: ['Міцність споруди: 140 HP', 'Блокує вовків і альф'],
    structureKind: 'wall',
    toolMode: 'build_wall',
  },
  tower_kit: {
    id: 'tower_kit',
    name: 'Вежа-смолоскип',
    shortName: 'Вежа',
    desc: 'Автоматична сторожова вежа, що вражає ворогів вогняними зарядами.',
    category: 'structure',
    categoryLabel: 'Споруда',
    maxStack: 10,
    color: '#f59e0b',
    stats: ['Міцність споруди: 110 HP', 'Шкода вогню: 24', 'Радіус: 14.5 м'],
    structureKind: 'tower',
    toolMode: 'build_tower',
  },
  tent_kit: {
    id: 'tent_kit',
    name: 'Тепле укриття',
    shortName: 'Намет',
    desc: 'Декоративний намет біля Ватри, що поступово лікує всіх союзників поруч.',
    category: 'structure',
    categoryLabel: 'Споруда',
    maxStack: 10,
    color: '#6ee7b7',
    stats: ['Міцність споруди: 120 HP', 'Лікування: +5.5 HP/с', 'Радіус: 6.5 м'],
    structureKind: 'tent',
    toolMode: 'build_tent',
  },
  wood: {
    id: 'wood',
    name: 'Деревина',
    shortName: 'Дерево',
    desc: 'Міцні соснові колоди. Основне паливо для ватри та матеріал для крафту.',
    category: 'resource',
    categoryLabel: 'Матеріал',
    maxStack: 64,
    color: '#d99b56',
    stats: ['Паливо для ватри (F)', 'Базовий ресурс крафту'],
  },
  stone: {
    id: 'stone',
    name: 'Камінь',
    shortName: 'Камінь',
    desc: 'Колотий північний граніт для лез інструментів, наконечників і фундаментів.',
    category: 'resource',
    categoryLabel: 'Матеріал',
    maxStack: 64,
    color: '#94a3b8',
    stats: ['Ресурс для інструментів і веж'],
  },
  leather: {
    id: 'leather',
    name: 'Шкіра',
    shortName: 'Шкіра',
    desc: 'Міцна шкіра зі старих припасів і лісових сховків.',
    category: 'resource',
    categoryLabel: 'Матеріал',
    maxStack: 64,
    color: '#aa7b55',
    stats: ['Матеріал для спорядження'],
  },
  coal: {
    id: 'coal',
    name: 'Вугілля',
    shortName: 'Вугілля',
    desc: 'Сухе кам’яне вугілля для покращення Ватри та плавлення заліза.',
    category: 'resource',
    categoryLabel: 'Матеріал',
    maxStack: 64,
    color: '#51545a',
    stats: ['Ресурс для покращення Ватри'],
  },
  wolf_pelt: {
    id: 'wolf_pelt',
    name: 'Вовча шкура',
    shortName: 'Шкура',
    desc: 'Густе хутро північного вовка. Цінується для спорядження й знахарських сумішей.',
    category: 'resource',
    categoryLabel: 'Здобич',
    maxStack: 64,
    color: '#a89f91',
    stats: ['Трофей з хижаків', 'Використовується у крафті'],
  },
  fang: {
    id: 'fang',
    name: 'Ікло хижака',
    shortName: 'Ікло',
    desc: 'Гостре вовче ікло. Ідеально підходить для зазубрених мисливських стріл.',
    category: 'resource',
    categoryLabel: 'Здобич',
    maxStack: 64,
    color: '#e2e8f0',
    stats: ['Трофей з хижаків', 'Крафт бойових стріл'],
  },
  iron_scrap: {
    id: 'iron_scrap',
    name: 'Уламок заліза',
    shortName: 'Залізо',
    desc: 'Рідкісна залізна руда й уламки з давніх руїн та ворожих таборів.',
    category: 'resource',
    categoryLabel: 'Лут руїн',
    maxStack: 64,
    color: '#7dd3fc',
    stats: ['Знахідка в скелях і таборах'],
  },
  ancient_rune: {
    id: 'ancient_rune',
    name: 'Давня руна',
    shortName: 'Руна',
    desc: 'Таємничий різьблений камінь з покинутих руїн. Містить іскру предків.',
    category: 'resource',
    categoryLabel: 'Артефакт',
    maxStack: 32,
    color: '#38bdf8',
    stats: ['Рідкісний артефакт руїн та Альф', 'Посилює крафт мазей та зброї'],
  },
  runic_axe: {
    id: 'runic_axe',
    name: 'Рунічна сокира',
    shortName: 'Рун. сокира',
    desc: 'Викувана із загартованої криці сокира. Легко розсікає вікові смереки та скелі.',
    category: 'weapon',
    categoryLabel: 'Рідкісна зброя',
    maxStack: 1,
    color: '#38bdf8',
    stats: ['Шкода в бою: 48', 'Збір ресурсів: 34/удар'],
    damage: 48,
    toolMode: 'axe',
  },
  flint: {
    id: 'flint',
    name: 'Кремінь',
    shortName: 'Кремінь',
    desc: 'Гострий гірський кремінь зі скель. Використовується для фальшфеєрів, пасток і стріл.',
    category: 'resource',
    categoryLabel: 'Мінерал',
    maxStack: 48,
    color: '#94a3b8',
    stats: ['Випадає зі скель', 'Потрібен для фальшфеєрів та пасток'],
  },
  meat: {
    id: 'meat',
    name: "Сире м'ясо дичини",
    shortName: "Сире м'ясо",
    desc: 'Свіже м’ясо карпатської дичини. Краще підсмажити біля Ватри [R] для високої ситості й тепла.',
    category: 'consumable',
    categoryLabel: 'Сира їжа',
    maxStack: 16,
    color: '#c2594a',
    stats: ['+18 Здоров’я', '+26% Ситість', 'Смаження біля Ватри: [R]'],
    healHp: 18,
    healHunger: 26,
  },
  cooked_meat: {
    id: 'cooked_meat',
    name: "Смажене м'ясо",
    shortName: "Смаж. м'ясо",
    desc: 'Соковита печеня з вогнища. Швидко відновлює сили й надовго захищає від карпатського морозу.',
    category: 'consumable',
    categoryLabel: 'Гаряча їжа',
    maxStack: 16,
    color: '#b45309',
    stats: ['+58 Здоров’я', '+82% Ситість', 'Тепло від їжі: 90 с'],
    healHp: 58,
    healHunger: 82,
    warmthDurationSec: 90,
  },
  flare: {
    id: 'flare',
    name: 'Сигнальний фальшфеєр',
    shortName: 'Фальшфеєр',
    desc: 'Яскравий червоний сигнальний вогонь. Пробиває снігову заметіль і відлякує вовків.',
    category: 'tool',
    categoryLabel: 'Сигнал',
    maxStack: 8,
    color: '#ef4444',
    stats: ['Видимість у заметіль: до 35 м', 'Відлякує вовків · ЛКМ кинути'],
    lightRadius: 18,
    toolMode: 'flare',
  },
  trap_kit: {
    id: 'trap_kit',
    name: 'Мисливська пастка',
    shortName: 'Пастка',
    desc: 'Проста лісова пастка. Періодично ловить дичину — приносить м’ясо та шкіру (E).',
    category: 'structure',
    categoryLabel: 'Споруда',
    maxStack: 6,
    color: '#a3825c',
    stats: ['Ловить м’ясо та шкіру в лісі', 'Перевірка здобичі: [E]'],
    structureKind: 'trap',
    toolMode: 'build_trap',
  },
  shelter_kit: {
    id: 'shelter_kit',
    name: 'Курінь',
    shortName: 'Курінь',
    desc: 'Хвойне карпатське укриття з жердин і смерекового гілля. Блокує сніг і до 95% шквального вітру.',
    category: 'structure',
    categoryLabel: 'Споруда',
    maxStack: 6,
    color: '#4d7c5b',
    stats: ['Захист від вітру: 95%', 'Блокує снігопад і вітрохолод', 'Міцність: 130 HP'],
    structureKind: 'shelter',
    toolMode: 'build_shelter',
  },
  ember_heart: {
    id: 'ember_heart',
    name: 'Серце ватри',
    shortName: 'Серце ватри',
    desc: 'Палаюча серцевина стародавнього вогню. Підсилює максимальну міцність та паливо Ватри.',
    category: 'consumable',
    categoryLabel: 'Посилення Ватри',
    maxStack: 8,
    color: '#ff6b2b',
    stats: ['Вогнище: +45 Макс. HP і +50 палива', 'Гравець: +40 HP', 'Використати (E)'],
    healHp: 40,
    healHunger: 20,
  },
};

export const CRAFT_RECIPES: CraftRecipe[] = [
  {
    id: 'craft_stone_axe',
    category: 'tools',
    outputItemId: 'stone_axe',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 3 },
      { itemId: 'stone', count: 2 },
    ],
  },
  {
    id: 'craft_improved_axe',
    category: 'tools',
    outputItemId: 'improved_axe',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 4 },
      { itemId: 'stone', count: 4 },
      { itemId: 'flint', count: 2 },
    ],
  },
  {
    id: 'craft_warm_cloak',
    category: 'tools',
    outputItemId: 'warm_cloak',
    outputCount: 1,
    ingredients: [
      { itemId: 'leather', count: 4 },
      { itemId: 'wood', count: 2 },
    ],
  },
  {
    id: 'craft_torch',
    category: 'tools',
    outputItemId: 'torch',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 2 },
      { itemId: 'coal', count: 1 },
    ],
  },
  {
    id: 'craft_flare',
    category: 'tools',
    outputItemId: 'flare',
    outputCount: 2,
    ingredients: [
      { itemId: 'wood', count: 2 },
      { itemId: 'coal', count: 2 },
      { itemId: 'flint', count: 1 },
    ],
  },
  {
    id: 'craft_hunting_bow',
    category: 'weapons',
    outputItemId: 'hunting_bow',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 4 },
      { itemId: 'leather', count: 1 },
    ],
  },
  {
    id: 'craft_arrows',
    category: 'weapons',
    outputItemId: 'arrow',
    outputCount: 8,
    ingredients: [
      { itemId: 'wood', count: 2 },
      { itemId: 'flint', count: 1 },
    ],
  },
  {
    id: 'craft_fang_arrows',
    category: 'weapons',
    outputItemId: 'arrow',
    outputCount: 14,
    ingredients: [
      { itemId: 'wood', count: 1 },
      { itemId: 'fang', count: 1 },
    ],
  },
  {
    id: 'craft_trap_kit',
    category: 'structures',
    outputItemId: 'trap_kit',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 4 },
      { itemId: 'stone', count: 2 },
      { itemId: 'flint', count: 1 },
    ],
  },
  {
    id: 'craft_wall_kit',
    category: 'structures',
    outputItemId: 'wall_kit',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 4 },
      { itemId: 'stone', count: 1 },
    ],
  },
  {
    id: 'craft_tower_kit',
    category: 'structures',
    outputItemId: 'tower_kit',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 6 },
      { itemId: 'stone', count: 4 },
    ],
  },
  {
    id: 'craft_shelter_kit',
    category: 'structures',
    outputItemId: 'shelter_kit',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 6 },
      { itemId: 'stone', count: 2 },
    ],
  },
  {
    id: 'craft_tent_kit',
    category: 'structures',
    outputItemId: 'tent_kit',
    outputCount: 1,
    ingredients: [
      { itemId: 'wood', count: 5 },
      { itemId: 'leather', count: 2 },
    ],
  },
  {
    id: 'craft_healing_salve',
    category: 'consumables',
    outputItemId: 'healing_salve',
    outputCount: 1,
    ingredients: [
      { itemId: 'berry', count: 2 },
      { itemId: 'wood', count: 1 },
    ],
  },
  {
    id: 'craft_rune_salve',
    category: 'consumables',
    outputItemId: 'healing_salve',
    outputCount: 3,
    ingredients: [
      { itemId: 'berry', count: 2 },
      { itemId: 'leather', count: 1 },
    ],
  },
];

export function createEmptyInventory(): (InventorySlot | null)[] {
  return Array.from({ length: INVENTORY_SIZE }, () => null);
}

export function countItemInInventory(
  inv: (InventorySlot | null)[],
  itemId: ItemId
): number {
  let total = 0;
  for (const s of inv) {
    if (s && s.itemId === itemId) total += s.count;
  }
  return total;
}

export function addItemToInventory(
  inv: (InventorySlot | null)[],
  itemId: ItemId,
  amount: number
): number {
  let remaining = amount;
  const maxStack = ITEMS[itemId].maxStack;

  // Fill existing stacks first
  for (let i = 0; i < inv.length && remaining > 0; i++) {
    const slot = inv[i];
    if (slot && slot.itemId === itemId && slot.count < maxStack) {
      const add = Math.min(remaining, maxStack - slot.count);
      slot.count += add;
      remaining -= add;
    }
  }

  // Place into empty slots (prefer backpack 6..23 for pure materials/loot, or hotbar 0..5 for tools/weapons/kits/consumables)
  const preferBackpack = ITEMS[itemId].category === 'resource' || ITEMS[itemId].category === 'ammo';
  const order: number[] = [];
  if (preferBackpack) {
    for (let i = HOTBAR_SIZE; i < inv.length; i++) order.push(i);
    for (let i = 0; i < HOTBAR_SIZE; i++) order.push(i);
  } else {
    for (let i = 0; i < inv.length; i++) order.push(i);
  }

  for (const idx of order) {
    if (remaining <= 0) break;
    if (!inv[idx]) {
      const add = Math.min(remaining, maxStack);
      inv[idx] = { itemId, count: add };
      remaining -= add;
    }
  }

  return amount - remaining;
}

export function consumeItemFromInventory(
  inv: (InventorySlot | null)[],
  itemId: ItemId,
  amount: number
): boolean {
  if (countItemInInventory(inv, itemId) < amount) return false;
  let remaining = amount;
  for (let i = inv.length - 1; i >= 0 && remaining > 0; i--) {
    const slot = inv[i];
    if (slot && slot.itemId === itemId) {
      const take = Math.min(remaining, slot.count);
      slot.count -= take;
      remaining -= take;
      if (slot.count <= 0) {
        inv[i] = null;
      }
    }
  }
  return true;
}

export function deriveToolModeFromItem(itemId: ItemId | null): ToolMode {
  if (!itemId) return 'axe';
  return ITEMS[itemId]?.toolMode ?? 'axe';
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface PlayerState {
  id: string;
  name: string;
  slot: number; // 0..3 color slot
  skinId: PlayerSkinId;
  x: number;
  z: number;
  y: number;
  vyY: number;
  rotY: number;
  vx: number;
  vz: number;
  hp: number;
  maxHp: number;
  hunger: number;
  maxHunger: number;
  wood: number;
  stone: number;
  berries: number;
  inventory: (InventorySlot | null)[];
  activeSlot: number; // 0..9
  equippedItem: ItemId | null;
  downed: boolean;
  downTimer: number;
  reviveProgress: number;
  swingAt: number; // timestamp of last melee/bow action
  attackType: AttackType;
  comboIndex: number;
  tool: ToolMode;
  kills: number;
  windShield?: number;
  warmthLeft?: number;
  cookingItem?: 'meat' | 'berry' | null;
  cookingProgress?: number; // 0..1
  ackSeq?: number;
}

export interface ResourceNodeState {
  id: string;
  kind: ResourceKind;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  scale: number;
  respawnAt: number; // 0 when active, timestamp when depleted
}

export interface StructureState {
  id: string;
  kind: StructureKind;
  x: number;
  z: number;
  rotY: number;
  hp: number;
  maxHp: number;
  ownerId: string;
  lastFireAt: number;
  trapReadyAt?: number;
  trapHasCatch?: boolean;
}

export interface FlareState {
  id: string;
  ownerId: string;
  x: number;
  z: number;
  createdAt: number;
  expiresAt: number;
}

export interface EnemyState {
  id: string;
  kind: EnemyKind;
  x: number;
  z: number;
  vx?: number;
  vz?: number;
  rotY: number;
  hp: number;
  maxHp: number;
  targetType: 'player' | 'hearth' | 'wander';
  aiState?: WildlifeAiState;
  attackAt: number;
}

export interface ProjectileState {
  id: string;
  from: 'player' | 'tower' | 'enemy';
  ownerId: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  damage: number;
  ttl: number;
}

export interface PingState {
  id: string;
  playerId: string;
  playerName: string;
  slot: number;
  x: number;
  z: number;
  label: string;
  expiresAt: number;
}

export type WaypointKind = 'pin' | 'resource' | 'danger';

export interface WaypointState {
  id: string;
  playerId: string;
  playerName: string;
  slot: number;
  kind: WaypointKind;
  x: number;
  z: number;
  label: string;
}

export interface ChatMessage {
  id: string;
  sender: string;
  slot: number;
  skinId?: PlayerSkinId;
  text: string;
  ts: number;
}

export interface GameSnapshot {
  roomId: string;
  dayCount: number;
  phase: PhaseType;
  phaseTimeLeft: number; // seconds
  phaseDuration: number;
  weather: WeatherState;
  hearthHp: number;
  hearthMaxHp: number;
  hearthFuel: number; // 0..100
  hearthLevel: number;
  players: PlayerState[];
  resources: ResourceNodeState[];
  structures: StructureState[];
  flares: FlareState[];
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  pings: PingState[];
  waypoints: WaypointState[];
  exploredCells: string[];
  totalKills: number;
  startedAt: number;
  serverTime?: number;
}

export interface CompactPlayerState {
  id: string;
  name: string;
  slot: number;
  skinId: PlayerSkinId;
  x: number;
  z: number;
  y: number;
  vyY: number;
  rotY: number;
  vx: number;
  vz: number;
  hp: number;
  maxHp: number;
  hunger: number;
  maxHunger: number;
  wood: number;
  stone: number;
  berries: number;
  inventory?: (InventorySlot | null)[];
  activeSlot: number;
  equippedItem: ItemId | null;
  downed: boolean;
  downTimer: number;
  reviveProgress: number;
  swingAt: number;
  attackType: AttackType;
  comboIndex: number;
  tool: ToolMode;
  kills: number;
  windShield?: number;
  warmthLeft?: number;
  cookingItem?: 'meat' | 'berry' | null;
  cookingProgress?: number;
  ackSeq?: number;
}

export interface GameDeltaSnapshot {
  roomId: string;
  dayCount: number;
  phase: PhaseType;
  phaseTimeLeft: number;
  phaseDuration: number;
  weather: WeatherState;
  hearthHp: number;
  hearthMaxHp: number;
  hearthFuel: number;
  hearthLevel: number;
  players: CompactPlayerState[];
  resourcesUpsert?: ResourceNodeState[];
  resourcesRemoved?: string[];
  structures?: StructureState[];
  flares?: FlareState[];
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  pings?: PingState[];
  waypoints?: WaypointState[];
  exploredAdded?: string[];
  totalKills: number;
  startedAt: number;
  serverTime?: number;
}

export interface RoomSummary {
  roomId: string;
  playerCount: number;
  maxPlayers: number;
  dayCount: number;
  phase: PhaseType;
}

export interface GameEvent {
  type:
    | 'hit'
    | 'harvest'
    | 'build'
    | 'stoke'
    | 'shoot'
    | 'heal'
    | 'revive'
    | 'wave'
    | 'hurt'
    | 'craft'
    | 'notice'
    | 'whistle'
    | 'flare'
    | 'cook'
    | 'tree_fall';
  x: number;
  z: number;
  label?: string;
  attackerId?: string;
  attackType?: AttackType;
  comboIndex?: number;
  impactMaterial?: ImpactMaterial;
}

export const CHUNK_SIZE = 22;
export const WORLD_RADIUS = 52;
export const WORLD_CHUNK_RADIUS = 2;
export const MAP_CELL_SIZE = 10;
export const MAP_REVEAL_RADIUS = 16;
export const HEARTH_RADIUS = 2.1;
export const DAY_DURATION = 600;
export const NIGHT_DURATION = 420;
export const MAX_PLAYERS_PER_ROOM = 4;

export function getHearthSafeRadius(hearthFuel: number, hearthLevel = 1): number {
  const ratio = Math.max(0, Math.min(1, hearthFuel / 100));
  return 4.5 + Math.pow(ratio, 0.8) * 12.0 + Math.max(0, Math.min(2, hearthLevel - 1)) * 3;
}

export function isDuskPhase(phase: string, phaseTimeLeft: number, phaseDuration: number): boolean {
  return phase === 'day' && phaseTimeLeft < Math.min(45, phaseDuration * 0.15);
}

export const PLAYER_COLORS = [
  '#c9713b', // Weathered Amber / Copper
  '#457b65', // Nordic Pine
  '#4f6f91', // Fjord Slate Blue
  '#9e484d', // Muted Crimson
] as const;

export const STRUCTURE_COSTS: Record<
  StructureKind,
  { wood: number; stone: number; hp: number; label: string; desc: string }
> = {
  wall: {
    wood: 4,
    stone: 1,
    hp: 140,
    label: 'Частокіл',
    desc: 'Блокує вітер і захищає табір',
  },
  tower: {
    wood: 6,
    stone: 4,
    hp: 110,
    label: 'Вежа-смолоскип',
    desc: 'Освітлює периметр і стріляє по хижаках',
  },
  tent: {
    wood: 5,
    stone: 2,
    hp: 120,
    label: 'Намет-лікарня',
    desc: 'Зігріває і лікує гравців поруч із табором',
  },
  trap: {
    wood: 4,
    stone: 2,
    hp: 75,
    label: 'Мисливська пастка',
    desc: 'Періодично ловить дичину: приносить м’ясо та шкіру (E)',
  },
  shelter: {
    wood: 6,
    stone: 2,
    hp: 130,
    label: 'Курінь',
    desc: 'Хвойне укриття від снігу й вітру (95% захисту)',
  },
};

export const LEAN_TO_SHELTER_RADIUS = 2.45;
export const LEAN_TO_SHELTER_WIND_SHIELD = 0.95;
export const COOKING_DURATION_MS = 2600;
export const CAMPFIRE_COOK_RADIUS = 4.9;

/**
 * Shared pure check returning the Lean-To shelter (`kind === 'shelter'`) covering
 * position (px, pz), or null if the player is outside all placed shelters.
 */
export function findCoveringLeanToShelter(
  px: number,
  pz: number,
  structures: readonly StructureState[]
): StructureState | null {
  const rSq = LEAN_TO_SHELTER_RADIUS * LEAN_TO_SHELTER_RADIUS;
  for (let i = 0; i < structures.length; i++) {
    const st = structures[i];
    if (st.kind !== 'shelter') continue;
    const dx = px - st.x;
    const dz = pz - st.z;
    if (dx * dx + dz * dz <= rSq) {
      return st;
    }
  }
  return null;
}

export function isInsideLeanToShelter(
  px: number,
  pz: number,
  structures: readonly StructureState[]
): boolean {
  return findCoveringLeanToShelter(px, pz, structures) !== null;
}

export const HEARTH_FUEL_COST_WOOD = 2;

export function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2(x: number, z: number): number {
  return (
    noise2(x, z) * 0.58 +
    noise2(x * 2.07 + 13.1, z * 2.07 - 7.3) * 0.28 +
    noise2(x * 4.21 - 5.4, z * 4.21 + 19.2) * 0.14
  );
}

function smoothstep01(x: number, edge0: number, edge1: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export const HEARTH_EXCLUSION_RADIUS = 10;

export interface WaterBodySpec {
  id: string;
  name: string;
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
  waterY: number;
}

export const WATER_BODIES: readonly WaterBodySpec[] = [
  {
    id: 'lake_north',
    name: 'Крижане плесо',
    x: -23.0,
    z: 22.0,
    rx: 8.6,
    rz: 6.4,
    rot: 0.34,
    waterY: -0.32,
  },
  {
    id: 'lake_east',
    name: 'Льодове озеро',
    x: 31.0,
    z: -14.0,
    rx: 7.0,
    rz: 5.2,
    rot: -0.38,
    waterY: -0.30,
  },
] as const;

/**
 * Returns true if (x, z) falls inside the clearing zone around the hearth (10m).
 */
export function isInsideStructureExclusion(x: number, z: number, extraPadding = 0): boolean {
  const hearthR = HEARTH_EXCLUSION_RADIUS + extraPadding;
  return x * x + z * z < hearthR * hearthR;
}

function waterNormalizedDist(lake: WaterBodySpec, x: number, z: number): number {
  const dx = x - lake.x;
  const dz = z - lake.z;
  const c = Math.cos(-lake.rot);
  const s = Math.sin(-lake.rot);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const nx = lx / lake.rx;
  const nz = lz / lake.rz;
  // Gentle organic shoreline wobble (smooth periodic angle)
  const ang = Math.atan2(nz, nx);
  const wobble = 1 + 0.09 * Math.sin(ang * 3 + lake.x) + 0.05 * Math.cos(ang * 5 - lake.z);
  return Math.hypot(nx, nz) / wobble;
}

/**
 * Returns water depth (> 0 when visibly wading inside an unfrozen winter lake, 0 on dry land).
 */
export function waterDepthAt(x: number, z: number): number {
  let maxDepth = 0;
  for (let i = 0; i < WATER_BODIES.length; i++) {
    const lake = WATER_BODIES[i];
    const nd = waterNormalizedDist(lake, x, z);
    if (nd < 0.96) {
      const t = 1 - smoothstep01(nd, 0.22, 0.96);
      const depth = 0.1 + t * 0.78;
      if (depth > maxDepth) maxDepth = depth;
    }
  }
  return maxDepth;
}

export function waterSurfaceYAt(x: number, z: number): number | null {
  for (let i = 0; i < WATER_BODIES.length; i++) {
    const lake = WATER_BODIES[i];
    if (waterNormalizedDist(lake, x, z) < 1.02) {
      return lake.waterY;
    }
  }
  return null;
}

export function isInsideWater(x: number, z: number, margin = 0): boolean {
  for (let i = 0; i < WATER_BODIES.length; i++) {
    const lake = WATER_BODIES[i];
    const scale = 1 + margin / Math.min(lake.rx, lake.rz);
    if (waterNormalizedDist(lake, x, z) < scale) return true;
  }
  return false;
}

/**
 * Smooth deterministic biome classification across the compact valley world.
 * Uses radial distance to landmarks and continuous FBM noise (no chunk-grid squares).
 */
export function biomeAt(x: number, z: number): BiomeKind {
  const dist = Math.hypot(x, z);
  if (dist < 11.5) return 'clearing';

  if (dist > WORLD_RADIUS - 7) return 'rocky_highland';

  const ridge = fbm2(x * 0.024 + 31.7, z * 0.024 - 19.4);
  if (ridge > 0.57) return 'rocky_highland';
  const meadow = fbm2(x * 0.028 - 14.2, z * 0.028 + 22.8);
  if (meadow > 0.62) return 'meadow_ruins';
  return 'pine_forest';
}

export function chunkBiome(cx: number, cz: number): BiomeKind {
  if (cx === 0 && cz === 0) return 'clearing';
  return biomeAt(cx * CHUNK_SIZE, cz * CHUNK_SIZE);
}

function rawTerrainHeightAt(x: number, z: number): number {
  const dist = Math.hypot(x, z);
  // Keep central bonfire camp smooth & open within R < 7, blending gently outward
  const clearingBlend = smoothstep01(dist, 6.5, 19.5);
  const broad =
    (fbm2(x * 0.021 + 7.2, z * 0.021 - 3.8) - 0.48) * 3.8 +
    Math.sin(x * 0.036 + 0.4) * Math.cos(z * 0.036 - 0.3) * 0.72;
  const swellRaw = fbm2(x * 0.028 + 31.7, z * 0.028 - 19.4);
  const highlandT = smoothstep01(swellRaw, 0.52, 0.76);
  const highland = highlandT * highlandT * 5.6;
  const softDrift = (fbm2(x * 0.075 - 11.4, z * 0.075 + 5.9) - 0.5) * 0.44;

  // Natural perimeter mountain ridge encircling the compact valley past WORLD_RADIUS
  const ridgeT = smoothstep01(dist, WORLD_RADIUS - 3.5, WORLD_RADIUS + 14.5);
  const ridgePeak =
    ridgeT * (7.5 + fbm2(x * 0.065 + 41.2, z * 0.065 - 27.6) * 8.2);

  return (broad + highland + softDrift) * clearingBlend + ridgePeak;
}

/**
 * Deterministic C2-smooth terrain elevation shared between server and 3D client.
 * Carves natural lake basins and keeps the central bonfire clearing smooth.
 */
export function groundHeightAt(x: number, z: number): number {
  let h = rawTerrainHeightAt(x, z);

  // Carve smooth shallow glacial basins for winter lakes so shoreline matches waterY at nd=1.0
  for (let i = 0; i < WATER_BODIES.length; i++) {
    const lake = WATER_BODIES[i];
    const nd = waterNormalizedDist(lake, x, z);
    if (nd < 1.48) {
      const bankBlend = nd <= 1.0 ? 1.0 : 1 - smoothstep01(nd, 1.0, 1.48);
      const submerge = nd < 1.0 ? 1 - smoothstep01(nd, 0.22, 1.0) : 0;
      const targetY = lake.waterY - submerge * 0.88;
      h = h * (1 - bankBlend) + targetY * bankBlend;
    }
  }

  return h;
}

/**
 * Packed footpaths radiating outward from the central bonfire and winding through the valley.
 */
export function pathWeightAt(x: number, z: number): number {
  const dist = Math.hypot(x, z);
  if (dist < 4.8) return 1;
  if (dist > WORLD_RADIUS) return 0;

  const angle = Math.atan2(z, x);
  const trailAngles = [0.25, 1.85, -1.25, -2.75];
  let best = 0;
  for (const baseA of trailAngles) {
    const wander = Math.sin(dist * 0.14 + baseA * 2) * 0.24;
    let diff = Math.abs(angle - (baseA + wander));
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    const arcDist = diff * dist;
    const width = 1.7 + Math.sin(dist * 0.22) * 0.22;
    const fade = Math.max(0, 1 - smoothstep01(dist, WORLD_RADIUS * 0.55, WORLD_RADIUS - 2));
    const w = Math.max(0, 1 - arcDist / width) * fade;
    if (w > best) best = w;
  }
  return best;
}

export interface PlayerMoveResult {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

const _defaultMoveOut: PlayerMoveResult = { x: 0, z: 0, vx: 0, vz: 0 };

function pushOutOfCircleInto(
  out: PlayerMoveResult,
  cx: number,
  cz: number,
  minDist: number
): void {
  const dx = out.x - cx;
  const dz = out.z - cz;
  const dSq = dx * dx + dz * dz;
  if (dSq < minDist * minDist) {
    const d = Math.sqrt(dSq);
    if (d < 0.001) {
      out.x = cx + minDist;
      out.z = cz;
    } else {
      const s = minDist / d;
      out.x = cx + dx * s;
      out.z = cz + dz * s;
    }
  }
}

export function pushOutOfCircle(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  minDist: number
): { x: number; z: number } {
  const dx = px - cx;
  const dz = pz - cz;
  const d = Math.hypot(dx, dz);
  if (d < minDist) {
    if (d < 0.001) return { x: cx + minDist, z: cz };
    const s = minDist / d;
    return { x: cx + dx * s, z: cz + dz * s };
  }
  return { x: px, z: pz };
}

/**
 * Shared deterministic player movement + collision solver used by both
 * authoritative server ticks and client-side prediction.
 */
export function stepPlayerMovement(
  px: number,
  pz: number,
  moveX: number,
  moveZ: number,
  sprint: boolean,
  hunger: number,
  dt: number,
  resources: readonly ResourceNodeState[],
  structures: readonly StructureState[],
  out?: PlayerMoveResult
): PlayerMoveResult {
  const resOut = out ?? { x: px, z: pz, vx: 0, vz: 0 };
  let x = px;
  let z = pz;
  let vx = 0;
  let vz = 0;

  const len = Math.hypot(moveX, moveZ);
  const inWater = waterDepthAt(px, pz) > 0.05;
  const baseSpeed = sprint && hunger > 15 ? 8.6 : 6.4;
  const speed = inWater ? baseSpeed * 0.56 : baseSpeed;
  if (len > 0.05) {
    const nx = moveX / Math.max(1, len);
    const nz = moveZ / Math.max(1, len);
    vx = nx * speed;
    vz = nz * speed;
    x += vx * dt;
    z += vz * dt;
  }

  resOut.x = x;
  resOut.z = z;
  resOut.vx = vx;
  resOut.vz = vz;

  pushOutOfCircleInto(resOut, 0, 0, HEARTH_RADIUS + 0.55);
  for (let i = 0; i < resources.length; i++) {
    const res = resources[i];
    if (res.respawnAt === 0 && res.kind !== 'berry') {
      if (Math.abs(res.x - resOut.x) > 3 || Math.abs(res.z - resOut.z) > 3) continue;
      const rad = res.kind === 'tree' ? 0.9 : res.kind === 'charred_stump' ? 0.85 : 1.15;
      pushOutOfCircleInto(resOut, res.x, res.z, rad);
    }
  }
  for (let i = 0; i < structures.length; i++) {
    const st = structures[i];
    if (st.kind === 'wall' || st.kind === 'tower') {
      if (Math.abs(st.x - resOut.x) > 3 || Math.abs(st.z - resOut.z) > 3) continue;
      pushOutOfCircleInto(resOut, st.x, st.z, 1.15);
    }
  }

  // Clamp smoothly inside the natural valley ridge & pine wall boundary
  const maxR = WORLD_RADIUS - 0.8;
  const rSq = resOut.x * resOut.x + resOut.z * resOut.z;
  if (rSq > maxR * maxR) {
    const r = Math.sqrt(rSq);
    resOut.x = (resOut.x / r) * maxR;
    resOut.z = (resOut.z / r) * maxR;
  }
  return resOut;
}
