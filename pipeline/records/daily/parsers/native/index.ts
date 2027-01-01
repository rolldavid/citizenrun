// The native roll-call parsers by module id (DATA-records-daily, D-945): the legislatures' own
// open data (bulk files, APIs, feeds) and own-site pages that give member-level votes where Open
// States lacks them. Each `parseRollCalls(documents, ctx)` reads the documents a reader fetched
// and returns the Open States dump decoders' row shapes, as the own-site parsers do.
import type { OwnSiteResult } from '../common.ts';
import { AR_VOTES_HOST, AR_VOTES_PARSER_ID, parseRollCalls as parseAr } from './ar-votes.ts';
import { CA_PUBINFO_HOST, CA_PUBINFO_PARSER_ID, parseRollCalls as parseCa } from './ca-pubinfo.ts';
import type { NativeContext, NativeDocument } from './common.ts';
import { DC_COUNCIL_HOST, DC_COUNCIL_PARSER_ID, parseRollCalls as parseDc } from './dc-council.ts';
import { FL_VOTES_HOST, FL_VOTES_PARSER_ID, parseRollCalls as parseFl } from './fl-votes.ts';
import { MO_JOURNAL_HOST, MO_JOURNAL_PARSER_ID, parseRollCalls as parseMo } from './mo-journal.ts';
import {
  ND_ROLLCALLS_HOST,
  ND_ROLLCALLS_PARSER_ID,
  parseRollCalls as parseNd,
} from './nd-rollcalls.ts';
import {
  NH_ROLLCALLS_HOST,
  NH_ROLLCALLS_PARSER_ID,
  parseRollCalls as parseNh,
} from './nh-rollcalls.ts';
import { NY_OPENLEG_HOST, NY_OPENLEG_PARSER_ID, parseRollCalls as parseNy } from './ny-openleg.ts';
import {
  PA_ROLLCALLS_HOST,
  PA_ROLLCALLS_PARSER_ID,
  parseRollCalls as parsePa,
} from './pa-rollcalls.ts';
import { TX_JOURNAL_HOST, TX_JOURNAL_PARSER_ID, parseRollCalls as parseTx } from './tx-journal.ts';
import { VA_LIS_HOST, VA_LIS_PARSER_ID, parseRollCalls as parseVa } from './va-lis.ts';

export type { NativeContext, NativeDocument } from './common.ts';
export { PAGE_BREAK, pdfItemLines } from './pdf-lines.ts';

/** How the reader hands a source's documents over: as text, or a PDF as its item lines. */
export type NativeInput = 'text' | 'pdf_item_lines';

export type NativeParser = {
  readonly id: string;
  /** The state's upper-case code. */
  readonly state: string;
  /** The host every request of the parser's source goes to. */
  readonly host: string;
  /** The data/sources.yaml entry of that host's roll-call documents. */
  readonly sourceId: string;
  /** The body keys of data/records/bodies.yaml the parser writes roll calls of. */
  readonly chambers: readonly string[];
  readonly input: NativeInput;
  /** True when the source answers only with a key, which the reader takes from its configuration. */
  readonly needsKey: boolean;
  readonly parseRollCalls: (
    documents: readonly NativeDocument[],
    ctx: NativeContext,
  ) => OwnSiteResult;
};

export const NATIVE_PARSERS = {
  [AR_VOTES_PARSER_ID]: {
    id: AR_VOTES_PARSER_ID,
    state: 'AR',
    host: AR_VOTES_HOST,
    sourceId: 'ar-bill-votes',
    chambers: ['ar-house', 'ar-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseAr,
  },
  [CA_PUBINFO_PARSER_ID]: {
    id: CA_PUBINFO_PARSER_ID,
    state: 'CA',
    host: CA_PUBINFO_HOST,
    sourceId: 'ca-leginfo-pubinfo',
    chambers: ['ca-house', 'ca-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseCa,
  },
  [DC_COUNCIL_PARSER_ID]: {
    id: DC_COUNCIL_PARSER_ID,
    state: 'DC',
    host: DC_COUNCIL_HOST,
    sourceId: 'dc-council-votes',
    chambers: ['dc-legislature'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseDc,
  },
  [FL_VOTES_PARSER_ID]: {
    id: FL_VOTES_PARSER_ID,
    state: 'FL',
    host: FL_VOTES_HOST,
    sourceId: 'fl-vote-records',
    chambers: ['fl-house', 'fl-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseFl,
  },
  [MO_JOURNAL_PARSER_ID]: {
    id: MO_JOURNAL_PARSER_ID,
    state: 'MO',
    host: MO_JOURNAL_HOST,
    sourceId: 'mo-house-journals',
    chambers: ['mo-house'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseMo,
  },
  [ND_ROLLCALLS_PARSER_ID]: {
    id: ND_ROLLCALLS_PARSER_ID,
    state: 'ND',
    host: ND_ROLLCALLS_HOST,
    sourceId: 'nd-roll-calls',
    chambers: ['nd-house', 'nd-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseNd,
  },
  [NH_ROLLCALLS_PARSER_ID]: {
    id: NH_ROLLCALLS_PARSER_ID,
    state: 'NH',
    host: NH_ROLLCALLS_HOST,
    sourceId: 'nh-roll-calls',
    chambers: ['nh-house', 'nh-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseNh,
  },
  [NY_OPENLEG_PARSER_ID]: {
    id: NY_OPENLEG_PARSER_ID,
    state: 'NY',
    host: NY_OPENLEG_HOST,
    sourceId: 'ny-openleg-api',
    chambers: ['ny-senate'],
    input: 'text',
    needsKey: true,
    parseRollCalls: parseNy,
  },
  [PA_ROLLCALLS_PARSER_ID]: {
    id: PA_ROLLCALLS_PARSER_ID,
    state: 'PA',
    host: PA_ROLLCALLS_HOST,
    sourceId: 'pa-roll-calls',
    chambers: ['pa-house', 'pa-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parsePa,
  },
  [TX_JOURNAL_PARSER_ID]: {
    id: TX_JOURNAL_PARSER_ID,
    state: 'TX',
    host: TX_JOURNAL_HOST,
    sourceId: 'tx-house-journals',
    chambers: ['tx-house'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseTx,
  },
  [VA_LIS_PARSER_ID]: {
    id: VA_LIS_PARSER_ID,
    state: 'VA',
    host: VA_LIS_HOST,
    sourceId: 'va-lis-data-files',
    chambers: ['va-house', 'va-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseVa,
  },
} as const satisfies Readonly<Record<string, NativeParser>>;

export type NativeParserId = keyof typeof NATIVE_PARSERS;

/** Every native parser id, in byte order. */
export const NATIVE_PARSER_IDS: readonly NativeParserId[] = (
  Object.keys(NATIVE_PARSERS) as NativeParserId[]
).sort();

/** The native parser of a module id, or null when no parser has that id. */
export function nativeParser(id: string): NativeParser | null {
  return Object.hasOwn(NATIVE_PARSERS, id) ? NATIVE_PARSERS[id as NativeParserId] : null;
}
