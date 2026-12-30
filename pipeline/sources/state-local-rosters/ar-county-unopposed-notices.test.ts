import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  AR_COUNTY_NOTICE_URLS,
  AR_COUNTY_UNOPPOSED_NOTICES,
  arCountyUnopposedTitle,
  extractPulaskiArchiveTargets,
  extractPulaskiBallotDrawLinks,
  linkPulaskiElectionEvents,
  normalizePulaskiRegisterName,
  parseCarrollUnopposedText,
  parseCraighead2024DrawText,
  parseGarlandUnopposedText,
  parsePulaskiBallotDrawText,
  parsePulaskiClerkRegisterHtml,
  parsePulaskiEligibilityMinute,
  parsePulaskiUnopposedNoticeColumns,
  parseSebastianUnopposedTsv,
  parseStoneUnopposedHtml,
  readArCountyUnopposedNotices,
  stripArCandidateTitles,
} from './ar-county-unopposed-notices.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ar-county-unopposed');

async function loadFixture(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES_DIR, name));
  return Buffer.from(bytes).toString('utf8');
}

describe('ar-county-unopposed-notices', () => {
  it('strips embedded Arkansas office titles while preserving suffixes and nicknames', () => {
    expect(stripArCandidateTitles('Sarah Smith Garland County Clerk')).toBe('Sarah Smith');
    expect(stripArCandidateTitles('Assessor Shannon Sharp')).toBe('Shannon Sharp');
    expect(stripArCandidateTitles('Constable Jim Kerr')).toBe('Jim Kerr');
    expect(stripArCandidateTitles('Charlie Carpenter Constable')).toBe('Charlie Carpenter');
    expect(stripArCandidateTitles('Brian A. Peters - Justice of the Peace')).toBe(
      'Brian A. Peters',
    );
    expect(stripArCandidateTitles('Justice of the Peace Debbie McGrew')).toBe('Debbie McGrew');
    expect(stripArCandidateTitles('Ralph Edds Justice of the Peace')).toBe('Ralph Edds');
    expect(stripArCandidateTitles('JP Jackie C. Davis')).toBe('Jackie C. Davis');
    expect(stripArCandidateTitles('Lora Lea Rice, SC Treasurer/Collector')).toBe('Lora Lea Rice');
    expect(stripArCandidateTitles('JP I Johnny Hobbs')).toBe('Johnny Hobbs');
    expect(stripArCandidateTitles('James Butler JP IV')).toBe('James Butler');
    expect(stripArCandidateTitles('J.P. Danny W. Aldridge')).toBe('Danny W. Aldridge');
    expect(stripArCandidateTitles('Valeria Jean Robinson JP8')).toBe('Valeria Jean Robinson');
    expect(stripArCandidateTitles('Rhonda Royal JP9')).toBe('Rhonda Royal');
    expect(stripArCandidateTitles('Tommy Camp JP#12')).toBe('Tommy Camp');
    expect(stripArCandidateTitles('JP 13 Lorrie Runion')).toBe('Lorrie Runion');
    expect(stripArCandidateTitles('A.C. Brown JR')).toBe('A. C. Brown Jr.');
    expect(stripArCandidateTitles('Gary R. Gray Jr.')).toBe('Gary R. Gray Jr.');
    expect(stripArCandidateTitles('Gerald M Schaffer II')).toBe('Gerald M Schaffer II');
    expect(stripArCandidateTitles('Councilman Brian Emison')).toBe('Brian Emison');
    expect(stripArCandidateTitles('Alderwoman Linda Riddlesperger')).toBe('Linda Riddlesperger');
  });

  it('parses all 31 Garland County unopposed winners from the saved official notice', async () => {
    const text = await loadFixture('garland-2026-unopposed.txt');
    const parsed = parseGarlandUnopposedText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.garland,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    expect(parsed.rows).toHaveLength(31);
    expect(parsed.rows.every((r) => r.termStart === '2027-01-01')).toBe(true);

    const byTitle = (office: string) => parsed.rows.filter((r) => r.officeTitle === office);
    expect(byTitle('City Council')).toHaveLength(14);
    expect(byTitle('Recorder-Treasurer')).toHaveLength(1);
    expect(byTitle('Constable')).toHaveLength(4);
    expect(byTitle('Justice of the Peace')).toHaveLength(5);
    expect(byTitle('Board of Directors')).toHaveLength(1);

    // Embedded titles stripped cleanly and Mt Pine normalized to Mountain Pine
    expect(parsed.rows.find((r) => r.officeTitle === 'County Clerk')?.holder?.full).toBe(
      'Sarah Smith',
    );
    expect(parsed.rows.find((r) => r.officeTitle === 'Tax Collector')?.holder?.full).toBe(
      'Nikki Griffith-Radley',
    );
    expect(
      parsed.rows.find((r) => r.unit.name === 'Mountain Pine' && r.seat === 'Ward 1 Position 1')
        ?.holder?.full,
    ).toBe('Vera Nevels');
    expect(
      parsed.rows.find((r) => r.unit.name === 'North Garland County Water')?.holder?.full,
    ).toBe('Joe Turner');
  });

  it('parses 23 named Stone County unopposed winners and preserves 5 unnamed filled council seats', async () => {
    const html = await loadFixture('stone-2026-unopposed.html');
    const parsed = parseStoneUnopposedHtml(html, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.stone,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    expect(parsed.rows).toHaveLength(23);
    expect(parsed.vacancies).toEqual([]);
    expect(parsed.unnamedFilledSeats).toHaveLength(5);
    expect(parsed.rows.every((r) => r.termStart === '2027-01-01')).toBe(true);

    expect(parsed.rows.filter((r) => r.officeTitle === 'Justice of the Peace')).toHaveLength(9);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Constable')).toHaveLength(7);
    expect(parsed.rows.find((r) => r.officeTitle === 'Sheriff')?.holder?.full).toBe('Brandon Long');
    expect(parsed.rows.find((r) => r.officeTitle === 'Assessor')?.holder?.full).toBe(
      'Heather Stevens',
    );
    expect(parsed.rows.find((r) => r.officeTitle === 'Tax Collector')?.holder?.full).toBe(
      'Karen Hodges',
    );
    expect(parsed.rows.find((r) => r.officeTitle === 'Treasurer')?.holder?.full).toBe(
      'Kayla Meeker',
    );

    expect(parsed.unnamedFilledSeats.map((s) => [s.unitName, s.officeTitle, s.seat])).toEqual([
      ['Mountain View', 'City Council', 'Ward 2 Position 2'],
      ['Mountain View', 'City Council', 'Ward 3 Position 2'],
      ['Fifty Six', 'City Council', 'Position 2'],
      ['Fifty Six', 'City Council', 'Position 3'],
      ['Fifty Six', 'City Council', 'Position 4'],
    ]);
  });

  it('parses all 47 Carroll County unopposed winners from the verified notice transcription', async () => {
    const text = await loadFixture('carroll-2026-unopposed.txt');
    const parsed = parseCarrollUnopposedText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.carroll,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    expect(parsed.rows).toHaveLength(47);
    expect(parsed.rows.every((r) => r.termStart === '2027-01-01')).toBe(true);

    expect(parsed.rows.filter((r) => r.officeTitle === 'City Council')).toHaveLength(24);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Justice of the Peace')).toHaveLength(9);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Constable')).toHaveLength(2);
    expect(parsed.rows.filter((r) => r.officeTitle === 'Board of Directors')).toHaveLength(1);
    expect(
      parsed.rows.filter((r) =>
        ['Recorder-Treasurer', 'City Clerk', 'City Attorney'].includes(r.officeTitle ?? ''),
      ),
    ).toHaveLength(5);

    expect(parsed.rows.find((r) => r.officeTitle === 'Tax Collector')?.holder?.full).toBe(
      'Krista Burnett',
    );
    expect(
      parsed.rows.find((r) => r.unit.name === 'Berryville' && r.officeTitle === 'City Attorney')
        ?.holder?.full,
    ).toBe('Clint D. Scheel');
    expect(
      parsed.rows.find((r) => r.unit.name === 'Oak Grove' && r.seat === 'Position 1')?.holder?.full,
    ).toBe('Gary R. Gray Jr.');
  });

  it('parses 51 off-ballot Sebastian County unopposed winners, rejects 3 sole mayors + circuit clerk, and preserves dual-seat Charlie Carpenter', async () => {
    const tsv = await loadFixture('sebastian-2026-unopposed.tsv');
    const parsed = parseSebastianUnopposedTsv(tsv, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.sebastian,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    // 29 council/director + 4 city officers + 4 constables + 8 JPs + 6 off-ballot county officers = 51
    expect(parsed.rows).toHaveLength(51);
    expect(parsed.rows.every((r) => r.termStart === '2027-01-01')).toBe(true);

    // 3 sole mayors (Barling, Hackett, Midland) + 1 Circuit Clerk rejected as on-ballot
    expect(parsed.rejected).toHaveLength(4);
    expect(parsed.rejected.map((r) => r.officeTitle)).toEqual([
      'County Circuit Clerk',
      'Barling Mayor',
      'Hackett Mayor',
      'Midland Mayor',
    ]);
    expect(parsed.rejected.every((r) => r.reason === 'policy_blocked_on_ballot')).toBe(true);

    // Midland council: 5 unopposed aldermen + 1 recorder/treasurer (mayor rejected)
    const midland = parsed.rows.filter((r) => r.unit.name === 'Midland');
    expect(midland).toHaveLength(6);
    expect(midland.filter((r) => r.officeTitle === 'City Council')).toHaveLength(5);

    // Sebastian Treasurer/Collector maps to Treasurer (not a separate Tax Collector)
    expect(parsed.rows.find((r) => r.officeTitle === 'Treasurer')?.holder?.full).toBe(
      'Lora Lea Rice',
    );
    expect(parsed.rows.filter((r) => r.officeTitle === 'Tax Collector')).toEqual([]);

    // Embedded JP / Constable titles stripped cleanly (including `James Butler JP IV` -> `James Butler`)
    expect(
      parsed.rows.find((r) => r.officeTitle === 'Justice of the Peace' && r.seat === 'District 4')
        ?.holder?.full,
    ).toBe('James Butler');
    expect(parsed.rows.find((r) => r.officeTitle === 'Coroner')?.holder?.full).toBe(
      'Jackie C. Davis',
    );

    // Charlie Carpenter preserved cleanly for BOTH Sebastian Constable District 1 AND Central City Council
    const carpenter = parsed.rows.filter((r) => r.holder?.full === 'Charlie Carpenter');
    expect(carpenter.map((r) => [r.unit.name, r.officeTitle, r.seat])).toEqual([
      ['Sebastian County', 'Constable', 'District 1'],
      ['Central City', 'City Council', 'Ward 2 Position 1'],
    ]);
  });

  it('extracts ONLY the 5 Jonesboro 4-year council seats from Craighead 2024 and emits 13 NO FILINGS vacancies', async () => {
    const text = await loadFixture('craighead-2024-ballot-draw.txt');
    const parsed = parseCraighead2024DrawText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.craighead,
      readOn: '2026-12-27',
    });

    expect(parsed.unreadLines).toEqual([]);
    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Jonesboro', 'Ward 1 Position 2', 'Brian Emison', '2028-12-31'],
      ['Jonesboro', 'Ward 3 Position 2', 'Chris Gibson', '2028-12-31'],
      ['Jonesboro', 'Ward 4 Position 2', 'Kevin Miller', '2028-12-31'],
      ['Jonesboro', 'Ward 5 Position 2', 'Joe Hafner', '2028-12-31'],
      ['Jonesboro', 'Ward 6 Position 2', 'David McClain', '2028-12-31'],
    ]);

    // 7 council NO FILINGS + 6 constable NO FILINGS = 13 explicit vacancy signals
    expect(parsed.vacancies).toHaveLength(13);
    expect(parsed.vacancies.filter((v) => v.officeTitle === 'City Council')).toHaveLength(7);
    expect(parsed.vacancies.filter((v) => v.officeTitle === 'Constable')).toHaveLength(6);

    // All 7 smaller towns' 2024 seats held out for 2026 verification (not emitted as active rows)
    expect(parsed.rejected.length).toBeGreaterThanOrEqual(30);
    expect(parsed.rows.every((r) => r.unit.name === 'Jonesboro')).toBe(true);
  });

  it('enforces the 2027-01-01 term start gate and falls back cleanly when live county files vanish', async () => {
    const makeCtx = (today: string): RunContext =>
      ({
        today,
        fetcher: {
          fetch: () => Promise.resolve({ kind: 'http_error', status: 410 }),
        },
      }) as unknown as RunContext;

    // Before 2027-01-01: only Craighead's 5 Jonesboro 2025-2028 seats are active; 2026 winners wait!
    const preJan = await readArCountyUnopposedNotices(makeCtx('2026-12-27'));
    expect(preJan.kind).toBe('ok');
    if (preJan.kind !== 'ok') return;
    expect(preJan.directory).toBe(AR_COUNTY_UNOPPOSED_NOTICES.key);
    expect(preJan.rows).toHaveLength(5);
    expect(preJan.rows.every((r) => r.unit.name === 'Jonesboro')).toBe(true);

    // On 2027-01-01: all 152 November 2026 winners (31+23+47+51) + 5 Jonesboro seats = 157 active rows!
    const jan1 = await readArCountyUnopposedNotices(makeCtx('2027-01-01'));
    expect(jan1.kind).toBe('ok');
    if (jan1.kind !== 'ok') return;
    expect(jan1.rows).toHaveLength(157);
    expect(jan1.counts.droppedContact).toBe(0);
    expect(jan1.unreadLines).toEqual([]);

    // Exact title resolver check
    expect(arCountyUnopposedTitle('Garland County', 'Tax Collector', null)).toBe(
      'Garland County Tax Collector',
    );
    expect(arCountyUnopposedTitle('Stone County', 'Justice of the Peace', 'District 3')).toBe(
      'Stone County Justice of the Peace, District 3',
    );
  });
});

describe('CR-62: Pulaski County clerk register, ballot draw, eligibility, multi-column notice, Divi archive, and multi-stage event linking', () => {
  it('parses Pulaski clerk register rows with 0 attachments, normalizes Last, First without moving seat on title prefix, and drops SFI hrefs', () => {
    const html = `
      <table>
        <tr><th>Candidate Name</th><th>Position</th><th>Statement of Financial Interest</th></tr>
        <tr>
          <td>Rivera, Alex</td>
          <td>Little Rock School District Zone 3</td>
          <td><a href="/sfi/secret-file-1.pdf">SFI 2025</a></td>
        </tr>
        <tr>
          <td>Patel, Justice Jordan</td>
          <td>JP Position 1</td>
          <td></td>
        </tr>
        <tr>
          <td>Chen, Morgan</td>
          <td>Little Rock City Director At-Large Position 8</td>
          <td><a href="/sfi/a.pdf">SFI 1</a><a href="/sfi/b.pdf">SFI 2</a></td>
        </tr>
      </table>
    `;

    const rows = parsePulaskiClerkRegisterHtml(html, {
      firstSeen: '2026-12-30',
      sourceCycle: '2025-2026',
    });

    expect(rows).toHaveLength(3);
    // Row 1: 1 attachment, Zone 3 kept separate from at-large position
    expect(rows[0]).toMatchObject({
      sourceDisplay: 'Rivera, Alex',
      normalizedName: 'alex rivera',
      titleStrippedName: 'alex rivera',
      hadTitlePrefix: false,
      seatKind: 'zone',
      seatNumber: '3',
      attachmentCount: 1,
      ballotQualified: false,
    });
    // Row 2: 0 attachments RETAINED, title prefix stripped without changing sought office, JP Position 1 flagged for review
    expect(rows[1]).toMatchObject({
      sourceDisplay: 'Patel, Justice Jordan',
      normalizedName: 'justice jordan patel',
      titleStrippedName: 'jordan patel',
      hadTitlePrefix: true,
      positionRaw: 'JP Position 1',
      positionReviewFlag: 'jp_position_vs_district',
      attachmentCount: 0,
      ballotQualified: false,
    });
    // Row 3: At-large Position 8 kept distinct from Zone, 2 attachments counted without keeping URLs
    expect(rows[2]).toMatchObject({
      normalizedName: 'morgan chen',
      seatKind: 'at_large_position',
      seatNumber: '8',
      attachmentCount: 2,
    });
    expect(JSON.stringify(rows)).not.toContain('secret-file-1.pdf');
    expect(normalizePulaskiRegisterName('Brooks, Constable Taylor').titleStrippedName).toBe(
      'taylor brooks',
    );
  });

  it('extracts prior-year ballot draw links, parses internal election date, separates IND ballot lane, and detects court-order ineligibility', () => {
    const minutesHtml = `
      <ul>
        <li><a href="/wp-content/uploads/03032026-Ballot-Draw-Results-1.pdf">Ballot Draw 03/06/2026</a></li>
        <li><a href="https://external.example/ballot-draw.pdf">External Ballot Draw</a></li>
      </ul>
    `;
    const links = extractPulaskiBallotDrawLinks(minutesHtml, {
      baseUrl: 'https://votepulaskiar.gov/about/meeting-minutes/commission-minutes-2025/',
      minutesYear: 2025,
    });
    expect(links).toHaveLength(1);
    expect(links[0]?.url).toBe(
      'https://votepulaskiar.gov/wp-content/uploads/03032026-Ballot-Draw-Results-1.pdf',
    );

    const drawText = `
      Drawing Date: December 2, 2025
      March 3, 2026 Primary Election
      Republican - Justice of the Peace District 10
      1. Casey Nguyen (R)
      2. Riley Morales (R)
      Municipal - Little Rock City Director Ward 1
      1. Quinn Foster (IND)
    `;
    const draw = parsePulaskiBallotDrawText(drawText);
    expect(draw.drawDate).toBe('2025-12-02');
    expect(draw.electionDate).toBe('2026-03-03'); // Internal PDF date overrides 03/06 link text!
    expect(draw.rows).toHaveLength(3);
    expect(draw.rows[0]).toMatchObject({
      drawSequence: 1,
      ballotPosition: 1,
      ballotLane: 'R',
      personalParty: 'Republican',
      infersVictory: false,
    });
    // IND ballot lane NEVER becomes personal party affiliation
    expect(draw.rows[2]).toMatchObject({
      ballotLane: 'IND',
      personalParty: null,
      infersVictory: false,
    });

    // JP 10 negative test: court-order ineligibility distinct from withdrawal/vacancy; never promotes opponent
    const minuteText =
      'The Commission received a court order ruling that candidate Casey Nguyen for JP District 10 is ineligible and instructing staff to suppress vote totals for that candidate.';
    const actions = parsePulaskiEligibilityMinute(minuteText, '2026-02-09');
    expect(actions).toEqual([
      {
        officeRaw: 'JP District 10',
        candidateLabel: 'Casey Nguyen',
        normalizedName: 'casey nguyen',
        disposition: 'court_order_ineligible',
        suppressVoteTotals: true,
        promotesOpponentToWinner: false,
        requiresLegalReview: true,
        minuteDate: '2026-02-09',
      },
    ]);
  });

  it('reads 3-column Pulaski unopposed notice, joins wrapped judge titles, excludes millage, extracts Divi archive targets, and enforces cross-county winner hold', () => {
    const noticeItems = [
      { page: 3, x: 40, y: 100, text: 'REPUBLICAN PARTY UNOPPOSED' },
      { page: 3, x: 40, y: 120, text: 'JP District 5' },
      { page: 3, x: 40, y: 135, text: 'Avery Collins' },
      { page: 3, x: 240, y: 100, text: 'DEMOCRATIC PARTY UNOPPOSED' },
      { page: 3, x: 240, y: 120, text: 'County Assessor' },
      { page: 3, x: 240, y: 135, text: 'Jamie Delgado' },
      { page: 3, x: 440, y: 100, text: 'NONPARTISAN JUDICIAL' },
      { page: 3, x: 440, y: 120, text: 'Circuit Judge, 6th Circuit' },
      { page: 3, x: 440, y: 132, text: 'Division 4 Subdistrict 6.1' },
      { page: 3, x: 440, y: 146, text: 'Skyler Alvarez' },
      { page: 4, x: 440, y: 100, text: 'Little Rock School District' },
      { page: 4, x: 440, y: 120, text: 'Zone 2: Cameron Ellis' },
      { page: 4, x: 440, y: 140, text: 'School Millage 46.4 Mills' },
      { page: 4, x: 440, y: 155, text: 'All Unopposed Candidates Vote' },
    ];
    const unopposed = parsePulaskiUnopposedNoticeColumns(noticeItems);
    expect(unopposed).toHaveLength(4);
    expect(unopposed[0]).toMatchObject({
      section: 'republican_primary',
      isPrimaryNomination: true,
      promotesToSittingOfficial: false,
      candidateName: 'Avery Collins',
    });
    expect(unopposed[2]).toMatchObject({
      section: 'nonpartisan_judicial',
      officeTitle: 'Circuit Judge, 6th Circuit Division 4 Subdistrict 6.1',
      candidateName: 'Skyler Alvarez',
      isPrimaryNomination: false,
      promotesToSittingOfficial: false,
    });
    expect(unopposed[3]).toMatchObject({
      section: 'school',
      districtOrUnit: 'Little Rock School District',
      zone: '2',
      candidateName: 'Cameron Ellis',
    });

    // Divi et_clickable static HTML extraction + SHA-256 deduplication + odd casing ("dECEMBER 01, 2026")
    const archiveHtml = `
      <script>
        var et_link_options_data = [
          {"class": "et_pb_blurb_12", "url": "https://votepulaskiar.gov/wp-content/uploads/Official-Summary-General-2026.pdf"},
          {"class": "et_pb_blurb_15", "url": "https://votepulaskiar.gov/wp-content/uploads/Official-Summary-2.pdf"},
          {"class": "et_pb_blurb_dup", "url": "https://votepulaskiar.gov/wp-content/uploads/Minutes-Copy-General-2026.pdf"},
          {"class": "et_pb_blurb_ext", "url": "https://evil.example/fake.pdf"}
        ];
      </script>
      <section class="et_pb_section">
        <h3>November 03, 2026 General Election</h3>
        <div class="et_clickable et_pb_blurb_12">Summary Report</div>
        <div class="et_clickable et_pb_blurb_dup">Summary Report</div>
      </section>
      <section class="et_pb_section">
        <h3>dECEMBER 01, 2026 General Runoff Election</h3>
        <div class="et_clickable et_pb_blurb_15">Summary Report</div>
        <div class="et_clickable et_pb_blurb_ext">Summary Report</div>
      </section>
    `;
    const targets = extractPulaskiArchiveTargets(archiveHtml, {
      baseUrl: 'https://votepulaskiar.gov/election-results/election-archive-2026/',
      sha256ByUrl: {
        'https://votepulaskiar.gov/wp-content/uploads/Official-Summary-General-2026.pdf': 'abc123',
        'https://votepulaskiar.gov/wp-content/uploads/Minutes-Copy-General-2026.pdf': 'abc123',
        'https://votepulaskiar.gov/wp-content/uploads/Official-Summary-2.pdf': 'def456',
      },
    });
    expect(targets).toHaveLength(2);
    expect(targets.map((t) => [t.electionDate, t.isSummaryReport])).toEqual([
      ['2026-11-03', true],
      ['2026-12-01', true],
    ]);

    // Multi-stage linking: keep March 3 House 70 Special General separate from Regular Democratic Primary,
    // link December 1 runoff from November 3 general, and hold multi-county Alexander Ward 4 Pos 2 (3 votes)
    const linked = linkPulaskiElectionEvents([
      {
        eventId: '2026-03-03-house70-special-general',
        electionDate: '2026-03-03',
        stage: 'special_general',
        officeKey: 'ar-house-70',
        partyLane: 'Democratic',
        candidateName: 'Peyton Navarro',
        normalizedName: 'peyton navarro',
        totalVotes: 1200,
        modeVotes: { early: 500, electionDay: 600, absentee: 90, provisional: 10 },
      },
      {
        eventId: '2026-03-03-regular-primary',
        electionDate: '2026-03-03',
        stage: 'primary',
        officeKey: 'ar-house-70',
        partyLane: 'Democratic',
        candidateName: 'Peyton Navarro',
        normalizedName: 'peyton navarro',
        totalVotes: 950,
        modeVotes: { early: 400, electionDay: 500, absentee: 45, provisional: 5 },
      },
      {
        eventId: '2026-11-03-general',
        electionDate: '2026-11-03',
        stage: 'general',
        officeKey: 'ar-alexander-ward-4',
        partyLane: null,
        candidateName: 'Rowan Becker',
        normalizedName: 'rowan becker',
        totalVotes: 4,
        spansMultipleCounties: true,
        allCountiesReported: false,
      },
      {
        eventId: '2026-12-01-general-runoff',
        electionDate: '2026-12-01',
        stage: 'general_runoff',
        officeKey: 'ar-alexander-ward-4',
        partyLane: null,
        candidateName: 'Rowan Becker',
        normalizedName: 'rowan becker',
        totalVotes: 3,
        spansMultipleCounties: true,
        allCountiesReported: false,
      },
    ]);

    expect(linked[0]?.eventId).not.toBe(linked[1]?.eventId);
    expect(linked[0]?.modeSumMatches).toBe(true);
    expect(linked[3]).toMatchObject({
      linkedFromPriorStageEventId: '2026-11-03-general',
      crossCountyHold: true,
      canDeclareWinner: false,
    });
  });
});
