// Who is who: every character's look (a drawCat spec) and its game stats.
// Defenders are the cat clans of Purrington; invaders are the mercenary
// cats of the Grand Pride and the big cats who lead them.

import { N_ } from './i18n.js';

// --- defender clans (towers) ------------------------------------------------

export const CLANS = {
  tabby: {
    name: N_('Tabby Yarnslingers'), short: N_('Tabby'), color: '#d9893b', icon: 'yarn',
    blurb: N_('Fast yarn-ball volleys. Hits flyers.'),
    look: {
      id: 'tabby', fur: '#c98a4b', pattern: { type: 'tabby', color: '#7a4a1f' }, eyes: '#8fd14f',
      outfit: { type: 'tunic', color: '#3d7a3a', belt: '#5a3a1a', boots: '#5a3a1a' },
      hat: { type: 'bandana', color: '#2e8b57' }, weapon: { type: 'slingshot' },
    },
  },
  ginger: {
    name: N_('Ginger Grenadiers'), short: N_('Ginger'), color: '#ff7b1c', icon: 'bomb',
    blurb: N_('Lobs exploding hairballs. Splash damage, ground only.'),
    look: {
      id: 'ginger', fur: '#f08a2c', pattern: { type: 'stripes', color: '#c45a10' }, eyes: '#ffd23f', belly: '#ffe2bd',
      outfit: { type: 'vest', color: '#6b4f2a', belt: '#3a2a12', boots: '#3a2a12' },
      hat: { type: 'helmet', color: '#6b7f3a', trim: '#4a5a28' }, weapon: { type: 'fish' }, face: { brows: 1 },
      backpack: { type: 'sack', color: '#8a6a3a' },
    },
  },
  black: {
    name: N_('Black Cat Hexers'), short: N_('Black'), color: '#9b5de5', icon: 'hex',
    blurb: N_('Bad-luck bolts ignore armour and curse the target.'),
    look: {
      id: 'black', fur: '#2b2833', furLight: '#4a4658', belly: null, eyes: '#ffd23f', nose: '#4a3a4a', whiskerColor: 'rgba(255,255,255,0.75)',
      outfit: { type: 'robe', color: '#4b2a7a', trim: '#f4d35e' }, hat: { type: 'wizard', color: '#3c1f66', trim: '#f4d35e' },
      weapon: { type: 'staff', gem: '#b388ff' },
    },
  },
  white: {
    name: N_('White Milk Frosties'), short: N_('White'), color: '#8fd3ff', icon: 'milk',
    blurb: N_('Ice-cold milk spray slows everything nearby.'),
    look: {
      id: 'white', fur: '#f4f1ea', furDark: '#c9c4ba', eyes: '#5ab0ff', pupil: 'round', ears: 'normal',
      outfit: { type: 'apron', color: '#9ad7ff' }, hat: { type: 'chef', color: '#fff' }, weapon: { type: 'bottle' },
      face: { blush: true }, tail: 'fluffy',
    },
  },
  grey: {
    name: N_('Grey Guard Barracks'), short: N_('Grey'), color: '#9aa7b4', icon: 'shield',
    blurb: N_('Trains sturdy guards who block the road.'),
    look: {
      id: 'grey', fur: '#8e97a3', pattern: { type: 'none' }, eyes: '#ffb347',
      outfit: { type: 'armor', color: '#a9b4c2', emblem: '#f4d35e', boots: '#4a5260' },
      hat: { type: 'helmet', color: '#b6c0cc', plume: '#d64545' }, weapon: { type: 'sword', offHand: false }, face: { brows: 1 },
    },
  },
  iron: {
    name: N_('Iron Cat Laser Mechs'), short: N_('Iron'), color: '#ff4d4d', icon: 'laser',
    blurb: N_('Laser-pointer beams melt armour. Hits flyers.'),
    look: {
      id: 'iron', fur: '#7d6b5d', pattern: { type: 'tabby', color: '#4a3c32' }, eyes: '#ff4d4d',
      outfit: { type: 'armor', color: '#6c7a89', emblem: '#ff4d4d', boots: '#2b2d42', gloves: '#2b2d42' },
      hat: { type: 'goggles', lens: '#ff6b6b' }, weapon: { type: 'pointer' }, backpack: { type: 'tank', color: '#ff4d4d' },
    },
  },
  egyptian: {
    name: N_('Sphinx Sun Priests'), short: N_('Egyptian'), color: '#f4c542', icon: 'sun',
    blurb: N_('Calls down sunbeams. Victims drop extra fish.'),
    look: {
      id: 'egyptian', fur: '#d8b98a', pattern: { type: 'spots', color: '#8a6a3a' }, eyes: '#3fd1c7', ears: 'big',
      outfit: { type: 'toga', color: '#f6f0e0', trim: '#f4c542', collar: '#e0a800' }, hat: { type: 'nemes', color: '#1f5fa8' },
      weapon: { type: 'ankh' }, tail: 'long', nose: '#b07a6a',
    },
  },
  calico: {
    name: N_('Calico Party Cats'), short: N_('Calico'), color: '#ff5fa2', icon: 'party',
    blurb: N_('Throw a party: nearby towers fight harder and faster.'),
    look: {
      id: 'calico', fur: '#fbf4e8', pattern: { type: 'calico', color: '#e98a32', color2: '#2e2a2a' }, eyes: '#7bd389',
      outfit: { type: 'dress', color: '#ff7fbf', trim: '#ffe066' }, hat: { type: 'party', color: '#5ec8ff', trim: '#ffe066' },
      weapon: { type: 'horn' }, face: { blush: true },
    },
  },
};

export const CLAN_IDS = Object.keys(CLANS);

// Tower stats per level (1..3). dmg per hit, rate = seconds between shots,
// range in world px. Costs: build, then each upgrade.
export const TOWERS = {
  tabby: { unlock: 1, cost: [70, 100, 150], air: true, levels: [
    { dmg: 9, rate: 0.62, range: 165 }, { dmg: 15, rate: 0.55, range: 180 }, { dmg: 24, rate: 0.46, range: 200, multishot: 2 }] },
  grey: { unlock: 1, cost: [80, 110, 160], air: false, barracks: true, levels: [
    { guards: 2, hp: 70, dmg: 6, rate: 1.0, range: 150, armor: 0.1 }, { guards: 3, hp: 110, dmg: 10, rate: 0.95, range: 160, armor: 0.2 },
    { guards: 3, hp: 170, dmg: 16, rate: 0.85, range: 175, armor: 0.35 }] },
  ginger: { unlock: 2, cost: [110, 150, 210], air: false, levels: [
    { dmg: 26, rate: 2.3, range: 185, splash: 58 }, { dmg: 44, rate: 2.15, range: 200, splash: 66 }, { dmg: 72, rate: 2.0, range: 215, splash: 78, cluster: true }] },
  black: { unlock: 4, cost: [100, 140, 200], air: true, magic: true, levels: [
    { dmg: 20, rate: 1.35, range: 175, curse: 0.15 }, { dmg: 34, rate: 1.25, range: 190, curse: 0.2 }, { dmg: 56, rate: 1.1, range: 205, curse: 0.3, chain: 2 }] },
  white: { unlock: 6, cost: [90, 120, 170], air: true, levels: [
    { dmg: 4, rate: 1.0, range: 145, slow: 0.35, slowTime: 1.8 }, { dmg: 7, rate: 0.9, range: 155, slow: 0.45, slowTime: 2.1 },
    { dmg: 11, rate: 0.8, range: 170, slow: 0.55, slowTime: 2.4, freeze: 0.08 }] },
  iron: { unlock: 9, cost: [150, 200, 270], air: true, beam: true, levels: [
    { dps: 30, range: 170, pierce: 0.6 }, { dps: 50, range: 185, pierce: 0.8 }, { dps: 82, range: 200, pierce: 1 }] },
  egyptian: { unlock: 13, cost: [170, 220, 300], air: true, magic: true, levels: [
    { dmg: 70, rate: 3.0, range: 210, bonus: 0.5 }, { dmg: 115, rate: 2.8, range: 225, bonus: 0.6 }, { dmg: 180, rate: 2.5, range: 245, bonus: 0.75, burn: true }] },
  calico: { unlock: 17, cost: [120, 170, 230], air: false, support: true, levels: [
    { buffDmg: 0.18, buffRate: 0.1, range: 160, confetti: 0 }, { buffDmg: 0.26, buffRate: 0.15, range: 175, confetti: 6 },
    { buffDmg: 0.36, buffRate: 0.2, range: 195, confetti: 5, stun: 0.6 }] },
};

export const TOWER_ORDER = ['tabby', 'grey', 'ginger', 'black', 'white', 'iron', 'egyptian', 'calico'];

// --- invaders ----------------------------------------------------------------

// hp, speed (px/s), armor (0..0.8 physical reduction), bounty (fish), lives
// it costs when it reaches the castle.
export const ENEMIES = {
  kitten: {
    name: N_('Kitten Scamp'), hp: 22, speed: 74, armor: 0, bounty: 4, lives: 1, size: 0.62, from: 1,
    look: { id: 'kitten', fur: '#e9b77a', pattern: { type: 'tabby', color: '#b07a3a' }, eyes: '#6ec6ff', pupil: 'round', head: 1.18,
      outfit: { type: 'none' }, hat: { type: 'beret', color: '#d64545' }, face: { blush: true }, weapon: { type: 'yarn', color: '#5ec8ff' } },
  },
  alley: {
    name: N_('Alley Tom'), hp: 64, speed: 46, armor: 0, bounty: 8, lives: 1, size: 0.82, from: 1,
    look: { id: 'alley', fur: '#7b6e62', pattern: { type: 'tabby', color: '#4a3f36' }, eyes: '#c7e36b', face: { eyepatch: true, scar: true, brows: 1 },
      outfit: { type: 'vest', color: '#3a3a44', boots: '#222' }, hat: { type: 'bandana', color: '#b22222' }, weapon: { type: 'club', color: '#8a5a2b' } },
  },
  sphynx: {
    name: N_('Sphynx Sprinter'), hp: 48, speed: 98, armor: 0, bounty: 9, lives: 1, size: 0.8, from: 3,
    look: { id: 'sphynx', fur: '#e9b8b0', furDark: '#c99088', belly: '#f2cec8', eyes: '#9be36b', ears: 'big', whiskers: false, nose: '#d47a86',
      outfit: { type: 'tracksuit', color: '#7a3cff', trim: '#ffffff', pants: '#7a3cff', boots: '#ffffff' }, hat: { type: 'sweatband', color: '#ff3c7a', trim: '#fff' } },
  },
  persian: {
    name: N_('Persian Pillow-Tank'), hp: 270, speed: 26, armor: 0.2, bounty: 20, lives: 2, size: 1.0, body: 1.35, from: 5,
    look: { id: 'persian', fur: '#f3ece4', furDark: '#cfc3b6', eyes: '#ffb347', pupil: 'round', ears: 'round', tail: 'fluffy', body: 1.35, head: 1.1,
      face: { monocle: true }, outfit: { type: 'coat', color: '#8e2c48', trim: '#f4d35e' }, hat: { type: 'tophat', color: '#26222b', trim: '#8e2c48' } },
  },
  siamese: {
    name: N_('Siamese Ninja'), hp: 92, speed: 62, armor: 0, bounty: 14, lives: 1, size: 0.84, dodge: 0.25, from: 7,
    look: { id: 'siamese', fur: '#efe1cc', pattern: { type: 'points', color: '#4a342a' }, eyes: '#3fa9ff', ears: 'big',
      outfit: { type: 'gi', color: '#1f2330', trim: '#c0392b', belt: '#c0392b', pants: '#1f2330' }, hat: { type: 'headband', color: '#c0392b' }, weapon: { type: 'sword', color: '#e0e6ee' } },
  },
  mainecoon: {
    name: N_('Maine Coon Knight'), hp: 330, speed: 33, armor: 0.5, bounty: 25, lives: 2, size: 1.08, from: 10,
    look: { id: 'mainecoon', fur: '#8a5a36', pattern: { type: 'tabby', color: '#4a2e1a' }, eyes: '#d4e157', ears: 'tufts', tail: 'fluffy', body: 1.15,
      outfit: { type: 'armor', color: '#8d99ae', boots: '#3a3f4a', emblem: '#d64545' }, hat: { type: 'helmet', color: '#8d99ae', horns: true }, weapon: { type: 'shield', color: '#5c6b7a', emblem: '#d64545', offHand: false } },
  },
  bengal: {
    name: N_('Bengal Bandit'), hp: 115, speed: 82, armor: 0.1, bounty: 16, lives: 1, size: 0.88, from: 12,
    look: { id: 'bengal', fur: '#e3a24a', pattern: { type: 'rosettes', color: '#5a3416', color2: '#a8642a' }, eyes: '#9be36b',
      outfit: { type: 'vest', color: '#2a2a2a' }, hat: { type: 'pirate', color: '#2a2a2a' }, face: { mustache: '#3a2412' }, weapon: { type: 'sword' } },
  },
  scottish: {
    name: N_('Scottish Fold Balloonist'), hp: 76, speed: 46, armor: 0, bounty: 14, lives: 1, size: 0.82, flying: true, from: 8,
    look: { id: 'scottish', fur: '#b9b2a8', pattern: { type: 'tabby', color: '#77706a' }, eyes: '#ffb347', pupil: 'round', ears: 'fold', head: 1.12,
      outfit: { type: 'tunic', color: '#2e6b8a', boots: '#3a2a12' }, hat: { type: 'goggles', lens: '#ffd23f' }, balloon: '#ff5d5d' },
  },
  ragdoll: {
    name: N_('Ragdoll Medic'), hp: 150, speed: 38, armor: 0, bounty: 22, lives: 1, size: 0.92, healer: true, from: 15,
    look: { id: 'ragdoll', fur: '#f4ede2', pattern: { type: 'points', color: '#6d5a4c' }, eyes: '#4aa3ff', pupil: 'round', tail: 'fluffy',
      outfit: { type: 'coat', color: '#f8f8f8', trim: '#e63946', badge: '#e63946' }, hat: { type: 'beret', color: '#e63946' }, face: { glasses: '#4a4a4a' }, weapon: { type: 'bottle' } },
  },
  chonk: {
    name: N_('Chonky Sumo'), hp: 720, speed: 20, armor: 0.3, bounty: 45, lives: 3, size: 1.2, from: 18,
    look: { id: 'chonk', fur: '#d0a77a', pattern: { type: 'socks' }, eyes: '#8fd14f', body: 1.7, head: 1.05, ears: 'round',
      outfit: { type: 'none', belt: '#3a5a9a' }, face: { brows: 1 }, hat: { type: 'headband', color: '#ffffff', emblem: '#e63946' } },
  },
  mummy: {
    name: N_('Mummy Cat'), hp: 190, speed: 34, armor: 0.25, bounty: 24, lives: 2, size: 0.95, splits: 'kitten', from: 21,
    look: { id: 'mummy', fur: '#e8dcc0', furDark: '#b8a888', eyes: '#7dff7a', pattern: { type: 'bandage', color: '#efe4c8' }, ears: 'big', whiskers: false,
      outfit: { type: 'robe', color: '#e8dcc0', trim: '#b8a888' }, nose: '#7a6a5a' },
  },
  jetcat: {
    name: N_('Jetpack Tom'), hp: 140, speed: 60, armor: 0.15, bounty: 20, lives: 1, size: 0.9, flying: true, from: 24,
    look: { id: 'jetcat', fur: '#5a5a62', pattern: { type: 'tux' }, eyes: '#5ec8ff', outfit: { type: 'tracksuit', color: '#e63946', trim: '#ffe066', boots: '#222' },
      hat: { type: 'goggles', lens: '#5ec8ff' }, backpack: { type: 'jetpack', color: '#ffe066' } },
  },
};

export const ENEMY_ORDER = ['kitten', 'alley', 'sphynx', 'persian', 'siamese', 'scottish', 'mainecoon', 'bengal', 'ragdoll', 'chonk', 'mummy', 'jetcat'];

// --- big cats ----------------------------------------------------------------

export const BOSSES = {
  lynx: {
    name: N_('Sir Lynx-a-Lot'), title: N_('Knight of the Ear Tufts'), kind: 'mini', hp: 1500, speed: 34, armor: 0.25, bounty: 150, lives: 5, size: 1.45,
    ability: 'leap', quote: N_('Have at thee, small fluffballs! Mine tufts are mightier than thy swords!'),
    look: { id: 'lynx', fur: '#c9a77c', pattern: { type: 'spots', color: '#7a5a3a' }, eyes: '#e9d35b', ears: 'tufts', tail: 'bob', head: 1.08,
      outfit: { type: 'armor', color: '#b0bec5', emblem: '#3f51b5', boots: '#455a64' }, cape: { color: '#3f51b5', trim: '#f4d35e' }, weapon: { type: 'spear' }, face: { mustache: '#f3e9d2' } },
  },
  leopard: {
    name: N_('Leopold von Spots'), title: N_('The Spotted Gentleman'), kind: 'mini', hp: 2300, speed: 38, armor: 0.2, bounty: 180, lives: 5, size: 1.5,
    ability: 'regen', quote: N_('One does not simply defeat a leopard. One merely... changes his spots? No, wait.'),
    look: { id: 'leopard', fur: '#e2b45e', pattern: { type: 'rosettes', color: '#3a2410', color2: '#c48a3a' }, eyes: '#a3e048', head: 1.05,
      outfit: { type: 'coat', color: '#2f4f4f', trim: '#f4d35e' }, hat: { type: 'tophat', color: '#1a1a1a', trim: '#8b0000' }, face: { monocle: true }, weapon: { type: 'staff', gem: '#f4d35e', shaft: '#1a1a1a' } },
  },
  cheetah: {
    name: N_('Turbo Chita'), title: N_('The Fastest Paws Alive'), kind: 'boss', hp: 5200, speed: 52, armor: 0.15, bounty: 400, lives: 10, size: 1.7,
    ability: 'dash', quote: N_('Catch me if you can! ...No really, you can\'t. I checked.'),
    look: { id: 'cheetah', fur: '#e8bd5c', pattern: { type: 'spots', color: '#2a1a0a' }, eyes: '#f4c542', tearMarks: true, head: 1.02,
      outfit: { type: 'tracksuit', color: '#ff3c3c', trim: '#ffffff', pants: '#ff3c3c', boots: '#ffffff' }, hat: { type: 'sweatband', color: '#ffffff', trim: '#ff3c3c' }, face: { sunglasses: true } },
  },
  puma: {
    name: N_('Puma Pete'), title: N_('Pickpocket of the Peaks'), kind: 'mini', hp: 4300, speed: 42, armor: 0.2, bounty: 260, lives: 6, size: 1.55,
    ability: 'steal', quote: N_('Nice pile of fish you got there. Be a shame if it... walked away.'),
    look: { id: 'puma', fur: '#b98a5a', pattern: { type: 'none' }, eyes: '#c7e36b', head: 1.02, muzzle: '#f3e2cc',
      outfit: { type: 'coat', color: '#3b3b3b', trim: '#777' }, hat: { type: 'beret', color: '#1a1a1a' }, face: { mustache: '#5a3a22' }, backpack: { type: 'sack', color: '#a0784a' } },
  },
  jaguar: {
    name: N_('El Jaguar Grande'), title: N_('Champion of the Jungle Ring'), kind: 'boss', hp: 11000, speed: 34, armor: 0.35, bounty: 650, lives: 15, size: 1.85, body: 1.25,
    ability: 'slam', quote: N_('¡Prepárense, gatitos! El Jaguar Grande will BODY SLAM your little towers!'),
    look: { id: 'jaguar', fur: '#d99a3e', pattern: { type: 'rosettes', color: '#1e1208', color2: '#a8642a' }, eyes: '#ffd23f', body: 1.3,
      outfit: { type: 'none', belt: '#f4c542', boots: '#c0392b', pants: '#c0392b' }, face: { mask: '#c0392b', maskTrim: '#ffd23f' }, cape: { color: '#ffd23f', trim: '#c0392b' } },
  },
  panther: {
    name: N_('Madame Panthère'), title: N_('The Velvet Shadow'), kind: 'mini', hp: 8000, speed: 44, armor: 0.25, bounty: 420, lives: 8, size: 1.6,
    ability: 'stealth', quote: N_('Darling, you cannot hit what you cannot see. Ta-ta!'),
    look: { id: 'panther', fur: '#1f1c24', furLight: '#3a3542', pattern: { type: 'rosettes', color: '#2c2832' }, eyes: '#7dff7a', nose: '#3a2f3a', head: 1.02,
      outfit: { type: 'dress', color: '#5b1d6b', trim: '#e0c3ff' }, hat: { type: 'beret', color: '#5b1d6b' }, face: { blush: true }, weapon: { type: 'staff', gem: '#7dff7a', shaft: '#111' } },
  },
  tiger: {
    name: N_('General Stripes'), title: N_('Supreme Commander of the Pride Army'), kind: 'boss', hp: 15000, speed: 30, armor: 0.3, bounty: 900, lives: 20, size: 2.0, body: 1.25,
    ability: 'summon', quote: N_('TROOPS! Formation "Big Pounce"! Leave no cushion unclaimed!'),
    look: { id: 'tiger', fur: '#f08a24', pattern: { type: 'stripes', color: '#1a1008' }, eyes: '#ffd23f', ears: 'round', earSpot: '#fff', belly: '#fff3e0', body: 1.25,
      outfit: { type: 'coat', color: '#2f4a2f', trim: '#f4c542', boots: '#1a1a1a', badge: '#f4c542' }, hat: { type: 'helmet', color: '#2f4a2f', trim: '#f4c542' }, weapon: { type: 'sword', color: '#e0e6ee' }, face: { brows: 1 } },
  },
  snowleopard: {
    name: N_('Yeti Leo'), title: N_('The Frosty Freeloader'), kind: 'mini', hp: 16000, speed: 34, armor: 0.35, bounty: 600, lives: 10, size: 1.7,
    ability: 'frost', quote: N_('Brrr... is it cold in here, or is it just my ENORMOUS TAIL?'),
    look: { id: 'snowleopard', fur: '#dcdfe3', pattern: { type: 'rosettes', color: '#5a6068', color2: '#b0b6bd' }, eyes: '#8ad1ff', tail: 'fluffy', head: 1.04,
      outfit: { type: 'coat', color: '#3b6ea8', trim: '#ffffff' }, hat: { type: 'beret', color: '#d64545' } },
  },
  lion: {
    name: N_('Emperor Lionel the Magnificent'), title: N_('Self-Proclaimed King of All Cushions'), kind: 'mega', hp: 27000, speed: 24, armor: 0.3, bounty: 3000, lives: 999, size: 2.4, body: 1.3,
    ability: 'emperor', quote: N_('KNEEL, tiny felines! Every cushion, every sunbeam, every cardboard box... MINE!'),
    look: { id: 'lion', fur: '#e0a84a', pattern: { type: 'none' }, eyes: '#ffb000', ears: 'round', tail: 'tufted', body: 1.3, head: 1.05,
      mane: { color: '#a0521a', color2: '#5a2a0a' }, outfit: { type: 'armor', color: '#f4c542', emblem: '#c0392b', boots: '#5a2a0a' },
      cape: { color: '#b0182c', trim: '#f4c542' }, hat: { type: 'crown' }, weapon: { type: 'scepter', gem: '#e63946', shaft: '#f4c542' }, face: { brows: 1 } },
  },
};

// --- the hero ----------------------------------------------------------------

export function heroLook(clan) {
  const base = CLANS[clan] ? CLANS[clan].look : CLANS.tabby.look;
  return {
    ...base, id: 'hero-' + clan,
    outfit: { type: 'armor', color: '#3d5a80', emblem: '#f4d35e', boots: '#2b2d42' },
    cape: { color: '#c0392b', trim: '#f4d35e' },
    hat: { type: 'helmet', color: '#e0b84a', plume: '#c0392b', trim: '#b8860b' },
    weapon: { type: 'sword', color: '#e8eef5' },
    face: { brows: 1 },
  };
}

// Guards trained by the Grey barracks.
export const GUARD_LOOK = {
  id: 'guard', fur: '#9aa3ad', eyes: '#ffb347',
  outfit: { type: 'armor', color: '#a9b4c2', boots: '#4a5260' }, hat: { type: 'helmet', color: '#b6c0cc' }, weapon: { type: 'spear' },
};

// Extra cast for the cutscenes.
export const CAST = {
  mayor: { id: 'mayor', fur: '#f5f5f5', pattern: { type: 'tux' }, eyes: '#4aa3ff', outfit: { type: 'coat', color: '#2b2d42', trim: '#f4d35e' },
    hat: { type: 'tophat', color: '#2b2d42', trim: '#c0392b' }, face: { mustache: '#ddd', monocle: true }, tail: 'fluffy' },
  granny: { id: 'granny', fur: '#b8b0a8', pattern: { type: 'tabby', color: '#857c74' }, eyes: '#9be36b', outfit: { type: 'dress', color: '#a26ea8', trim: '#ffe066' },
    face: { glasses: '#a0a0a0', blush: true }, hat: { type: 'beret', color: '#7a4a8a' } },
};

// sizes live with the stats; the renderer reads them from the look
for (const d of [...Object.values(ENEMIES), ...Object.values(BOSSES)]) d.look.size = d.size || 1;
