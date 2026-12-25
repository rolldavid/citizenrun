// The own-site roll-call parsers by module id (DATA-records-daily `own_source.parser`, D-945).
// Each `parseRollCalls(body, ctx)` returns the Open States dump decoders' row shapes.
import type { OwnSiteContext, OwnSiteResult } from './common.ts';
import { NC_VOTES_HOST, NC_VOTES_PARSER_ID, parseRollCalls as parseNc } from './nc-votes.ts';
import { WA_LWS_HOST, WA_LWS_PARSER_ID, parseRollCalls as parseWa } from './wa-lws.ts';

export { NameIndex, OwnSiteFormatError, billKey, dumpNameLinks } from './common.ts';
export type {
  AliasEntry,
  DumpNameLink,
  NameResolveHint,
  OwnSiteContext,
  OwnSiteReport,
  OwnSiteResult,
  OwnSiteRollCallSummary,
  OwnSiteRows,
  OwnSiteSession,
  RosterMember,
} from './common.ts';

export type OwnSiteParser = {
  readonly id: string;
  /** The state's upper-case code. */
  readonly state: string;
  /** The host every request of the parser's source goes to. */
  readonly host: string;
  readonly parseRollCalls: (body: string, ctx: OwnSiteContext) => OwnSiteResult;
};

export const OWN_SITE_PARSERS = {
  [WA_LWS_PARSER_ID]: {
    id: WA_LWS_PARSER_ID,
    state: 'WA',
    host: WA_LWS_HOST,
    parseRollCalls: parseWa,
  },
  [NC_VOTES_PARSER_ID]: {
    id: NC_VOTES_PARSER_ID,
    state: 'NC',
    host: NC_VOTES_HOST,
    parseRollCalls: parseNc,
  },
} as const satisfies Readonly<Record<string, OwnSiteParser>>;

export type OwnSiteParserId = keyof typeof OWN_SITE_PARSERS;

/** Every parser id, in byte order. */
export const OWN_SITE_PARSER_IDS: readonly OwnSiteParserId[] = (
  Object.keys(OWN_SITE_PARSERS) as OwnSiteParserId[]
).sort();

/** The parser of a module id, or null when no parser has that id. */
export function ownSiteParser(id: string): OwnSiteParser | null {
  return Object.hasOwn(OWN_SITE_PARSERS, id) ? OWN_SITE_PARSERS[id as OwnSiteParserId] : null;
}
