// Connecticut Office of Policy and Management: Forms of Municipal Government (data.ct.gov
// rn4x-2mrw). Public Domain open dataset published annually as part of OPM's Municipal Fiscal
// Indicators report covering all 169 Connecticut municipalities. Holds only unit-level municipal
// governance facts (form of government and chief elected official term length in years), with zero
// personal contact fields and no officeholder names.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type FetchFailure,
} from './types.ts';

export const CT_OPM_DATASET_ID = 'rn4x-2mrw';
export const CT_OPM_PAGE_URL =
  'https://data.ct.gov/Local-Government/Forms-of-Municipal-Government/rn4x-2mrw';
export const CT_OPM_METADATA_URL = `https://data.ct.gov/api/views/${CT_OPM_DATASET_ID}.json`;
export const CT_OPM_RESOURCE_URL =
  `https://data.ct.gov/resource/${CT_OPM_DATASET_ID}.json` +
  '?$select=municipality,term_of_ceo_years,form_of_government&$order=municipality&$limit=200';
/** Connecticut has 169 municipalities; a shorter or longer payload fails closed. */
export const CT_MUNICIPALITY_COUNT = 169;

export const CT_OPM_FORMS: DirectorySource = {
  key: 'ct-opm-municipal-forms',
  state: 'CT',
  name: 'Forms of Municipal Government',
  publisher: 'Connecticut Office of Policy and Management',
  url: CT_OPM_PAGE_URL,
  hosts: ['data.ct.gov'],
  form: 'json',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: CT_OPM_METADATA_URL,
    sentence: 'Public Domain',
    readOn: '2026-12-21',
  },
  fields: ['formOfGovernment', 'termYears'],
  notes:
    'Public Domain Socrata dataset from Connecticut OPM listing each of the 169 municipalities with its form of local government and chief elected official term length in years.',
};

const MAX_BYTES = 200_000;

const MetadataSchema = z.object({
  id: z.literal(CT_OPM_DATASET_ID),
  attribution: z.literal('Office of Policy and Management'),
  licenseId: z.literal('PUBLIC_DOMAIN'),
  rowsUpdatedAt: z.number().int().positive(),
});

const RowSchema = z.strictObject({
  municipality: z.string().min(1).max(80),
  term_of_ceo_years: z.string().regex(/^[1-9]\d?$/u),
  form_of_government: z.string().min(1).max(80),
});

const IsoDateSchema = z.iso.date();

/** Converts OPM's ALL-CAPS municipality label (`WEST HARTFORD`) into standard title case. */
export function normalizeCtMunicipality(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(cleaned)) return null;
  return cleaned
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

/**
 * Parses a Connecticut OPM `rn4x-2mrw` JSON array into unit-level DirectoryRows.
 * Returns null on schema mismatch, invalid date, duplicate municipality, or unexpected count.
 */
export function parseCtOpmForms(
  raw: unknown,
  day: string,
  asOf: string | null,
  expectedCount: number | null = CT_MUNICIPALITY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } | null {
  if (!IsoDateSchema.safeParse(day).success) return null;
  if (asOf !== null && !IsoDateSchema.safeParse(asOf).success) return null;
  const parsed = z.array(RowSchema).min(1).max(200).safeParse(raw);
  if (!parsed.success) return null;
  if (expectedCount !== null && parsed.data.length !== expectedCount) return null;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed.data) {
    const name = normalizeCtMunicipality(item.municipality);
    const form = words(item.form_of_government);
    const termYears = Number.parseInt(item.term_of_ceo_years, 10);
    if (
      name === null ||
      form === '' ||
      !Number.isSafeInteger(termYears) ||
      termYears < 1 ||
      termYears > 10
    ) {
      return null;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    candidates.push(
      directoryRow({
        directory: CT_OPM_FORMS.key,
        unit: { state: 'CT', name, kind: 'municipality', county: null },
        formOfGovernment: form,
        termYears,
        sourceUrl: CT_OPM_PAGE_URL,
        quote: [words(item.municipality), form, `${String(termYears)} yr CEO term`].join(' | '),
        readOn: day,
        asOf,
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return null;
  return { rows, droppedContact };
}

async function streamJson(ctx: RunContext, url: string): Promise<string | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'CT',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_BYTES,
      followRedirect: () => false,
    },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        return 'abort';
      }
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.status !== 200 || result.finalUrl !== url || result.aborted) {
    return { kind: 'fetch_error', url };
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

/** Reads the OPM dataset metadata and 169 municipal governance records through the fetcher. */
export async function readCtOpmForms(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CT_OPM_FORMS.key;
  const url = CT_OPM_PAGE_URL;
  const format = { kind: 'format', directory, url } as const;

  const metaRaw = await streamJson(ctx, CT_OPM_METADATA_URL);
  if (typeof metaRaw !== 'string') return readFailure(directory, metaRaw);
  let asOf: string;
  try {
    const meta = MetadataSchema.parse(JSON.parse(metaRaw));
    asOf = new Date(meta.rowsUpdatedAt * 1000).toISOString().slice(0, 10);
  } catch {
    return format;
  }

  const dataRaw = await streamJson(ctx, CT_OPM_RESOURCE_URL);
  if (typeof dataRaw !== 'string') return readFailure(directory, dataRaw);
  let parsed: ReturnType<typeof parseCtOpmForms>;
  try {
    parsed = parseCtOpmForms(JSON.parse(dataRaw), ctx.today, asOf);
  } catch {
    return format;
  }
  if (parsed === null) return format;
  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
