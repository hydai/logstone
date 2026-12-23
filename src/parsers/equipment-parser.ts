import { DomUtils, parseDocument } from 'htmlparser2';
import { BadRequestError, ParseError } from '../lib/http';
import { GEAR_SLOTS } from './character-parser';

// Only numeric equipment boxes have a known tooltip route. Facewear is a cosmetic box.
export const EQUIPMENT_SLOTS = GEAR_SLOTS.filter(entry => entry[0] !== 'Facewear');
type Slot = (typeof EQUIPMENT_SLOTS)[number];

export function equipmentSlot(name: string): Slot {
  const entry = EQUIPMENT_SLOTS.find(([slot]) => slot === name);
  if (!entry) throw new BadRequestError('Unknown equipment slot');
  return entry;
}

export function parseEquipment(html: string, slot: Slot[0]) {
  // The old gearset selectors assumed an inline tooltip. The separate fragment has
  // stable field classes, shared between NA and JP, including the two distinct levels.
  const doc = parseDocument(html);
  const root = DomUtils.findOne(el => el.attribs.class?.split(/\s+/).includes('db-tooltip') ?? false, doc.children);
  if (!root) throw new ParseError('Missing equipment tooltip');

  const field = (name: string) => DomUtils.findOne(
    el => el.attribs.class?.split(/\s+/).includes(`db-tooltip__${name}`) ?? false, root.children
  );
  const text = (name: string) => {
    const el = field(name);
    return el ? DomUtils.textContent(el).trim() : '';
  };
  const name = text('item__name');
  const icon = field('item__icon__item_image')?.attribs.src;
  const itemLevel = text('item__level').match(/\d+/);
  if (!name || !icon || !itemLevel) throw new ParseError('Incomplete equipment tooltip');
  const equipLevel = text('item_equipment__level').match(/\d+/);
  const glamour = text('item__mirage');
  return {
    Slot: slot,
    Name: name,
    Icon: icon,
    ItemLevel: Number(itemLevel[0]),
    EquipLevel: equipLevel ? Number(equipLevel[0]) : null,
    Glamour: glamour ? { Name: glamour } : null,
  };
}
