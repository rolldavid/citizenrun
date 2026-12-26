import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  OPENELECTIONS_COUNTY_TARGETS,
  classifyCountyOffice,
  mergeStaggeredCountyWinners,
  parseOpenElectionsCountyCsv,
  readOpenElectionsCountyTarget,
} from './openelections-county-officers.ts';

const KS_2024_CSV = `county,precinct,office,district,party,candidate,votes
Douglas,Pct 1,County Commissioner,1,DEM,Patrick Kelly,8200
Douglas,Pct 1,County Commissioner,1,REP,John Opponent,5100
Douglas,Pct 1,County Commissioner,4,DEM,Gene Dorsey,7400
Douglas,Pct 1,County Commissioner,5,DEM,Erica Anderson,7900
Douglas,Pct 1,State Treasurer,,REP,Steven Johnson,40000
`;

const KS_2026_CSV = `county,precinct,office,district,party,candidate,votes
Douglas,Pct 1,County Commissioner,2,DEM,Shannon Reid,9100
Douglas,Pct 1,County Commissioner,3,DEM,Karen Willey,8850
`;

const CA_FRESNO_2026_CSV = `county,precinct,office,district,party,candidate,votes
Fresno,Pct 101,Assessor-Recorder,,NP,Paul Dictos,142000
Fresno,Pct 101,Assessor-Recorder,,NP,Alex Challenger,88000
Fresno,Pct 101,Assessor-Recorder,,NP,Write-In,420
`;

const MO_2024_CSV = `county,precinct,office,district,party,candidate,votes
Johnson,Pct 1,County Surveyor,,REP,Terry Allen,14200
Johnson,Pct 1,County Surveyor,,DEM,Mark Rival,7100
Boone,Pct 1,County Surveyor,,DEM,Tied One,500
Boone,Pct 1,County Surveyor,,REP,Tied Two,500
`;

const NY_2026_FUSION_CSV = `county,precinct,office,district,party,candidate,votes
Ontario,ED 1,County Clerk,,REP,Jean Chrisman,11000
Ontario,ED 1,County Clerk,,CON,Jean Chrisman,2400
Ontario,ED 1,County Clerk,,DEM,Sam Challenger,12500
`;

describe('OpenElections county officer results extractor (KS, CA, MO, NY)', () => {
  it('classifies county offices strictly and rejects statewide offices like State Treasurer', () => {
    expect(classifyCountyOffice('County Commissioner')).toBe('County Commission');
    expect(classifyCountyOffice('County Surveyor')).toBe('County Surveyor');
    expect(classifyCountyOffice('Assessor-County Clerk-Recorder')).toBe('County Recorder');
    expect(classifyCountyOffice('County Treasurer')).toBe('County Treasurer');
    expect(classifyCountyOffice('State Treasurer')).toBeNull();
    expect(classifyCountyOffice('State Auditor')).toBeNull();
    expect(classifyCountyOffice('US Senate')).toBeNull();
    expect(OPENELECTIONS_COUNTY_TARGETS.length).toBeGreaterThanOrEqual(7);
  });

  it('merges Kansas 2024 and 2026 staggered commission halves preserving all 5 districts of expanded boards', () => {
    const r2024 = parseOpenElectionsCountyCsv(KS_2024_CSV, {
      state: 'KS',
      electionDate: '2024-11-05',
      sourceUrl: 'https://raw.githubusercontent.com/openelections/openelections-data-ks/2024.csv',
    });
    const r2026 = parseOpenElectionsCountyCsv(KS_2026_CSV, {
      state: 'KS',
      electionDate: '2026-11-03',
      sourceUrl: 'https://raw.githubusercontent.com/openelections/openelections-data-ks/2026.csv',
    });

    // State Treasurer is excluded; Douglas County's 5 districts combine cleanly across 2024 + 2026!
    const merged = mergeStaggeredCountyWinners([r2024.winners, r2026.winners]);
    expect(merged).toHaveLength(5);
    expect(merged.map((w) => [w.district, w.candidateName, w.electionDate])).toEqual([
      ['1', 'Patrick Kelly', '2024-11-05'],
      ['2', 'Shannon Reid', '2026-11-03'],
      ['3', 'Karen Willey', '2026-11-03'],
      ['4', 'Gene Dorsey', '2024-11-05'],
      ['5', 'Erica Anderson', '2024-11-05'],
    ]);
  });

  it('extracts CA 2026 county recorders, MO 2024 county surveyors (dropping ties), and sums NY fusion lines', () => {
    const ca = parseOpenElectionsCountyCsv(CA_FRESNO_2026_CSV, {
      state: 'CA',
      electionDate: '2026-11-03',
      sourceUrl: 'https://raw.githubusercontent.com/openelections/openelections-data-ca/fresno.csv',
    });
    expect(ca.winners).toHaveLength(1);
    expect(ca.winners[0]).toMatchObject({
      county: 'Fresno County',
      officeFamily: 'County Recorder',
      candidateName: 'Paul Dictos',
      votes: 142000,
    });
    expect(ca.droppedWriteIns).toBe(1);

    const mo = parseOpenElectionsCountyCsv(MO_2024_CSV, {
      state: 'MO',
      electionDate: '2024-11-05',
      sourceUrl: 'https://raw.githubusercontent.com/openelections/openelections-data-mo/2024.csv',
    });
    expect(mo.tiedContests).toBe(1);
    expect(mo.winners).toHaveLength(1);
    expect(mo.winners[0]).toMatchObject({
      county: 'Johnson County',
      officeFamily: 'County Surveyor',
      candidateName: 'Terry Allen',
    });

    // NY fusion: Jean Chrisman (11,000 REP + 2,400 CON = 13,400) beats Sam Challenger (12,500 DEM)
    // and keeps BOTH party lines without dropping either line!
    const ny = parseOpenElectionsCountyCsv(NY_2026_FUSION_CSV, {
      state: 'NY',
      electionDate: '2026-11-03',
      sourceUrl:
        'https://raw.githubusercontent.com/openelections/openelections-data-ny/ontario.csv',
      sumFusionLines: true,
    });
    expect(ny.winners).toHaveLength(1);
    expect(ny.winners[0]).toMatchObject({
      county: 'Ontario County',
      officeFamily: 'County Clerk',
      candidateName: 'Jean Chrisman',
      partyLines: ['CON', 'REP'],
      votes: 13400,
      margin: 900,
    });
  });

  it('refuses rows containing personal contact data (email, phone, or street address)', () => {
    const piiCsv = `county,precinct,office,district,party,candidate,votes
Fresno,Pct 1,County Recorder,,NP,recorder@fresno.example,9000
Fresno,Pct 1,County Clerk,,NP,Jane Phone (559) 555-0199,8000
Fresno,Pct 1,County Sheriff,,NP,John Zanoni,120000
`;
    const parsed = parseOpenElectionsCountyCsv(piiCsv, {
      state: 'CA',
      electionDate: '2026-11-03',
      sourceUrl: 'https://raw.githubusercontent.com/openelections/openelections-data-ca/fresno.csv',
    });
    expect(parsed.droppedContact).toBe(2);
    expect(parsed.winners).toHaveLength(1);
    expect(parsed.winners[0]?.candidateName).toBe('John Zanoni');
    expect(JSON.stringify(parsed)).not.toMatch(/fresno\.example|555-0199/iu);
  });

  it('requires a 40-hex pinned commit SHA, detects SHA-256 changes, and preserves last-good results on failure', async () => {
    const sha = 'a'.repeat(40);
    const ksTarget = OPENELECTIONS_COUNTY_TARGETS[0];
    if (ksTarget === undefined) throw new Error('missing KS target');
    const pinnedUrl = `https://raw.githubusercontent.com/openelections/${ksTarget.repo}/${sha}/${ksTarget.filePath}`;

    const bucket = createMemoryBucket();
    const ctxOk = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [pinnedUrl]: { body: KS_2024_CSV, contentType: 'text/csv' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });

    // Unpinned ref is refused cleanly.
    const unpinned = await readOpenElectionsCountyTarget(ctxOk, ksTarget, { commitSha: 'master' });
    expect(unpinned.kind).toBe('failed');

    const first = await readOpenElectionsCountyTarget(ctxOk, ksTarget, { commitSha: sha });
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.changed).toBe(true);
    expect(first.result.winners).toHaveLength(3);

    const unchanged = await readOpenElectionsCountyTarget(ctxOk, ksTarget, {
      commitSha: sha,
      previous: first.result,
    });
    expect(unchanged.kind).toBe('ok');
    if (unchanged.kind === 'ok') expect(unchanged.changed).toBe(false);

    const ctxFail = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [pinnedUrl]: { kind: 'error', status: 429, reason: 'http_status' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });
    const fallback = await readOpenElectionsCountyTarget(ctxFail, ksTarget, {
      commitSha: sha,
      previous: first.result,
    });
    expect(fallback.kind).toBe('preserved_last_good');
    expect(fallback.preservedLastGood).toBe(true);
    expect(fallback.result).toEqual(first.result);
  });
});
