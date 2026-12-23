import { DomUtils, parseDocument } from 'htmlparser2';
import type { Element } from 'domhandler';
import { ParseError } from '../lib/http';
import * as selectors from '../lib/lodestone-css-selectors/linkshell/shared.json';
import { EntryPageParser, SearchParser, type CharacterSearchResult } from './search-parser';

export const shellPaths = { cwls: 'crossworld_linkshell', linkshell: 'linkshell' } as const;
export type ShellKind = keyof typeof shellPaths;

export function validShellId(kind: ShellKind, id: string): boolean {
  return kind === 'cwls' ? /^[a-f0-9]{40}$/i.test(id) : /^\d{1,20}$/.test(id);
}

interface ShellSearchResult {
  ID: string;
  Name: string;
  Region: string | null;
  World: string | null;
  DC: string | null;
  ActiveMemberCount: number | null;
}

export class LinkshellSearchParser extends SearchParser<ShellSearchResult> {
  constructor(private readonly kind: ShellKind) { super(); }

  protected extractResult(element: Element): ShellSearchResult | null {
    const fields = selectors.SEARCH;
    const href: string = this.extractField(element, fields.LINK) ?? '';
    const prefix = `/lodestone/${shellPaths[this.kind]}/`;
    if (!href.startsWith(prefix)) return null;
    const id = href.slice(prefix.length).replace(/\/$/, '');
    const name = this.extractField(element, fields.NAME);
    if (!validShellId(this.kind, id) || !name) return null;
    const server = this.kind === 'linkshell' ? this.extractField(element, fields.SERVER) : null;
    return {
      ID: id, Name: name,
      Region: this.kind === 'cwls' ? this.extractField(element, fields.REGION) : null,
      World: server?.World ?? null, DC: server?.DC ?? null,
      ActiveMemberCount: this.toNumber(this.extractField(element, fields.ACTIVE_MEMBERS)),
    };
  }
}

interface Member extends CharacterSearchResult {
  Rank: string | null;
  RankIcon: string | null;
  LinkshellRank: string | null;
  LinkshellRankIcon: string | null;
}

export class LinkshellParser extends EntryPageParser<Member> {
  parse(html: string, kind: ShellKind, id: string, page: number) {
    const doc = parseDocument(html);
    const heading = this.querySelector(doc, selectors.NAME.selector);
    // The region is a nested span, not part of the linkshell name.
    const name = heading?.children.filter(node => node.type === 'text').map(node => node.data).join('').trim();
    const region = this.extractField(doc, selectors.REGION);
    if (!name || (kind === 'cwls' ? !region : region !== null)) {
      throw new ParseError('Missing or mismatched linkshell heading');
    }
    const { Results: members, Pagination } = this.parseEntries(doc, false);
    if (Pagination.Page !== page) throw new ParseError('Unexpected linkshell page');
    const script = this.querySelector(doc, selectors.FORMED.selector);
    const timestamp = script && DomUtils.textContent(script).match(/ldst_strftime\((\d{1,10}),/)?.[1];
    // A local shell is tied to a single world. A CWLS member's world is not the shell's.
    const home = kind === 'linkshell' ? members.find(member => member.World) : null;
    return {
      Linkshell: {
        ID: id, Name: name, Region: region, World: home?.World ?? null, DC: home?.DC ?? null,
        FormedAt: timestamp ? new Date(Number(timestamp) * 1000).toISOString() : null,
      },
      Members: members,
      Pagination,
    };
  }

  protected extractResult(element: Element): Member | null {
    const character = this.extractCharacter(element);
    if (!character) return null;
    const fields = selectors.MEMBER;
    return {
      ...character,
      Rank: this.extractField(element, fields.RANK),
      RankIcon: this.extractField(element, fields.RANK_ICON),
      LinkshellRank: this.extractField(element, fields.LINKSHELL_RANK),
      LinkshellRankIcon: this.extractField(element, fields.LINKSHELL_RANK_ICON),
    };
  }
}
