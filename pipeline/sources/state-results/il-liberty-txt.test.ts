import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  IL_CANVASS_DAYS,
  IL_LIBERTY_COUNTIES,
  IL_LIBERTY_TXT_COUNTIES,
  LIBERTY_CSV_FOLDER_LABEL,
  SOURCE_IDS,
  encodeLibertyFolderPostBody,
  evaluateIlLibertyCertification,
  extractLibertyFolderPost,
  fetchLibertyCountyLinks,
  ilLibertyCountyFromStored,
  ilLibertyResults,
  ilLibertyTxtResults,
  isDisqualifiedWinnerName,
  isLikelySharedDistrictContest,
  libertyPastElectionsUrl,
  parseLibertyDownloadLinks,
  parseLibertyStampDate,
  parseLibertyTxt,
} from './il-liberty-txt.ts';
import { ResultsFormatError } from './types.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__');

const LIBERTY_HEADER =
  '#RecType,PrecinctID,PrecinctName,ContestID,ContestTitle,VoteForValue,CandidateID,Candidate Name,Party Name,VoteType,Votes,Extra';

function sampleCsv(stamp: string, extraRows: readonly string[] = []): string {
  return [
    LIBERTY_HEADER,
    `0,Fixture Election,${stamp},Official Canvass`,
    // Turnout rows
    '1,101,SPRINGFIELD 01,0,STATISTICS,0,1,RegisteredVoters,,Total,1200,0',
    '1,101,SPRINGFIELD 01,0,STATISTICS,0,2,TimesCounted,,Election Day,420,0',
    '1,101,SPRINGFIELD 01,0,STATISTICS,0,2,TimesCounted,,Early Voting,180,0',
    '1,102,SPRINGFIELD 02,0,STATISTICS,0,1,RegisteredVoters,,Total,800,0',
    '1,102,SPRINGFIELD 02,0,STATISTICS,0,2,TimesCounted,,Election Day,300,0',
    // Multi-seat village board (VoteForValue = 3) across precincts and vote types
    '1,101,SPRINGFIELD 01,10,VILLAGE OF CHATHAM TRUSTEE,3,101,Elena Morales,NON,Election Day,150,0',
    '1,101,SPRINGFIELD 01,10,VILLAGE OF CHATHAM TRUSTEE,3,101,Elena Morales,NON,Early Voting,80,0',
    '1,102,SPRINGFIELD 02,10,VILLAGE OF CHATHAM TRUSTEE,3,101,Elena Morales,NON,Election Day,90,0',
    '1,101,SPRINGFIELD 01,10,VILLAGE OF CHATHAM TRUSTEE,3,102,David Kowalski,NON,Election Day,200,0',
    '1,102,SPRINGFIELD 02,10,VILLAGE OF CHATHAM TRUSTEE,3,102,David Kowalski,NON,Election Day,85,0',
    '1,101,SPRINGFIELD 01,10,VILLAGE OF CHATHAM TRUSTEE,3,103,Priya Nair,NON,Election Day,170,0',
    '1,102,SPRINGFIELD 02,10,VILLAGE OF CHATHAM TRUSTEE,3,103,Priya Nair,NON,Election Day,70,0',
    '1,101,SPRINGFIELD 01,10,VILLAGE OF CHATHAM TRUSTEE,3,104,Marcus Okafor,NON,Election Day,110,0',
    '1,101,SPRINGFIELD 01,10,VILLAGE OF CHATHAM TRUSTEE,3,998,OverVote,,Election Day,3,0',
    '1,101,SPRINGFIELD 01,10,VILLAGE OF CHATHAM TRUSTEE,3,999,UnderVote,,Election Day,44,0',
    // Contest where an unnamed WRITE-IN holds seat 2 of 2 (leaves seat 2 open!)
    '1,101,SPRINGFIELD 01,20,TOWNSHIP TRUSTEE,2,201,Hannah Lindholm,,Election Day,210,0',
    '1,101,SPRINGFIELD 01,20,TOWNSHIP TRUSTEE,2,202,WRITE-IN 220,,Election Day,145,0',
    '1,101,SPRINGFIELD 01,20,TOWNSHIP TRUSTEE,2,203,Owen Callahan,,Election Day,95,0',
    // Multi-county shared district flagged
    '1,101,SPRINGFIELD 01,30,LINCOLN LAND COMMUNITY COLLEGE DISTRICT 526 TRUSTEE,1,301,Sonia Reyes,,Election Day,310,0',
    '1,101,SPRINGFIELD 01,30,LINCOLN LAND COMMUNITY COLLEGE DISTRICT 526 TRUSTEE,1,302,Trevor Hayes,,Election Day,290,0',
    // Ballot question skipped by default
    '1,101,SPRINGFIELD 01,40,SCHOOL BOND REFERENDUM,1,401,YES,,Election Day,350,0',
    '1,101,SPRINGFIELD 01,40,SCHOOL BOND REFERENDUM,1,402,NO,,Election Day,250,0',
    ...extraRows,
  ].join('\r\n');
}

describe('il-liberty-txt parser', () => {
  it('parses Liberty Comma Separated Files into tallies, winners, write-in seats, and turnout', () => {
    expect(SOURCE_IDS).toEqual(['il-liberty-txt']);
    expect(IL_CANVASS_DAYS).toBe(21);

    const parsed = parseLibertyTxt(sampleCsv('4/25/2025 10:15:00 AM'), {
      jurisdiction: 'Sangamon County',
      electionDate: '2025-04-01',
      electionLabel: '2025 Consolidated Election',
      requireCertified: true,
    });

    expect(parsed.certification).toEqual({
      accepted: true,
      certified: true,
      stampDate: '2025-04-25',
      reason: 'certified_explicit',
    });
    expect(parsed.skippedBallotQuestions).toBe(1);
    expect(parsed.turnout).toEqual({
      precincts: 2,
      registeredVoters: 2000,
      timesCounted: 900,
      turnoutPercent: 45,
    });

    const village = parsed.contests.find((c) => c.contestId === '10');
    expect(village?.tally.magnitude).toBe(3);
    expect(village?.tally.jurisdictionText).toBe('Sangamon County');
    expect(village?.winners).toEqual([
      { name: 'Elena Morales', partyText: 'NON', votes: 320 },
      { name: 'David Kowalski', partyText: 'NON', votes: 285 },
      { name: 'Priya Nair', partyText: 'NON', votes: 240 },
    ]);

    // Unnamed WRITE-IN 220 takes seat 2 of 2, leaving it open and not promoting Owen Callahan
    const township = parsed.contests.find((c) => c.contestId === '20');
    expect(township?.tally.writeInTotal).toBe(145);
    expect(township?.winners).toEqual([{ name: 'Hannah Lindholm', partyText: null, votes: 210 }]);
    expect(township?.openWriteInSeats).toBe(1);

    // Multi-county Community College contest is flagged as sharedDistrict
    const college = parsed.contests.find((c) => c.contestId === '30');
    expect(college?.sharedDistrict).toBe(true);
    expect(isLikelySharedDistrictContest(college?.tally.contestName ?? '')).toBe(true);
  });

  it('enforces Illinois certification and pre-election test guards', async () => {
    expect(parseLibertyStampDate('4/25/2025 9:00:00 AM')).toBe('2025-04-25');
    expect(parseLibertyStampDate('2025-04-22T14:00:00Z')).toBe('2025-04-22');
    expect(parseLibertyStampDate('Wed Apr 16 14:22:01 CDT 2025')).toBe('2025-04-16');

    // Livingston County Liberty CSV skips TotalVotes lines, handles trailing # header rows, and
    // extracts library/park contests cleanly via the registered StateResultsSource.
    expect(IL_LIBERTY_COUNTIES.map((c) => c.slug)).toContain('livingston');
    expect(await ilLibertyResults.listDates({} as never)).toEqual(['2023-04-04', '2025-04-01']);

    const livingstonCsv = [
      LIBERTY_HEADER,
      '0,Consolidated Election,Wed Apr 16 14:22:01 CDT 2025,Official Canvass',
      '1,101,PONTIAC 1,100,PONTIAC PUBLIC LIBRARY DISTRICT TRUSTEE,2,1,Alice Grant,NP,Total,410,0',
      '1,101,PONTIAC 1,100,PONTIAC PUBLIC LIBRARY DISTRICT TRUSTEE,2,2,Brian Cole,NP,Total,380,0',
      '1,101,PONTIAC 1,100,PONTIAC PUBLIC LIBRARY DISTRICT TRUSTEE,2,999,TotalVotes,,Total,790,0',
      '1,101,PONTIAC 1,101,FLANAGAN PARK DISTRICT COMMISSIONER,1,3,Clara Reed,NP,Total,215,0',
      '1,101,PONTIAC 1,101,FLANAGAN PARK DISTRICT COMMISSIONER,1,999,TotalVotes,,Total,215,0',
      '#Trailing,Summary,Header',
    ].join('\r\n');

    const livingstonStored = {
      date: '2025-04-01',
      objectKey: 'datasets/il-liberty-txt-20250401/2025-04-25/17105-livingston-2025-04-01.txt',
      url: 'https://il-livingston.accessliberty.com/SharedFiles/Download.aspx?fileid=101',
      sha256: 'c'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2025-04-25T12:00:00.000Z',
    };
    expect(ilLibertyCountyFromStored(livingstonStored)?.county).toBe('Livingston County');
    const libTallies = await ilLibertyResults.parseStored?.(
      livingstonStored,
      new TextEncoder().encode(livingstonCsv),
    );
    expect(libTallies).toHaveLength(2);
    expect(libTallies?.every((t) => t.candidates.every((c) => c.name !== 'TotalVotes'))).toBe(true);
    expect(
      await ilLibertyResults.certifiedStored?.(
        livingstonStored,
        new TextEncoder().encode(livingstonCsv),
      ),
    ).toBe(true);

    // Post-canvass (21+ days after 2025-04-01) certifies even without an explicit Official label
    expect(
      evaluateIlLibertyCertification({
        stamp: '4/23/2025 8:00:00 AM',
        headerNote: 'Consolidated Election',
        electionDate: '2025-04-01',
      }),
    ).toMatchObject({ accepted: true, certified: true, reason: 'certified_post_canvass' });

    // Before 21-day canvass without Official banner -> accepted as unofficial, rejected if requireCertified
    const pendingCsv = [
      LIBERTY_HEADER,
      '0,Consolidated Election,4/02/2025 11:00:00 PM,',
      '1,101,P1,10,MAYOR,1,101,Elena Morales,,Election Day,500,0',
    ].join('\n');
    expect(parseLibertyTxt(pendingCsv, { electionDate: '2025-04-01' }).certification).toMatchObject(
      { accepted: true, certified: false, reason: 'unofficial_pending_canvass' },
    );
    expect(() =>
      parseLibertyTxt(pendingCsv, { electionDate: '2025-04-01', requireCertified: true }),
    ).toThrow(ResultsFormatError);

    // Explicit unofficial or pre-election test file is always rejected
    const unofficialCsv = [
      LIBERTY_HEADER,
      '0,Unofficial Election Night,4/01/2025 10:00:00 PM,UNOFFICIAL',
      '1,101,P1,10,MAYOR,1,101,Elena Morales,,Election Day,500,0',
    ].join('\n');
    expect(() => parseLibertyTxt(unofficialCsv, { electionDate: '2025-04-01' })).toThrow(
      ResultsFormatError,
    );

    const preElectionTest = [
      LIBERTY_HEADER,
      '0,Consolidated Election,3/20/2025 2:00:00 PM,',
      '1,101,P1,10,MAYOR,1,101,Elena Morales,,Election Day,0,0',
    ].join('\n');
    expect(() => parseLibertyTxt(preElectionTest, { electionDate: '2025-04-01' })).toThrow(
      ResultsFormatError,
    );
  });

  it('enforces winner guards: precinct/digit names, ties at cutoff, PII, and 3+ repeat winners', () => {
    expect(isDisqualifiedWinnerName('Precinct 14')).toBe(true);
    expect(isDisqualifiedWinnerName('Ward #2')).toBe(true);
    expect(isDisqualifiedWinnerName('District 7')).toBe(true);
    expect(isDisqualifiedWinnerName('candidate@example.org')).toBe(true);
    expect(isDisqualifiedWinnerName('Elena Morales')).toBe(false);

    const guardedCsv = sampleCsv('4/25/2025 10:15:00 AM', [
      // Tie at last winning seat (seats=2, #2 and #3 tied at 100)
      '1,101,P1,50,PARK COMMISSIONER,2,501,Leader One,,Election Day,200,0',
      '1,101,P1,50,PARK COMMISSIONER,2,502,Tied Two,,Election Day,100,0',
      '1,101,P1,50,PARK COMMISSIONER,2,503,Tied Three,,Election Day,100,0',
      // Disqualified precinct-name row
      '1,101,P1,60,LIBRARY TRUSTEE,1,601,Precinct 04,,Election Day,90,0',
      // Repeat winner anomaly across 3 unrelated contests
      '1,101,P1,70,ROAD COMMISSIONER,1,701,Phantom Repeat,,Election Day,80,0',
      '1,101,P1,71,ASSESSOR,1,701,Phantom Repeat,,Election Day,80,0',
      '1,101,P1,72,CEMETERY TRUSTEE,1,701,Phantom Repeat,,Election Day,80,0',
      // PII string in candidate name is dropped cleanly
      '1,101,P1,80,CLERK,1,801,555-234-5678,,Election Day,70,0',
      '1,101,P1,80,CLERK,1,802,Clean Candidate,,Election Day,65,0',
    ]);

    const parsed = parseLibertyTxt(guardedCsv, { electionDate: '2025-04-01' });

    const park = parsed.contests.find((c) => c.contestId === '50');
    expect(park?.tieAtCutoff).toBe(true);
    expect(park?.winners.map((w) => w.name)).toEqual(['Leader One']);

    const library = parsed.contests.find((c) => c.contestId === '60');
    expect(library?.winners).toEqual([]);
    expect(library?.rejectedWinnerNames).toEqual(['Precinct 04']);

    expect(parsed.suspiciousRepeatWinners).toEqual(['phantom repeat']);
    for (const id of ['70', '71', '72']) {
      expect(parsed.contests.find((c) => c.contestId === id)?.winners).toEqual([]);
    }

    const clerk = parsed.contests.find((c) => c.contestId === '80');
    expect(clerk?.tally.candidates.map((c) => c.name)).toEqual(['Clean Candidate']);
  });

  it('extracts ASP.NET folder postback fields and parses Liberty download links', async () => {
    const pageUrl = libertyPastElectionsUrl('adams');
    expect(pageUrl).toBe('https://il-adams.accessliberty.com/pastelections.aspx');

    const landingHtml = `
      <form action="/pastelections.aspx" method="post">
        <input type="hidden" name="__VIEWSTATE" value="abc123" />
        <input type="hidden" name="__EVENTVALIDATION" value="xyz789" />
        <a href="javascript:__doPostBack('ctl00$mainContent$ctl00$dgFile$ctl02$lnkName','')">${LIBERTY_CSV_FOLDER_LABEL}</a>
      </form>
    `;
    const post = extractLibertyFolderPost(landingHtml);
    expect(post).toEqual({
      fields: { __VIEWSTATE: 'abc123', __EVENTVALIDATION: 'xyz789' },
      folderControl: 'ctl00$mainContent$ctl00$dgFile$ctl02$lnkName',
      formAction: '/pastelections.aspx',
    });
    if (post === null) throw new Error('expected post');
    const encoded = new TextDecoder().decode(encodeLibertyFolderPostBody(post));
    expect(encoded).toContain('__VIEWSTATE=abc123');
    expect(encoded).toContain('Comma+Separated+Files');

    const folderHtml = `
      <a href="/SharedFiles/Download.aspx?pageid=12&amp;mid=34&amp;fileid=901">2025 Apr 1 IL Adams.txt</a>
      <a href="/SharedFiles/Download.aspx?pageid=12&amp;mid=34&amp;fileid=902">2023 Apr 4 IL Adams.txt</a>
      <a href="https://evil.example/SharedFiles/Download.aspx?fileid=999">2025 Apr 1 IL Adams.txt</a>
    `;
    const links = parseLibertyDownloadLinks(folderHtml, pageUrl);
    expect(links).toEqual([
      {
        label: '2025 Apr 1 IL Adams.txt',
        url: 'https://il-adams.accessliberty.com/SharedFiles/Download.aspx?pageid=12&mid=34&fileid=901',
        electionDate: '2025-04-01',
        countySlug: 'adams',
      },
      {
        label: '2023 Apr 4 IL Adams.txt',
        url: 'https://il-adams.accessliberty.com/SharedFiles/Download.aspx?pageid=12&mid=34&fileid=902',
        electionDate: '2023-04-04',
        countySlug: 'adams',
      },
    ]);

    const { ctx } = tableContext({
      [pageUrl]: new TextEncoder().encode(folderHtml),
    });
    const fetched = await fetchLibertyCountyLinks(ctx, 'adams');
    expect(fetched).toHaveLength(2);
  });

  it('rejects empty, HTML, or headerless files with ResultsFormatError', () => {
    expect(() => parseLibertyTxt('')).toThrow(ResultsFormatError);
    expect(() => parseLibertyTxt('<html><body>Error</body></html>')).toThrow(ResultsFormatError);
    expect(() => parseLibertyTxt('1,101,P1,10,MAYOR,1,101,Name,,ED,10,0')).toThrow(
      ResultsFormatError,
    );
  });

  it('parses real Clark County Liberty TXT fixture with trailing RecordType 2 header and human-readable date', async () => {
    const sample = await readSavedSample(join(FIXTURES_DIR, 'il-liberty-clark-2025.txt'));

    expect(parseLibertyStampDate('Tue Apr 08 09:50:16 CDT 2025')).toBe('2025-04-08');
    expect(parseLibertyStampDate('Mon Apr 24 11:00:11 CST 2023')).toBe('2023-04-24');
    expect(parseLibertyStampDate('Apr 16, 2025')).toBe('2025-04-16');

    // Archived unmarked export stamped 7 days after election day stays uncertified because
    // Illinois counts postmarked mail ballots for 14 days (10 ILCS 5/19-8(c)).
    const parsed = parseLibertyTxt(sample.bytes, {
      jurisdiction: 'Clark County',
      electionDate: '2025-04-01',
      observedDate: '2026-12-27',
      requireCertified: false,
    });

    expect(parsed.certification).toEqual({
      accepted: true,
      certified: false,
      stampDate: '2025-04-08',
      reason: 'unofficial_pending_canvass',
    });
    expect(parsed.tallies.length).toBe(5);
    expect(parsed.turnout.timesCounted).toBeGreaterThan(0);

    // An unmarked export stamped 15+ days after election day certifies once observed after the 21-day canvass cutoff.
    expect(
      evaluateIlLibertyCertification({
        stamp: 'Wed Apr 16 10:00:00 CDT 2025',
        headerNote: null,
        electionDate: '2025-04-01',
        observedDate: '2026-12-27',
      }),
    ).toEqual({
      accepted: true,
      certified: true,
      stampDate: '2025-04-16',
      reason: 'certified_post_canvass',
    });

    // Multi-seat Anderson Township Trustee (VoteForValue = 4) keeps its magnitude and winners.
    const trustee = parsed.contests.find((c) => c.contestId === '240');
    expect(trustee?.tally.magnitude).toBe(4);
    expect(trustee?.winners.length).toBeGreaterThanOrEqual(1);

    // Shared community college contest is flagged so one county never decides a multi-county board alone.
    const college = parsed.contests.find((c) => c.contestId === '1040');
    expect(college?.sharedDistrict).toBe(true);

    // Observed before the 21-day canvass cutoff, the same unmarked file stays accepted but uncertified.
    const early = parseLibertyTxt(sample.bytes, {
      jurisdiction: 'Clark County',
      electionDate: '2025-04-01',
      observedDate: '2025-04-15',
      requireCertified: false,
    });
    expect(early.certification).toMatchObject({
      accepted: true,
      certified: false,
      stampDate: '2025-04-08',
      reason: 'unofficial_pending_canvass',
    });

    // Wired StateResultsSource handles stored Clark County export cleanly.
    expect(IL_LIBERTY_TXT_COUNTIES).toHaveLength(9);
    expect(await ilLibertyTxtResults.listDates({} as never)).toEqual(['2023-04-04', '2025-04-01']);
    const stored = {
      date: '2025-04-01',
      objectKey: 'datasets/il-liberty-txt-20250401/2026-12-27/17023-clark-2025-04-01.txt',
      url: sample.meta.url,
      sha256: sample.meta.sha256,
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-27T12:34:00.000Z',
    };
    expect(ilLibertyCountyFromStored(stored)?.county).toBe('Clark County');
    expect(await ilLibertyTxtResults.certifiedStored?.(stored, sample.bytes)).toBe(false);
    const tallies = await ilLibertyTxtResults.parseStored?.(stored, sample.bytes);
    expect(tallies).toHaveLength(5);
  });
});
