import { describe, expect, it } from 'vitest';
import {
  CandidateFindingRowSchema,
  HolderRowSchema,
  NoticeRowSchema,
  PageIndexRowSchema,
  UnitRowSchema,
} from './stage6-files.ts';
import { fixtureSha } from './queue.fixtures.ts';

const PAGE_INDEX_ROW = {
  url: 'https://fixture.example.gov/zz/council',
  host: 'fixture.example.gov',
  jurisdiction_key: 'census:000001',
  kind: 'html',
  status: 200,
  etag: '"fixture-etag"',
  last_modified: null,
  raw_sha256: fixtureSha('raw'),
  text_sha256: fixtureSha('text'),
  fetched_at: '2026-11-20T15:00:00.000Z',
  checked_at: '2026-11-20T15:00:00.000Z',
  selected: true,
  reason: 'keyword',
};
const UNIT_ROW = {
  unit_sha256: fixtureSha('unit'),
  page_text_sha256: fixtureSha('text'),
  url: 'https://fixture.example.gov/zz/council',
  jurisdiction_key: 'census:000001',
  page_kind: 'site',
  content: 'text',
  part: 1,
  parts: 2,
};
const NOTICE_ROW = {
  ref_kind: 'contest',
  ref_key: 'contest|2027-11-02|general|nonpartisan|jur:census:000001',
  unit_sha256: fixtureSha('unit'),
  url: 'https://fixture.example.gov/zz/election-notice',
  field: 'filing_closes',
  value: '2027-08-13',
  election_date: null,
  evidence_kind: 'notice',
  quote: 'Filing closes August 13, 2027 at noon.',
  checked_at: '2026-11-20T15:00:00.000Z',
};
const HOLDER_ROW = {
  office_key: 'zz-fixture-city-council',
  name: 'Fixture Person',
  unit_sha256: fixtureSha('unit'),
  url: 'https://fixture.example.gov/zz/council',
  quote: 'Council member Fixture Person',
  evidence_kind: 'page',
  checked_at: '2026-11-20T15:00:00.000Z',
};

const CANDIDATE_ROW = {
  office_slug: 'zz-fixture-city-council',
  name: 'Fixture Person',
  page_url: 'https://fixture.example.gov/zz/sample-ballot',
  page_kind: 'notice',
  page_title: null,
  quote: 'City Council: Fixture Person',
  evidence: 'page_two_pass',
  checked_at: '2026-11-20T15:00:00.000Z',
};

describe('stage 6 file schemas', () => {
  it('each schema accepts its hand-written row and refuses an extra key', () => {
    const cases = [
      [PageIndexRowSchema, PAGE_INDEX_ROW],
      [UnitRowSchema, UNIT_ROW],
      [NoticeRowSchema, NOTICE_ROW],
      [HolderRowSchema, HOLDER_ROW],
      [CandidateFindingRowSchema, CANDIDATE_ROW],
    ] as const;
    for (const [schema, row] of cases) {
      expect(schema.safeParse(row).success).toBe(true);
      expect(schema.safeParse({ ...row, extra: 'x' }).success).toBe(false);
    }
  });

  it('refuses a value outside its bounds', () => {
    expect(
      PageIndexRowSchema.safeParse({ ...PAGE_INDEX_ROW, host: 'Fixture.Example.gov' }).success,
    ).toBe(false);
    const normalized999 = PageIndexRowSchema.safeParse({ ...PAGE_INDEX_ROW, status: 999 });
    expect(normalized999.success).toBe(true);
    if (normalized999.success) expect(normalized999.data.status).toBeNull();
    expect(PageIndexRowSchema.safeParse({ ...PAGE_INDEX_ROW, status: 200.5 }).success).toBe(false);
    expect(UnitRowSchema.safeParse({ ...UNIT_ROW, part: 0 }).success).toBe(false);
    expect(NoticeRowSchema.safeParse({ ...NOTICE_ROW, field: 'seats' }).success).toBe(false);
    expect(
      NoticeRowSchema.safeParse({ ...NOTICE_ROW, url: 'http://fixture.example.gov/x' }).success,
    ).toBe(false);
    expect(HolderRowSchema.safeParse({ ...HOLDER_ROW, office_key: 'Not A Slug' }).success).toBe(
      false,
    );
    // A candidate row is two-pass only, and its name at most 120 characters.
    expect(
      CandidateFindingRowSchema.safeParse({ ...CANDIDATE_ROW, evidence: 'page' }).success,
    ).toBe(false);
    expect(
      CandidateFindingRowSchema.safeParse({ ...CANDIDATE_ROW, name: `Fixture ${'x'.repeat(120)}` })
        .success,
    ).toBe(false);
  });
});
