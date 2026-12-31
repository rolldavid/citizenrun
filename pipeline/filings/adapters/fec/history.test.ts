import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { ScratchDb } from '../../../lib/scratch-db.ts';
import { StatusCacheSchema } from '../../../money/types.ts';
import { geometry } from '../../../bundle/testing/rows.ts';
import { filingsRunContext, memoryBucket, writeStageOutput } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseContext } from '../../types.ts';
import { fecParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { buildFecHistoryBody, createFecHistory, fetchFecHistory } from './history-fetch.ts';
import type { FecHistoryDeps } from './history-fetch.ts';
import {
  FEC_HISTORY_SOURCE_ID,
  fecHistoryContest,
  parseFecHistory,
  pastHouseDistrict,
} from './history.ts';
import type { FecHistoryBody } from './history.ts';

const NC_10 = 'nc-north-carolina-u-s-representative-congressional-district-10';
const NC_4 = 'nc-north-carolina-u-s-representative-congressional-district-4';
const NC_SENATE_2 = 'nc-north-carolina-u-s-senator-class-2';
const NC_SENATE_3 = 'nc-north-carolina-u-s-senator-class-3';

/** A made-up candidate master line's allow-listed columns. */
function record(
  candidateId: string,
  name: string,
  district: string,
  electionYear: number,
  partyCode = 'REP',
): FecHistoryBody['cycles'][number]['records'][number] {
  return {
    candidateId,
    name,
    partyCode,
    electionYear,
    officeState: candidateId.slice(2, 4),
    office: candidateId.charAt(0),
    district,
  };
}

function bodyOf(body: FecHistoryBody): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(body));
}

const BODY: FecHistoryBody = {
  version: 1,
  cycles: [
    {
      cycle: 2018,
      edition: '20250101T000000Z',
      records: [
        // District 10 was not redrawn: its 2018 shape matches today's district 10.
        record('H8NC10001', 'FIXTURE, ALPHA', '10', 2018),
        // District 2 was redrawn: its 2018 shape matches no district of today.
        record('H8NC02001', 'FIXTURE, BRAVO', '02', 2018, 'DEM'),
        // District 3's 2018 shape is today's district 4, whatever its number.
        record('H8NC03001', 'FIXTURE, CHARLIE', '03', 2018),
        // A row of another election year in the 2018 file is not a 2018 candidacy.
        record('H0NC10001', 'FIXTURE, DELTA', '10', 2020),
      ],
    },
    {
      cycle: 2020,
      edition: '20250101T000000Z',
      records: [record('S0NC00001', 'FIXTURE, ECHO', '', 2020, 'DEM')],
    },
  ],
  house_overlap: {
    '2018|cd|3710': 'tiger:cd:3710',
    '2018|cd|3703': 'tiger:cd:3704',
  },
  elections: [
    {
      key: `${NC_SENATE_2}|2020-11-03|general|`,
      officeSlug: NC_SENATE_2,
      date: '2020-11-03',
      kind: 'general',
      party: null,
    },
  ],
};

describe('the past FEC cycles', () => {
  const parsed = parseFecHistory(bodyOf(BODY), fecParseContext);
  const byName = new Map(parsed.rows.map((row) => [row.row.name, row]));

  it('a 2018 House candidacy in an unchanged district gets today’s office', () => {
    expect(byName.get('FIXTURE, ALPHA')).toMatchObject({
      officeHint: NC_10,
      electionKind: 'general',
      row: {
        office_text: 'H|NC|10',
        district_text: '10',
        jurisdiction_text: 'NC',
        party: 'republican',
        election_date: '2018-11-06',
        source_url: 'https://www.fec.gov/data/candidate/H8NC10001/',
      },
    });
  });

  it('a 2018 House candidacy in a redrawn district keeps its past district and no office', () => {
    expect(byName.get('FIXTURE, BRAVO')).toMatchObject({
      officeHint: null,
      row: { office_text: 'H|NC|02', district_text: '02', election_date: '2018-11-06' },
    });
  });

  it('a past district is placed by its overlap, never by its number', () => {
    expect(byName.get('FIXTURE, CHARLIE')?.officeHint).toBe(NC_4);
  });

  it('a Senate row takes the seat with the history’s general of the cycle year', () => {
    expect(byName.get('FIXTURE, ECHO')).toMatchObject({
      officeHint: NC_SENATE_2,
      electionKind: 'general',
      row: { election_date: '2020-11-03', party: 'democratic' },
    });
  });

  it('a row of another election year is skipped, and labels are read', () => {
    expect(byName.has('FIXTURE, DELTA')).toBe(false);
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.errors).toBe(0);
    expect(parsed.partyLabels).toEqual(['DEM', 'REP']);
  });

  it('two Senate generals of the cycle year (a special) give no office', () => {
    const special: ParseContext = {
      ...fecParseContext,
      elections: [
        ...fecParseContext.elections,
        {
          key: `${NC_SENATE_3}|2020-11-03|general|`,
          officeSlug: NC_SENATE_3,
          date: '2020-11-03',
          kind: 'general',
          party: null,
        },
      ],
    };
    expect(
      fecHistoryContest(
        { kind: 'S', state: 'NC', district: '00', cycle: 2020, party: 'democratic' },
        special,
        BODY,
      ).officeSlug,
    ).toBeNull();
  });

  it('an at-large row takes the state’s one matched past district', () => {
    expect(
      pastHouseDistrict(
        { state: 'AK', district: '00', cycle: 2018 },
        {
          '2018|cd|0200': 'tiger:cd:0200',
        },
      ),
    ).toBe('tiger:cd:0200');
    expect(pastHouseDistrict({ state: 'AK', district: '00', cycle: 2018 }, {})).toBeNull();
  });

  it('a body that is not the snapshot fails the file', () => {
    expect(() => parseFecHistory(new TextEncoder().encode('<html>'), fecParseContext)).toThrow(
      FilingFormatError,
    );
    expect(() =>
      parseFecHistory(new TextEncoder().encode('{"version":2}'), fecParseContext),
    ).toThrow(FilingFormatError);
  });
});

describe('the past FEC cycles fetch', () => {
  const NOW = '2026-12-14T08:00:00.000Z';
  const CN18 = [
    'H8NC10001|FIXTURE, ALPHA|REP|2018|NC|H|10|C|C|C00000001|1 FIXTURE ST||TESTVILLE|ZZ|00000',
    'P80000001|FIXTURE, FOXTROT|REP|2018|US|P|00|C|C|C00000002|1 FIXTURE ST||TESTVILLE|ZZ|00000',
  ].join('\n');

  function overlapDeps(calls: string[]): FecHistoryDeps {
    return {
      loadPastLayer: (_run, year, layer, fips) => {
        calls.push(`${String(year)}:${layer}:${fips}`);
        return Promise.resolve({
          status: 'ok',
          file: 'fixture.zip',
          sha256: 'a'.repeat(64),
          features: [
            {
              geoid: '3710',
              code: '10',
              name: 'Congressional District 10',
              wkbHex: '0106000000',
            },
          ],
        });
      },
      withScratchDb: (_purpose, _state, _runId, fn) => {
        const db: ScratchDb = {
          name: 'pipeline_scratch_fixture',
          run: () => Promise.resolve('2018,cd,3710,tiger:cd:3710\n'),
        };
        return fn(db);
      },
    };
  }

  async function contextWith(withCache: boolean): Promise<AdapterContext> {
    const bucket = memoryBucket();
    if (withCache) {
      await bucket.putJson(
        bucketKeys.fundingStateKey('status-cache.json'),
        {
          version: 1,
          fec_status: null,
          rss_read_at: null,
          datasets: {
            'fec-cn@2018': {
              etag: null,
              last_modified: null,
              edition: '20250101T000000Z',
              downloaded_on: '2026-12-01',
              source_url: 'https://www.fec.gov/files/bulk-downloads/2018/cn18.zip',
              rows: 2,
              parsed_at: '2026-12-01T00:00:00.000Z',
            },
          },
        },
        StatusCacheSchema,
      );
      await bucket.putBytes(
        bucketKeys.dataset('fec-cn', '20250101T000000Z', 'cn18.zip'),
        new TextEncoder().encode(CN18),
        'text/plain',
      );
      await writeStageOutput(bucket, 's01-base', 'NC', {
        geometry: [geometry('tiger:cd:3710'), geometry('tiger:state:37')],
      });
    }
    return {
      run: filingsRunContext({ bucket, now: NOW }),
      parse: fecParseContext,
      previous: null,
    };
  }

  it('reads the stored 2018 file, its overlap and no address into the body', async () => {
    const calls: string[] = [];
    const ctx = await contextWith(true);
    const body = await buildFecHistoryBody(ctx, overlapDeps(calls));
    expect(calls).toEqual(['2018:cd:37']);
    expect(body).toEqual({
      version: 1,
      cycles: [
        {
          cycle: 2018,
          edition: '20250101T000000Z',
          records: [
            {
              candidateId: 'H8NC10001',
              name: 'FIXTURE, ALPHA',
              partyCode: 'REP',
              electionYear: 2018,
              officeState: 'NC',
              office: 'H',
              district: '10',
              principalCommitteeId: 'C00000001',
              status: 'C',
            },
          ],
        },
      ],
      house_overlap: { '2018|cd|3710': 'tiger:cd:3710' },
      elections: [],
    });
    expect(JSON.stringify(body)).not.toContain('FIXTURE ST');
    const snapshot = await fetchFecHistory(ctx, overlapDeps([]));
    const stored = await ctx.run.bucket.getBytes(snapshot.bodyKey);
    expect(stored).not.toBeNull();
    const rows = createFecHistory(overlapDeps([])).parse(stored ?? new Uint8Array(), ctx.parse);
    expect(rows.rows.map((row) => row.officeHint)).toEqual([NC_10]);
    expect(FEC_HISTORY_SOURCE_ID).toBe('fec-history');
  });

  it('fails the source when money-bulk has stored no past file', async () => {
    const ctx = await contextWith(false);
    await expect(fetchFecHistory(ctx, overlapDeps([]))).rejects.toBeInstanceOf(FilingFetchError);
  });
});
