// The Socrata catalog search (the Discovery API), read through the fetcher as an `api` request
// whose body is never cached (PIPE-pay discovery). Only the documented fields are read; the owner
// and creator of a dataset, which name people, are never read into a result.
import type { Readable } from 'node:stream';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';

export const SOURCE_IDS = ['socrata-catalog'] as const;

export const SOCRATA_CATALOG = 'https://api.us.socrata.com/api/catalog/v1';
/** The page size of one catalog request. */
export const CATALOG_PAGE = 100;
/** The largest catalog answer read (one page of 100 results is about 1 MB). */
export const CATALOG_MAX_BYTES = 5_000_000;

/** One column of a dataset: its display name, its API field name and its data type. */
export type CatalogColumn = {
  readonly name: string;
  readonly field: string;
  readonly datatype: string | null;
};

export type CatalogResult = {
  readonly domain: string;
  readonly datasetId: string;
  readonly name: string;
  readonly attribution: string | null;
  readonly licence: string | null;
  readonly columns: readonly CatalogColumn[];
  readonly updatedAt: string | null;
};

/** A catalog request the crawl policy refused, that failed, or whose answer was not a catalog page. */
export class CatalogError extends Error {
  override readonly name = 'CatalogError';
  readonly reason: string;

  constructor(reason: string) {
    super(`the catalog search failed: ${reason}`);
    this.reason = reason;
  }
}

const StringList = z.array(z.string()).nullish();

const CatalogPageSchema = z.object({
  results: z.array(
    z.object({
      resource: z.object({
        id: z.string(),
        name: z.string(),
        attribution: z.string().nullish(),
        columns_name: StringList,
        columns_field_name: StringList,
        columns_datatype: StringList,
        updatedAt: z.string().nullish(),
      }),
      metadata: z.object({ domain: z.string().nullish(), license: z.string().nullish() }).nullish(),
    }),
  ),
});

const DATASET_ID = /^[a-z0-9]{4}-[a-z0-9]{4}$/;
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** The catalog URL of one page of a search for datasets. */
export function catalogUrl(q: string, offset: number): string {
  const query = new URLSearchParams({
    q,
    only: 'datasets',
    limit: String(CATALOG_PAGE),
    offset: String(offset),
  });
  return `${SOCRATA_CATALOG}?${query.toString()}`;
}

function blankToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * The results of one catalog answer. A result with no `metadata.domain`, or whose domain or id is
 * not of the catalog's form, is dropped; the columns pair `columns_name` with `columns_field_name`
 * by position and are left empty when the two lists differ in length.
 */
export function parseCatalogPage(json: unknown): CatalogResult[] {
  const parsed = CatalogPageSchema.safeParse(json);
  if (!parsed.success) {
    throw new CatalogError('invalid_shape');
  }
  const results: CatalogResult[] = [];
  for (const { resource, metadata } of parsed.data.results) {
    const domain = blankToNull(metadata?.domain)?.toLowerCase() ?? null;
    if (domain === null || !DOMAIN.test(domain) || !DATASET_ID.test(resource.id)) {
      continue;
    }
    const names = resource.columns_name ?? [];
    const fields = resource.columns_field_name ?? [];
    const types = resource.columns_datatype ?? [];
    const columns =
      names.length === fields.length
        ? names.map((name, i) => ({
            name,
            field: fields[i] ?? '',
            datatype: types.length === names.length ? (types[i] ?? null) : null,
          }))
        : [];
    results.push({
      domain,
      datasetId: resource.id,
      name: resource.name,
      attribution: blankToNull(resource.attribution),
      licence: blankToNull(metadata?.license),
      columns,
      updatedAt: blankToNull(resource.updatedAt),
    });
  }
  return results;
}

/** Reads a body into memory, refusing one larger than `max` bytes. */
export async function readBody(body: Readable, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += part.length;
    if (total > max) {
      throw new CatalogError('too_large');
    }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** One page (100 results from `offset`) of a catalog search for datasets matching `q`. */
export async function searchCatalog(
  ctx: Pick<RunContext, 'fetcher'>,
  { q, offset }: { readonly q: string; readonly offset: number },
): Promise<CatalogResult[]> {
  const read: { bytes: Buffer | null } = { bytes: null };
  const result = await ctx.fetcher.stream(
    {
      url: catalogUrl(q, offset),
      class: 'api',
      headers: { Accept: 'application/json' },
      maxBytes: CATALOG_MAX_BYTES,
    },
    async (body) => {
      read.bytes = await readBody(body, CATALOG_MAX_BYTES);
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new CatalogError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  if (result.status !== 200 || read.bytes === null) {
    throw new CatalogError('http_status');
  }
  let json: unknown;
  try {
    json = JSON.parse(read.bytes.toString('utf8'));
  } catch {
    throw new CatalogError('not_json');
  }
  return parseCatalogPage(json);
}
