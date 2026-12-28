import type { BOffice, BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../filings/types.ts';
import { deriveHolders } from '../../stages/derive/holders.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { resolveResultContest } from './contest.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import {
  MO_ARCHIVE_COMMIT_SHA,
  MO_DIRECT_COUNTY_DATES,
  MO_DIRECT_COUNTY_TARGETS,
  isMoDirectExportCertified,
  loadMoCountyResultsRegistry,
  moCountyResults,
  parseMoDirectCountyExport,
  parseScannedCountyResultText,
} from './mo-county-results.ts';
import { liveVoterTurnoutSummaryUrl } from './mo-st-charles.ts';

const ST_CHARLES_POST_CANVASS_XML = `<?xml version="1.0" encoding="utf-8"?>
<Summary ElectionName="Official November 3, 2026 General Election" ElectionDate="2026-11-03" GeneratedDate="2026-11-17T16:22:00-06:00">
  <Row>
    <RaceID>1</RaceID>
    <RaceName>County Executive</RaceName>
    <ContestantName>Steve Ehlmann</ContestantName>
    <Party>REP</Party>
    <TotalVotes>112450</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>1</RaceID>
    <RaceName>County Executive</RaceName>
    <ContestantName>Alex Challenger</ContestantName>
    <Party>DEM</Party>
    <TotalVotes>74120</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>2</RaceID>
    <RaceName>Director of Elections</RaceName>
    <ContestantName>Kurt Bahr</ContestantName>
    <Party>REP</Party>
    <TotalVotes>118900</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
  <Row>
    <RaceID>3</RaceID>
    <RaceName>Collector of Revenue</RaceName>
    <ContestantName>Michelle McBride</ContestantName>
    <Party>REP</Party>
    <TotalVotes>119400</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
</Summary>`;

const FRANKLIN_ELECTION_NIGHT_XML = `<?xml version="1.0" encoding="utf-8"?>
<Summary ElectionName="November 3, 2026 General Election" ElectionDate="2026-11-03" GeneratedDate="2026-11-03T21:37:50-06:00">
  <Row>
    <RaceID>10</RaceID>
    <RaceName>Presiding Commissioner</RaceName>
    <ContestantName>Tim Brinker</ContestantName>
    <Party>REP</Party>
    <TotalVotes>28400</TotalVotes>
    <VoteFor>1</VoteFor>
    <ContestantWinner>N</ContestantWinner>
  </Row>
</Summary>`;

const MO_SCAN_OFFICIAL_TEXT = `
DEKALB COUNTY, MISSOURI
OFFICIAL CERTIFIED GENERAL ELECTION RESULTS
November 3, 2026

Presiding Commissioner
Vote for 1
Kyle Carroll (REP) 2,410
Jordan Rival (DEM) 815
Write-In 12
Total Votes Cast 3,237

Recorder of Deeds
Vote for 1
Sandra Martin (REP) 2,890
Total Votes Cast 2,900

County Clerk
Vote for 1
Melissa Meek (REP) 2,950

Prosecuting Attorney
Vote for 1
No Candidate Filed
Total Votes Cast 0

Constitutional Amendment 3
Yes 1,800
No 1,400
Total Votes Cast 3,200

Shall Judge Fixture One be retained in office?
Yes 2,100
No 900
Total Votes Cast 3,000

Republican Committeeman - Camden Township
Vote for 1
Pat Member (REP) 412
Total Votes Cast 412
`;

const MO_SCAN_UNOFFICIAL_TEXT = `
MONROE COUNTY, MISSOURI
UNOFFICIAL ELECTION RESULTS
November 3, 2026

Presiding Commissioner
Vote for 1
Mike Minor (REP) 2,120
Total Votes Cast 2,120
`;

describe('Missouri county election results registry, scan parser, and direct source', () => {
  it('loads and validates the unified 2026 Missouri county results registry', async () => {
    const entries = await loadMoCountyResultsRegistry();
    expect(entries.length).toBeGreaterThanOrEqual(80);

    const archiveMirrors = entries.filter((e) => e.source_channel === 'archive_mirror');
    expect(archiveMirrors).toHaveLength(68);
    expect(archiveMirrors.every((e) => e.commit_sha === MO_ARCHIVE_COMMIT_SHA)).toBe(true);

    const directCountySites = entries.filter((e) => e.source_channel === 'direct_county_site');
    expect(directCountySites).toHaveLength(12);

    // Franklin County (election-night XML) and explicitly unofficial county files stay unofficial.
    for (const authority of [
      'Franklin County',
      'Lewis County',
      'Monroe County',
      'Texas County',
      'Wright County',
    ]) {
      const entry = entries.find((e) => e.authority === authority);
      expect(entry?.status, authority).toBe('unofficial');
    }

    // Jackson County Election Board and Kansas City Election Board are marked partial_authority.
    const partialAuthorities = entries
      .filter((e) => e.scope === 'partial_authority')
      .map((e) => e.authority)
      .sort();
    expect(partialAuthorities).toEqual([
      'Jackson County',
      'Kansas City Election Board (Jackson County)',
    ]);
  });

  it('registers mo-county-results in STATE_RESULTS_SOURCES.MO ahead of county-archive-official', () => {
    expect(STATE_RESULTS_SOURCES.MO?.map((s) => s.id)).toEqual([
      'mo-sos-results',
      'mo-county-results',
      'county-archive-official',
    ]);
    expect(MO_DIRECT_COUNTY_DATES).toEqual(['2024-11-05', '2026-11-03']);
    expect(MO_DIRECT_COUNTY_TARGETS).toHaveLength(6);
  });

  it('accepts scanned county contests ONLY when votes sum to printed total, handles no-candidate contests, and marks unofficial scans', () => {
    const official = parseScannedCountyResultText(MO_SCAN_OFFICIAL_TEXT, {
      county: 'DeKalb County',
      electionDate: '2026-11-03',
    });

    expect(official.certified).toBe(true);
    expect(official.status).toBe('official');
    expect(official.certificationReason).toBe('certified_official');

    // Only Presiding Commissioner sums strictly (2410 + 815 + 12 = 3237).
    expect(official.tallies).toHaveLength(1);
    expect(official.tallies[0]).toMatchObject({
      contestName: 'Presiding Commissioner',
      jurisdictionText: 'DeKalb County',
      magnitude: 1,
      writeInTotal: 12,
    });
    expect(official.tallies[0]?.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Kyle Carroll', 'REP', 2410],
      ['Jordan Rival', 'DEM', 815],
    ]);

    // Recorder of Deeds (2890 != 2900) and County Clerk (missing printed total) are withheld.
    expect(official.withheld).toEqual([
      {
        contestName: 'Recorder of Deeds',
        reason: 'withheld_arithmetic_mismatch',
        printedTotalVotes: 2900,
        computedTotalVotes: 2890,
      },
      {
        contestName: 'County Clerk',
        reason: 'withheld_no_total',
        printedTotalVotes: null,
        computedTotalVotes: 2950,
      },
    ]);

    // DeKalb Prosecuting Attorney had no candidate filed -> clean empty-seat notice, not withheld!
    expect(official.noCandidateContests).toEqual(['Prosecuting Attorney']);
    // Amendment, judicial retention, and party committee races are skipped.
    expect(official.skippedNonOfficeContests).toBe(3);

    // Unofficial scan still verifies arithmetic but MUST remain unofficial / uncertified.
    const unofficial = parseScannedCountyResultText(MO_SCAN_UNOFFICIAL_TEXT, {
      county: 'Monroe County',
      electionDate: '2026-11-03',
      fileHint: '110326unofficialresults.pdf',
    });
    expect(unofficial.certified).toBe(false);
    expect(unofficial.status).toBe('unofficial');
    expect(unofficial.certificationReason).toBe('rejected_unofficial');
    expect(unofficial.tallies).toHaveLength(1);
    expect(unofficial.tallies[0]?.electionLabel).toContain('unofficial');
  });

  it('certifies post-canvass St. Charles XML and refuses election-night Franklin XML in moCountyResults', async () => {
    const stCharlesStored = {
      url: liveVoterTurnoutSummaryUrl('stcharlesmoenr', 33),
      objectKey: 'results/mo-county-results/2026-11-03/mo-st-charles-2026-summary.xml',
      date: '2026-11-03',
    };
    const franklinStored = {
      url: liveVoterTurnoutSummaryUrl('franklinmoenr', 16),
      objectKey: 'results/mo-county-results/2026-11-03/mo-franklin-2026-summary.xml',
      date: '2026-11-03',
    };

    const stCharlesBytes = Buffer.from(ST_CHARLES_POST_CANVASS_XML, 'utf8');
    const franklinBytes = Buffer.from(FRANKLIN_ELECTION_NIGHT_XML, 'utf8');

    expect(await isMoDirectExportCertified(stCharlesStored, stCharlesBytes)).toBe(true);
    expect(await isMoDirectExportCertified(franklinStored, franklinBytes)).toBe(false);

    const stCharlesTallies = await parseMoDirectCountyExport(stCharlesStored, stCharlesBytes);
    expect(stCharlesTallies).toHaveLength(3);
    expect(stCharlesTallies.every((t) => t.jurisdictionText === 'St. Charles County')).toBe(true);

    const franklinTallies = await parseMoDirectCountyExport(franklinStored, franklinBytes);
    expect(franklinTallies).toHaveLength(1);
    expect(franklinTallies[0]?.jurisdictionText).toBe('Franklin County');
    expect(franklinTallies[0]?.electionLabel).toContain('unofficial election night');

    // Fetch path downloads available targets cleanly and ignores missing targets.
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [stCharlesStored.url]: {
          body: ST_CHARLES_POST_CANVASS_XML,
          contentType: 'application/xml',
        },
        [franklinStored.url]: {
          body: FRANKLIN_ELECTION_NIGHT_XML,
          contentType: 'application/xml',
        },
      }),
      now: new Date('2026-12-26T12:00:00Z'),
    });
    expect(await moCountyResults.listDates(ctx)).toEqual(['2024-11-05', '2026-11-03']);
    const stored = await moCountyResults.fetchDate(ctx, '2026-11-03', null);
    expect(stored).not.toBeNull();
  });

  it('enforces strict county containment when resolving Missouri county results contests', () => {
    const jurisdictions: readonly ContestJurisdiction[] = [
      { key: 'state:MO', kind: 'state', name: 'Missouri', parentKey: null },
      { key: 'census:168726', kind: 'county', name: 'Boone County', parentKey: null },
      { key: 'census:168764', kind: 'county', name: 'St. Charles County', parentKey: null },
      { key: 'census:168767', kind: 'county', name: 'St. Louis County', parentKey: null },
    ];
    const offices: readonly ContestOffice[] = [
      {
        slug: 'mo-cd-4',
        title: 'U.S. Representative, Missouri District 4',
        jurisdictionKey: 'state:MO',
        districtKey: 'tiger:cd:2904',
        officeTypeId: 'us-house',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-aud',
        title: 'Missouri State Auditor',
        jurisdictionKey: 'state:MO',
        districtKey: 'tiger:state:29',
        officeTypeId: 'statewide-executive-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-boone-presiding',
        title: 'Boone County Presiding Commissioner',
        jurisdictionKey: 'census:168726',
        districtKey: 'census:168726',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-st-charles-dir-elections',
        title: 'St. Charles County Director of Elections',
        jurisdictionKey: 'census:168764',
        districtKey: 'census:168764',
        officeTypeId: 'county-clerk',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-st-louis-county-assessor',
        title: 'St. Louis County Assessor',
        jurisdictionKey: 'census:168767',
        districtKey: 'census:168767',
        officeTypeId: 'county-assessor',
        seats: 1,
        placeholder: false,
      },
    ];
    const parse: ParseContext = {
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00Z',
      state: 'MO',
      jurisdictions,
      districts: [],
      offices,
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const source = {
      id: 'mo-county-results' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
      countyScoped: true,
    };

    const tally = (contestName: string, jurisdictionText: string) => ({
      contestName,
      jurisdictionText,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [{ name: 'Winner Name', partyText: 'REP', votes: 12000, writeIn: false }],
      writeInTotal: 0,
    });

    // County offices resolve inside their own county.
    expect(
      resolveResultContest(
        'MO',
        tally('Presiding Commissioner', 'Boone County'),
        '2026-11-03',
        'https://example.test/boone.pdf',
        parse,
        source,
      )?.officeSlug,
    ).toBe('mo-boone-presiding');

    expect(
      resolveResultContest(
        'MO',
        tally('Director of Elections', 'St. Charles County'),
        '2026-11-03',
        'https://www.livevoterturnout.com/ENR/stcharlesmoenr/33/summary_33.xml',
        parse,
        source,
      )?.officeSlug,
    ).toBe('mo-st-charles-dir-elections');

    expect(
      resolveResultContest(
        'MO',
        tally('For County Assessor', 'St. Louis County'),
        '2026-11-03',
        'https://extcontent.stlouisco.com/BOE/eResults/el261103/Results.pdf',
        parse,
        source,
      )?.officeSlug,
    ).toBe('mo-st-louis-county-assessor');

    // Statewide & federal offices MUST NEVER resolve from a single county export.
    expect(
      resolveResultContest(
        'MO',
        tally('U.S. Representative - District 4', 'Boone County'),
        '2026-11-03',
        'https://example.test/boone.pdf',
        parse,
        source,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        'MO',
        tally('State Auditor', 'St. Charles County'),
        '2026-11-03',
        'https://www.livevoterturnout.com/ENR/stcharlesmoenr/33/summary_33.xml',
        parse,
        source,
      ),
    ).toBeNull();

    // Cross-county placement is strictly refused.
    expect(
      resolveResultContest(
        'MO',
        tally('St. Charles County Director of Elections', 'Boone County'),
        '2026-11-03',
        'https://example.test/boone.pdf',
        parse,
        source,
      ),
    ).toBeNull();
  });

  it('seats certified Nov 3, 2026 MO county winners on March 2, 2027 so presiding commissioners, recorders, and circuit clerks never disappear and collectors transition on March 1', () => {
    const makeOffice = (
      slug: string,
      title: string,
      officeTypeId: BOffice['office_type_id'],
    ): BOffice => ({
      slug,
      title,
      jurisdiction_key: 'census:168723',
      district_key: 'census:168723',
      office_type_id: officeTypeId,
      seats: 1,
      term_years: 4,
      term_limit_terms: null,
      partisan: true,
      election_schedule: 'mo_county_midterm',
      placeholder: false,
      seat_count_known: true,
      pay: null,
      pay_range: null,
      benefits: null,
      powers: [],
      eligibility: [],
      job_restrictions: [],
      wikidata_position: null,
      roster_url: null,
      source_key: slug,
      checked_at: '2026-12-26T00:00:00.000Z',
    });

    const offices: readonly BOffice[] = [
      makeOffice('mo-adair-presiding', 'Adair County Presiding Commissioner', 'county-commission'),
      makeOffice('mo-adair-recorder', 'Adair County Recorder of Deeds', 'county-row-other'),
      makeOffice('mo-adair-circuit-clerk', 'Adair County Circuit Clerk', 'county-row-other'),
      makeOffice('mo-adair-collector', 'Adair County Collector of Revenue', 'county-treasurer'),
      makeOffice(
        'mo-franklin-presiding',
        'Franklin County Presiding Commissioner',
        'county-commission',
      ),
    ];

    const jan1Rule: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const mar1Rule: TermStartRule = { month: 3, day: 1, nth_weekday: null, year_offset: 1 };

    const termStarts = new Map<string, TermStartRule>([
      ['mo-adair-presiding', jan1Rule],
      ['mo-adair-recorder', jan1Rule],
      ['mo-adair-circuit-clerk', jan1Rule],
      ['mo-adair-collector', mar1Rule],
      ['mo-franklin-presiding', jan1Rule],
    ]);

    const makePerson = (key: string, name: string): BPerson => ({
      source_key: key,
      name,
      party: 'republican',
      photo_url: null,
      websites: [],
      email: null,
      phone: null,
      origin: { datasets: ['mo-recorders'], checked_at: '2026-10-01T00:00:00.000Z' },
    });

    const stalePeople = new Map<string, BPerson>([
      ['person:prior-presiding', makePerson('person:prior-presiding', 'Prior Presiding')],
      ['person:prior-recorder', makePerson('person:prior-recorder', 'Prior Recorder')],
      ['person:prior-collector', makePerson('person:prior-collector', 'Prior Collector')],
      ['person:prior-franklin', makePerson('person:prior-franklin', 'Prior Franklin')],
    ]);

    const makeStaleHolder = (
      officeKey: string,
      personKey: string,
      termEnd: string,
    ): BOfficeholder => ({
      source_key: `roster:${officeKey}`,
      office_key: officeKey,
      person_key: personKey,
      party: 'republican',
      term_start: '2023-01-01',
      term_end: termEnd,
      seat_label: null,
      checked_at: '2026-10-01T00:00:00.000Z',
    });

    const staleHolders: readonly BOfficeholder[] = [
      makeStaleHolder('mo-adair-presiding', 'person:prior-presiding', '2026-12-31'),
      makeStaleHolder('mo-adair-recorder', 'person:prior-recorder', '2026-12-31'),
      makeStaleHolder('mo-adair-collector', 'person:prior-collector', '2027-02-28'),
      makeStaleHolder('mo-franklin-presiding', 'person:prior-franklin', '2026-12-31'),
    ];

    const makeResult = (officeKey: string, winnerName: string, certified: boolean): BResult => ({
      source_key: `mo-county-results:${officeKey}:2026-11-03`,
      office_key: officeKey,
      election_key: `${officeKey}|2026-11-03|general|`,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      certified,
      total_votes: 8500,
      turnout_class: null,
      candidates: [
        {
          name: winnerName,
          party: 'republican',
          votes: 6200,
          pct: 72.94,
          winner: true,
          write_in: false,
        },
        {
          name: 'Runner Up',
          party: 'democratic',
          votes: 2300,
          pct: 27.06,
          winner: false,
          write_in: false,
        },
      ],
      source_url: 'https://example.test/official-2026.pdf',
      checked_at: '2026-11-20T12:00:00.000Z',
    });

    const results: readonly BResult[] = [
      makeResult('mo-adair-presiding', 'Mark Shahan', true),
      makeResult('mo-adair-recorder', 'Pat Shoush', true),
      makeResult('mo-adair-circuit-clerk', 'Linda Decker', true),
      makeResult('mo-adair-collector', 'Sonja Harden', true),
      // Election-night / unofficial Franklin result MUST NOT seat a winner.
      makeResult('mo-franklin-presiding', 'Unofficial Leader', false),
    ];

    // On Feb 15, 2027: Presiding, Recorder, Circuit Clerk have transitioned (Jan 1),
    // while Collector is NOT prematurely seated — it remains elect until March 1, 2027!
    const feb15 = deriveHolders({
      today: '2027-02-15',
      state: 'MO',
      offices,
      termStarts,
      results,
      resultsCheckedAt: '2026-11-20T12:00:00.000Z',
      datasetOf: () => 'mo-county-results',
      holders: staleHolders,
      people: stalePeople,
    });
    expect(feb15.officeholders.find((h) => h.office_key === 'mo-adair-collector')).toBeUndefined();
    expect(feb15.elects.find((e) => e.office_key === 'mo-adair-collector')?.takes_office_on).toBe(
      '2027-03-01',
    );

    // On March 2, 2027 (past the 60-day turnover holdover cliff for Jan 1 offices!):
    // Presiding Commissioner, Recorder of Deeds, Circuit Clerk, and Collector of Revenue ALL have
    // active certified holders derived from Nov 3, 2026 winners; Franklin's uncertified result
    // NEVER seats Unofficial Leader!
    const mar2 = deriveHolders({
      today: '2027-03-02',
      state: 'MO',
      offices,
      termStarts,
      results,
      resultsCheckedAt: '2026-11-20T12:00:00.000Z',
      datasetOf: () => 'mo-county-results',
      holders: staleHolders,
      people: stalePeople,
    });

    const holderName = (slug: string): string | null => {
      const h = mar2.officeholders.find((row) => row.office_key === slug);
      if (h === undefined) return null;
      return (
        mar2.people.find((p) => p.source_key === h.person_key)?.name ??
        stalePeople.get(h.person_key)?.name ??
        null
      );
    };

    expect(holderName('mo-adair-presiding')).toBe('Mark Shahan');
    expect(holderName('mo-adair-recorder')).toBe('Pat Shoush');
    expect(holderName('mo-adair-circuit-clerk')).toBe('Linda Decker');
    expect(holderName('mo-adair-collector')).toBe('Sonja Harden');
    expect(holderName('mo-franklin-presiding')).not.toBe('Unofficial Leader');
  });
});
