import { createHash } from 'node:crypto';
import { BJurisdictionSchema, OwnerSavesIndexSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { loadSources } from '../../lib/data-files.ts';
import { writeXlsx } from '../../lib/xlsx.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  PA_DOS_CANDIDATE_DB_ITEM_ID,
  PA_DOS_CANDIDATE_DB_URL,
  PA_STATE_COMMITTEE,
  normalizePaCounty,
  paStateCommitteePeriod,
  parsePaStateCommitteeExport,
  readPaStateCommittee,
} from './pa-state-committee.ts';
import { rowCarriesContact } from './types.ts';

const DAY = '2026-12-27';
const SAVED_AT = '2026-12-20T18:00:00.000Z';

function sha(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function makeRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    CandidateName: 'RIVERA, ALEX M',
    OfficeName: 'MEMBER OF DEMOCRATIC STATE COMMITTEE',
    PartyName: 'Democratic',
    CountyName: 'Montgomery',
    PrimaryResult: true,
    CandidateStatusValue: 'Approved',
    ElectionName: '2026 General Primary',
    Municipality: 'NORRISTOWN BORO',
    Address: '123 Private Ln, Norristown, PA 19401',
    Email: 'private@example.test',
    Phone: '555-0199',
    ...overrides,
  };
}

describe('Pennsylvania State Committee owner-save reader', () => {
  it('is registered in sources.yaml and wired as the consumer of pa-dos-candidate-database', async () => {
    const [sources, ownerSaves] = await Promise.all([loadSources(), loadOwnerSaves()]);
    expect(sources.find((s) => s.id === PA_STATE_COMMITTEE.key)).toMatchObject({
      state: 'PA',
      url: PA_DOS_CANDIDATE_DB_URL,
      cadence: 'monthly',
    });
    expect(ownerSaves.find((item) => item.id === PA_DOS_CANDIDATE_DB_ITEM_ID)).toMatchObject({
      state: 'PA',
      folder: 'pa',
      consumer: { workflow: 'pipeline-local.yml', job: 'local-bodies' },
    });
  });

  it('normalizes county names including the Green -> Greene spelling variant', () => {
    expect(normalizePaCounty('Green')).toBe('Greene');
    expect(normalizePaCounty('Montgomery County')).toBe('Montgomery');
    expect(normalizePaCounty('MCKEAN')).toBe('McKean');
    expect(normalizePaCounty('Unknown County')).toBeNull();
  });

  it('parses JSON exports, strips residence/contact fields, holds Berks Republican conflict, and filters non-winners', () => {
    const payload = [
      makeRecord({
        CandidateName: 'RIVERA, ALEX M',
        CountyName: 'Montgomery',
        PartyName: 'Democratic',
      }),
      makeRecord({
        CandidateName: 'PATEL, MORGAN',
        CountyName: 'Green',
        PartyName: 'Republican',
        OfficeName: 'MEMBER OF REPUBLICAN STATE COMMITTEE',
      }),
      // Non-winner must be excluded.
      makeRecord({ CandidateName: 'CHEN, JORDAN', PrimaryResult: false }),
      // Non-state-committee contest must be excluded.
      makeRecord({
        CandidateName: 'BROOKS, DANA',
        OfficeName: 'REPRESENTATIVE IN THE GENERAL ASSEMBLY',
      }),
      // Withdrawn candidate must be excluded.
      makeRecord({ CandidateName: 'REED, JAMIE', CandidateStatusValue: 'Withdrawn' }),
      // Berks Republican state committee is held pending certified county canvass reconciliation.
      makeRecord({
        CandidateName: 'HELD, CASEY',
        CountyName: 'Berks',
        PartyName: 'Republican',
        OfficeName: 'MEMBER OF REPUBLICAN STATE COMMITTEE',
      }),
      // Berks Democratic state committee is NOT held.
      makeRecord({
        CandidateName: 'KEPT, TAYLOR',
        CountyName: 'Berks',
        PartyName: 'Democratic',
        OfficeName: 'MEMBER OF DEMOCRATIC STATE COMMITTEE',
      }),
      // Duplicate person in the same county+party is withheld.
      makeRecord({
        CandidateName: 'DUPLICATE, SAM',
        CountyName: 'Chester',
        PartyName: 'Democratic',
      }),
      makeRecord({
        CandidateName: 'DUPLICATE, SAM A',
        CountyName: 'Chester',
        PartyName: 'Democratic',
      }),
    ];

    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const read = parsePaStateCommitteeExport(bytes, { readOn: DAY, savedAt: SAVED_AT });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.rows.map((r) => [r.unit.name, r.holder?.full, r.party])).toEqual([
      ['Montgomery County Democratic Party', 'Alex M Rivera', 'democratic'],
      ['Greene County Republican Party', 'Morgan Patel', 'republican'],
      ['Berks County Democratic Party', 'Taylor Kept', 'democratic'],
    ]);
    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.officeTitle).toBe('Member of State Committee');
      expect(row.termStart).toBe('2026-05-19');
      expect(row.termEnd).toBe('2030-05-21');
      expect(row.asOf).toBe('2026-05-19');
      expect(row.savedAt).toBe(SAVED_AT);
    }
    const serialized = JSON.stringify(read.rows);
    for (const privateMarker of [
      'NORRISTOWN',
      '123 Private Ln',
      'private@example.test',
      '555-0199',
    ]) {
      expect(serialized).not.toContain(privateMarker);
    }
  });

  it('parses XLSX, CSV, and embedded HTML dataJson exports cleanly', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Sheet1',
        rows: [
          ['Election Info'],
          [
            'Name',
            'Office',
            'District Name',
            'Party',
            'Municipality',
            'County',
            'Primary Win',
            'General Win',
            'View',
          ],
          [
            'LOPEZ, CASEY',
            'MEMBER OF DEMOCRATIC STATE COMMITTEE',
            'Chester County',
            'Democratic',
            'WEST CHESTER BORO',
            'Chester',
            'Y',
            '',
            'View',
          ],
          [
            'KIM, DEVON',
            'MEMBER OF DEMOCRATIC STATE COMMITTEE',
            'Chester County',
            'Democratic',
            'WEST CHESTER BORO',
            'Chester',
            '',
            '',
            'View',
          ],
        ],
      },
    ]);
    const xlsxRead = parsePaStateCommitteeExport(workbook, { readOn: DAY });
    expect(xlsxRead.kind).toBe('ok');
    if (xlsxRead.kind === 'ok') {
      expect(xlsxRead.rows).toHaveLength(1);
      expect(xlsxRead.rows[0]?.holder?.full).toBe('Casey Lopez');
      expect(JSON.stringify(xlsxRead.rows)).not.toContain('WEST CHESTER');
    }

    const html = `<html><body><script>var dataJson = ${JSON.stringify([makeRecord()])};</script></body></html>`;
    const htmlRead = parsePaStateCommitteeExport(new TextEncoder().encode(html), { readOn: DAY });
    expect(htmlRead.kind).toBe('ok');
    if (htmlRead.kind === 'ok') expect(htmlRead.rows).toHaveLength(1);

    const csv = [
      'CandidateName,OfficeName,PartyName,CountyName,PrimaryResult,Address',
      '"OKAFOR, SAM",MEMBER OF REPUBLICAN STATE COMMITTEE,Republican,Lancaster,true,999 Secret Rd',
    ].join('\n');
    const csvRead = parsePaStateCommitteeExport(new TextEncoder().encode(csv), { readOn: DAY });
    expect(csvRead.kind).toBe('ok');
    if (csvRead.kind === 'ok') {
      expect(csvRead.rows).toHaveLength(1);
      expect(csvRead.rows[0]?.unit.name).toBe('Lancaster County Republican Party');
      expect(JSON.stringify(csvRead.rows)).not.toContain('999 Secret Rd');
    }
  });

  it('reads from the verified owner-saves bucket entry and returns refused when absent', async () => {
    const bucket = createMemoryBucket();
    const ctxEmpty = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date(`${DAY}T12:00:00.000Z`),
    });
    const missing = await readPaStateCommittee(ctxEmpty);
    expect(missing).toEqual({
      kind: 'refused',
      directory: PA_STATE_COMMITTEE.key,
      url: PA_DOS_CANDIDATE_DB_URL,
      status: null,
    });

    const bytes = new TextEncoder().encode(JSON.stringify([makeRecord()]));
    const digest = sha(bytes);
    const saveId = saveIdOf(digest);
    const objectKey = bucketKeys.ownerSave('pa', saveId, 'json');
    await bucket.putBytes(objectKey, bytes, 'application/json');
    await bucket.putJson(
      bucketKeys.ownerSavesIndex(),
      {
        version: 1,
        generated_at: `${DAY}T10:00:00.000Z`,
        previous_generated_at: null,
        new_since_previous: 1,
        unmatched_local: [],
        saves: [
          {
            version: 1,
            save_id: saveId,
            item_id: PA_DOS_CANDIDATE_DB_ITEM_ID,
            folder: 'pa',
            name: 'pa-dos-candidate-database-2026.json',
            sha256: digest,
            bytes: bytes.byteLength,
            content_type: 'application/json',
            saved_at: SAVED_AT,
            via: 'folder',
            seeded: null,
            seed_error: null,
          },
        ],
      },
      OwnerSavesIndexSchema,
    );

    const read = await readPaStateCommittee(ctxEmpty);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0]?.readOn).toBe('2026-12-20');
      expect(read.rows[0]?.savedAt).toBe(SAVED_AT);
    }

    expect(paStateCommitteePeriod('2026-05-19')).toBe(false);
    expect(paStateCommitteePeriod('2026-05-20')).toBe(true);
    expect(paStateCommitteePeriod('2030-05-22')).toBe(false);
  });

  it('places and seats all 46 Philadelphia Democratic State Committee winners on the unsized party office', () => {
    const tag = (n: number) =>
      String.fromCharCode(65 + Math.floor(n / 26)) + String.fromCharCode(97 + (n % 26));
    const records = Array.from({ length: 46 }, (_, i) =>
      makeRecord({
        CandidateName: `PHILA${tag(i).toUpperCase()}, MEMBER${tag(i).toUpperCase()}`,
        CountyName: 'Philadelphia',
        PartyName: 'Democratic',
      }),
    );
    const read = parsePaStateCommitteeExport(new TextEncoder().encode(JSON.stringify(records)), {
      readOn: DAY,
      savedAt: SAVED_AT,
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(46);

    const holders = read.rows
      .map((r) => directoryHolderOf(r))
      .filter((h): h is NonNullable<typeof h> => h !== null);
    expect(holders).toHaveLength(46);

    const unit = BJurisdictionSchema.parse({
      source_key: 'party:PA:42101:democratic',
      kind: 'party',
      name: 'Philadelphia County Democratic Party',
      state: 'PA',
      census_id: null,
      parent_key: null,
      population: null,
      website: null,
      timezone: 'America/New_York',
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const slug = 'pa-philadelphia-county-democratic-party-member-of-state-committee';
    const placed = placeDirectoryRows({
      rows: holders,
      units: [unit],
      offices: [
        {
          slug,
          jurisdictionKey: unit.source_key,
          officeTypeId: 'party-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          slug,
          {
            title: 'Philadelphia County Democratic Party Member of State Committee',
            placeholder: true,
            partisan: true,
          },
        ],
      ]),
      today: DAY,
      checkedAt: `${DAY}T12:00:00.000Z`,
      outcomes: { [PA_STATE_COMMITTEE.key]: 'ok' },
    });
    expect(placed.holdings).toHaveLength(46);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: placed.holdings,
      seats: new Map([[slug, 1]]),
      placeholderBodies: new Set([slug]),
      placeholderPartyBodies: new Set([slug]),
      derived: [],
    });
    expect(merged.officeholders.filter((h) => h.office_key === slug)).toHaveLength(46);
  });
});
