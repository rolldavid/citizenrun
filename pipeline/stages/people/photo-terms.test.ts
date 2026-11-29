import { beforeAll, describe, expect, it } from 'vitest';
import type { HolderRow } from '../../extract/stage6-files.ts';
import { loadParties } from '../../lib/data-files.ts';
import type { PartiesFile } from '../../lib/data-files.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { s09Context, scriptFetcher, zzStatewideRef } from '../../__fixtures__/s09/zz-s09.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import { buildHolders } from './holders.ts';
import { photoTermsFor } from './photo-terms.ts';
import type { PhotoTermsEntry } from './photo-terms.ts';
import { resolvePhotos } from './photos.ts';

const SLUG = 'zz-fixture-county-board-of-commissioners';
const JURISDICTION = 'census:990001';
const TERMS: PhotoTermsEntry = {
  jurisdiction_key: JURISDICTION,
  host: 'example.test',
  terms_url: 'https://example.test/zz/terms',
  quote: 'Fixture terms quote.',
  retrieved_on: '2026-11-01',
};

let parties: PartiesFile;

beforeAll(async () => {
  parties = await loadParties();
});

const REF = OfficeRefRowSchema.parse({
  ...zzStatewideRef('county-commission', 'county-commission', 3),
  slug: SLUG,
  identity: `${JURISDICTION}|${SLUG}|${JURISDICTION}`,
  template_key: null,
  jurisdiction_key: JURISDICTION,
  jurisdiction_kind: 'county',
  district_key: 'tiger:county:99001',
  partisan: false,
});

const ROW: HolderRow = {
  office_key: SLUG,
  name: 'Fixture Ann Alder',
  unit_sha256: 'a'.repeat(64),
  url: 'https://example.test/zz/roster',
  quote: 'Fixture roster quote.',
  evidence_kind: 'page',
  checked_at: '2026-11-20T00:00:00.000Z',
};

async function run(photoTerms: readonly PhotoTermsEntry[]) {
  const out = buildHolders({
    state: 'ZZ',
    today: '2026-11-26',
    now: new Date('2026-11-26T15:00:00.000Z'),
    knownPeople: [],
    knownSources: [],
    coopPeople: [],
    template: null,
    officeRefs: [REF],
    executives: [],
    wikidata: new Map(),
    parties,
    holderRows: [ROW],
    photoTerms,
  });
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, () => undefined);
  const outcomes = await resolvePhotos(
    s09Context(bucket, fetcher),
    out.candidates,
    new Map(),
    null,
  );
  return { out, outcomes, fetcher };
}

describe('the photo_terms.yaml gate', () => {
  it('no entry, no photo and no request', async () => {
    expect(photoTermsFor(JURISDICTION, [])).toBeNull();
    const { out, outcomes, fetcher } = await run([]);
    expect(out.people.map((p) => [p.source_key, p.photo])).toEqual([
      [`roster:${SLUG}:fixture alder`, null],
    ]);
    expect(out.candidates).toEqual([]);
    expect(outcomes).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
    expect(out.counts['photo_terms_unsupported']).toBe(0);
  });

  it('an entry is counted unsupported and gives no photo', async () => {
    expect(photoTermsFor(JURISDICTION, [TERMS])).toEqual(TERMS);
    expect(photoTermsFor('census:990002', [TERMS])).toBeNull();
    const { out, fetcher } = await run([TERMS]);
    expect(out.counts['photo_terms_unsupported']).toBe(1);
    expect(out.people.every((p) => p.photo === null)).toBe(true);
    expect(out.candidates).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
  });
});
