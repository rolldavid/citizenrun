import { describe, expect, it } from 'vitest';
import type { PositionedPdfItem } from '../../../lib/pdf-columns.ts';
import {
  PASCO_2027_ELECTION_DATE,
  PASCO_2027_QUALIFYING_CLOSES,
  PASCO_2027_QUALIFYING_OPENS,
  PASCO_MUNICIPAL_PDF_URL,
  matchPascoMunicipality,
  mergePascoMunicipalEditions,
  parsePascoMunicipalPdfPages,
  validateZephyrhillsPetitionWindow,
  zephyrhillsVacancyClock,
} from './pasco-municipal.ts';
import {
  mergePascoMunicipalEditions as reExportedMerge,
  parsePascoMunicipalPdfPages as reExportedParse,
  validateZephyrhillsPetitionWindow as reExportedValidate,
} from './adapter.ts';

function pdfLine(y: number, cols: readonly [number, string][]): PositionedPdfItem[] {
  return cols.map(([x, str]) => ({ x, y, str, width: Math.max(20, str.length * 6) }));
}

describe('Pasco County municipal candidate PDF parser, monotonic merger & Zephyrhills charter validator (CR-37)', () => {
  it('re-exports Pasco helpers cleanly from fl-elections/adapter.ts', () => {
    expect(reExportedParse).toBe(parsePascoMunicipalPdfPages);
    expect(reExportedMerge).toBe(mergePascoMunicipalEditions);
    expect(reExportedValidate).toBe(validateZephyrhillsPetitionWindow);
  });

  it('keeps New Port Richey and Port Richey strictly distinct', () => {
    expect(matchPascoMunicipality('City of New Port Richey')).toBe('New Port Richey');
    expect(matchPascoMunicipality('City of Port Richey')).toBe('Port Richey');
    expect(matchPascoMunicipality('Town of St. Leo')).toBe('St. Leo');
    expect(matchPascoMunicipality('City of Zephyrhills')).toBe('Zephyrhills');
  });

  it('reads ONLY candidate column (~x124) when status (~x487) is Prefiled, never ingests treasurer column, resets across page 2 without repeated header, preserves NPA as raw code only, and retains no-candidate watches and Dade City no-election notice', () => {
    const page1: PositionedPdfItem[] = [
      ...pdfLine(760, [
        [40, 'Pasco County Supervisor of Elections — List of Municipal Candidates'],
      ]),
      ...pdfLine(740, [
        [124, 'Candidate'],
        [295, 'Campaign Treasurer'],
        [435, 'Party'],
        [487, 'Status'],
      ]),
      ...pdfLine(720, [[40, 'City of Dade City']]),
      ...pdfLine(705, [[60, 'No Municipal Election in 2027']]),
      ...pdfLine(680, [[40, 'City of New Port Richey']]),
      ...pdfLine(665, [[55, 'City Council']]),
      ...pdfLine(645, [
        [124, 'Alice Rivera'],
        [295, 'Sam Treasurer'],
        [435, 'NPA'],
        [487, 'Prefiled'],
      ]),
      ...pdfLine(625, [
        [124, 'Devon Carter'],
        [295, 'Pat Treasurer'],
        [435, 'NPA'],
        [487, 'Prefiled'],
      ]),
      ...pdfLine(605, [
        [124, 'Jordan Patel'],
        [295, 'Chris Treasurer'],
        [435, 'NPA'],
        [487, 'Prefiled'],
      ]),
      ...pdfLine(580, [[40, 'City of Port Richey']]),
      ...pdfLine(565, [[55, 'City Council']]),
      ...pdfLine(545, [
        [124, 'Morgan Ellis'],
        [295, 'Lee Treasurer'],
        [435, 'NPA'],
        [487, 'Prefiled'],
      ]),
    ];

    // Page 2 has NO repeated column header row, plus a second heading on the page!
    const page2: PositionedPdfItem[] = [
      ...pdfLine(750, [[40, 'City of San Antonio']]),
      ...pdfLine(735, [[55, 'City Commissioner']]),
      ...pdfLine(720, [[124, 'No candidates prefiled at this time']]),
      ...pdfLine(695, [[40, 'Town of St. Leo']]),
      ...pdfLine(680, [[55, 'Town Commission Seats 2 and 4']]),
      ...pdfLine(665, [[124, 'No candidates filed']]),
      ...pdfLine(640, [[40, 'City of Zephyrhills']]),
      ...pdfLine(625, [[55, 'Mayor']]),
      ...pdfLine(605, [
        [124, 'Taylor Brooks'],
        [295, 'Jamie Treasurer'],
        [435, 'NPA'],
        [487, 'Prefiled'],
      ]),
      // Second heading on page 2 without repeated column header -> resets seat cleanly!
      ...pdfLine(580, [[55, 'City Council Seat 2']]),
      ...pdfLine(560, [
        [124, 'Casey Quinn'],
        [295, 'Robin Treasurer'],
        [435, 'NPA'],
        [487, 'Prefiled'],
      ]),
      ...pdfLine(540, [
        [124, 'Avery Morales'],
        [295, 'Quinn Treasurer'],
        [435, 'NPA'],
        [487, 'Prefiled'],
      ]),
    ];

    const parsed = parsePascoMunicipalPdfPages([page1, page2], {
      electionDate: PASCO_2027_ELECTION_DATE,
      editionDate: '2026-12-10',
      sourceUrl: PASCO_MUNICIPAL_PDF_URL,
    });

    expect(parsed.candidates).toHaveLength(7);
    // Campaign treasurers NEVER ingested as candidates!
    expect(parsed.candidates.some((c) => c.candidateName.includes('Treasurer'))).toBe(false);

    // New Port Richey and Port Richey kept strictly distinct
    expect(parsed.candidates.filter((c) => c.municipality === 'New Port Richey')).toHaveLength(3);
    expect(parsed.candidates.filter((c) => c.municipality === 'Port Richey')).toHaveLength(1);

    // Zephyrhills Mayor vs City Council Seat 2 cleanly reset on page 2
    const zMayor = parsed.candidates.find((c) => c.candidateName === 'Taylor Brooks');
    expect(zMayor).toMatchObject({
      municipality: 'Zephyrhills',
      office: 'Mayor',
      seat: null,
      rawPartyCode: 'NPA',
      party: null, // NPA never sets party affiliation
      status: 'filed',
    });
    const zSeat2 = parsed.candidates.filter(
      (c) => c.municipality === 'Zephyrhills' && c.seat === 'Seat 2',
    );
    expect(zSeat2.map((c) => c.candidateName)).toEqual(['Casey Quinn', 'Avery Morales']);

    // Explicit no-candidate watch rows preserved with impliesVacancy: false
    expect(parsed.noCandidateWatches).toHaveLength(2);
    expect(parsed.noCandidateWatches[0]).toMatchObject({
      municipality: 'San Antonio',
      office: 'City Commissioner',
      impliesVacancy: false,
    });
    expect(parsed.noCandidateWatches[1]).toMatchObject({
      municipality: 'St. Leo',
      seat: 'Seats 2 and 4',
      impliesVacancy: false,
    });

    // Dade City no-election notice preserved
    expect(parsed.noElectionNotices).toHaveLength(1);
    expect(parsed.noElectionNotices[0]?.municipality).toBe('Dade City');
  });

  it('merges editions monotonically so an older 9-candidate edition NEVER erases a 10th candidate from a newer edition', () => {
    const base = parsePascoMunicipalPdfPages(
      [
        [
          ...pdfLine(700, [[40, 'City of Zephyrhills']]),
          ...pdfLine(680, [[55, 'City Council Seat 2']]),
          ...pdfLine(660, [
            [124, 'Casey Quinn'],
            [435, 'NPA'],
            [487, 'Prefiled'],
          ]),
        ],
      ],
      { editionDate: '2026-12-10' },
    );

    const newer = parsePascoMunicipalPdfPages(
      [
        [
          ...pdfLine(700, [[40, 'City of Zephyrhills']]),
          ...pdfLine(680, [[55, 'City Council Seat 2']]),
          ...pdfLine(660, [
            [124, 'Casey Quinn'],
            [435, 'NPA'],
            [487, 'Qualified'],
          ]),
          ...pdfLine(640, [
            [124, 'Riley Park'],
            [435, 'NPA'],
            [487, 'Prefiled'],
          ]),
        ],
      ],
      { editionDate: '2026-12-18' },
    );

    // Passing newer BEFORE older must still preserve Riley Park and Casey Quinn's Qualified status!
    const merged = mergePascoMunicipalEditions([
      {
        editionDate: '2026-12-18',
        sourceUrl: PASCO_MUNICIPAL_PDF_URL,
        candidates: newer.candidates,
      },
      {
        editionDate: '2026-12-10',
        sourceUrl: PASCO_MUNICIPAL_PDF_URL,
        candidates: base.candidates,
      },
    ]);

    expect(merged.candidates).toHaveLength(2);
    expect(merged.shrinkageReviewKeys).toEqual([]);
    const casey = merged.candidates.find((c) => c.candidate.candidateName === 'Casey Quinn');
    const riley = merged.candidates.find((c) => c.candidate.candidateName === 'Riley Park');
    expect(casey?.candidate.status).toBe('qualified');
    expect(riley?.candidate.status).toBe('filed');

    // A later edition dropping a candidate without withdrawal triggers shrinkage review & retains candidate.
    const shrunken = mergePascoMunicipalEditions([
      {
        editionDate: '2026-12-18',
        sourceUrl: PASCO_MUNICIPAL_PDF_URL,
        candidates: newer.candidates,
      },
      {
        editionDate: '2026-12-22',
        sourceUrl: PASCO_MUNICIPAL_PDF_URL,
        candidates: base.candidates,
      },
    ]);
    expect(shrunken.candidates).toHaveLength(2);
    expect(shrunken.shrinkageReviewKeys).toHaveLength(1);
    const flaggedRiley = shrunken.candidates.find(
      (c) => c.candidate.candidateName === 'Riley Park',
    );
    expect(flaggedRiley?.reviewFlags).toContain('edition_shrinkage_without_event');
  });

  it('flags Zephyrhills Charter § 51.041 60-day petition overlap (Feb 12, 2027) with Pasco qualifying (Feb 9-16, 2027) and tracks separate mayoral vs council vacancy clocks', () => {
    const check = validateZephyrhillsPetitionWindow({
      electionDate: PASCO_2027_ELECTION_DATE,
      qualifyingOpensOn: PASCO_2027_QUALIFYING_OPENS,
      qualifyingClosesOn: PASCO_2027_QUALIFYING_CLOSES,
    });
    expect(check).toMatchObject({
      charterPetitionDeadline: '2027-02-12',
      overlapRequiresClerkClarification: true,
      holdPublicGuidance: true,
      citation: 'Zephyrhills Charter § 51.041',
    });

    const mayorVacancy = zephyrhillsVacancyClock({
      office: 'mayor',
      vacancyDate: '2026-07-01',
      nextRegularElectionDate: '2027-04-13',
    });
    expect(mayorVacancy).toMatchObject({
      citation: 'Zephyrhills Charter § 32.02',
      mechanism: 'special_election_30_60_days',
      windowEarliest: '2026-07-31',
      windowLatest: '2026-08-30',
      interimActingMayorRequired: true,
    });

    const councilVacancyFar = zephyrhillsVacancyClock({
      office: 'council',
      vacancyDate: '2026-07-01',
      nextRegularElectionDate: '2027-04-13',
      remainingCouncilMembers: 2,
    });
    expect(councilVacancyFar).toMatchObject({
      citation: 'Zephyrhills Charter § 51.043',
      mechanism: 'special_election_60_90_days',
      windowEarliest: '2026-08-30',
      windowLatest: '2026-09-29',
      quorumRestorationWatch: true,
    });

    const councilVacancyNear = zephyrhillsVacancyClock({
      office: 'council',
      vacancyDate: '2026-12-15',
      nextRegularElectionDate: '2027-04-13',
      remainingCouncilMembers: 4,
    });
    expect(councilVacancyNear).toMatchObject({
      citation: 'Zephyrhills Charter § 51.043',
      mechanism: 'next_regular_election',
      windowEarliest: null,
      windowLatest: null,
      quorumRestorationWatch: false,
    });
  });
});
