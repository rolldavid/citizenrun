import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NY_ELECTION_LAW_6_160_BASIS,
  NY_UNCONTESTED_PARTY_POSITIONS,
  classifyNyPrimaryContest,
  parseNyUncontestedList,
  readNyUncontestedPartyPositions,
} from './ny-uncontested.ts';

describe('NY Election Law 6-160 uncontested primary and party position engine', () => {
  const SOURCE_URL = 'https://www.monroecounty.gov/files/elections/2026-primary-designations.csv';

  const SAMPLE_CSV = [
    'County,Party,Office,AD,ED,Seats,Candidate,Status,Residential Address,Email,Voter ID',
    'Monroe County,Democratic,County Committee Member,137,012,2,Jordan Rivera,Certified,123 Main St,jordan@example.com,NY123456',
    'Monroe County,Democratic,County Committee Member,137,012,2,Casey Patel,Certified,456 Oak Ave,casey@example.com,NY123457',
    'Monroe County,Democratic,County Committee Member,137,013,2,Morgan Lee,Certified,789 Pine Rd,morgan@example.com,NY123458',
    'Monroe County,Democratic,County Committee Member,137,014,2,Alex Kim,Certified,10 Elm St,alex@example.com,NY123459',
    'Monroe County,Democratic,County Committee Member,137,014,2,Taylor Brooks,Certified,11 Elm St,taylor@example.com,NY123460',
    'Monroe County,Democratic,County Committee Member,137,014,2,Robin Chen,Certified,12 Elm St,robin@example.com,NY123461',
    'Monroe County,Democratic,County Committee Member,137,015,2,Sam Ortiz,Disqualified,13 Elm St,sam@example.com,NY123462',
    'Monroe County,Democratic,Member of State Committee,137,,2,Dana Morales,Certified,14 Elm St,dana@example.com,NY123463',
    'Monroe County,Democratic,Mayor City of Rochester,,,1,Avery Grant,Certified,15 Elm St,avery@example.com,NY123464',
    'Monroe County,Republican,Judicial Delegate 7th Judicial District,,,3,Riley Carter,Contested,16 Elm St,riley@example.com,NY123465',
  ].join('\n');

  it('classifies NY party positions separately from public offices', () => {
    expect(classifyNyPrimaryContest('County Committee Member')).toBe('party_position');
    expect(classifyNyPrimaryContest('Member of State Committee')).toBe('party_position');
    expect(classifyNyPrimaryContest('Delegate to the Judicial Convention')).toBe('party_position');
    expect(classifyNyPrimaryContest('Mayor City of Rochester')).toBe('public_office');
    expect(classifyNyPrimaryContest('Town Supervisor')).toBe('public_office');
  });

  it('deems uncontested party positions elected, strips PII, keeps public offices as nominations only, and tracks vacancies', () => {
    const out = parseNyUncontestedList(SAMPLE_CSV, {
      county: 'Monroe County',
      electionDate: '2026-06-23',
      certificationDate: '2026-05-05',
      snapshotDate: '2026-05-10',
      sourceUrl: SOURCE_URL,
    });

    // 3 PII columns stripped per row across 10 rows.
    expect(out.strippedPiiCount).toBe(30);

    // Uncontested party winners: AD 137 ED 012 (2/2), AD 137 ED 013 (1/2), State Committee (1/2).
    expect(out.partyWinners.map((w) => [w.candidateName, w.seat, w.party])).toEqual([
      ['Jordan Rivera', 'AD 137 ED 012', 'democratic'],
      ['Casey Patel', 'AD 137 ED 012', 'democratic'],
      ['Morgan Lee', 'AD 137 ED 013', 'democratic'],
      ['Dana Morales', 'AD 137', 'democratic'],
    ]);
    for (const winner of out.partyWinners) {
      expect(winner.statutoryBasis).toBe(NY_ELECTION_LAW_6_160_BASIS);
      expect(winner.statusFlag).toBe('DEEMED_ELECTED_NY_6_160');
      expect(winner.quote).not.toMatch(/Main St|example\.com|NY1234/i);
    }

    // Public office primary uncontested designee is NEVER emitted as an elected party winner.
    expect(out.publicOfficeNominations).toHaveLength(1);
    expect(out.publicOfficeNominations[0]).toMatchObject({
      officeTitle: 'Mayor City of Rochester',
      candidateName: 'Avery Grant',
      party: 'democratic',
      statutoryBasis: NY_ELECTION_LAW_6_160_BASIS,
    });

    // Underfilled seats (AD 137 ED 013: 1/2, State Committee: 1/2) + empty after disqualification (ED 015: 0/2).
    expect(out.vacancies.map((v) => [v.seat, v.reason, v.unfilledSeats])).toEqual([
      ['AD 137 ED 013', 'underfilled_unopposed', 1],
      ['AD 137 ED 015', 'no_qualified_candidates', 2],
      ['AD 137', 'underfilled_unopposed', 1],
    ]);

    // Contested races (ED 014 with 3 filers for 2 seats, and Judicial Delegate marked Contested) are rejected.
    expect(out.rejected.map((r) => r.reason)).toEqual([
      'contested_exceeds_magnitude',
      'present_in_contested_ballot',
    ]);
  });

  it('refuses derivation before the county BOE certification date or when listed on the contested primary list', () => {
    const preCert = parseNyUncontestedList(SAMPLE_CSV, {
      county: 'Monroe County',
      electionDate: '2026-06-23',
      certificationDate: '2026-05-05',
      snapshotDate: '2026-04-20',
      sourceUrl: SOURCE_URL,
    });
    expect(preCert.partyWinners).toEqual([]);
    expect(preCert.publicOfficeNominations).toEqual([]);
    expect(preCert.rejected.some((r) => r.reason === 'pre_deadline_snapshot')).toBe(true);

    const contestedByList = parseNyUncontestedList(SAMPLE_CSV, {
      county: 'Monroe County',
      electionDate: '2026-06-23',
      certificationDate: '2026-05-05',
      snapshotDate: '2026-05-10',
      sourceUrl: SOURCE_URL,
      contestedPrimaryContests: ['County Committee Member AD 137 ED 012'],
    });
    expect(contestedByList.partyWinners.some((w) => w.seat === 'AD 137 ED 012')).toBe(false);
    expect(contestedByList.rejected.some((r) => r.reason === 'present_in_contested_ballot')).toBe(
      true,
    );
  });

  it('readNyUncontestedPartyPositions defers without targets and emits ONLY party positions (never public offices) when streaming certified CSVs', async () => {
    const bucket = createMemoryBucket();
    const baseCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-05-10T00:00:00.000Z'),
    });
    expect(await readNyUncontestedPartyPositions(baseCtx)).toEqual({
      kind: 'deferred',
      directory: NY_UNCONTESTED_PARTY_POSITIONS.key,
    });

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        const bytes = Buffer.from(SAMPLE_CSV, 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-05-10T00:00:00.000Z'),
    });
    const read = await readNyUncontestedPartyPositions(ctx, [
      {
        county: 'Monroe County',
        url: SOURCE_URL,
        electionDate: '2026-06-23',
        certificationDate: '2026-05-05',
      },
    ]);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.party])).toEqual([
      ['County Committee Member', 'AD 137 ED 012', 'Jordan Rivera', 'democratic'],
      ['County Committee Member', 'AD 137 ED 012', 'Casey Patel', 'democratic'],
      ['County Committee Member', 'AD 137 ED 013', 'Morgan Lee', 'democratic'],
      ['Member of State Committee', 'AD 137', 'Dana Morales', 'democratic'],
    ]);
    // Public-office designee ("Mayor City of Rochester" / Avery Grant) MUST NEVER appear in directory rows.
    expect(read.rows.some((r) => /Mayor|Avery Grant/iu.test(JSON.stringify(r)))).toBe(false);
    // Personal contact and voter-ID columns MUST NEVER leak into rows.
    expect(JSON.stringify(read.rows)).not.toMatch(/Main St|example\.com|NY1234/iu);
  });
});
