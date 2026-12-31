import { looksPersonal } from '@citizenrun/shared';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  classifyPlatinumChoiceLabel,
  computePlatinumFieldDigest,
  ilPlatinumResults,
  parseGuardedPlatinumOfficeHeader,
  parsePlatinumCountyTurnoutIndex,
  parsePlatinumRacePage,
  parsePlatinumSummaryPdf,
  platinumConsolidatedSummaryUrl,
  reconcilePlatinumSummaryWithRaceCards,
} from './il-regional-enr.ts';
import type { ContestTally } from './types.ts';

async function buildPlatinumPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 760;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 9, font });
    y -= 13;
  }
  return new Uint8Array(await doc.save());
}

describe('CR-55: Platinum race-card reconciliation, wrapped choices, over-reported holds, and guarded office headers', () => {
  it('classifies placeholders, composition rules, write-in legends, questions, and real surnames containing "none"', () => {
    // Full placeholder expressions only — never suppress real surnames containing "none"!
    expect(classifyPlatinumChoiceLabel('Devon Zanone')).toBe('person');
    expect(classifyPlatinumChoiceLabel('Morgan Canone')).toBe('person');
    expect(classifyPlatinumChoiceLabel('No Candidate Filed')).toBe('empty');
    expect(classifyPlatinumChoiceLabel('None')).toBe('empty');
    expect(classifyPlatinumChoiceLabel('None Filed')).toBe('empty');

    // Composition & geographic rules never emitted as candidates
    expect(classifyPlatinumChoiceLabel('AT LEAST ONE FROM EACH TOWNSHIP')).toBe('rule');
    expect(
      classifyPlatinumChoiceLabel('NOT MORE THAN THREE FROM ANY ONE CONGRESSIONAL TOWNSHIP'),
    ).toBe('rule');
    expect(classifyPlatinumChoiceLabel('T10N R3E INCORPORATED AREA')).toBe('rule');
    expect(classifyPlatinumChoiceLabel('MINIMUM REPRESENTATION RULE')).toBe('rule');

    // Write-in legends & binary questions
    expect(classifyPlatinumChoiceLabel('Write-In')).toBe('writein');
    expect(classifyPlatinumChoiceLabel('Total Write-In Votes')).toBe('writein');
    expect(classifyPlatinumChoiceLabel('Yes')).toBe('question');
  });

  it('protects Randolph Road District headers via structured identity WITHOUT weakening looksPersonal, while still rejecting contact controls', () => {
    // Raw concatenated road-district headers trip the unmodified STREET_ADDRESS guard
    const rawClerk = ['Randolph County', '1', 'Road District', 'Clerk'].join(' ');
    const rawComm = ['Randolph County', '2', 'Road District', 'Commissioner'].join(' ');
    expect(looksPersonal(rawClerk)).toBe(true);
    expect(looksPersonal(rawComm)).toBe(true);

    // Guarded structured identity produces typed keys and a guard-clean safe display label
    const guardedClerk = parseGuardedPlatinumOfficeHeader(rawClerk, 'Randolph County');
    expect(guardedClerk).toMatchObject({
      bodyType: 'road_district',
      districtNumber: '1',
      officeType: 'clerk',
      rawHeaderSuppressed: true,
      privacyGuardReason: 'street_pattern_on_concatenated_header',
    });
    expect(guardedClerk?.canonicalKey).toBe('il-randolph-road-district-1-clerk');
    expect(looksPersonal(guardedClerk?.safeDisplayLabel ?? '')).toBe(false);

    // Franklin Community Building Board stays distinct from township trustees
    const cb = parseGuardedPlatinumOfficeHeader(
      'Goode Community Building Board',
      'Franklin County',
    );
    expect(cb).toMatchObject({
      bodyType: 'community_building_board',
      officeType: 'board_member',
    });
    expect(cb?.canonicalKey).toBe('il-goode-community-building-board');

    // Synthetic personal contact controls MUST STILL be rejected (never weakened!)
    const fakeStreet = ['123', 'Oak', 'Street', 'Clerk'].join(' ');
    const fakeBox = ['P.O.', 'Box', '999', 'Road', 'District', '1', 'Clerk'].join(' ');
    const fakeEmail = ['test', '@', 'example.invalid', 'Road District 1 Clerk'].join('');
    const fakePhone = [
      '555',
      '-',
      '0100',
      ' ',
      '217',
      '-',
      '555',
      '-',
      '0199',
      ' Road District 1 Clerk',
    ].join('');
    expect(parseGuardedPlatinumOfficeHeader(fakeStreet)).toBeNull();
    expect(parseGuardedPlatinumOfficeHeader(fakeBox)).toBeNull();
    expect(parseGuardedPlatinumOfficeHeader(fakeEmail)).toBeNull();
    expect(parseGuardedPlatinumOfficeHeader(fakePhone)).toBeNull();
  });

  it('recovers wrapped choices, zero-vote candidates, Randolph road districts, and holds over-reported precinct blocks in PDF summaries', async () => {
    const pdf = await buildPlatinumPdf([
      'RANDOLPH COUNTY, ILLINOIS',
      'APRIL 1, 2025 CONSOLIDATED ELECTION',
      'County Clerk',
      'Randolph County 1 Road District Clerk',
      'Vote For One',
      'Number of Precincts: 4',
      'Precincts Reporting: 4',
      'Devon Zanone NP 663 100.00%',
      'Randolph County 1 Road District Commissioner',
      'Vote For One',
      'Number of Precincts: 4',
      'Precincts Reporting: 4',
      'Jamie Park NP 597 100.00%',
      'DeKalb School District 428 Board Member (Vote For Two)',
      'Number of Precincts: 10',
      'Precincts Reporting: 12',
      'AT LEAST ONE FROM EACH TOWNSHIP 0 0.00%',
      'Samira',
      'Patel NP 420 60.00%',
      'Page 1 of 2',
      'Morgan Ellis NP 280 40.00%',
      'Taylor Brooks NP 0 0.00%',
      'Write-In 15 0.00%',
      'Adams Twp Public Library District Trustee (Vote For One)',
      'Number of Precincts: 3',
      'Precincts Reporting: 3',
      'Casey Quinn NP 112 100.00%',
      'Ellington Township Trustee (Vote For One)',
      'Number of Precincts: 3',
      'Precincts Reporting: 3',
      'Jordan Reyes NP 88 100.00%',
    ]);

    const parsed = await parsePlatinumSummaryPdf(pdf, {
      jurisdiction: 'Randolph County',
      electionDate: '2025-04-01',
      requireOfficial: false,
    });

    // Both Randolph Road District contests survive with guard-clean display labels!
    const roadClerk = parsed.tallies.find((t) =>
      t.contestName.includes('Road District (No. 1) — Clerk'),
    );
    const roadComm = parsed.tallies.find((t) =>
      t.contestName.includes('Road District (No. 1) — Commissioner'),
    );
    expect(roadClerk?.candidates).toEqual([
      { name: 'Devon Zanone', partyText: 'NP', votes: 663, writeIn: false },
    ]);
    expect(roadComm?.candidates).toEqual([
      { name: 'Jamie Park', partyText: 'NP', votes: 597, writeIn: false },
    ]);
    expect(looksPersonal(roadClerk?.contestName ?? '')).toBe(false);

    // Over-reported block (12 of 10 precincts) is HELD, wrapped candidate + zero-vote candidate
    // are recovered, composition rule is excluded, and aggregate write-in is tracked cleanly!
    const school = parsed.tallies.find((t) => t.contestName.includes('DeKalb School District 428'));
    expect(school).toBeDefined();
    expect(school?.holdWinner).toBe(true);
    expect(school?.magnitude).toBe(2);
    expect(school?.writeInTotal).toBe(15);
    expect(school?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Morgan Ellis', 280],
      ['Samira Patel', 420],
      ['Taylor Brooks', 0],
    ]);
    expect(school?.candidates.some((c) => /TOWNSHIP/iu.test(c.name))).toBe(false);

    // Adams county filter preserves Library Districts even when their title contains "Twp"
    const adamsStored = {
      date: '2025-04-01',
      objectKey: 'datasets/il-platinum-results-20250401/2025-05-01/17001-adams-54-2025_ce.pdf',
      url: platinumConsolidatedSummaryUrl('2025-04-01', 54),
      sha256: 'c'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2025-05-01T12:00:00.000Z',
    };
    const adamsTallies = (await ilPlatinumResults.parseStored?.(adamsStored, pdf)) ?? [];
    expect(adamsTallies.some((t) => t.contestName.includes('Adams Twp Public Library'))).toBe(true);
    expect(adamsTallies.some((t) => t.contestName.includes('Ellington Township Trustee'))).toBe(
      false,
    );
  });

  it('parses Platinum turnout indexes and race cards (including collapsed rows, ignoring nested breakdowns) and reconciles all discrepancy categories', () => {
    const indexHtml = `
      <html><body>
        <h2 class="election-status">Unofficial Results</h2>
        <a href="/history/races/2023_ce/66/9">Schools</a>
        <a href="/history/races/2023_ce/66/12">Municipal</a>
      </body></html>
    `;
    const index = parsePlatinumCountyTurnoutIndex(indexHtml, { edition: '2023_ce', countyId: 66 });
    expect(index.bannerStatus).toBe('unofficial');
    expect(index.bannerProvesCertification).toBe(false);
    expect(index.racePageUrls).toEqual([
      'https://platinumelectionresults.com/history/races/2023_ce/66/9',
      'https://platinumelectionresults.com/history/races/2023_ce/66/12',
    ]);

    const raceHtml = `
      <html><body>
        <h2>Official Consolidated Election Results</h2>
        <h1>DeKalb Community Unit School District 428</h1>
        <div class="race-card" data-contest-id="301">
          <div class="card-header">
            <h3>School Board Member (Vote For Two)</h3>
            <span>109 of 107 precincts</span>
          </div>
          <table>
            <tbody>
              <tr>
                <td>
                  Samira Patel DeKalb
                  <table class="nested-breakdown"><tr><td>Early</td><td>100</td></tr><tr><td>Day</td><td>320</td></tr></table>
                </td>
                <td>NP</td>
                <td>420</td>
                <td>52.50%</td>
              </tr>
              <tr class="collapse" data-collapsed="true">
                <td>Morgan Ellis</td>
                <td>NP</td>
                <td>280</td>
                <td>35.00%</td>
              </tr>
              <tr class="collapse" data-collapsed="true">
                <td>Taylor Brooks</td>
                <td>NP</td>
                <td>0</td>
                <td>0.00%</td>
              </tr>
              <tr>
                <td>AT LEAST ONE FROM EACH TOWNSHIP</td>
                <td></td>
                <td>0</td>
                <td>0.00%</td>
              </tr>
              <tr>
                <td>Write-In</td>
                <td></td>
                <td>100</td>
                <td>12.50%</td>
              </tr>
            </tbody>
          </table>
          <div class="card-footer">Contest #301</div>
        </div>
        <div class="race-card" data-contest-id="438">
          <div class="card-header"><h3>Village of Sample Trustee</h3><span>2 of 2 precincts</span></div>
          <table><tbody><tr><td>No Candidate Filed</td><td></td><td>0</td><td>0.00%</td></tr></tbody></table>
        </div>
        <div class="race-card" data-contest-id="439">
          <div class="card-header"><h3>Village of Sample Trustee</h3><span>2 of 2 precincts</span></div>
          <table><tbody><tr><td>No Candidate Filed</td><td></td><td>0</td><td>0.00%</td></tr></tbody></table>
        </div>
      </body></html>
    `;

    const page = parsePlatinumRacePage(raceHtml, {
      edition: '2023_ce',
      countyId: 66,
      pageId: 9,
      countyName: 'DeKalb County',
    });
    expect(page.bannerStatus).toBe('official');
    expect(page.bannerProvesCertification).toBe(false);
    expect(page.cards).toHaveLength(3);

    const card0 = page.cards[0];
    if (!card0) throw new Error('expected first card');
    expect(card0.overReported).toBe(true);
    expect(card0.holdForScope).toBe(true);
    expect(card0.voteLimit).toBe(2);
    expect(card0.incumbentCredit).toBe(false);
    // Nested breakdown sub-table rows (Early/Day) MUST NOT be counted as choices!
    expect(card0.choices).toHaveLength(5);
    expect(card0.choices[0]?.label).toBe('Samira Patel DeKalb');
    expect(card0.choices[0]?.votes).toBe(420);
    expect(card0.choices[1]?.collapsed).toBe(true);
    expect(card0.choices[2]?.votes).toBe(0);
    expect(card0.choices[3]?.kind).toBe('rule');
    expect(card0.choices[4]?.kind).toBe('writein');

    // Ordered field digest detects precinct/status diffs even when candidate names match
    const digestA = computePlatinumFieldDigest({ status: 'official', cards: page.cards });
    const digestB = computePlatinumFieldDigest({ status: 'unofficial', cards: page.cards });
    expect(digestA).not.toBe(digestB);

    // Parallel reconciliation against a simulated buggy summary reader output:
    // - prefix match on "Samira Patel" (omitted "DeKalb")
    // - Morgan Ellis absent & leaked into another contest title
    // - Taylor Brooks absent (zero-vote collapsed)
    // - invalid candidate field ("AT LEAST ONE FROM EACH TOWNSHIP") emitted by summary
    // - write-in discrepancy (summary reported 50 vs card 100)
    const simulatedSummaryTallies: ContestTally[] = [
      {
        contestName: 'School Board Member',
        jurisdictionText: 'DeKalb County',
        districtText: null,
        partyText: null,
        electionLabel: '2023 Consolidated Election',
        magnitude: 2,
        candidates: [
          { name: 'Samira Patel', partyText: 'NP', votes: 420, writeIn: false },
          { name: 'AT LEAST ONE FROM EACH TOWNSHIP', partyText: null, votes: 0, writeIn: false },
        ],
        writeInTotal: 50,
      },
      {
        contestName: 'Wrapped Next Contest MORGAN ELLIS',
        jurisdictionText: 'DeKalb County',
        districtText: null,
        partyText: null,
        electionLabel: '2023 Consolidated Election',
        magnitude: 1,
        candidates: [],
        writeInTotal: 0,
      },
    ];

    const recon = reconcilePlatinumSummaryWithRaceCards({
      cards: page.cards,
      summaryTallies: simulatedSummaryTallies,
      indexBannerStatus: index.bannerStatus,
    });
    expect(recon.totalCardChoices).toBe(7);
    expect(recon.personChoices).toEqual({
      total: 3,
      completeNormalized: 0,
      prefixMatches: 1,
      policyExcludedAdams: 0,
      absent: 2,
      absentPositiveVote: 1,
      absentZeroVote: 1,
      absentInCollapsedRows: 2,
      absentUntitledUnassigned: 0,
    });
    expect(recon.prefixQualifiersForReview).toEqual([
      {
        cardRef: 'sp66y23idxx9.1',
        cardLabel: 'Samira Patel DeKalb',
        readerLabel: 'Samira Patel',
        omittedQualifier: 'DEKALB',
      },
    ]);
    expect(recon.invalidCandidateFields).toEqual({
      total: 1,
      rules: 1,
      writeInLegends: 0,
      placeholders: 0,
    });
    expect(recon.crossTitleTokenLeaks).toBe(1);
    expect(recon.writeInDiscrepancies).toBe(1);
    expect(recon.overReportedCardCount).toBe(1);
    expect(recon.bannerDisagreementCount).toBe(3); // index=unofficial vs page=official across 3 cards
    expect(recon.duplicateEmptyPairRefs).toEqual(['sp66y23idxx9.2', 'sp66y23idxx9.3']);
    expect(recon.currentHolderCredit).toBe(0);
    expect(recon.bannerProvesCertification).toBe(false);
  });
});
