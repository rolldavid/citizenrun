// The native roll-call parsers by module id (DATA-records-daily, D-945): the legislatures' own
// open data (bulk files, APIs, feeds) and own-site pages that give member-level votes where Open
// States lacks them. Each `parseRollCalls(documents, ctx)` reads the documents a reader fetched
// and returns the Open States dump decoders' row shapes, as the own-site parsers do.
import type { OwnSiteResult } from '../common.ts';
import {
  AK_JOURNALS_HOST,
  AK_JOURNALS_PARSER_ID,
  parseRollCalls as parseAk,
} from './ak-journals.ts';
import { AR_VOTES_HOST, AR_VOTES_PARSER_ID, parseRollCalls as parseAr } from './ar-votes.ts';
import { CA_PUBINFO_HOST, CA_PUBINFO_PARSER_ID, parseRollCalls as parseCa } from './ca-pubinfo.ts';
import { CO_VOTES_HOST, CO_VOTES_PARSER_ID, parseRollCalls as parseCo } from './co-votes.ts';
import type { NativeContext, NativeDocument } from './common.ts';
import { DC_COUNCIL_HOST, DC_COUNCIL_PARSER_ID, parseRollCalls as parseDc } from './dc-council.ts';
import { DE_VOTES_HOST, DE_VOTES_PARSER_ID, parseRollCalls as parseDe } from './de-votes.ts';
import { FL_VOTES_HOST, FL_VOTES_PARSER_ID, parseRollCalls as parseFl } from './fl-votes.ts';
import { IA_VOTES_HOST, IA_VOTES_PARSER_ID, parseRollCalls as parseIa } from './ia-votes.ts';
import { ID_VOTES_HOST, ID_VOTES_PARSER_ID, parseRollCalls as parseId } from './id-votes.ts';
import { KS_VOTES_HOST, KS_VOTES_PARSER_ID, parseRollCalls as parseKs } from './ks-votes.ts';
import { KY_VOTES_HOST, KY_VOTES_PARSER_ID, parseRollCalls as parseKy } from './ky-votes.ts';
import { LA_VOTES_HOST, LA_VOTES_PARSER_ID, parseRollCalls as parseLa } from './la-votes.ts';
import {
  MA_JOURNALS_HOST,
  MA_JOURNALS_PARSER_ID,
  parseRollCalls as parseMa,
} from './ma-journals.ts';
import { MD_VOTES_HOST, MD_VOTES_PARSER_ID, parseRollCalls as parseMd } from './md-votes.ts';
import {
  ME_ROLLCALLS_HOST,
  ME_ROLLCALLS_PARSER_ID,
  parseRollCalls as parseMe,
} from './me-rollcalls.ts';
import {
  MI_JOURNALS_HOST,
  MI_JOURNALS_PARSER_ID,
  parseRollCalls as parseMi,
} from './mi-journals.ts';
import { MN_VOTES_HOST, MN_VOTES_PARSER_ID, parseRollCalls as parseMn } from './mn-votes.ts';
import { MO_JOURNAL_HOST, MO_JOURNAL_PARSER_ID, parseRollCalls as parseMo } from './mo-journal.ts';
import { MS_VOTES_HOST, MS_VOTES_PARSER_ID, parseRollCalls as parseMs } from './ms-votes.ts';
import { MT_API_HOST, MT_API_PARSER_ID, parseRollCalls as parseMt } from './mt-api.ts';
import {
  ND_ROLLCALLS_HOST,
  ND_ROLLCALLS_PARSER_ID,
  parseRollCalls as parseNd,
} from './nd-rollcalls.ts';
import { NE_VOTES_HOST, NE_VOTES_PARSER_ID, parseRollCalls as parseNe } from './ne-votes.ts';
import {
  NH_ROLLCALLS_HOST,
  NH_ROLLCALLS_PARSER_ID,
  parseRollCalls as parseNh,
} from './nh-rollcalls.ts';
import { NJ_VOTES_HOST, NJ_VOTES_PARSER_ID, parseRollCalls as parseNj } from './nj-votes.ts';
import { NM_VOTES_HOST, NM_VOTES_PARSER_ID, parseRollCalls as parseNm } from './nm-votes.ts';
import { NV_VOTES_HOST, NV_VOTES_PARSER_ID, parseRollCalls as parseNv } from './nv-votes.ts';
import { NY_OPENLEG_HOST, NY_OPENLEG_PARSER_ID, parseRollCalls as parseNy } from './ny-openleg.ts';
import { OH_LIS_HOST, OH_LIS_PARSER_ID, parseRollCalls as parseOh } from './oh-lis.ts';
import { OR_ODATA_HOST, OR_ODATA_PARSER_ID, parseRollCalls as parseOr } from './or-odata.ts';
import {
  PA_ROLLCALLS_HOST,
  PA_ROLLCALLS_PARSER_ID,
  parseRollCalls as parsePa,
} from './pa-rollcalls.ts';
import { RI_VOTES_HOST, RI_VOTES_PARSER_ID, parseRollCalls as parseRi } from './ri-votes.ts';
import { SC_VOTES_HOST, SC_VOTES_PARSER_ID, parseRollCalls as parseSc } from './sc-votes.ts';
import { SD_API_HOST, SD_API_PARSER_ID, parseRollCalls as parseSd } from './sd-api.ts';
import { TN_VOTES_HOST, TN_VOTES_PARSER_ID, parseRollCalls as parseTn } from './tn-votes.ts';
import { TX_JOURNAL_HOST, TX_JOURNAL_PARSER_ID, parseRollCalls as parseTx } from './tx-journal.ts';
import {
  UT_JOURNALS_HOST,
  UT_JOURNALS_PARSER_ID,
  parseRollCalls as parseUt,
} from './ut-journals.ts';
import { VA_LIS_HOST, VA_LIS_PARSER_ID, parseRollCalls as parseVa } from './va-lis.ts';
import { VT_JSON_HOST, VT_JSON_PARSER_ID, parseRollCalls as parseVt } from './vt-json.ts';
import { WI_VOTES_HOST, WI_VOTES_PARSER_ID, parseRollCalls as parseWi } from './wi-votes.ts';
import { WV_VOTES_HOST, WV_VOTES_PARSER_ID, parseRollCalls as parseWv } from './wv-votes.ts';
import { WY_ODATA_HOST, WY_ODATA_PARSER_ID, parseRollCalls as parseWy } from './wy-odata.ts';

export type { NativeContext, NativeDocument } from './common.ts';
export { PAGE_BREAK, pdfItemLines, pdfPositionedLines } from './pdf-lines.ts';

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
  [AK_JOURNALS_PARSER_ID]: {
    id: AK_JOURNALS_PARSER_ID,
    state: 'AK',
    host: AK_JOURNALS_HOST,
    sourceId: 'ak-leg-journals',
    chambers: ['ak-house', 'ak-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseAk,
  },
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
  [CO_VOTES_PARSER_ID]: {
    id: CO_VOTES_PARSER_ID,
    state: 'CO',
    host: CO_VOTES_HOST,
    sourceId: 'co-leg-votes',
    chambers: ['co-house', 'co-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseCo,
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
  [DE_VOTES_PARSER_ID]: {
    id: DE_VOTES_PARSER_ID,
    state: 'DE',
    host: DE_VOTES_HOST,
    sourceId: 'de-leg-votes',
    chambers: ['de-house', 'de-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseDe,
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
  [IA_VOTES_PARSER_ID]: {
    id: IA_VOTES_PARSER_ID,
    state: 'IA',
    host: IA_VOTES_HOST,
    sourceId: 'ia-leg-votes',
    chambers: ['ia-house', 'ia-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseIa,
  },
  [ID_VOTES_PARSER_ID]: {
    id: ID_VOTES_PARSER_ID,
    state: 'ID',
    host: ID_VOTES_HOST,
    sourceId: 'id-leg-votes',
    chambers: ['id-house', 'id-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseId,
  },
  [KS_VOTES_PARSER_ID]: {
    id: KS_VOTES_PARSER_ID,
    state: 'KS',
    host: KS_VOTES_HOST,
    sourceId: 'ks-leg-votes',
    chambers: ['ks-house', 'ks-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseKs,
  },
  [KY_VOTES_PARSER_ID]: {
    id: KY_VOTES_PARSER_ID,
    state: 'KY',
    host: KY_VOTES_HOST,
    sourceId: 'ky-leg-votes',
    chambers: ['ky-house', 'ky-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseKy,
  },
  [LA_VOTES_PARSER_ID]: {
    id: LA_VOTES_PARSER_ID,
    state: 'LA',
    host: LA_VOTES_HOST,
    sourceId: 'la-leg-votes',
    chambers: ['la-house', 'la-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseLa,
  },
  [MA_JOURNALS_PARSER_ID]: {
    id: MA_JOURNALS_PARSER_ID,
    state: 'MA',
    host: MA_JOURNALS_HOST,
    sourceId: 'ma-leg-journals',
    chambers: ['ma-house', 'ma-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseMa,
  },
  [MD_VOTES_PARSER_ID]: {
    id: MD_VOTES_PARSER_ID,
    state: 'MD',
    host: MD_VOTES_HOST,
    sourceId: 'md-leg-votes',
    chambers: ['md-house', 'md-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseMd,
  },
  [ME_ROLLCALLS_PARSER_ID]: {
    id: ME_ROLLCALLS_PARSER_ID,
    state: 'ME',
    host: ME_ROLLCALLS_HOST,
    sourceId: 'me-roll-calls',
    chambers: ['me-house'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseMe,
  },
  [MI_JOURNALS_PARSER_ID]: {
    id: MI_JOURNALS_PARSER_ID,
    state: 'MI',
    host: MI_JOURNALS_HOST,
    sourceId: 'mi-leg-journals',
    chambers: ['mi-house', 'mi-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseMi,
  },
  [MN_VOTES_PARSER_ID]: {
    id: MN_VOTES_PARSER_ID,
    state: 'MN',
    host: MN_VOTES_HOST,
    sourceId: 'mn-leg-votes',
    chambers: ['mn-house', 'mn-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseMn,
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
  [MS_VOTES_PARSER_ID]: {
    id: MS_VOTES_PARSER_ID,
    state: 'MS',
    host: MS_VOTES_HOST,
    sourceId: 'ms-leg-votes',
    chambers: ['ms-house', 'ms-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseMs,
  },
  [MT_API_PARSER_ID]: {
    id: MT_API_PARSER_ID,
    state: 'MT',
    host: MT_API_HOST,
    sourceId: 'mt-leg-api',
    chambers: ['mt-house', 'mt-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseMt,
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
  [NE_VOTES_PARSER_ID]: {
    id: NE_VOTES_PARSER_ID,
    state: 'NE',
    host: NE_VOTES_HOST,
    sourceId: 'ne-leg-votes',
    chambers: ['ne-legislature'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseNe,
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
  [NM_VOTES_PARSER_ID]: {
    id: NM_VOTES_PARSER_ID,
    state: 'NM',
    host: NM_VOTES_HOST,
    sourceId: 'nm-leg-votes',
    chambers: ['nm-house', 'nm-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseNm,
  },
  [NV_VOTES_PARSER_ID]: {
    id: NV_VOTES_PARSER_ID,
    state: 'NV',
    host: NV_VOTES_HOST,
    sourceId: 'nv-leg-votes',
    chambers: ['nv-house', 'nv-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseNv,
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
  [RI_VOTES_PARSER_ID]: {
    id: RI_VOTES_PARSER_ID,
    state: 'RI',
    host: RI_VOTES_HOST,
    sourceId: 'ri-leg-votes',
    chambers: ['ri-house', 'ri-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseRi,
  },
  [SC_VOTES_PARSER_ID]: {
    id: SC_VOTES_PARSER_ID,
    state: 'SC',
    host: SC_VOTES_HOST,
    sourceId: 'sc-leg-votes',
    chambers: ['sc-house', 'sc-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseSc,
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
  [TN_VOTES_PARSER_ID]: {
    id: TN_VOTES_PARSER_ID,
    state: 'TN',
    host: TN_VOTES_HOST,
    sourceId: 'tn-leg-votes',
    chambers: ['tn-house', 'tn-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseTn,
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
  [UT_JOURNALS_PARSER_ID]: {
    id: UT_JOURNALS_PARSER_ID,
    state: 'UT',
    host: UT_JOURNALS_HOST,
    sourceId: 'ut-leg-journals',
    chambers: ['ut-house', 'ut-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseUt,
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
  [VT_JSON_PARSER_ID]: {
    id: VT_JSON_PARSER_ID,
    state: 'VT',
    host: VT_JSON_HOST,
    sourceId: 'vt-leg-rollcalls',
    chambers: ['vt-house', 'vt-senate'],
    input: 'text',
    needsKey: false,
    parseRollCalls: parseVt,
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
  [WV_VOTES_PARSER_ID]: {
    id: WV_VOTES_PARSER_ID,
    state: 'WV',
    host: WV_VOTES_HOST,
    sourceId: 'wv-leg-votes',
    chambers: ['wv-house', 'wv-senate'],
    input: 'pdf_item_lines',
    needsKey: false,
    parseRollCalls: parseWv,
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
