import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import {
  filingsRunContext,
  memoryBucket,
  parseContextFromFile,
  writeStageOutput,
} from '../testing/filings.ts';
import { hasOpenFilingWindow, loadParseContext } from './context.ts';
import type { ParseContext } from './types.ts';

const OFFICE = 'zz-fixture-county-commissioner';
const ELECTION = `${OFFICE}|2027-11-02|general|`;

async function seeded() {
  const bucket = memoryBucket();
  await writeStageOutput(bucket, 's01-base', 'ZZ', {
    jurisdictions: [
      {
        source_key: 'state:ZZ',
        kind: 'state',
        name: 'Fixture State',
        parent_key: null,
        population: 10,
      },
      {
        source_key: 'census:000001',
        kind: 'county',
        name: 'Fixture County',
        parent_key: 'state:ZZ',
        population: 5,
      },
    ],
    districts: [
      {
        source_key: 'tiger:county:99001',
        jurisdiction_key: 'census:000001',
        name: 'Fixture County',
        level: 'county',
      },
    ],
  });
  await writeStageOutput(bucket, 's02-coops', 'ZZ', {
    jurisdictions: [
      {
        source_key: 'census:000001',
        kind: 'county',
        name: 'Fixture County Again',
        parent_key: null,
      },
      { source_key: 'coop:99999', kind: 'coop', name: 'Fixture Cooperative', parent_key: null },
    ],
    districts: [],
  });
  await writeStageOutput(bucket, 's04-expand', 'ZZ', {
    jurisdictions: [
      {
        source_key: 'party:ZZ:99001:democratic',
        kind: 'party',
        name: 'Fixture County Democratic Party',
        parent_key: 'census:000001',
      },
    ],
    districts: [
      {
        source_key: 'parent_fallback:census:000001:district-1',
        jurisdiction_key: 'census:000001',
        name: 'District 1',
      },
    ],
    offices: [
      {
        source_key: OFFICE,
        slug: OFFICE,
        jurisdiction_key: 'census:000001',
        district_key: 'parent_fallback:census:000001:district-1',
        office_type_id: 'county-commission',
        title: 'Fixture County Commissioner District 1',
        placeholder: false,
        seats: 1,
        term_years: 4,
      },
    ],
    elections: [
      {
        source_key: ELECTION,
        office_key: OFFICE,
        election_date: '2027-11-02',
        kind: 'general',
        party: null,
        turnout_class: 'general',
      },
    ],
  });
  await writeStageOutput(bucket, 's05-deadlines', 'ZZ', {
    filing_tracks: [
      {
        source_key: `${ELECTION}|nonpartisan`,
        election_key: ELECTION,
        track: 'nonpartisan',
        opens_on: '2027-05-03',
        closes_on: '2027-05-07',
      },
    ],
  });
  await writeStageOutput(bucket, 's09-people', 'ZZ', {
    officeholders: [
      {
        source_key: `${OFFICE}|person:a|`,
        office_key: OFFICE,
        person_key: 'person:a',
        seat_label: null,
        since: null,
        until: null,
        seat_up_next: true,
      },
    ],
  });
  return bucket;
}

describe('loadParseContext', () => {
  it('maps each field of the stage outputs', async () => {
    const bucket = await seeded();
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse.state).toBe('ZZ');
    expect(parse.today).toBe('2027-05-04');
    expect(parse.checkedAt).toBe('2027-05-04T09:29:00.000Z');
    expect(parse.offices).toEqual([
      {
        slug: OFFICE,
        title: 'Fixture County Commissioner District 1',
        jurisdictionKey: 'census:000001',
        districtKey: 'parent_fallback:census:000001:district-1',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
    ]);
    expect(parse.elections).toEqual([
      { key: ELECTION, officeSlug: OFFICE, date: '2027-11-02', kind: 'general', party: null },
    ]);
    expect(parse.tracks).toEqual([
      { electionKey: ELECTION, opensOn: '2027-05-03', closesOn: '2027-05-07' },
    ]);
    expect(parse.officeholders).toEqual([
      {
        key: `${OFFICE}|person:a|`,
        officeSlug: OFFICE,
        personKey: 'person:a',
        seatLabel: null,
        seatUpNext: true,
        until: null,
      },
    ]);
    expect(parse.districts).toEqual([
      { key: 'tiger:county:99001', jurisdictionKey: 'census:000001', name: 'Fixture County' },
      {
        key: 'parent_fallback:census:000001:district-1',
        jurisdictionKey: 'census:000001',
        name: 'District 1',
      },
    ]);
  });

  it('takes jurisdictions from every unit stage, each key once, the first output winning', async () => {
    const ctx = filingsRunContext({ bucket: await seeded(), now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse.jurisdictions).toEqual([
      { key: 'state:ZZ', kind: 'state', name: 'Fixture State', parentKey: null },
      { key: 'census:000001', kind: 'county', name: 'Fixture County', parentKey: 'state:ZZ' },
      { key: 'coop:99999', kind: 'coop', name: 'Fixture Cooperative', parentKey: null },
      {
        key: 'party:ZZ:99001:democratic',
        kind: 'party',
        name: 'Fixture County Democratic Party',
        parentKey: 'census:000001',
      },
    ]);
  });

  it('gives empty lists for a state with no outputs', async () => {
    const ctx = filingsRunContext({ bucket: memoryBucket(), now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse).toEqual({
      state: 'ZZ',
      today: '2027-05-04',
      checkedAt: '2027-05-04T09:29:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    });
  });

  it('does not read a file whose bytes differ from its _meta.json', async () => {
    const bucket = await seeded();
    const key = bucketKeys.stageOut('s04-expand', 'ZZ', 'offices.ndjson.gz');
    const bytes = await bucket.getBytes(key);
    await bucket.putBytes(key, new Uint8Array([...(bytes ?? []), 0]), 'application/gzip');
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse.offices).toEqual([]);
    expect(parse.elections).toHaveLength(1);
  });
});

describe('hasOpenFilingWindow', () => {
  const parse: ParseContext = {
    state: 'ZZ',
    today: '2027-05-03',
    checkedAt: '2027-05-03T00:00:00.000Z',
    jurisdictions: [],
    districts: [],
    offices: [],
    elections: [],
    tracks: [
      { electionKey: ELECTION, opensOn: '2027-05-03', closesOn: '2027-05-07' },
      { electionKey: ELECTION, opensOn: null, closesOn: '2027-09-01' },
    ],
    officeholders: [],
  };

  it('is open from opens_on through closes_on plus seven days', () => {
    expect(hasOpenFilingWindow(parse, '2027-05-03')).toBe(true);
    expect(hasOpenFilingWindow(parse, '2027-05-14')).toBe(true);
  });

  it('is closed the day before opens_on and eight days after closes_on', () => {
    expect(hasOpenFilingWindow(parse, '2027-05-02')).toBe(false);
    expect(hasOpenFilingWindow(parse, '2027-05-15')).toBe(false);
  });

  it('never counts a track with an unknown date', () => {
    expect(hasOpenFilingWindow(parse, '2027-08-01')).toBe(false);
  });
});

describe('parseContextFromFile', () => {
  it('reads the ParseContext a fixtures file exports', async () => {
    const parse = await loadParseContext(
      filingsRunContext({ bucket: await seeded(), now: '2027-05-04T09:29:00.000Z' }),
      'ZZ',
      '2027-05-04',
    );
    const dir = mkdtempSync(join(tmpdir(), 'parse-context-'));
    try {
      const file = join(dir, 'parse-context.fixtures.ts');
      writeFileSync(
        file,
        `export const NOTE = 'fixture';\nexport const zzParseContext = ${JSON.stringify(parse)};\n`,
      );
      expect(parseContextFromFile(file)).toEqual(parse);
      writeFileSync(join(dir, 'none.fixtures.ts'), `export const NOTE = 'fixture';\n`);
      expect(() => parseContextFromFile(join(dir, 'none.fixtures.ts'))).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
