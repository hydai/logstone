import { expect, test } from 'vitest';
import { estimateAverageItemLevel as estimate } from '../src/lib/item-level';

const item = (Slot: string, ItemLevel: number, EquipLevel: number | null = 100) => ({ Slot, ItemLevel, EquipLevel });
const armor = ['Head', 'Body', 'Hands', 'Legs', 'Feet', 'Earrings', 'Necklace', 'Bracelets', 'Ring1', 'Ring2']
  .map(slot => item(slot, slot === 'Ring1' ? 770 : 780));

test('counts both rings and a two-slot weapon, but not a soul crystal or facewear', () => {
  expect(estimate('Machinist', [...armor, item('MainHand', 785), item('SoulCrystal', 30), item('Facewear', 1)])).toBe(780);
});

test('empty slots count as zero and fractional results round down', () => {
  expect(estimate('Warrior', [item('MainHand', 71)])).toBe(11);
});

test.each(['Paladin', 'Gladiator', 'Carpenter', 'Miner'])('%s counts an empty offhand as zero', job => {
  expect(estimate(job, [item('MainHand', 120)])).toBe(10);
  expect(estimate(job, [item('MainHand', 120), item('OffHand', 60)])).toBe(15);
});

test('Blue Mage excludes both weapon slots', () => {
  expect(estimate('BlueMage', [...armor, item('MainHand', 1)])).toBe(779);
});

test.each(['WhiteMage', 'BlackMage', 'Conjurer', 'Thaumaturge'])('%s weapon ambiguity depends on required level', job => {
  expect(estimate(job, [item('MainHand', 120, 50)])).toBeNull();
  expect(estimate(job, [item('MainHand', 120, null)])).toBeNull();
  expect(estimate(job, [item('MainHand', 120, 50), item('OffHand', 60)])).toBe(15);
  expect(estimate(job, [item('MainHand', 120, 51)])).toBe(20);
});

test.each([null, 'Fisher', 'Unknown'])('does not guess rules for %s', job => {
  expect(estimate(job, [item('MainHand', 100)])).toBeNull();
});

test('does not count a stale shield alongside a two-handed weapon', () => {
  expect(estimate('Warrior', [item('MainHand', 100), item('OffHand', 60)])).toBeNull();
});
