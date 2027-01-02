import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BOfficeholder, BPerson, OwnerSaveEntry } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import type { RunContext } from '../../lib/runner.ts';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../../owner-saves/match.ts';
import { prepareMidwestHeldSeats } from '../../owner-saves/midwest-held-seats.ts';
import type { RosterHolding } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  HELD_EMPTY_SEATS_CONFIG,
  computeHeldSeatTermEnd,
  fillEmptySeatsFromHeldEntries,
  loadHeldEmptySeatsFromBucket,
  parseHeldEmptySeatsCsv,
  projectHeldEmptySeats,
  sanitizeHeldEmptySeatRow,
} from './midwest-held-seats-save.ts';
import type { HeldSeatOfficeSpec } from './midwest-held-seats-save.ts';

function makeContext(today = '2026-12-30'): RunContext {
  const bucket = createMemoryBucket();
  return fixtureContext({
    bucket,
    fetcher: fakeFetcher(bucket, {}),
    now: new Date(`${today}T12:00:00.000Z`),
  });
}

function existingHolding(officeKey: string, name: string): RosterHolding {
  const [first = 'Alex', last = 'Mercer'] = name.split(' ');
  return {
    kind: 'directory',
    directory: 'live-county-roster',
    officeKey,
    name,
    first,
    middle: null,
    last,
    suffix: null,
    seatLabel: null,
    since: null,
    termEnd: '2027-12-31',
    proof: {
      source_url: 'https://www.ohiosos.gov/elections/',
      quote: 'Live verified roster',
      confidence: 'high',
      checked_at: '2026-12-28T00:00:00.000Z',
    },
    sinceProof: null,
    termEndProof: null,
    website: null,
  };
}

describe('midwest-held-seats-save (private-bucket empty-seat loader)', () => {
  it('registers OH, IL, and MN owner-save items cleanly in data/owner-saves.yaml', async () => {
    const items = await loadOwnerSaves();
    for (const state of ['OH', 'IL', 'MN'] as const) {
      const cfg = HELD_EMPTY_SEATS_CONFIG[state];
      const name = `${cfg.filePrefix}-2026-12-30.json`;
      expect(matchSave(cfg.folder, name, items)?.id).toBe(cfg.itemId);
    }
  });

  it('computes statutory term ends for OH, IL, MN, and interest statements', () => {
    // Ohio 2023 trustees, mayors, council -> 2027-12-31
    expect(
      computeHeldSeatTermEnd({
        state: 'OH',
        officeSlug: 'oh-cedar-township-trustees',
        officeKind: 'township trustee',
        evidenceKind: 'election_results',
        electionYear: 2023,
        voteDate: '2023-11-07',
        explicitTermEnd: null,
        nextElection: null,
      }),
    ).toBe('2027-12-31');

    // Ohio 2025 trustees, mayors, council -> 2029-12-31
    expect(
      computeHeldSeatTermEnd({
        state: 'OH',
        officeSlug: 'oh-oak-village-mayor',
        officeKind: 'mayor',
        evidenceKind: 'election_results',
        electionYear: 2025,
        voteDate: '2025-11-04',
        explicitTermEnd: null,
        nextElection: null,
      }),
    ).toBe('2029-12-31');

    // Ohio 2023 fiscal officers -> 2028-03-31
    expect(
      computeHeldSeatTermEnd({
        state: 'OH',
        officeSlug: 'oh-cedar-township-fiscal-officer',
        officeKind: 'fiscal officer',
        evidenceKind: 'election_results',
        electionYear: 2023,
        voteDate: '2023-11-07',
        explicitTermEnd: null,
        nextElection: null,
      }),
    ).toBe('2028-03-31');

    // Illinois April 2023 winners -> spring 2027 (2027-05-01)
    expect(
      computeHeldSeatTermEnd({
        state: 'IL',
        officeSlug: 'il-maple-village-trustees',
        officeKind: 'village trustee',
        evidenceKind: 'election_results',
        electionYear: 2023,
        voteDate: '2023-04-04',
        explicitTermEnd: null,
        nextElection: null,
      }),
    ).toBe('2027-05-01');

    // Interest statements end on the next vote of the office (never fabricate a multi-year term)
    expect(
      computeHeldSeatTermEnd({
        state: 'IL',
        officeSlug: 'il-pine-city-council',
        officeKind: 'city council',
        evidenceKind: 'interest_statement',
        electionYear: 2023,
        voteDate: null,
        explicitTermEnd: '2029-12-31',
        nextElection: '2027-04-06',
      }),
    ).toBe('2027-04-06');

    // Minnesota entries without a term stay null
    expect(
      computeHeldSeatTermEnd({
        state: 'MN',
        officeSlug: 'mn-birch-township-supervisors',
        officeKind: 'township supervisor',
        evidenceKind: 'county_list',
        electionYear: null,
        voteDate: null,
        explicitTermEnd: null,
        nextElection: null,
      }),
    ).toBeNull();
  });

  it('strictly ignores load != yes, strips PII columns, requires https source_url and valid read_on', async () => {
    const csv = [
      'load,state,office_slug,name,source_url,read_on,evidence_kind,election_year,office_kind,source_note,email,phone,address',
      'yes,OH,oh-cedar-township-trustees,Morgan Reed,https://county.ohio.gov/2023-canvass.pdf,2026-12-20,election_results,2023,township trustee,2023 official canvass,person@example.invalid,555-123-4567,123 Main St',
      'no,OH,oh-cedar-township-trustees,Casey Lane,https://county.ohio.gov/2023-canvass.pdf,2026-12-20,election_results,2023,township trustee,Unverified draft,,,',
      ',OH,oh-cedar-township-trustees,Jordan Hale,https://county.ohio.gov/2023-canvass.pdf,2026-12-20,election_results,2023,township trustee,Blank load flag,,,',
      'yes,OH,oh-oak-village-mayor,Taylor Brooks,http://insecure.ohio.gov/list.html,2026-12-20,county_list,2025,mayor,Insecure HTTP must be rejected,,,',
      'yes,OH,oh-oak-village-mayor,Avery Shaw,https://county.ohio.gov/list.html,2027-06-01,county_list,2025,mayor,Future read_on must be rejected,,,',
      'yes,OH,oh-oak-village-mayor,Robin Hayes 555-999-1111,https://county.ohio.gov/list.html,2026-12-20,county_list,2025,mayor,Phone inside name must be rejected,,,',
      'yes,MN,mn-birch-township-supervisors,Drew Parker,https://county.mn.gov/townships.pdf,2026-12-18,county_list,,township supervisor,County township roster,,,',
    ].join('\n');

    const parsed = await parseHeldEmptySeatsCsv(Buffer.from(csv, 'utf8'), { today: '2026-12-30' });
    expect(parsed.skippedLoadNo).toBe(2);
    expect(parsed.skippedInvalid).toBe(3);
    expect(parsed.entries).toHaveLength(2);

    const [ohEntry, mnEntry] = parsed.entries;
    expect(ohEntry).toMatchObject({
      load: 'yes',
      state: 'OH',
      office_slug: 'oh-cedar-township-trustees',
      name: 'Morgan Reed',
      source_url: 'https://county.ohio.gov/2023-canvass.pdf',
      read_on: '2026-12-20',
      term_end: '2027-12-31',
    });
    // Ensure zero PII columns survived sanitization.
    expect(JSON.stringify(ohEntry)).not.toContain('example.invalid');
    expect(JSON.stringify(ohEntry)).not.toContain('555-123-4567');
    expect(JSON.stringify(ohEntry)).not.toContain('123 Main St');

    expect(mnEntry).toMatchObject({
      load: 'yes',
      state: 'MN',
      office_slug: 'mn-birch-township-supervisors',
      name: 'Drew Parker',
      term_end: null,
    });

    // Reject state/office_slug prefix mismatch.
    expect(
      sanitizeHeldEmptySeatRow(
        {
          load: 'yes',
          state: 'IL',
          office_slug: 'oh-wrong-state-mayor',
          name: 'Alex Mercer',
          source_url: 'https://county.il.gov/list.pdf',
          read_on: '2026-12-20',
        },
        { today: '2026-12-30' },
      ),
    ).toEqual({ status: 'skipped_invalid', reason: 'office_slug_state_mismatch' });
  });

  it('fills ONLY empty seats and NEVER overwrites existing live holdings or sitting officeholders', () => {
    const offices = new Map<string, HeldSeatOfficeSpec>([
      ['oh-cedar-township-trustees', { slug: 'oh-cedar-township-trustees', seats: 3 }],
      ['oh-oak-village-mayor', { slug: 'oh-oak-village-mayor', seats: 1 }],
      ['oh-pine-township-fiscal-officer', { slug: 'oh-pine-township-fiscal-officer', seats: 1 }],
    ]);

    const sanitize = (slug: string, name: string, year = 2023, kind = 'township trustee') => {
      const out = sanitizeHeldEmptySeatRow(
        {
          load: 'yes',
          state: 'OH',
          office_slug: slug,
          name,
          source_url: 'https://county.ohio.gov/2023-official.pdf',
          read_on: '2026-12-20',
          evidence_kind: 'election_results',
          election_year: year,
          office_kind: kind,
        },
        { today: '2026-12-30' },
      );
      if (out.status !== 'accepted') throw new Error('expected accepted synthetic entry');
      return out.entry;
    };

    const existingHoldings: RosterHolding[] = [
      // Mayor seat (1/1) is already occupied by a live reader -> MUST NOT be overwritten.
      existingHolding('oh-oak-village-mayor', 'Samira Patel'),
      // Trustees board (1/3) has 1 live holder -> only 2 empty seats remain.
      existingHolding('oh-cedar-township-trustees', 'Alex Mercer'),
    ];

    // Fiscal officer seat (1/1) is already occupied in active `officeholders` -> MUST NOT be overwritten.
    const activeOfficeholders: BOfficeholder[] = [
      {
        source_key: 'oh:fiscal:1',
        office_key: 'oh-pine-township-fiscal-officer',
        person_key: 'person:existing-fiscal',
        since: '2024-04-01',
        until: null,
        term_end: '2028-03-31',
        seat_label: null,
      } as BOfficeholder,
    ];
    const existingPeople = new Map<string, BPerson>([
      [
        'person:existing-fiscal',
        {
          source_key: 'person:existing-fiscal',
          name: 'Jamie Cole',
          first_name: 'Jamie',
          last_name: 'Cole',
        } as BPerson,
      ],
    ]);

    const entries = [
      sanitize('oh-oak-village-mayor', 'Morgan Reed', 2025, 'mayor'),
      sanitize('oh-pine-township-fiscal-officer', 'Casey Lane', 2023, 'fiscal officer'),
      // Duplicate of existing live trustee -> skipped.
      sanitize('oh-cedar-township-trustees', 'Alex Mercer'),
      // Two new trustees fill the 2 remaining empty seats.
      sanitize('oh-cedar-township-trustees', 'Jordan Hale'),
      sanitize('oh-cedar-township-trustees', 'Taylor Brooks'),
      // Fourth trustee exceeds 3-seat capacity -> skipped!
      sanitize('oh-cedar-township-trustees', 'Robin Hayes'),
    ];

    const result = fillEmptySeatsFromHeldEntries({
      entries,
      offices,
      existingHoldings,
      existingOfficeholders: activeOfficeholders,
      existingPeople,
      today: '2026-12-30',
    });

    expect(result.stats).toEqual({
      offered: 6,
      filled: 2,
      skippedOccupied: 4,
      skippedLoadNo: 0,
      skippedInvalid: 0,
      skippedExpired: 0,
      skippedUnknownOffice: 0,
      missingBucketObject: false,
    });
    expect(result.holdings.map((h) => [h.officeKey, h.name, h.termEnd])).toEqual([
      ['oh-cedar-township-trustees', 'Jordan Hale', '2027-12-31'],
      ['oh-cedar-township-trustees', 'Taylor Brooks', '2027-12-31'],
    ]);
  });

  it('degrades cleanly when no private bucket object is uploaded yet', async () => {
    const ctx = makeContext('2026-12-30');
    const offices = new Map<string, HeldSeatOfficeSpec>([
      ['il-maple-village-trustees', { slug: 'il-maple-village-trustees', seats: 6 }],
    ]);

    const result = await loadHeldEmptySeatsFromBucket(ctx, {
      state: 'IL',
      offices,
      existingHoldings: [],
    });
    expect(result.holdings).toEqual([]);
    expect(result.stats.missingBucketObject).toBe(true);
    expect(result.stats.filled).toBe(0);
    expect(result.stats.offered).toBe(0);
  });

  it('loads verified private-bucket owner-saves JSON projection and private CSV cleanly', async () => {
    const ctx = makeContext('2026-12-30');
    const offices = new Map<string, HeldSeatOfficeSpec>([
      ['oh-cedar-township-trustees', { slug: 'oh-cedar-township-trustees', seats: 3 }],
      ['il-maple-village-trustees', { slug: 'il-maple-village-trustees', seats: 2 }],
    ]);

    // 1. Owner-saves index verified JSON projection for OH.
    const ohEntry = sanitizeHeldEmptySeatRow(
      {
        load: 'yes',
        state: 'OH',
        office_slug: 'oh-cedar-township-trustees',
        name: 'Avery Shaw',
        source_url: 'https://county.ohio.gov/canvass-2023.pdf',
        read_on: '2026-12-22',
        evidence_kind: 'election_results',
        election_year: 2023,
        office_kind: 'township trustee',
      },
      { today: '2026-12-30' },
    );
    if (ohEntry.status !== 'accepted') throw new Error('expected accepted');
    const projected = projectHeldEmptySeats(
      'OH',
      [ohEntry.entry],
      new Date('2026-12-28T10:00:00Z'),
    );
    if (projected === null) throw new Error('expected projection');
    const sha256 = createHash('sha256').update(projected.body).digest('hex');
    const saveId = saveIdOf(sha256);

    await ctx.bucket.putBytes(
      bucketKeys.ownerSave(HELD_EMPTY_SEATS_CONFIG.OH.folder, saveId, 'json'),
      projected.body,
      'application/json',
    );
    const saveEntry: OwnerSaveEntry = {
      version: 1,
      folder: HELD_EMPTY_SEATS_CONFIG.OH.folder,
      save_id: saveId,
      name: projected.name,
      sha256,
      bytes: projected.body.length,
      content_type: 'application/json',
      via: 'folder',
      saved_at: '2026-12-29T00:00:00.000Z',
      item_id: HELD_EMPTY_SEATS_CONFIG.OH.itemId,
      seeded: null,
      seed_error: null,
    };
    await writeOwnerSavesIndex(
      ctx,
      buildOwnerSavesIndex({ now: ctx.now, previous: null, saves: [saveEntry], unmatched: [] }),
    );

    const ohLoaded = await loadHeldEmptySeatsFromBucket(ctx, {
      state: 'OH',
      offices,
      existingHoldings: [],
    });
    expect(ohLoaded.stats.missingBucketObject).toBe(false);
    expect(ohLoaded.stats.filled).toBe(1);
    expect(ohLoaded.holdings[0]?.name).toBe('Avery Shaw');
    expect(ohLoaded.holdings[0]?.termEnd).toBe('2027-12-31');

    // 2. Direct private bucket CSV for IL (ignoring load=no and preserving occupied seats).
    const ilCsv = [
      'load,state,office_slug,name,source_url,read_on,evidence_kind,vote_date,office_kind',
      'yes,IL,il-maple-village-trustees,Morgan Reed,https://county.il.gov/april-2023.pdf,2026-12-22,election_results,2023-04-04,village trustee',
      'no,IL,il-maple-village-trustees,Casey Lane,https://county.il.gov/april-2023.pdf,2026-12-22,election_results,2023-04-04,village trustee',
    ].join('\n');
    await ctx.bucket.putBytes(
      'owner-saves/il-held-seats/private-table.csv',
      Buffer.from(ilCsv, 'utf8'),
      'text/csv',
    );
    const ilLoaded = await loadHeldEmptySeatsFromBucket(ctx, {
      state: 'IL',
      offices,
      existingHoldings: [],
      bucketKey: 'owner-saves/il-held-seats/private-table.csv',
    });
    expect(ilLoaded.stats.missingBucketObject).toBe(false);
    expect(ilLoaded.stats.skippedLoadNo).toBe(1);
    expect(ilLoaded.stats.filled).toBe(1);
    expect(ilLoaded.holdings[0]?.name).toBe('Morgan Reed');
    expect(ilLoaded.holdings[0]?.termEnd).toBe('2027-05-01');
  });

  it('local preparer CLI writes contact-free per-state JSON projections outside the repo', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'midwest-held-seats-test-'));
    const outDir = join(workDir, 'owner-saves');
    const csvPath = join(workDir, 'private-table.csv');
    try {
      const { mkdir } = await import('node:fs/promises');
      await mkdir(outDir, { recursive: true });
      await writeFile(
        csvPath,
        [
          'load,state,office_slug,name,source_url,read_on,evidence_kind,election_year,office_kind,email',
          'yes,OH,oh-cedar-township-trustees,Morgan Reed,https://county.ohio.gov/2023.pdf,2026-12-20,election_results,2023,township trustee,secret@example.invalid',
          'no,OH,oh-cedar-township-trustees,Casey Lane,https://county.ohio.gov/2023.pdf,2026-12-20,election_results,2023,township trustee,',
          'yes,MN,mn-birch-township-supervisors,Jordan Hale,https://county.mn.gov/townships.pdf,2026-12-20,county_list,,township supervisor,',
        ].join('\n'),
        'utf8',
      );
      const report = await prepareMidwestHeldSeats(
        csvPath,
        outDir,
        new Date('2026-12-30T12:00:00Z'),
      );
      expect(report).toEqual({
        states: ['OH', 'MN'],
        offered: 2,
        skipped_load_no: 1,
        skipped_invalid: 0,
        by_state: { OH: 1, IL: 0, MN: 1 },
      });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
