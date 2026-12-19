// Game-wide constants: world size, difficulties, worlds.

export const W = 1600;
export const H = 900;
export const LEVELS = 40;

export const DIFFICULTIES = [
  { id: 'super-easy', name: 'Super Easy', emoji: '🍼', hp: 0.5, speed: 0.85, gold: 1.6, lives: 40, bounty: 1.3, score: 0.5, blurb: 'For kittens. Naps encouraged.' },
  { id: 'easy', name: 'Easy', emoji: '🧶', hp: 0.72, speed: 0.92, gold: 1.3, lives: 30, bounty: 1.15, score: 0.75, blurb: 'A relaxed stroll through the yard.' },
  { id: 'normal', name: 'Normal', emoji: '🐟', hp: 1, speed: 1, gold: 1, lives: 20, bounty: 1, score: 1, blurb: 'The way the cat gods intended.' },
  { id: 'hard', name: 'Hard', emoji: '🔥', hp: 1.3, speed: 1.06, gold: 0.92, lives: 15, bounty: 0.95, score: 1.5, blurb: 'Claws out. Every fish counts.' },
  { id: 'super-hard', name: 'Super Hard', emoji: '💀', hp: 1.65, speed: 1.12, gold: 0.85, lives: 12, bounty: 0.9, score: 2, blurb: 'The Pride is not amused.' },
  { id: 'insane', name: 'Insane', emoji: '🌪️', hp: 2.1, speed: 1.2, gold: 0.78, lives: 8, bounty: 0.85, score: 3, blurb: 'Only for cats with ten lives.' },
];

export function difficulty(id) {
  return DIFFICULTIES.find((d) => d.id === id) || DIFFICULTIES[2];
}

export const WORLDS = [
  { id: 1, name: 'Backyard Alleys', blurb: 'Fences, flowerpots and one very sleepy dog.' },
  { id: 2, name: 'Fishmarket Docks', blurb: 'It smells amazing. Do not eat the merchandise.' },
  { id: 3, name: 'Desert of the Pharaoh Cats', blurb: 'The world\'s largest litter box. Watch your step.' },
  { id: 4, name: 'Savannah of the Lion', blurb: 'Home turf of Emperor Lionel and his Grand Pride.' },
];

export const CLAN_BONUS = 0.15; // the hero's own clan's towers hit this much harder
