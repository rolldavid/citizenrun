import { describe, expect, it, vi } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NY_SCHOOL_DISTRICT_GUIDES,
  SOURCE_IDS,
  loadNySchoolDistrictGuideTargets,
  parseNyDistrictGuideBoard,
  parseNyDistrictGuideCalendar,
  readNySchoolDistrictGuides,
  resolveNyExplicitBoardSize,
  verifyNyGuideDocumentMeta,
} from './ny-district-guides.ts';

const VALID_SHA = 'a'.repeat(64);

describe('ny-district-guides (CR-26)', () => {
  it('verifies issuer, district, title, school year, and SHA-256 (rejecting vendor host alone)', () => {
    expect(SOURCE_IDS).toEqual(['ny-school-district-guides']);
    expect(NY_SCHOOL_DISTRICT_GUIDES.key).toBe('ny-school-district-guides');

    const ok = verifyNyGuideDocumentMeta({
      url: 'https://resources.finalsite.net/images/v175/northsalem/2026-27-calendar.pdf',
      text: 'North Salem Central School District 2026-27 School Calendar and Directory',
      expectedDistrict: 'North Salem Central School District',
      expectedSchoolYear: '2026-27',
      sha256: VALID_SHA,
    });
    expect(ok.verified).toBe(true);
    if (ok.verified) {
      expect(ok.vendorHostOnly).toBe(false);
      expect(ok.sha256).toBe(VALID_SHA);
    }

    // Vendor domain alone proves NONE of district, title, or school year.
    const missingDistrict = verifyNyGuideDocumentMeta({
      url: 'https://resources.finalsite.net/images/v175/northsalem/calendar.pdf',
      text: '2026-27 School Calendar and Directory',
      expectedDistrict: 'North Salem Central School District',
      expectedSchoolYear: '2026-27',
      sha256: VALID_SHA,
    });
    expect(missingDistrict).toMatchObject({
      verified: false,
      reason: 'missing_district_issuer',
      vendorHostOnly: true,
    });

    const badYear = verifyNyGuideDocumentMeta({
      url: 'https://resources.finalsite.net/images/v175/northsalem/calendar.pdf',
      text: 'North Salem Central School District 2024-25 School Calendar',
      expectedDistrict: 'North Salem Central School District',
      expectedSchoolYear: '2026-27',
      sha256: VALID_SHA,
    });
    expect(badYear).toMatchObject({ verified: false, reason: 'school_year_mismatch' });
  });

  it('parses row-paired tables (North Salem & West Seneca with Tern typo) without inferring a 7th vacancy', () => {
    const westSeneca = parseNyDistrictGuideBoard({
      districtName: 'West Seneca Central School District',
      county: 'Erie',
      layout: 'row_table',
      pageText: 'Board members serve without compensation.',
      sourceUrl: 'https://resources.finalsite.net/west-seneca-2026-27.pdf',
      readOn: '2026-12-30',
      items: [
        { x: 40, y: 720, str: 'Alice Rivera' },
        { x: 220, y: 720, str: 'President' },
        { x: 380, y: 720, str: 'Tern Expires 2027' },
        { x: 40, y: 700, str: 'Devon Carter' },
        { x: 220, y: 700, str: 'Vice President' },
        { x: 380, y: 700, str: 'Term Expires 2028' },
        { x: 40, y: 680, str: 'Jordan Patel' },
        { x: 220, y: 680, str: 'Trustee' },
        { x: 380, y: 680, str: 'June 30, 2029' },
        { x: 40, y: 660, str: 'Morgan Ellis' },
        { x: 220, y: 660, str: 'Trustee' },
        { x: 380, y: 660, str: 'June 2027' },
        { x: 40, y: 640, str: 'Taylor Brooks' },
        { x: 220, y: 640, str: 'Trustee' },
        { x: 380, y: 640, str: '2028' },
        { x: 40, y: 620, str: 'Casey Quinn' },
        { x: 220, y: 620, str: 'Trustee' },
        { x: 380, y: 620, str: '2029' },
        { x: 40, y: 590, str: 'District Clerk: Robin Parker' },
        { x: 40, y: 570, str: 'School Attorney: Alex Mercer' },
      ],
    });

    expect(westSeneca.members).toHaveLength(6);
    expect(westSeneca.inferredVacancies).toBe(0);
    expect(westSeneca.explicitBoardSize).toBeNull();
    expect(westSeneca.compensation).toBe('unpaid');
    expect(westSeneca.members.map((m) => [m.termEnd, m.termPrecision])).toEqual([
      ['2027', 'year'],
      ['2028', 'year'],
      ['2029-06-30', 'day'],
      ['2027-06', 'month'],
      ['2028', 'year'],
      ['2029', 'year'],
    ]);
    expect(
      westSeneca.members.some((m) => m.name === 'Robin Parker' || m.name === 'Alex Mercer'),
    ).toBe(false);
  });

  it('parses Rush-Henrietta card-under-name with surname split repair, Great Neck captions, and Middle Country 4-over-5 grid', () => {
    const rh = parseNyDistrictGuideBoard({
      districtName: 'Rush-Henrietta Central School District',
      county: 'Monroe',
      layout: 'card_under_name',
      sourceUrl: 'https://resources.finalsite.net/rh-2026-27.pdf',
      readOn: '2026-12-30',
      corroboratedSurnames: { 'Mc Allister': 'McAllister' },
      items: [
        { x: 50, y: 600, str: 'Alice Mc' },
        { x: 105, y: 600, str: 'Allister' },
        { x: 50, y: 580, str: 'Term Expires 2027' },
        { x: 250, y: 600, str: 'Devon Carter, President' },
        { x: 250, y: 580, str: 'Term Expires 2029' },
      ],
    });
    expect(rh.explicitBoardSize).toBe(7);
    expect(rh.members).toEqual([
      {
        name: 'Alice McAllister',
        role: null,
        termEnd: '2027',
        termPrecision: 'year',
        votingStatus: 'voting_member',
      },
      {
        name: 'Devon Carter',
        role: 'President',
        termEnd: '2029',
        termPrecision: 'year',
        votingStatus: 'voting_member',
      },
    ]);

    const gn = parseNyDistrictGuideBoard({
      districtName: 'Great Neck Public Schools',
      county: 'Nassau',
      layout: 'caption_parenthetical',
      sourceUrl: 'https://resources.finalsite.net/great-neck-2026-27.pdf',
      readOn: '2026-12-30',
      items: [
        {
          x: 40,
          y: 500,
          str: 'Alice Rivera, President (2027); Devon Carter, Vice President (2028); Jordan Patel, Trustee (2029); Morgan Ellis, Ex-Officio Student Representative (2027)',
        },
      ],
    });
    expect(gn.explicitBoardSize).toBe(5);
    expect(gn.members.map((m) => [m.name, m.termEnd])).toEqual([
      ['Alice Rivera', '2027'],
      ['Devon Carter', '2028'],
      ['Jordan Patel', '2029'],
    ]);
    expect(gn.excludedNonvoting).toHaveLength(1);

    // Middle Country p36: 4 portraits over 5 portraits = 9 voting members
    const mc = parseNyDistrictGuideBoard({
      districtName: 'Middle Country Central School District',
      county: 'Suffolk',
      layout: 'portrait_grid',
      sourceUrl: 'https://resources.finalsite.net/middle-country-2026-27.pdf',
      readOn: '2026-12-30',
      items: [
        // Top row (4)
        { x: 50, y: 700, str: 'Alice Rivera' },
        { x: 50, y: 688, str: 'President 2027' },
        { x: 180, y: 700, str: 'Devon Carter' },
        { x: 180, y: 688, str: 'Vice President 2028' },
        { x: 310, y: 700, str: 'Jordan Patel' },
        { x: 310, y: 688, str: 'Trustee 2029' },
        { x: 440, y: 700, str: 'Morgan Ellis' },
        { x: 440, y: 688, str: 'Trustee 2027' },
        // Bottom row (5)
        { x: 30, y: 550, str: 'Taylor Brooks' },
        { x: 30, y: 538, str: 'Trustee 2028' },
        { x: 140, y: 550, str: 'Casey Quinn' },
        { x: 140, y: 538, str: 'Trustee 2029' },
        { x: 250, y: 550, str: 'Skyler Monroe' },
        { x: 250, y: 538, str: 'Trustee 2027' },
        { x: 360, y: 550, str: 'Robin Parker' },
        { x: 360, y: 538, str: 'Trustee 2028' },
        { x: 470, y: 550, str: 'Alex Mercer' },
        { x: 470, y: 538, str: 'Trustee 2029' },
      ],
    });
    expect(mc.explicitBoardSize).toBe(9);
    expect(mc.members).toHaveLength(9);
    expect(mc.rows).toHaveLength(9);
  });

  it('holds Washingtonville Secretary as held_unconfirmed and verifies all six explicit board sizes', () => {
    const wash = parseNyDistrictGuideBoard({
      districtName: 'Washingtonville Central School District',
      county: 'Orange',
      layout: 'row_table',
      sourceUrl: 'https://resources.finalsite.net/washingtonville-2026-27.pdf',
      readOn: '2026-12-30',
      holdUnconfirmedSecretary: true,
      items: [
        { x: 40, y: 700, str: 'Alice Rivera' },
        { x: 220, y: 700, str: 'President' },
        { x: 40, y: 680, str: 'Devon Carter' },
        { x: 220, y: 680, str: 'Secretary' },
        { x: 40, y: 660, str: 'Jordan Patel' },
        { x: 220, y: 660, str: 'Legal Counsel' },
      ],
    });

    expect(wash.members.map((m) => m.name)).toEqual(['Alice Rivera']);
    expect(wash.heldMembers).toEqual([
      {
        name: 'Devon Carter',
        role: 'Secretary',
        termEnd: null,
        termPrecision: null,
        votingStatus: 'held_unconfirmed',
      },
    ]);
    expect(wash.rows).toHaveLength(1);
    expect(wash.excludedNonvoting).toHaveLength(1);

    expect(resolveNyExplicitBoardSize('Seaford UFSD')).toBe(5);
    expect(resolveNyExplicitBoardSize('Forestville CSD')).toBe(7);
    expect(resolveNyExplicitBoardSize('Great Neck UFSD')).toBe(5);
    expect(resolveNyExplicitBoardSize('North Salem CSD')).toBe(7);
    expect(resolveNyExplicitBoardSize('Rush-Henrietta CSD')).toBe(7);
    expect(resolveNyExplicitBoardSize('Middle Country CSD')).toBe(9);
    expect(resolveNyExplicitBoardSize('Niagara Falls City School District')).toBeNull();
  });

  it('extracts district-scoped election calendars without transferring dates across districts', () => {
    const northSalem = parseNyDistrictGuideCalendar({
      districtName: 'North Salem Central School District',
      text: 'Nominating petitions filing due by April 19, 2027. Annual election vote on May 18, 2027.',
    });
    expect(northSalem).toMatchObject({
      districtName: 'North Salem Central School District',
      scopedToDistrictOnly: true,
      filingDeadline: '2027-04-19',
      filingWindowPrecision: 'day',
      electionDate: '2027-05-18',
    });

    const niagaraFalls = parseNyDistrictGuideCalendar({
      districtName: 'Niagara Falls City School District',
      text: 'Petition filing occurs in April 2027. Voting day is May 18, 2027.',
    });
    expect(niagaraFalls).toMatchObject({
      filingDeadline: '2027-04',
      filingWindowPrecision: 'month',
      electionDate: '2027-05-18',
    });

    const rushHenrietta = parseNyDistrictGuideCalendar({
      districtName: 'Rush-Henrietta Central School District',
      text: 'Board elections are at-large. Annual election vote May 18, 2027. Organizational meeting July 6, 2027.',
    });
    expect(rushHenrietta).toMatchObject({
      atLarge: true,
      electionDate: '2027-05-18',
      orgMeetingDate: '2027-07-06',
    });

    const middleCountry = parseNyDistrictGuideCalendar({
      districtName: 'Middle Country Central School District',
      text: 'Petition threshold is 2% linked to the last annual vote. Budget hearing May 5, 2027. Budget vote May 18, 2027.',
    });
    expect(middleCountry).toMatchObject({
      budgetHearingDate: '2027-05-05',
      budgetVoteDate: '2027-05-18',
      petitionThresholdRule: 'linked_to_last_annual_vote',
    });
  });

  it('loads verified NY school district guide targets and fails instead of returning ok on empty targets', async () => {
    const targets = loadNySchoolDistrictGuideTargets();
    expect(targets.length).toBeGreaterThanOrEqual(14);
    expect(targets.every((t) => t.url.startsWith('https://resources.finalsite.net/'))).toBe(true);

    const warn = vi.fn();
    const ctx = {
      today: '2026-12-30',
      log: { info: vi.fn(), warn, error: vi.fn() },
    } as unknown as RunContext;
    const res = await readNySchoolDistrictGuides(ctx);
    expect(res).toEqual({ kind: 'failed', directory: NY_SCHOOL_DISTRICT_GUIDES.key });
    expect(warn).toHaveBeenCalledWith('roster.empty_targets', {
      directory: NY_SCHOOL_DISTRICT_GUIDES.key,
      state: 'NY',
    });
  });
});
