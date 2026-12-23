import { DomUtils, parseDocument } from 'htmlparser2';
import { isTag, type Element } from 'domhandler';
import { ParseError } from '../lib/http';
import * as fields from '../lib/lodestone-css-selectors/pvpteam/shared.json';
import { EntryPageParser, SearchParser, type CharacterSearchResult } from './search-parser';

interface Team {
  ID: string;
  Name: string;
  Region: string;
  Crest: string[];
}

interface Member extends CharacterSearchResult {
  Rank: string | null;
  RankIcon: string | null;
  TeamRole: string | null;
  Matches: number | null;
}

// Only the layers inside the image container belong to the crest, not its decorative frame.
function crest(container: Element | null): string[] {
  return container?.children.flatMap(node =>
    isTag(node) && node.name === 'img' && node.attribs.src ? [node.attribs.src] : []
  ) ?? [];
}

export class PvPTeamSearchParser extends SearchParser<Team> {
  protected extractResult(element: Element): Team | null {
    const entry = fields.SEARCH;
    const id = this.extractField(element, entry.ID)?.ID;
    const name = this.extractField(element, entry.NAME);
    const region = this.extractField(element, entry.REGION);
    if (!id || !name || !region) return null;
    return { ID: id.toLowerCase(), Name: name, Region: region, Crest: crest(this.querySelector(element, entry.CREST)) };
  }
}

export class PvPTeamParser extends EntryPageParser<Member> {
  parse(html: string, id: string) {
    const doc = parseDocument(html);
    const name = this.extractField(doc, fields.NAME);
    const region = this.extractField(doc, fields.REGION);
    const roster = this.querySelector(doc, fields.MEMBERS);
    if (!name || !region || !roster) throw new ParseError('Missing PvP team heading or roster');
    const members = this.extractResults(roster);
    if (!members.length) throw new ParseError('No readable PvP team members');
    const script = this.querySelector(doc, fields.FORMED);
    const stamp = script && DomUtils.textContent(script).match(/ldst_strftime\((\d{1,10}),/)?.[1];
    return {
      PvPTeam: {
        ID: id, Name: name, Region: region,
        Crest: crest(this.querySelector(doc, fields.CREST)),
        FormedAt: stamp ? new Date(Number(stamp) * 1000).toISOString() : null,
      },
      Members: members,
    };
  }

  protected extractResult(element: Element): Member | null {
    const entry = fields.MEMBER;
    const character = this.extractCharacter(element, entry.ID);
    if (!character) return null;
    // A regular member's first span is the class level. Only the role has a direct icon.
    const role = this.extractField(element, entry.ROLE_ICON) ? this.extractField(element, entry.ROLE) : null;
    // The matches cell moves when a member has no role or Grand Company rank.
    const cell = this.querySelector(element, entry.MATCHES_ICON)?.parent;
    const count = cell && isTag(cell) ? this.querySelector(cell, 'span') : null;
    return {
      ...character,
      Rank: this.extractField(element, entry.RANK),
      RankIcon: this.extractField(element, entry.RANK_ICON),
      TeamRole: role,
      Matches: count ? this.toNumber(DomUtils.textContent(count)) : null,
    };
  }
}
