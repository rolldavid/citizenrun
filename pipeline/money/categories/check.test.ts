import { beforeAll, describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../../sources/dataset.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { basisRefs, checkCategoryFiles } from './check.ts';

const PAGE = 'https://www.census.gov/naics/fixture-page.html';
const QUOTE = 'Fixture Sector Title';
const FEC_QUOTE = 'Fixture committee type explanation';

let committed: CategoryFiles;
let sources: readonly SourceEntry[];

beforeAll(async () => {
  committed = await loadCategoryFiles();
  sources = await loadSources();
});

/** Two categories, one employer rule and one transaction type, each citing a fixture page. */
function fixtureFiles(): CategoryFiles {
  const [first, second] = committed.scheme.categories;
  const [rule] = committed.rules.employer_rules;
  if (first === undefined || second === undefined || rule === undefined) {
    throw new Error('the committed files are empty');
  }
  return {
    ...committed,
    scheme: {
      ...committed.scheme,
      categories: [
        { ...first, basis: { ...first.basis, quote: QUOTE, url: PAGE } },
        {
          ...second,
          basis: { ...second.basis, quote: 'A quote the page does not hold', url: PAGE },
        },
      ],
    },
    rules: {
      ...committed.rules,
      status_rules: [],
      employer_rules: [
        { ...rule, basis: { ...rule.basis, quote: QUOTE.toUpperCase(), url: PAGE } },
      ],
      occupation_rules: [],
      indiv_transaction_types: { include: [{ code: '15', description: FEC_QUOTE }], exclude: [] },
    },
    employers: {
      employers: [
        {
          key: 'emp:fixture-employer-1',
          spellings: ['FIXTURE EMPLOYER 1'],
          code: 'naics-52',
          basis: { url: 'https://www.example.org/about', quote: QUOTE, read_on: '2026-12-15' },
          parent: null,
          parent_basis: null,
        },
      ],
    },
  };
}

/** Stores `html` as a basis edition of `source`, as a fetched document is stored. */
async function storeBasis(
  bucket: DataBucket,
  source: string,
  edition: string,
  url: string,
  html: string,
): Promise<void> {
  const bytes = new TextEncoder().encode(html);
  const written = await bucket.putBytes(
    bucketKeys.dataset(source, edition, 'page.html'),
    bytes,
    'text/html',
  );
  await bucket.putJson(
    bucketKeys.dataset(source, edition, EDITION_RECORD_FILE),
    {
      dataset: source,
      edition,
      downloaded_on: edition.slice('basis-'.length),
      source_url: url,
      seeded: false,
      files: [
        {
          name: 'page.html',
          url,
          sha256: written.sha256,
          bytes: written.bytes,
          etag: null,
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
}

/** A context whose fetcher counts every call and refuses it. */
function context(bucket: DataBucket): {
  bucket: DataBucket;
  fetcher: Fetcher;
  calls: () => number;
} {
  let calls = 0;
  const refuse = (): Promise<never> => {
    calls += 1;
    return Promise.reject(new Error('no request may be made'));
  };
  return {
    bucket,
    fetcher: { fetch: refuse, download: refuse, stream: refuse },
    calls: () => calls,
  };
}

describe('checkCategoryFiles', () => {
  it('a quote present grounds', async () => {
    const bucket = createMemoryBucket();
    await storeBasis(
      bucket,
      'census-naics-2022',
      'basis-2026-12-15',
      PAGE,
      `<p>11 &nbsp;${QUOTE}</p>`,
    );
    // The employer rule cites the index file's source.
    await storeBasis(
      bucket,
      'census-naics-index-2022',
      'basis-2026-12-15',
      PAGE,
      `<p>${QUOTE}</p>`,
    );
    const types = sourceUrl('fec-transaction-types');
    await storeBasis(
      bucket,
      'fec-transaction-types',
      'basis-2026-12-15',
      types,
      `<td>${FEC_QUOTE}</td>`,
    );
    const ctx = context(bucket);
    const result = await checkCategoryFiles(ctx, { files: fixtureFiles(), sources });
    // The first category, the employer rule (case is folded) and the transaction type ground.
    expect(result.grounded).toBe(3);
    expect(result.failures.map((f) => f.id)).not.toContain(committed.scheme.categories[0]?.code);
  });

  it('a quote absent fails with the file and id', async () => {
    const bucket = createMemoryBucket();
    await storeBasis(bucket, 'census-naics-2022', 'basis-2026-12-15', PAGE, `<p>${QUOTE}</p>`);
    const result = await checkCategoryFiles(context(bucket), { files: fixtureFiles(), sources });
    expect(result.failures).toContainEqual({
      file: 'funding/donor-categories.yaml',
      id: committed.scheme.categories[1]?.code,
      reason: 'not_found',
    });
    // Nothing stored for the transaction types, and an employer's page has no source to read.
    expect(result.failures).toContainEqual({
      file: 'funding/donor-category-rules.yaml',
      id: 'indiv_transaction_types.15',
      reason: 'not_stored',
    });
    expect(result.failures).toContainEqual({
      file: 'funding/employers.yaml',
      id: 'emp:fixture-employer-1',
      reason: 'not_stored',
    });
    expect(JSON.stringify(result)).not.toContain(QUOTE);
  });

  it('the newest basis edition that holds the URL is read', async () => {
    const bucket = createMemoryBucket();
    await storeBasis(bucket, 'census-naics-2022', 'basis-2026-11-01', PAGE, `<p>${QUOTE}</p>`);
    await storeBasis(
      bucket,
      'census-naics-2022',
      'basis-2026-12-15',
      PAGE,
      '<p>A revised page</p>',
    );
    const result = await checkCategoryFiles(context(bucket), { files: fixtureFiles(), sources });
    expect(result.failures).toContainEqual({
      file: 'funding/donor-categories.yaml',
      id: committed.scheme.categories[0]?.code,
      reason: 'not_found',
    });
  });

  it('no request is made', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    const result = await checkCategoryFiles(ctx, { files: committed, sources });
    expect(ctx.calls()).toBe(0);
    // With nothing stored every quote fails, and none is grounded by a fetch.
    expect(result.grounded).toBe(0);
    expect(result.failures).toHaveLength(result.quotes);
    expect(result.failures.every((f) => f.reason === 'not_stored')).toBe(true);
  });

  it('every quote of the committed files is listed once with a concrete URL', () => {
    const refs = basisRefs(committed, sources);
    const types = committed.rules.indiv_transaction_types;
    expect(refs).toHaveLength(
      committed.scheme.categories.length +
        committed.rules.status_rules.length +
        committed.rules.employer_rules.length +
        committed.rules.occupation_rules.length +
        types.include.length +
        types.exclude.length,
    );
    expect(refs.every((ref) => ref.url?.startsWith('https://') === true)).toBe(true);
  });
});

function sourceUrl(id: string): string {
  const entry = sources.find((source) => source.id === id);
  if (entry === undefined) throw new Error(`no source ${id}`);
  return entry.url;
}
