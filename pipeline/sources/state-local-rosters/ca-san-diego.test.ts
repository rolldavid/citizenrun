import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_SAN_DIEGO_ELECTIONS,
  SAN_DIEGO_CANDIDATE_LIST_2026_URL,
  SOURCE_IDS,
  classifySanDiegoContest,
  expandSanDiegoUnitName,
  parseSanDiegoCandidateListText,
  parseSanDiegoCandidateName,
  readCaSanDiegoElections,
  splitSanDiegoContestSeat,
} from './ca-san-diego.ts';

const FIXTURE_PATH = join(
  import.meta.dirname,
  '__fixtures__',
  'ca-san-diego',
  'candidate-list-2026-sample.txt',
);

describe('ca-san-diego-elections', () => {
  it('exports source metadata and parses the real San Diego R740.03 sample fixture', async () => {
    expect(SOURCE_IDS).toEqual(['ca-san-diego-elections']);
    expect(CA_SAN_DIEGO_ELECTIONS.key).toBe('ca-san-diego-elections');

    const { bytes } = await readSavedSample(FIXTURE_PATH);
    const text = new TextDecoder('utf-8').decode(bytes);
    const parsed = parseSanDiegoCandidateListText(text, {
      electionDate: '2026-11-03',
      sourceUrl: SAN_DIEGO_CANDIDATE_LIST_2026_URL,
      readOn: '2026-12-27',
    });

    // Federal, county supervisor, and city council contests are excluded.
    expect(
      parsed.rows.some((r) => /governor|city of san diego|supervisor/iu.test(r.officeTitle ?? '')),
    ).toBe(false);

    // Covers BOTH unopposed (Election = NO) and contested (Election = YES) school/college winners.
    expect(parsed.unopposedWinners).toBeGreaterThan(15);
    expect(parsed.contestedWinners).toBeGreaterThan(10);
    expect(parsed.schoolCollegeWinners).toBeGreaterThanOrEqual(11);
    expect(parsed.specialDistrictWinners).toBeGreaterThanOrEqual(6);
    expect(parsed.planningGroupContests).toBe(6);
    expect(parsed.planningGroupWinners).toBeGreaterThanOrEqual(15);
    expect(parsed.unreadLines).toEqual([]);

    // Division / trustee area / zone / district / seat labels are preserved behind every name.
    const byUnitAndSeat = (unitPattern: RegExp, seat: string) =>
      parsed.rows.find((r) => unitPattern.test(r.unit.name) && r.seat === seat);

    expect(byUnitAndSeat(/^San Diego$/u, 'District 3')?.holder?.full).toBe('Alicia Munoz');
    expect(byUnitAndSeat(/^San Diego$/u, 'District 5')?.holder?.full).toBe('Rick Shea');
    expect(
      byUnitAndSeat(/Grossmont-Cuyamaca Community College/u, 'Trustee Area 5')?.holder?.full,
    ).toBe('Mary Gwin');
    expect(byUnitAndSeat(/MiraCosta Community College/u, 'Trustee Area 1')?.holder?.full).toBe(
      'Anna Pedroza',
    );
    expect(byUnitAndSeat(/San Diego Community College/u, 'District A')?.holder?.full).toBe(
      'Maria Nieto Senour',
    );
    expect(byUnitAndSeat(/Bonsall Unified School/u, 'Trustee Area A')?.holder?.full).toBe(
      'Rachael Dombrowski',
    );
    expect(byUnitAndSeat(/Chula Vista Elementary School/u, 'Seat 1')).toBeDefined();
    expect(byUnitAndSeat(/Santee School/u, 'Seat 3')).toBeDefined();
    expect(byUnitAndSeat(/Solana Beach School/u, 'Trustee Area 5')?.termEnd).toBe('2028-12-08');
    expect(byUnitAndSeat(/Fallbrook Regional Health/u, 'Zone 5')).toBeDefined();
    expect(byUnitAndSeat(/Grossmont Healthcare/u, 'Zone 2')).toBeDefined();
    expect(byUnitAndSeat(/Helix Water/u, 'Division 2')).toBeDefined();
    expect(byUnitAndSeat(/San Miguel Consolidated Fire Protection/u, 'Division 3')).toBeDefined();
    expect(byUnitAndSeat(/Vista Fire Protection/u, 'Division B')?.termEnd).toBe('2028-12-01');
    expect(byUnitAndSeat(/Ramona Municipal Water/u, 'Division 1')?.termEnd).toBe('2028-12-01');

    // Community planning groups (including abbreviated `COMM PLAN GRP` / `COMMUNITY PLAN GRP`)
    // are marked explicitly as advisory bodies with Jan 4, 2027 Policy I-1 term start.
    const planningRows = parsed.rows.filter((r) => (r.officeTitle ?? '').includes('Advisory'));
    expect(planningRows.length).toBe(parsed.planningGroupWinners);
    expect(planningRows.some((r) => r.unit.name === 'Alpine Community Planning Group')).toBe(true);
    expect(
      planningRows.some((r) => r.unit.name === 'Campo/Lake Morena Community Planning Group'),
    ).toBe(true);
    expect(planningRows.some((r) => r.unit.name === 'Pine Valley Community Planning Group')).toBe(
      true,
    );
    expect(planningRows.some((r) => r.unit.name === 'San Dieguito Community Planning Group')).toBe(
      true,
    );
    expect(
      planningRows.every((r) => r.termStart === '2027-01-04' && r.termEnd === '2031-01-06'),
    ).toBe(true);

    // Cal. Elec. Code § 10515(b): contests with zero filers (Mountain Empire TA 4, Crest CPG,
    // Pauma Water Div 3, Rainbow Water Div 4, Wynola Water) MUST NOT emit vacant rows.
    expect(parsed.noFilerSeats).toBeGreaterThan(10);
    expect(parsed.explicitVacantRows).toBe(0);
    expect(parsed.rows.filter((r) => r.vacant)).toEqual([]);
  });

  it('emits a vacant row ONLY when the official document explicitly prints Vacant, never for no-filer seats', () => {
    const sample = [
      'PAUMA MUNICIPAL WATER - DIVISION NO. 3',
      'Election = NO\tV ote for 1\tDeclaration\tNomination\tCandidate\tQualified\tWinner',
      'Full Term',
      'FILED\tISSUED\tFILED\tBallot',
      'PAUMA MUNICIPAL WATER - DIVISION NO. 5',
      'Election = NO\tV ote for 1\tDeclaration\tNomination\tCandidate\tQualified\tWinner',
      'Full Term',
      'FILED\tISSUED\tFILED\tBallot',
      'Vacant',
      'HELIX WATER - DIVISION NO. 2',
      'Election = YES\tV ote for 1\tDeclaration\tNomination\tCandidate\tQualified\tWinner',
      'Full Term',
      'FILED\tISSUED\tFILED\tBallot',
      'PEREZ, ELENA\tN/A\t7/20/2026\t8/1/2026\tYES\tYES\tYES',
      'Business: (619) 555-0142 email: elena@example.org',
    ].join('\n');

    const parsed = parseSanDiegoCandidateListText(sample, {
      electionDate: '2026-11-03',
      sourceUrl: SAN_DIEGO_CANDIDATE_LIST_2026_URL,
      readOn: '2026-12-27',
    });

    // Division 3 had no filer -> NO vacant row emitted (supervisors appoint under § 10515(b)).
    expect(parsed.rows.find((r) => r.seat === 'Division 3')).toBeUndefined();
    // Division 5 explicitly printed "Vacant" -> emits 1 vacant row.
    const div5 = parsed.rows.find((r) => r.seat === 'Division 5');
    expect(div5).toMatchObject({
      vacant: true,
      holder: null,
      seat: 'Division 5',
    });
    // Contact PII stripped at parse time.
    expect(parsed.strippedPiiCount).toBe(1);
    expect(JSON.stringify(parsed.rows)).not.toContain('555-0142');
    expect(JSON.stringify(parsed.rows)).not.toContain('elena@example.org');
  });

  it('normalizes names, divisions, and unit expansions cleanly', () => {
    expect(parseSanDiegoCandidateName('KOLB SR, ALFONSO')?.full).toBe('Alfonso Kolb Sr.');
    expect(parseSanDiegoCandidateName('VELKY JR, THOMAS S')?.full).toBe('Thomas S. Velky Jr.');
    expect(parseSanDiegoCandidateName('STONEBURNER, PHILBERT "PJ"')?.full).toBe(
      'Philbert Stoneburner',
    );
    expect(parseSanDiegoCandidateName('SCHWORM, "LILY" EMILY')?.full).toBe('Emily Schworm');
    expect(parseSanDiegoCandidateName("O'CONNOR-RATCLIFF, MICHELLE")?.full).toBe(
      "Michelle O'Connor-Ratcliff",
    );

    expect(splitSanDiegoContestSeat('SOLANA BEACH SCHOOL - T.A. NO. 5 (Short Term)')).toEqual({
      baseTitle: 'SOLANA BEACH SCHOOL',
      seat: 'Trustee Area 5',
    });
    expect(splitSanDiegoContestSeat('VISTA FIRE PROTECTION - DIV. B (Short Term)')).toEqual({
      baseTitle: 'VISTA FIRE PROTECTION',
      seat: 'Division B',
    });
    expect(splitSanDiegoContestSeat('NORTH COUNTY FIRE PROTECTION - DIVISION NO. 2')).toEqual({
      baseTitle: 'NORTH COUNTY FIRE PROTECTION',
      seat: 'Division 2',
    });
    expect(classifySanDiegoContest('NORTH COUNTY FIRE PROTECTION - DIVISION NO. 2')).toBe(
      'special_district',
    );
    expect(expandSanDiegoUnitName('FALLBROOK REGIONAL HEATLH', 'special_district')).toBe(
      'Fallbrook Regional Health District',
    );
  });

  it('reads through RunContext with injected positioned PDF line extractor', async () => {
    const { bytes } = await readSavedSample(FIXTURE_PATH);
    const sampleText = new TextDecoder('utf-8').decode(bytes);
    const pdfStub = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const fakeCtx = {
      today: '2026-12-27',
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'ok',
            status: 200,
            finalUrl: SAN_DIEGO_CANDIDATE_LIST_2026_URL,
            cacheKey: 'cache/sd-candidate-list.pdf',
            contentType: 'application/pdf',
          }),
      },
      bucket: {
        getBytes: () => Promise.resolve(pdfStub),
      },
    } as unknown as RunContext;

    const read = await readCaSanDiegoElections(fakeCtx, {
      pdfLines: () => Promise.resolve(sampleText),
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe('ca-san-diego-elections');
      expect(read.rows.length).toBeGreaterThan(30);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
