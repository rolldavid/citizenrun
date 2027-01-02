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
import { NJ_VOTES_HOST, NJ_VOTES_PARSER_ID, parseRollCalls as parseNj } from './nj-votes.ts';
import { NY_OPENLEG_HOST, NY_OPENLEG_PARSER_ID, parseRollCalls as parseNy } from './ny-openleg.ts';
import { OH_LIS_HOST, OH_LIS_PARSER_ID, parseRollCalls as parseOh } from './oh-lis.ts';
import { OR_ODATA_HOST, OR_ODATA_PARSER_ID, parseRollCalls as parseOr } from './or-odata.ts';
import {
  PA_ROLLCALLS_HOST,
  PA_ROLLCALLS_PARSER_ID,
  parseRollCalls as parsePa,
} from './pa-rollcalls.ts';
import { SD_API_HOST, SD_API_PARSER_ID, parseRollCalls as parseSd } from './sd-api.ts';
import { TX_JOURNAL_HOST, TX_JOURNAL_PARSER_ID, parseRollCalls as parseTx } from './tx-journal.ts';
import { VA_LIS_HOST, VA_LIS_PARSER_ID, parseRollCalls as parseVa } from './va-lis.ts';
import { WI_VOTES_HOST, WI_VOTES_PARSER_ID, parseRollCalls as parseWi } from './wi-votes.ts';
import { WY_ODATA_HOST, WY_ODATA_PARSER_ID, parseRollCalls as parseWy } from './wy-odata.ts';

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
  [NJ_VOTES_PARSER_ID]: {
    id: NJ_VOTES_PARSER_ID,
    state: 'NJ',
    host: NJ_VOTES_HOST,
    sourceId: 'nj-leg-votes',
    chambers: ['nj-house', 'nj-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseNj,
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
  [OH_LIS_PARSER_ID]: {
    id: OH_LIS_PARSER_ID,
    state: 'OH',
    host: OH_LIS_HOST,
    sourceId: 'oh-lis-legislation',
    chambers: ['oh-house', 'oh-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseOh,
  },
  [OR_ODATA_PARSER_ID]: {
    id: OR_ODATA_PARSER_ID,
    state: 'OR',
    host: OR_ODATA_HOST,
    sourceId: 'or-odata-votes',
    chambers: ['or-house', 'or-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseOr,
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
  [SD_API_PARSER_ID]: {
    id: SD_API_PARSER_ID,
    state: 'SD',
    host: SD_API_HOST,
    sourceId: 'sd-leg-votes',
    chambers: ['sd-house', 'sd-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseSd,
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
  [WI_VOTES_PARSER_ID]: {
    id: WI_VOTES_PARSER_ID,
    state: 'WI',
    host: WI_VOTES_HOST,
    sourceId: 'wi-leg-votes',
    chambers: ['wi-house', 'wi-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseWi,
  },
  [WY_ODATA_PARSER_ID]: {
    id: WY_ODATA_PARSER_ID,
    state: 'WY',
    host: WY_ODATA_HOST,
    sourceId: 'wy-odata-votes',
    chambers: ['wy-house', 'wy-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseWy,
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
