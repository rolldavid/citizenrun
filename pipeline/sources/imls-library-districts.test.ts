import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { RunContext } from '../lib/runner.ts';
import type { CensusUnitSummary } from './hud-housing-authorities.ts';
import {
  IL_MUNICIPAL_TOWNSHIP_LIBRARIES,
  IL_MUNICIPAL_TOWNSHIP_LIBRARY_TARGETS,
  ImlsLayoutError,
  SOURCE_IDS,
  crosswalkIlMunicipalTownshipLibraries,
  isCensusLibraryDistrict,
  matchImlsToCensusLibraryDistricts,
  normalizeWholePersonLabel,
  parseIlLibraryFactsAndNotices,
  parseTwinLibraryBoardsHtml,
  readIlMunicipalTownshipLibraries,
  readImlsPlsAdministrativeEntities,
  reconcileLibraryBoardWithCountyDirectory,
} from './imls-library-districts.ts';

describe('imls-library-districts', () => {
  it('reads LIBNAME, STABR, ZIP, and PHONE from PLS_FY24_AE CSV and normalises values', async () => {
    const csv = [
      'STABR,FSCSKEY,LIBNAME,ADDRESS,CITY,ZIP,PHONE,C_LEGBAS',
      'IL,IL0001,FOUNTAIN OF YOUTH PUBLIC LIBRARY DISTRICT,100 MAIN ST,OAKDALE,60101,630-555-2100,LD',
      'MA,MA0002,BOSTON PUBLIC LIBRARY,700 BOYLSTON ST,BOSTON,2116,(617) 536-5400,CI',
      'OH,OH0003,MISSING PHONE LIBRARY DISTRICT,50 ELM ST,DAYTON,45402,-1,LD',
      'TX,TX0004,EMERGENCY PHONE LIBRARY,10 OAK ST,AUSTIN,78701,911,CI',
    ].join('\n');

    const rows = await readImlsPlsAdministrativeEntities(Readable.from([csv]));
    expect(rows).toEqual([
      {
        fscskey: 'IL0001',
        libname: 'FOUNTAIN OF YOUTH PUBLIC LIBRARY DISTRICT',
        stabr: 'IL',
        zip: '60101',
        phone: '6305552100',
        c_legbas: 'LD',
      },
      {
        fscskey: 'MA0002',
        libname: 'BOSTON PUBLIC LIBRARY',
        stabr: 'MA',
        zip: '02116',
        phone: '6175365400',
        c_legbas: 'CI',
      },
      {
        fscskey: 'OH0003',
        libname: 'MISSING PHONE LIBRARY DISTRICT',
        stabr: 'OH',
        zip: '45402',
        phone: null,
        c_legbas: 'LD',
      },
      {
        fscskey: 'TX0004',
        libname: 'EMERGENCY PHONE LIBRARY',
        stabr: 'TX',
        zip: '78701',
        phone: null,
        c_legbas: 'CI',
      },
    ]);
  });

  it('throws ImlsLayoutError when a required column is missing from the header', async () => {
    const badCsv = 'STABR,LIBNAME,ZIP\nIL,EXAMPLE LIBRARY,60101\n';
    await expect(readImlsPlsAdministrativeEntities(Readable.from([badCsv]))).rejects.toThrow(
      ImlsLayoutError,
    );
  });

  it('matches exclusively to Census library special districts and skips city libraries', () => {
    const censusUnits: CensusUnitSummary[] = [
      {
        pid6: '170901',
        unit_name: 'FOUNTAIN OF YOUTH PUBLIC LIBRARY DISTRICT',
        state: 'IL',
        zip: '60101',
        tab: 'Special District',
        function_name: '52 - LIBRARIES',
        active: true,
      },
      {
        pid6: '250001',
        unit_name: 'CITY OF BOSTON',
        state: 'MA',
        zip: '02116',
        tab: 'General Purpose',
        function_name: null,
        active: true,
      },
      {
        pid6: '250002',
        unit_name: 'BOSTON PUBLIC LIBRARY',
        state: 'MA',
        zip: '02116',
        tab: 'General Purpose',
        function_name: null,
        active: true,
      },
      {
        pid6: '170902',
        unit_name: 'INACTIVE LIBRARY DISTRICT',
        state: 'IL',
        zip: '60102',
        tab: 'Special District',
        function_name: '52 - LIBRARIES',
        active: false,
      },
    ];

    expect(censusUnits.map((unit) => isCensusLibraryDistrict(unit))).toEqual([
      true,
      false,
      false,
      false,
    ]);

    const matched = matchImlsToCensusLibraryDistricts(
      [
        {
          fscskey: 'IL0001',
          libname: 'Fountain of Youth Public Library District',
          stabr: 'IL',
          zip: '60101',
          phone: '6305552100',
          c_legbas: 'LD',
        },
        {
          fscskey: 'MA0002',
          libname: 'Boston Public Library',
          stabr: 'MA',
          zip: '02116',
          phone: '6175365400',
          c_legbas: 'CI',
        },
        {
          fscskey: 'IL0002',
          libname: 'Inactive Library District',
          stabr: 'IL',
          zip: '60102',
          phone: '6305552222',
          c_legbas: 'LD',
        },
      ],
      censusUnits,
      { checkedAt: '2026-12-24' },
    );

    expect(matched.matchedDistricts).toBe(1);
    expect(matched.skippedNonDistricts).toBe(2);
    expect(matched.contacts).toHaveLength(1);
    expect(matched.contacts[0]).toMatchObject({
      owner_kind: 'unit',
      owner_key: 'census:170901',
      kind: 'phone',
      value: '(630) 555-2100',
      label: 'public library',
      source_id: 'imls-library-districts',
      confirmation: 'single_source',
      official_role: null,
      recipient_title: null,
    });
    expect(matched.contacts[0]?.source_key).toMatch(/^unit\|census:170901\|phone\|/);
    expect(matched.phoneObservations).toHaveLength(1);
  });

  it('uses ZIP disambiguation when two library districts share the same name in a state', () => {
    const censusUnits: CensusUnitSummary[] = [
      {
        pid6: '180101',
        unit_name: 'UNION PUBLIC LIBRARY DISTRICT',
        state: 'IL',
        zip: '60180',
        tab: 'Special District',
        function_name: '52 - LIBRARIES',
        active: true,
      },
      {
        pid6: '180102',
        unit_name: 'UNION PUBLIC LIBRARY DISTRICT',
        state: 'IL',
        zip: '62952',
        tab: 'Special District',
        function_name: '52 - LIBRARIES',
        active: true,
      },
    ];

    const matched = matchImlsToCensusLibraryDistricts(
      [
        {
          fscskey: 'IL0101',
          libname: 'Union Public Library District',
          stabr: 'IL',
          zip: '62952',
          phone: '6185554100',
          c_legbas: 'LD',
        },
      ],
      censusUnits,
      { checkedAt: '2026-12-24' },
    );

    expect(matched.matchedDistricts).toBe(1);
    expect(matched.contacts[0]?.owner_key).toBe('census:180102');
    expect(matched.contacts[0]?.value).toBe('(618) 555-4100');
  });

  it('crosswalks IMLS CI/TO/LD authorities without creating special districts for municipal or township libraries (CR-47)', () => {
    expect(SOURCE_IDS).toEqual(['imls-library-districts', 'il-municipal-township-libraries']);
    expect(IL_MUNICIPAL_TOWNSHIP_LIBRARIES.key).toBe('il-municipal-township-libraries');

    const results = crosswalkIlMunicipalTownshipLibraries([
      {
        imlsRow: {
          fscskey: 'IL0501',
          libname: 'Skokie Public Library',
          stabr: 'IL',
          zip: '60077',
          phone: null,
          c_legbas: 'CI',
        },
        hasBoardOrRuleElectionProof: true,
      },
      {
        imlsRow: {
          fscskey: 'IL0502',
          libname: 'Example Township Library',
          stabr: 'IL',
          zip: '60401',
          phone: null,
          c_legbas: 'TO',
        },
        hasCountyDirectoryCorroboration: true,
      },
      {
        imlsRow: {
          fscskey: 'IL0503',
          libname: 'Clerk Packet Library',
          stabr: 'IL',
          zip: '60101',
          phone: null,
          c_legbas: 'CI',
        },
        hasClerkPacketCorroboration: true,
        hasCensusDistrictEquivalent: true,
      },
      {
        imlsRow: {
          fscskey: 'IL0504',
          libname: 'Downers Grove Public Library',
          stabr: 'IL',
          zip: '60515',
          phone: null,
          c_legbas: 'CI',
        },
        isAppointedOrCommission: true,
      },
      {
        imlsRow: {
          fscskey: 'IL0505',
          libname: 'Unverified Village Library',
          stabr: 'IL',
          zip: '60190',
          phone: null,
          c_legbas: 'CI',
        },
      },
    ]);

    expect(
      results.map((r) => [r.parentUnitKind, r.createsNewSpecialDistrict, r.methodClass]),
    ).toEqual([
      ['municipality', false, 'board_rule_elected'],
      ['township', false, 'county_directory_corroborated'],
      ['municipality', false, 'clerk_packet_corroborated'],
      ['municipality', false, 'excluded_appointed'],
      ['municipality', false, 'method_unknown'],
    ]);
    expect(results[2]?.identityReview).toBe(true);
    expect(results.map((r) => r.provesIndividualElection)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('parses twin boards on one page (Park Forest + Olympia Fields), excludes appointed commissions, and splits multi-trustee lists (Divernon)', () => {
    const html = `
      <html><body><main>
        <h2>Park Forest Public Library Board of Trustees</h2>
        <ul>
          <li>Alice Rivera - President (2027)</li>
          <li>Devon Carter - Vice President (2029)</li>
          <li>Jordan Patel - Secretary (2027)</li>
          <li>Morgan Ellis - Treasurer (2029)</li>
          <li>Taylor Brooks - Trustee (2031)</li>
          <li>Casey Quinn - Trustee (2027)</li>
          <li>Skyler Monroe - Trustee (2029)</li>
        </ul>
        <h2>Olympia Fields Public Library Board of Trustees</h2>
        <p>Current board vacancy notice: seeking applicants to fill open trustee seat.</p>
        <ul>
          <li>Robin Parker - President</li>
          <li>Alex Mercer - Vice President</li>
          <li>Drew Harper - Secretary</li>
          <li>Jamie Reed - Treasurer</li>
          <li>Avery Lane - Trustee</li>
          <li>Quinn Foster - Trustee</li>
          <li>Rowan Blake - Trustee</li>
        </ul>
        <h2>Oak Brook Library Commission</h2>
        <p>Seven-member advisory Library Commission appointed by the Village President.</p>
        <ul>
          <li>Harper Cole - Commissioner</li>
        </ul>
        <h2>Divernon Township Library Board</h2>
        <p>Trustees: Peyton Shaw, Reese Morgan, Cameron Hayes</p>
      </main></body></html>
    `;

    const sections = parseTwinLibraryBoardsHtml(html);
    expect(sections).toHaveLength(4);
    expect(sections[0]).toMatchObject({
      authorityName: 'Park Forest Public Library Board of Trustees',
      excluded: false,
      vacancyConflict: false,
    });
    expect(sections[0]?.members).toHaveLength(7);

    expect(sections[1]).toMatchObject({
      authorityName: 'Olympia Fields Public Library Board of Trustees',
      excluded: false,
      vacancyConflict: true,
    });
    expect(sections[1]?.members).toHaveLength(7);

    expect(sections[2]).toMatchObject({
      authorityName: 'Oak Brook Library Commission',
      governance: 'appointed_or_commission',
      excluded: true,
    });

    expect(sections[3]?.members.map((m) => m.name)).toEqual([
      'Peyton Shaw',
      'Reese Morgan',
      'Cameron Hayes',
    ]);
  });

  it('reconciles boards against county directories and Clarendon Hills term PDF with strict whole-label uniqueness', () => {
    expect(normalizeWholePersonLabel('Dr. José Rivera, Jr.')).toBe('jose rivera jr');

    // Clarendon Hills term-end PDF: 4 exact matches vs 3 unlinked even when surname/order match,
    // and never manufactures day of month (preserves YYYY-MM).
    const clarendon = reconcileLibraryBoardWithCountyDirectory(
      [
        { label: 'Alice Rivera' },
        { label: 'Devon Carter Jr.' },
        { label: 'Jordan Patel' },
        { label: 'Morgan Ellis' },
        { label: 'Taylor Brooks' },
        { label: 'Casey Quinn' },
        { label: 'Skyler Monroe' },
      ],
      [
        { label: 'Alice Rivera', status: 'election', termEnd: 'May 2027' },
        { label: 'Devon Carter Jr.', status: 'appointment', termEnd: 'May 2027' },
        { label: 'Jordan Patel', status: 'election', termEnd: 'May 2029' },
        { label: 'Morgan Ellis', status: 'review', termEnd: 'May 2029' },
        { label: 'Taylor M. Brooks', status: 'election', termEnd: 'May 2027' },
        { label: 'Christopher Quinn', status: 'election', termEnd: 'May 2029' },
        { label: 'S. Monroe', status: 'election', termEnd: 'May 2029' },
        { label: 'Unmatched County Row', status: 'election', termEnd: 'May 2027' },
      ],
    );

    expect(clarendon.exactMatches).toHaveLength(4);
    expect(clarendon.exactMatches.map((m) => [m.boardLabel, m.status, m.termEnd])).toEqual([
      ['Alice Rivera', 'election', '2027-05'],
      ['Devon Carter Jr.', 'appointment', '2027-05'],
      ['Jordan Patel', 'election', '2029-05'],
      ['Morgan Ellis', 'review', '2029-05'],
    ]);
    // Middle-name variant goes to review lead, NOT exact match!
    expect(clarendon.middleNameReviewLeads).toHaveLength(1);
    expect(clarendon.middleNameReviewLeads[0]?.boardLabel).toBe('Taylor Brooks');
    // Different given name / initial remain unlinked even when surname matches!
    expect(clarendon.unlinkedBoardRows.map((r) => r.label)).toEqual([
      'Casey Quinn',
      'Skyler Monroe',
    ]);
    expect(clarendon.unlinkedCountyRows).toHaveLength(3);
    expect(clarendon.inferredDepartures).toBe(0);
  });

  it('parses supporting facts (Evergreen Park, Itasca, Bellwood) and April 6, 2027 election notices (Addison, Skokie, Morton Grove, Northbrook, Rantoul)', () => {
    const evergreen = parseIlLibraryFactsAndNotices({
      libraryName: 'Evergreen Park Public Library',
      text: 'By local ordinance, trustee terms were reduced from 6 years to 4-year terms. Officers are elected for a two-year term. Trustees serve without compensation and are reimbursed for actual and necessary expenses.',
      templateTermYears: 6,
    });
    expect(evergreen.preferredTermYears).toBe(4);
    expect(evergreen.localRulePreferredOverTemplate).toBe(true);
    expect(evergreen.internalOfficerTermYears).toBe(2);
    expect(evergreen.unpaid).toBe(true);
    expect(evergreen.expensesOnlyClause).toBe(true);
    expect(evergreen.salaryAmount).toBeNull();

    const bellwood = parseIlLibraryFactsAndNotices({
      libraryName: 'Bellwood Public Library',
      text: 'Invitation to fill a trustee term through May 2027.',
      listedCardCount: 7,
    });
    expect(bellwood.vacancyInvitationConflict).toBe(true);

    const mortonGrove = parseIlLibraryFactsAndNotices({
      libraryName: 'Morton Grove Public Library',
      text: 'April 6, 2027 Consolidated Election: three 6-year library trustee terms. Nonpartisan ballot with no primary.',
    });
    expect(mortonGrove).toMatchObject({
      electionDate: '2027-04-06',
      nonpartisan: true,
      noPrimary: true,
      libraryPositions: [{ count: 3, termYears: 6 }],
      impliesCurrentVacancy: false,
    });

    const northbrook = parseIlLibraryFactsAndNotices({
      libraryName: 'Northbrook Public Library',
      text: 'April 6, 2027 election: four 4-year library trustee terms. Separately, four village trustees will be elected for four village terms of two lengths.',
    });
    expect(northbrook.libraryPositions).toEqual([{ count: 4, termYears: 4 }]);
    expect(northbrook.excludedMunicipalContestMention).toBe(true);
    expect(northbrook.impliesCurrentVacancy).toBe(false);

    const rantoul = parseIlLibraryFactsAndNotices({
      libraryName: 'Rantoul Public Library',
      text: 'Election Notice April 6, 2027: two 6-year library trustee positions. Village districts 2, 4, and 6 also appear on the ballot for three 4-year village trustee terms.',
    });
    expect(rantoul.libraryPositions).toEqual([{ count: 2, termYears: 6 }]);
    expect(rantoul.excludedMunicipalContestMention).toBe(true);
    expect(rantoul.impliesCurrentVacancy).toBe(false);
  });

  it('exports verified IL municipal library targets and fails instead of returning ok on empty targets', async () => {
    expect(IL_MUNICIPAL_TOWNSHIP_LIBRARY_TARGETS.length).toBeGreaterThan(0);
    const warn = vi.fn();
    const ctx = {
      today: '2026-12-30',
      log: { info: vi.fn(), warn, error: vi.fn() },
    } as unknown as RunContext;
    const res = await readIlMunicipalTownshipLibraries(ctx);
    expect(res).toEqual({ kind: 'failed', directory: IL_MUNICIPAL_TOWNSHIP_LIBRARIES.key });
    expect(warn).toHaveBeenCalledWith('roster.empty_targets', {
      directory: IL_MUNICIPAL_TOWNSHIP_LIBRARIES.key,
      state: 'IL',
    });
  });
});
