import { describe, expect, it } from 'vitest';
import {
  NH_PAUSED_TOWNS,
  buildNhSplitClerkCalendars,
  compareNhPersonNames,
  evaluateNhTownRosterRows,
  isNhTownPaused,
  normalizeNhPersonOrder,
  parseNhExpiryYear,
  parseNhTownFilingNotice,
  parseNhWarrantDocxXml,
} from './nh-town-floor.ts';

describe('NH town floor elections, split clerk calendars, and roster guards (CR-61)', () => {
  it('parses all 11 Bath floor-election oaths from DOCX XML with split runs, plural continuation, combined title, and zero motion participants', () => {
    const bathDocxXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>TOWN OF BATH - RESULTS OF THE 2026 WARRANT</w:t></w:r></w:p>
    <w:p><w:r><w:t>Article 1: Election of Town Officers</w:t></w:r></w:p>
    <w:p><w:r><w:t>Moderator - 2 year term: </w:t></w:r><w:r><w:t>Morgan Reid was nominated and accepted. Motion by Harper Vance, seconded by Finley Ward, to cast one ballot for Morgan Reid. Carried. Oath of office administered to Morgan Reid.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Town Clerk / Tax Collector - 3 year term: Avery Stone was nominated and accepted. Motion made by Rowan Hale, seconded by Quinn Mercer, to cast a single ballot for Avery Stone. Oath administered to Avery Stone.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Selectman - 3 year term: Riley Quinn was nominated and accepted. Moved by Harper Vance, seconded by Rowan Hale, to cast one ballot for Riley Quinn. Sworn in.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Town Treasurer - 1 year term: Jordan Pike was nominated and accepted. Motion by Finley Ward, seconded by Quinn Mercer, to cast one ballot for Jordan Pike. Took the oath.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Trustee of Trust Funds - 3 year term: Casey Brooks was nominated and accepted. Motion by Harper Vance, seconded by Finley Ward, to cast one ballot for Casey Brooks. Oath administered to Casey Brooks.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Cemetery Trustee - 3 year term: Taylor Shaw was nominated and accepted. Motion by Rowan Hale, seconded by Quinn Mercer, to cast one ballot for Taylor Shaw. Sworn in.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Library Trustees</w:t></w:r></w:p>
    <w:p><w:r><w:t>Three-year term: Devon Park was nominated and accepted. Motion by Harper Vance, seconded by Rowan Hale, to cast one ballot for Devon Park. Oath administered to Devon Park.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Three-year term: Sawyer Bell was nominated and accepted. Motion by Finley Ward, seconded by Quinn Mercer, to cast one ballot for Sawyer Bell. Took the oath.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Two-year term: Skyler Frost was nominated and accepted. Motion by Harper Vance, seconded by Finley Ward, to cast one ballot for Skyler Frost. Sworn in.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Town Auditor - 1 year term: Elliot Shaw was nominated and accepted. Motion by Rowan Hale, seconded by Quinn Mercer, to cast one ballot for Elliot Shaw. Oath administered to Elliot Shaw.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Supervisor of the Checklist - 6 year term: Emerson Cole was nominated and accepted. Motion by Harper Vance, seconded by Finley Ward, to cast one ballot for Emerson Cole. Sworn in.</w:t></w:r></w:p>
    <w:p><w:r><w:instrText>MACROBUTTON IgnoreMe</w:instrText><w:t>Article 2: Operating Budget</w:t></w:r></w:p>
    <w:p><w:r><w:t>Selectman - 3 year term: Should Not Be Parsed was nominated and sworn in.</w:t></w:r></w:p>
  </w:body>
</w:document>`;

    const result = parseNhWarrantDocxXml(bathDocxXml, {
      town: 'Bath',
      unitKey: 'census:130738',
      meetingDate: '2026-03-10',
      sourceUrl:
        'https://www.bath-nh.org/uploads/5/1/5/6/51567281/results_of_the_2026_bath_warrant.docx',
    });

    expect(result.paused).toBe(false);
    expect(result.stoppedAtArticle).toMatch(/^Article 2/u);
    expect(result.events).toHaveLength(11);

    // Every Bath record is an oath event on 2026-03-10 with null single-ballot vote totals
    expect(result.events.every((e) => e.eventKind === 'reported_oath')).toBe(true);
    expect(result.events.every((e) => e.eventDate === '2026-03-10')).toBe(true);
    expect(result.events.every((e) => e.voteTotal === null && e.singleBallotCast)).toBe(true);

    // Combined Town Clerk / Tax Collector recorded once with 3-year term (nextExpectedYear 2029, not 2027!)
    const clerk = result.events.find((e) => e.roleCode === 'C');
    expect(clerk?.combinedTitle).toBe(true);
    expect(clerk?.termYears).toBe(3);
    expect(clerk?.nextExpectedYear).toBe(2029);

    // Three Library Trustees inherit the plural heading with terms 3, 3, 2
    const libraryEvents = result.events.filter((e) => e.roleCode === 'L');
    expect(libraryEvents).toHaveLength(3);
    expect(libraryEvents.map((e) => e.termYears)).toEqual([3, 3, 2]);
    expect(libraryEvents.every((e) => e.inheritedHeading)).toBe(true);

    // Trap guard: movers and seconders are NEVER admitted as nominees/oath events
    const nomineeNames = new Set(result.events.map((e) => e.nomineeName));
    for (const participant of ['Harper Vance', 'Finley Ward', 'Rowan Hale', 'Quinn Mercer']) {
      expect(nomineeNames.has(participant)).toBe(false);
      expect(result.excludedMotionParticipants).toContain(participant);
    }
    expect(nomineeNames.has('Should Not Be Parsed')).toBe(false);
  });

  it('extracts nine Gilsum openings with 5:00 p.m. body cutoff and zero candidate identities', () => {
    const gilsumNotice = `
Event Header: 12:00 PM
Pursuant to RSA 669:21, the first day for candidates to file declarations of candidacy with the Town Clerk is January 20, 2027 through January 29, 2027.
The Town Clerk will be available on the final day from 3:00 p.m. to 5:00 p.m.
Open Positions:
- Town Clerk - 3 year term
- Selectman - 3 year term
- Town Treasurer - 1 year term
- Trustee of Trust Funds - 3 year term
- Cemetery Trustee - 3 year term
- 2 Budget Committee Members - 3 year term
- 2 Library Trustees - 3 year term
`;

    const parsed = parseNhTownFilingNotice(gilsumNotice, {
      town: 'Gilsum',
      unitKey: 'census:108949',
      sourceUrl: 'https://gilsum-nh.gov/events/filing-notice-2027/',
    });

    expect(parsed.paused).toBe(false);
    expect(parsed.filingStartDate).toBe('2027-01-20');
    expect(parsed.filingCloseTimestamp).toBe('2027-01-29T17:00');
    expect(parsed.openings).toHaveLength(7);
    expect(parsed.totalOpenings).toBe(9);
    expect(parsed.candidates).toEqual([]);
    expect(parsed.openings.every((o) => o.candidateIdentities.length === 0)).toBe(true);

    const treasurer = parsed.openings.find((o) => o.roleCode === 'T');
    expect(treasurer?.termYears).toBe(1);
    const budget = parsed.openings.find((o) => o.roleCode === 'B');
    expect(budget?.openings).toBe(2);
    const library = parsed.openings.find((o) => o.roleCode === 'L');
    expect(library?.openings).toBe(2);
  });

  it('keeps Newport town and school calendars strictly separate alongside New Boston control', () => {
    const calendars = buildNhSplitClerkCalendars([
      {
        town: 'Newport',
        unitKey: 'census:212757',
        trackKind: 'school',
        filingStartDate: '2027-01-20',
        filingEndDate: '2027-01-29',
        deliberativeSessionDate: '2027-01-30',
        electionDate: '2027-03-09',
        sourceUrl: 'https://www.newportnh.gov/1362/Elections-Voting',
      },
      {
        town: 'Newport',
        unitKey: 'census:212757',
        trackKind: 'town',
        filingStartDate: '2027-03-24',
        filingEndDate: '2027-04-02',
        deliberativeSessionDate: '2027-04-06',
        electionDate: '2027-05-11',
        sourceUrl: 'https://www.newportnh.gov/1362/Elections-Voting',
      },
      {
        town: 'New Boston',
        unitKey: 'census:170057',
        trackKind: 'town',
        filingStartDate: '2027-01-20',
        filingEndDate: '2027-01-29',
        deliberativeSessionDate: null,
        electionDate: '2027-03-09',
        sourceUrl: 'https://www.newbostonnh.gov/news/2027-public-notice-important-dates',
      },
    ]);

    expect(calendars).toHaveLength(3);
    const newportSchool = calendars.find((c) => c.calendarKey === 'nh:newport:school:2027');
    const newportTown = calendars.find((c) => c.calendarKey === 'nh:newport:town:2027');
    expect(newportSchool?.electionDate).toBe('2027-03-09');
    expect(newportTown?.electionDate).toBe('2027-05-11');
    expect(newportSchool?.calendarKey).not.toBe(newportTown?.calendarKey);
  });

  it('retains all 56 paused Strafford and Sutton observations outside production while keeping Stratford active', () => {
    expect(NH_PAUSED_TOWNS.has('strafford')).toBe(true);
    expect(NH_PAUSED_TOWNS.has('sutton')).toBe(true);
    expect(isNhTownPaused('Strafford')).toBe(true);
    expect(isNhTownPaused('Sutton')).toBe(true);
    // Strafford and Stratford are distinct NH towns
    expect(isNhTownPaused('Stratford')).toBe(false);

    const straffordRows = Array.from({ length: 30 }, (_, idx) => ({
      sectionHeading: 'Selectmen',
      rawLine: `Morgan Reid${String(idx)} 2028`,
    }));
    const suttonRows = Array.from({ length: 26 }, (_, idx) => ({
      sectionHeading: 'Town Officers',
      rawLine: `Avery Stone${String(idx)} 2028`,
    }));

    const strafford = evaluateNhTownRosterRows(straffordRows, {
      town: 'Strafford',
      sourceUrl: 'https://strafford.example.test/officers',
    });
    const sutton = evaluateNhTownRosterRows(suttonRows, {
      town: 'Sutton',
      sourceUrl: 'https://sutton.example.test/officers',
    });

    expect(strafford.paused).toBe(true);
    expect(sutton.paused).toBe(true);
    expect(strafford.accepted).toHaveLength(0);
    expect(sutton.accepted).toHaveLength(0);
    expect(strafford.held.length + sutton.held.length).toBe(56);
    expect(strafford.held.every((o) => o.status === 'paused_host')).toBe(true);

    // Stratford remains active and preserves raw 2028 distribution without fabricating years
    const stratford = evaluateNhTownRosterRows(
      [
        { sectionHeading: 'Supervisors of the Checklist', rawLine: 'Morgan Reid 2028' },
        { sectionHeading: 'Supervisors of the Checklist', rawLine: 'Avery Stone 2028' },
      ],
      { town: 'Stratford', sourceUrl: 'https://stratfordnh.gov/supervisors-of-the-checklist/' },
    );
    expect(stratford.paused).toBe(false);
    expect(stratford.accepted).toHaveLength(2);
    expect(stratford.accepted.map((o) => o.termEndYear)).toEqual([2028, 2028]);
  });

  it('enforces role-specific overrides, Staff stops, over-cap quarantine, reversed-name matching, and raw implausible expiry preservation', () => {
    // Nelson dot leaders: appointed treasurer and contracted auditor override elected section heading
    const nelson = evaluateNhTownRosterRows(
      [
        {
          sectionHeading: 'One-Year Elected Officials',
          sectionSelection: 'elected',
          roleLabel: 'Town Treasurer',
          rawLine: 'Morgan Reid ........................ Appointed Open Term',
        },
        {
          sectionHeading: 'One-Year Elected Officials',
          sectionSelection: 'elected',
          roleLabel: 'Auditor',
          rawLine: 'North Audit Group .................. Professional Contract',
        },
        {
          sectionHeading: 'Selectboard',
          sectionSelection: 'elected',
          roleLabel: 'Selectman',
          rawLine: 'Avery Stone ........................ 2028',
        },
      ],
      { town: 'Nelson', sourceUrl: 'https://www.townofnelson.org/town-officials/' },
    );
    expect(nelson.accepted).toHaveLength(1);
    expect(nelson.accepted[0]?.roleCode).toBe('S');
    expect(nelson.excluded.map((e) => e.status)).toEqual([
      'excluded_appointed',
      'excluded_professional_contract',
    ]);

    // Landaff over-cap quarantine: 4 trust-fund trustees against cap 3 quarantines ONLY F without dropping S
    const landaff = evaluateNhTownRosterRows(
      [
        { sectionHeading: 'Selectboard', rawLine: 'Morgan Reid 2027' },
        { sectionHeading: 'Selectboard', rawLine: 'Avery Stone 2028' },
        { sectionHeading: 'Selectboard', rawLine: 'Riley Quinn 2029' },
        { sectionHeading: 'Trustees of Trust Funds', rawLine: 'Jordan Pike 2027' },
        { sectionHeading: 'Trustees of Trust Funds', rawLine: 'Casey Brooks 2028' },
        { sectionHeading: 'Trustees of Trust Funds', rawLine: 'Taylor Shaw 2029' },
        { sectionHeading: 'Trustees of Trust Funds', rawLine: 'Devon Park 2029' },
      ],
      {
        town: 'Landaff',
        sourceUrl: 'https://landaffnh.org/officers.html',
        seatCapsByRole: { S: 3, F: 3 },
      },
    );
    expect(landaff.overCapOffices).toEqual(['F']);
    expect(landaff.accepted).toHaveLength(3);
    expect(landaff.accepted.every((o) => o.roleCode === 'S')).toBe(true);
    expect(landaff.held).toHaveLength(4);
    expect(landaff.held.every((o) => o.status === 'held_over_cap')).toBe(true);

    // Center Harbor Staff stop + Chatham ex-officio cemetery trustees + Gilsum March 3030 raw preservation
    const mixed = evaluateNhTownRosterRows(
      [
        { sectionHeading: 'Board of Selectmen', rawLine: 'Morgan Reid 2028' },
        {
          sectionHeading: 'Cemetery Trustees',
          rawLine: 'Selectmen serve as Cemetery Trustees',
        },
        {
          sectionHeading: 'Cemetery Committee Treasurer',
          rawLine: 'Avery Stone 2028',
        },
        {
          sectionHeading: 'Supervisors of the Checklist',
          rawLine: 'Riley Quinn March 3030',
        },
        { sectionHeading: 'Staff', rawLine: 'Jordan Pike Town Administrator' },
        { sectionHeading: 'Board of Selectmen', rawLine: 'Casey Brooks 2029' },
      ],
      {
        town: 'Center Harbor',
        sourceUrl: 'https://www.centerharbornh.gov/pages/board-of-selectmen',
      },
    );
    expect(mixed.accepted).toHaveLength(1);
    expect(mixed.excluded.map((e) => e.status)).toEqual([
      'excluded_ex_officio_same_people',
      'excluded_non_seat_staff',
    ]);
    const badYear = mixed.held.find((h) => h.status === 'held_implausible_term');
    expect(badYear?.rawTermEnd).toBe('March 3030');
    expect(badYear?.termEndYear).toBeNull();
    expect(parseNhExpiryYear('March 3030')).toEqual({
      rawTermEnd: 'March 3030',
      termEndYear: null,
      implausible: true,
    });

    // Richmond reversed surname-first matching & formal/familiar given-name review
    expect(normalizeNhPersonOrder('Reid, Morgan')?.canonical).toBe('Morgan Reid');
    expect(compareNhPersonNames('Reid, Morgan', 'Morgan Reid')).toBe('exact_match');
    expect(compareNhPersonNames('Robert Brooks', 'Bob Brooks')).toBe('surname_only_review');
  });
});
