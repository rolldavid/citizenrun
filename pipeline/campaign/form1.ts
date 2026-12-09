// Campaign websites from FEC Form 1, the Statement of Organization (PIPE-campaign-links source 1).
// The FEC's electronic filing format puts the committee's web page address on the F1N and F1A line
// in the field fecfile's mapping names `committee_url` (field 14 of formats 8.1 to 8.5, after the
// committee email and its change flag). Only that field and the filer's committee id are read: the
// committee's street address, email, treasurer, custodian, agent and bank never leave
// `readForm1Website` (D-084). A principal committee's latest Form 1 is found in the FEC's RSS
// feed (the last seven days) or, with FEC_API_KEY, in OpenFEC's filing list; its file number is
// kept in the stage's `form1_index`, so a posted file is read once and then deleted (INV-86).
import { z } from 'zod';
import { IsoDateSchema, IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import { websiteUrl } from '../filings/links.ts';
import type { FecCommittee } from '../filings/adapters/fec/committees.ts';
import type { RunContext } from '../lib/runner.ts';
import { deletePostedFiling, fetchPostedFiling, postedFilingUrl } from '../money/posted.ts';
import { parseHdr } from '../sources/fec-raw/header.ts';
import { recordTypeOf, splitFields, splitLines } from '../sources/fec-raw/lines.ts';
import { fieldsFor } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { OPENFEC_BASE_URL, openFecRunState } from '../sources/fec/openfec.ts';
import { RssUnavailableError, readFilingsFeed } from '../sources/fec/rss.ts';
import type { GatheredLink } from './links.ts';

/** The mapping's name of the Form 1 field that carries the committee's web page address. */
export const FORM1_WEBSITE_FIELD = 'committee_url';
const FORM1_COMMITTEE_FIELD = 'filer_committee_id_number';
const FORM1_CODES: ReadonlySet<string> = new Set(['F1N', 'F1A']);

/** At most this many OpenFEC lookups (two calls each) in one state's run, with the key. */
export const OPENFEC_LOOKUPS_PER_STATE = 100;

export type Form1Read =
  | { readonly kind: 'ok'; readonly committeeId: string; readonly website: string | null }
  | {
      readonly kind: 'error';
      readonly reason: 'version_unsupported' | 'malformed_line' | 'mapping_missing' | 'not_form1';
    };

/** Pure: the filer's committee id and the website cell, as written, of a Form 1 filing. */
export function readForm1Website(bytes: Uint8Array, mapping: FecMapping): Form1Read {
  const lines = splitLines(bytes);
  const [first, ...rest] = lines;
  if (first === undefined) {
    return { kind: 'error', reason: 'malformed_line' };
  }
  const hdr = parseHdr(splitFields(first.text), mapping);
  if ('error' in hdr) {
    return { kind: 'error', reason: hdr.error };
  }
  for (const line of rest) {
    const fields = splitFields(line.text);
    if (recordTypeOf(fields) !== 'F1') {
      continue;
    }
    const code = (fields[0] ?? '').trim().toUpperCase();
    if (!FORM1_CODES.has(code)) {
      continue;
    }
    const names = fieldsFor(mapping, code, hdr.version);
    const idAt = names?.indexOf(FORM1_COMMITTEE_FIELD) ?? -1;
    const urlAt = names?.indexOf(FORM1_WEBSITE_FIELD) ?? -1;
    if (idAt < 0 || urlAt < 0) {
      return { kind: 'error', reason: 'mapping_missing' };
    }
    const committeeId = (fields[idAt] ?? '').trim();
    if (!/^C\d{8}$/.test(committeeId)) {
      return { kind: 'error', reason: 'malformed_line' };
    }
    const website = (fields[urlAt] ?? '').trim();
    return { kind: 'ok', committeeId, website: website === '' ? null : website };
  }
  return { kind: 'error', reason: 'not_form1' };
}

/** One committee's latest Form 1 read, the stage-internal `form1_index` row. */
export const Form1IndexRowSchema = z.strictObject({
  committee_id: z.string().regex(/^C\d{8}$/),
  file_number: z.int().positive(),
  filed_on: IsoDateSchema.nullable(),
  website_url: SafeUrlSchema.nullable(), // null: the Form 1 names no web address, or not a usable one
  website_text: z.string().max(500).nullable(), // the cell as filed, when website_url is set
  read_at: IsoInstantSchema,
});
export type Form1IndexRow = z.infer<typeof Form1IndexRowSchema>;

export type Form1Counts = {
  committees: number;
  read: number;
  refused: number;
  no_filing_known: number;
  no_subject: number;
  with_website: number;
  openfec_agree: number;
  openfec_disagree: number;
};

export function emptyForm1Counts(): Form1Counts {
  return {
    committees: 0,
    read: 0,
    refused: 0,
    no_filing_known: 0,
    no_subject: 0,
    with_website: 0,
    openfec_agree: 0,
    openfec_disagree: 0,
  };
}

type Latest = { readonly fileNumber: number; readonly filedOn: string | null };

const feeds = new WeakMap<RunContext, Promise<ReadonlyMap<string, Latest> | null>>();

/** Each committee's newest Form 1 in the RSS feed, read once per run; null when the feed is unavailable. */
async function feedForm1s(ctx: RunContext): Promise<ReadonlyMap<string, Latest> | null> {
  let found = feeds.get(ctx);
  if (found === undefined) {
    found = (async () => {
      try {
        const feed = await readFilingsFeed(ctx);
        const out = new Map<string, Latest>();
        for (const filing of feed.filings) {
          if (!FORM1_CODES.has(filing.formType.trim().toUpperCase())) {
            continue;
          }
          const seen = out.get(filing.committeeId);
          if (seen === undefined || filing.fileNumber > seen.fileNumber) {
            out.set(filing.committeeId, { fileNumber: filing.fileNumber, filedOn: filing.filedOn });
          }
        }
        return out;
      } catch (error) {
        if (error instanceof RssUnavailableError) {
          ctx.log.warn('campaign_links.rss_unavailable', { reason: error.reason });
          return null;
        }
        throw error;
      }
    })();
    feeds.set(ctx, found);
  }
  return found;
}

const ApiFilingsSchema = z.looseObject({
  results: z.array(
    z.looseObject({
      file_number: z.number().int().positive().nullable().optional(),
      receipt_date: z.string().max(40).nullable().optional(),
    }),
  ),
});

const ApiCommitteeSchema = z.looseObject({
  results: z.array(z.looseObject({ website: z.string().max(500).nullable().optional() })),
});

async function openFecJson<T>(
  ctx: RunContext,
  url: string,
  apiKey: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const state = openFecRunState(ctx);
  if (state.rateLimited) {
    return null;
  }
  const result = await ctx.fetcher.fetch({ url, class: 'api', headers: { 'X-Api-Key': apiKey } });
  if (result.kind !== 'ok') {
    if ('status' in result && result.status === 429) {
      state.rateLimited = true;
    }
    return null;
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  try {
    const parsed = schema.safeParse(
      JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as unknown,
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** OpenFEC's newest Form 1 of a committee (the key in a header, never the URL; 12b 1.7 rule 7). */
async function apiLatestForm1(
  ctx: RunContext,
  apiKey: string,
  committeeId: string,
): Promise<Latest | null> {
  const query = new URLSearchParams({
    committee_id: committeeId,
    form_type: 'F1',
    sort: '-receipt_date',
    per_page: '1',
  });
  const page = await openFecJson(
    ctx,
    `${OPENFEC_BASE_URL}filings/?${query.toString()}`,
    apiKey,
    ApiFilingsSchema,
  );
  const row = page?.results[0];
  if (row?.file_number === undefined || row.file_number === null) {
    return null;
  }
  const day = row.receipt_date?.slice(0, 10) ?? null;
  return {
    fileNumber: row.file_number,
    filedOn: day !== null && IsoDateSchema.safeParse(day).success ? day : null,
  };
}

/** OpenFEC's `website` of a committee, as an https URL; undefined when the call gave nothing. */
async function apiWebsite(
  ctx: RunContext,
  apiKey: string,
  committeeId: string,
): Promise<string | null | undefined> {
  const page = await openFecJson(
    ctx,
    `${OPENFEC_BASE_URL}committee/${committeeId}/`,
    apiKey,
    ApiCommitteeSchema,
  );
  const row = page?.results[0];
  if (row === undefined) {
    return undefined;
  }
  const cell = websiteUrl(row.website ?? '');
  return cell.kind === 'url' ? cell.url : null;
}

/** The URL compared loosely: no `www.`, no trailing slash, lower-case host. */
function comparable(url: string | null): string | null {
  if (url === null) {
    return null;
  }
  const parsed = new URL(url);
  return `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
}

/** The two-letter state of a House or Senate candidate id (`H8TX07181` is Texas). */
export function candidateState(candidateId: string): string {
  return candidateId.slice(2, 4);
}

export type Form1Inputs = {
  readonly state: string;
  readonly mapping: FecMapping;
  readonly committees: readonly FecCommittee[];
  /** The candidate's person source key (`bioguide:`) by FEC candidate id, for members of Congress. */
  readonly personKeys: ReadonlyMap<string, string>;
  /** The FEC filing key of each candidate id in this state's filings. */
  readonly filingKeys: ReadonlyMap<string, string>;
  /** The previous run's index rows by committee id. */
  readonly index: ReadonlyMap<string, Form1IndexRow>;
};

export type Form1Result = {
  readonly links: GatheredLink[];
  readonly index: Form1IndexRow[];
  readonly counts: Form1Counts;
};

/**
 * The website of each principal committee of the state's House and Senate candidates, from its
 * latest Form 1. The subject is the candidate's person key when Congress lists the FEC id, else the
 * candidate's FEC filing (`filing:<key>`); a committee with neither gives no link and is counted.
 */
export async function form1Links(ctx: RunContext, input: Form1Inputs): Promise<Form1Result> {
  const counts = emptyForm1Counts();
  const links: GatheredLink[] = [];
  const index: Form1IndexRow[] = [];
  const apiKey = ctx.env.FEC_API_KEY;
  const feed = await feedForm1s(ctx);
  let lookups = 0;
  const committees = input.committees
    .filter((committee) => candidateState(committee.candidate_id) === input.state)
    .sort((a, b) =>
      a.committee_id < b.committee_id ? -1 : a.committee_id > b.committee_id ? 1 : 0,
    );
  for (const committee of committees) {
    counts.committees += 1;
    const previous = input.index.get(committee.committee_id) ?? null;
    let latest: Latest | null = feed?.get(committee.committee_id) ?? null;
    let apiSite: string | null | undefined;
    if (
      apiKey !== null &&
      previous === null &&
      latest === null &&
      lookups < OPENFEC_LOOKUPS_PER_STATE
    ) {
      lookups += 1;
      latest = await apiLatestForm1(ctx, apiKey, committee.committee_id);
      apiSite = await apiWebsite(ctx, apiKey, committee.committee_id);
    }
    let row: Form1IndexRow | null = previous;
    if (latest !== null && (previous === null || latest.fileNumber > previous.file_number)) {
      const request = {
        committeeId: committee.committee_id,
        fileNumber: latest.fileNumber,
        filedOn: latest.filedOn,
      };
      const posted = await fetchPostedFiling(ctx, request);
      if (posted.kind === 'ok') {
        const read = readForm1Website(posted.bytes, input.mapping);
        await deletePostedFiling(ctx, request);
        if (read.kind === 'ok' && read.committeeId === committee.committee_id) {
          counts.read += 1;
          const cell = websiteUrl(read.website ?? '');
          row = {
            committee_id: committee.committee_id,
            file_number: latest.fileNumber,
            filed_on: latest.filedOn,
            website_url: cell.kind === 'url' ? cell.url : null,
            website_text: cell.kind === 'url' ? (read.website ?? null) : null,
            read_at: ctx.now.toISOString(),
          };
        } else {
          counts.refused += 1;
        }
      } else {
        counts.refused += 1;
      }
    }
    if (row === null) {
      counts.no_filing_known += 1;
      continue;
    }
    index.push(row);
    if (apiSite !== undefined) {
      if (comparable(apiSite) === comparable(row.website_url)) {
        counts.openfec_agree += 1;
      } else {
        counts.openfec_disagree += 1;
      }
    }
    if (row.website_url === null) {
      continue;
    }
    counts.with_website += 1;
    const personKey = input.personKeys.get(committee.candidate_id);
    const filing = input.filingKeys.get(committee.candidate_id);
    const subjectKey = personKey ?? (filing === undefined ? null : `filing:${filing}`);
    if (subjectKey === null) {
      counts.no_subject += 1;
      continue;
    }
    links.push({
      subjectKey,
      kind: 'website',
      url: row.website_url,
      sourceKind: 'fec_form1',
      sourceUrl: postedFilingUrl(row.file_number),
      quote: row.website_text,
      checkedAt: row.read_at,
    });
  }
  return { links, index, counts };
}
