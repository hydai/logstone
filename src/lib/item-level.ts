// The Lodestone does not publish the in-game value. Estimate from the equipped
// slots only; see docs/equipment-tooltips.md for rules and ambiguous cases.
interface Item {
  Slot: string;
  ItemLevel: number;
  EquipLevel: number | null;
}

const armorAndAccessories = [
  'Head', 'Body', 'Hands', 'Legs', 'Feet', 'Earrings', 'Necklace', 'Bracelets', 'Ring1', 'Ring2',
];
const separateOffhand = new Set([
  'Paladin', 'Gladiator', 'Carpenter', 'Blacksmith', 'Armorer', 'Goldsmith', 'Leatherworker',
  'Weaver', 'Alchemist', 'Culinarian', 'Miner', 'Botanist',
]);
const mixedWeapons = new Set(['WhiteMage', 'Conjurer', 'BlackMage', 'Thaumaturge']);
const doubleMain = new Set([
  'Warrior', 'Marauder', 'DarkKnight', 'Gunbreaker', 'Scholar', 'Astrologian', 'Sage',
  'Monk', 'Pugilist', 'Dragoon', 'Lancer', 'Ninja', 'Rogue', 'Samurai', 'Reaper', 'Viper',
  'Bard', 'Archer', 'Machinist', 'Dancer', 'Summoner', 'Arcanist', 'RedMage', 'Pictomancer',
]);

export function estimateAverageItemLevel(job: string | null, items: readonly Item[]): number | null {
  if (!job) return null;
  const slots = new Map(items.map(item => [item.Slot, item]));
  const armor = armorAndAccessories.reduce((sum, slot) => sum + (slots.get(slot)?.ItemLevel ?? 0), 0);
  const main = slots.get('MainHand');
  const off = slots.get('OffHand');
  if (job === 'BlueMage') return off ? null : Math.floor(armor / 10);
  if (!main) return null;

  if (separateOffhand.has(job)) {
    return Math.floor((armor + main.ItemLevel + (off?.ItemLevel ?? 0)) / 12);
  }
  // A low-level wand with no shield is indistinguishable from a two-handed
  // staff in our cached fields. Use the weapon requirement, not character level.
  if (mixedWeapons.has(job)) {
    if (main.EquipLevel === null || main.EquipLevel <= 50) {
      return off ? Math.floor((armor + main.ItemLevel + off.ItemLevel) / 12) : null;
    }
  } else if (!doubleMain.has(job)) {
    return null;
  }
  if (off) return null; // Inconsistent snapshots after a job change.
  return Math.floor((armor + 2 * main.ItemLevel) / 12);
}
