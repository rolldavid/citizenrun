import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import {
  applyWiTypeAAddendumCorrections,
  detectMultiBodyCountyTypeANotice,
  parseWiCountyCombinedCandidateList,
  parseWiMultiBodyTypeANotice,
  reconcileWiTypeACountyEditions,
} from './parse.ts';
import type { PdfPositionedTextItem, PdfStrikethroughRect } from './parse.ts';

describe('Wisconsin county combined April candidate list parser', () => {
  it('parses towns, villages, cities, and school districts from one county candidate listing', () => {
    const syntheticCountyList = `
      PINECREST COUNTY CLERK
      April 6, 2027 Spring Election - Candidate Listing

      Town of Freedom
      Town Board Chairperson (Vote for 1)
      Alex Fixture | 100 Birch Road, Freedom, WI 53951
      Town Supervisor 1
      Vote for not more than 2
      Jordan Example | example@example.test
      Taylor Sample | (608) 555-0114

      Village of Prairiebrook
      Village President
      Vote for 1
      Morgan Placeholder

      City of Baraboo
      Mayor
      Vote for 1
      Casey Fixture

      Pinecrest Area School District
      School Board Member
      Vote for 3
      Riley Example
      Devon Sample
    `;

    const result = parseWiCountyCombinedCandidateList({
      text: syntheticCountyList,
      countyName: 'Sauk County',
      sourceUrl: 'https://sauk.example.wi.us/2027aprilcandidatelisting.pdf',
      targetYear: 2027,
    });

    expect(result.status).toBe('ok');
    expect(result.electionYear).toBe(2027);
    expect(result.electionDate).toBe('2027-04-06');
    expect(result.jurisdictionsCovered).toBe(4);
    expect(result.strippedPiiCount).toBe(3);
    expect(result.entries).toHaveLength(7);

    // Town of Freedom is disambiguated with Sauk County in its unitKey.
    expect(result.entries[0]).toMatchObject({
      jurisdictionKind: 'town',
      jurisdictionName: 'Town of Freedom',
      unitKey: 'wi:town:freedom:sauk',
      officeTitle: 'Town Board Chairperson',
      voteFor: 1,
      candidateName: 'Alex Fixture',
    });
    expect(result.entries[1]?.voteFor).toBe(2);
    expect(result.entries[3]).toMatchObject({
      jurisdictionKind: 'village',
      jurisdictionName: 'Village of Prairiebrook',
      officeTitle: 'Village President',
      candidateName: 'Morgan Placeholder',
    });
    expect(result.entries[4]).toMatchObject({
      jurisdictionKind: 'city',
      jurisdictionName: 'City of Baraboo',
      officeTitle: 'Mayor',
      candidateName: 'Casey Fixture',
    });
    expect(result.entries[5]).toMatchObject({
      jurisdictionKind: 'school_district',
      jurisdictionName: 'Pinecrest Area School District',
      voteFor: 3,
      candidateName: 'Riley Example',
    });

    expectNoPersonalData(result.parseResult.rows.map((r) => r.row));
  });

  it('rejects stale spring election candidate lists from prior years', () => {
    const staleList = `
      PINECREST COUNTY CLERK
      April 1, 2025 Spring Election - Candidate Listing
      Town of Freedom
      Town Board Chairperson
      Alex Fixture
    `;
    const result = parseWiCountyCombinedCandidateList({
      text: staleList,
      countyName: 'Sauk County',
      sourceUrl: 'https://sauk.example.wi.us/2025aprilcandidatelisting.pdf',
      targetYear: 2027,
    });

    expect(result.status).toBe('stale_election');
    expect(result.electionYear).toBe(2025);
    expect(result.entries).toEqual([]);
    expect(result.parseResult.rows).toEqual([]);
  });

  it('splits multi-body county Type A PDFs by embedded government, keeping Town vs City distinct, joint courts unmultiplied, and repeated vacants intact (CR-68)', () => {
    // Two-column coordinate fixture modeled after Brown/Marinette county Type A notices:
    // Left column: x=36 (headers/offices) and x=144 (names)
    // Right column: x=326 (headers/offices) and x=434 (names)
    const pdfItems: PdfPositionedTextItem[] = [
      // Left column
      { str: 'Town of Green Bay', x: 36, y: 740, width: 95, page: 1 },
      { str: 'Town Board Chair', x: 36, y: 720, width: 85, page: 1 },
      { str: 'Alex Mercer', x: 144, y: 720, width: 65, page: 1 },
      { str: 'Town Board Supervisor 1', x: 36, y: 702, width: 95, page: 1 },
      { str: 'Jordan Vance', x: 144, y: 703, width: 70, page: 1 }, // within 5 pts

      { str: 'City of Green Bay', x: 36, y: 665, width: 95, page: 1 },
      { str: 'Alderperson District 2 (3-year term)', x: 36, y: 645, width: 98, page: 1 },
      { str: 'Morgan Reed', x: 144, y: 645, width: 70, page: 1 },

      { str: 'Town of Scott', x: 36, y: 605, width: 75, page: 1 },
      { str: 'Town Constable', x: 36, y: 585, width: 75, page: 1 },
      { str: 'Vacant', x: 144, y: 585, width: 35, page: 1 },
      { str: 'Town Constable', x: 36, y: 567, width: 75, page: 1 },
      { str: 'Casey Quinn', x: 144, y: 567, width: 68, page: 1 },

      // Right column
      { str: 'Village of Greenleaf', x: 326, y: 740, width: 100, page: 1 },
      { str: 'Village Trustee Wards 3-6', x: 326, y: 720, width: 95, page: 1 },
      { str: 'Vacant', x: 434, y: 720, width: 35, page: 1 },
      { str: 'Village Trustee Wards 3-6', x: 326, y: 702, width: 95, page: 1 },
      { str: 'Vacant', x: 434, y: 702, width: 35, page: 1 },

      { str: 'Peshtigo School District', x: 326, y: 665, width: 115, page: 1 },
      { str: 'School Board Member Seat 7', x: 326, y: 645, width: 98, page: 1 },
      { str: 'Taylor Brooks', x: 434, y: 645, width: 70, page: 1 },
      { str: 'School Board Member Seat 8', x: 326, y: 627, width: 98, page: 1 },
      { str: 'Riley Park', x: 434, y: 627, width: 60, page: 1 },
      { str: 'School Board Member Seat 9', x: 326, y: 609, width: 98, page: 1 },
      { str: 'Devon Hollis', x: 434, y: 609, width: 68, page: 1 },

      // Joint Municipal Court serving multiple towns -> MUST emit ONE position, NEVER multiply!
      {
        str: 'Joint Municipal Court (Towns of Goodman, Niagara, Pembine)',
        x: 326,
        y: 565,
        width: 210,
        page: 1,
      },
      { str: 'Municipal Judge', x: 326, y: 545, width: 80, page: 1 },
      { str: 'Avery Grant', x: 434, y: 545, width: 65, page: 1 },
    ];

    const parsed = parseWiMultiBodyTypeANotice({
      pdfItems,
      countyName: 'Brown County',
      publishingAuthority: 'Brown County Clerk',
      hostingUrl: 'https://lawrence.example.gov/brown-county-2027-type-a.pdf',
      targetYear: 2027,
      editionDigest: 'digest-original',
      revisionOrder: 1,
    });

    expect(parsed.isMultiBody).toBe(true);
    expect(parsed.publishingAuthority).toBe('Brown County Clerk');
    expect(parsed.hostingUrl).toBe('https://lawrence.example.gov/brown-county-2027-type-a.pdf');

    // Same-name Town vs City remain strictly distinct by unitKey and kind!
    const townGb = parsed.positions.filter(
      (p) => p.governingUnit.unitKey === 'wi:town:green-bay:brown',
    );
    const cityGb = parsed.positions.filter(
      (p) => p.governingUnit.unitKey === 'wi:city:green-bay:brown',
    );
    expect(townGb.map((p) => [p.officeTitle, p.incumbentName])).toEqual([
      ['Town Board Chairperson', 'Alex Mercer'],
      ['Town Board Supervisor', 'Jordan Vance'],
    ]);
    expect(cityGb).toHaveLength(1);
    expect(cityGb[0]).toMatchObject({
      officeTitle: 'Alderperson',
      seatLabel: 'District 2',
      incumbentName: 'Morgan Reed',
      termYears: 3,
    });

    // Town of Scott preserves BOTH vacant constable AND named constable without inventing slot numbers
    const scottConstables = parsed.positions.filter(
      (p) => p.governingUnit.unitKey === 'wi:town:scott:brown',
    );
    expect(scottConstables).toHaveLength(2);
    expect(scottConstables.map((p) => [p.vacant, p.incumbentName, p.seatLabel])).toEqual([
      [true, null, null],
      [false, 'Casey Quinn', null],
    ]);

    // Village of Greenleaf retains BOTH identical vacant Wards 3-6 lines without collapsing or inventing slot numbers
    const greenleafVacants = parsed.positions.filter(
      (p) => p.governingUnit.unitKey === 'wi:village:greenleaf:brown',
    );
    expect(greenleafVacants).toHaveLength(2);
    expect(greenleafVacants.every((p) => p.vacant && p.seatLabel === 'Wards 3-6')).toBe(true);
    expect(greenleafVacants[0]?.id).not.toBe(greenleafVacants[1]?.id);

    // Distinct Peshtigo school seats 7, 8, 9 preserved
    const peshtigoSeats = parsed.positions.filter(
      (p) => p.governingUnit.kind === 'school_district',
    );
    expect(peshtigoSeats.map((p) => [p.seatLabel, p.incumbentName])).toEqual([
      ['Seat 7', 'Taylor Brooks'],
      ['Seat 8', 'Riley Park'],
      ['Seat 9', 'Devon Hollis'],
    ]);

    // Joint Municipal Court emitted ONCE with memberMunicipalities, NEVER multiplied across member towns!
    const courtPositions = parsed.positions.filter(
      (p) => p.governingUnit.kind === 'joint_municipal_court',
    );
    expect(courtPositions).toHaveLength(1);
    expect(courtPositions[0]).toMatchObject({
      officeTitle: 'Municipal Judge',
      incumbentName: 'Avery Grant',
      termEndDate: '2027-05-01',
    });
    expect(courtPositions[0]?.governingUnit.memberMunicipalities).toEqual([
      'Goodman',
      'Niagara',
      'Pembine',
    ]);

    // Detection helper flags multi-body county notices clearly
    const detected = detectMultiBodyCountyTypeANotice(
      'Town of Green Bay\nCity of Green Bay\nTown of Scott',
      'Brown',
    );
    expect(detected.isMultiBody).toBe(true);
    expect(detected.embeddedGovernments).toHaveLength(3);
  });

  it('applies PDF vector strikethrough addendum corrections, parks shifted/ambiguous geometry, retains prior revision, and blocks stale mirror reversion (CR-68)', () => {
    const originalParsed = parseWiMultiBodyTypeANotice({
      text: `
        Marinette County Combined Type A Notice
        Joint Municipal Court (Towns of Goodman, Niagara, Pembine)
        Municipal Judge | Avery Grant

        Town of Athelstane
        Town Board Supervisor 1 | Rowan Lane
        Town Board Supervisor 2 | Skyler Hale
      `,
      countyName: 'Marinette County',
      publishingAuthority: 'Marinette County Clerk',
      hostingUrl: 'https://marinette.example.gov/type-a-2027.pdf',
      targetYear: 2027,
      editionDigest: 'marinette-orig-sha',
      revisionOrder: 1,
    });

    // Addendum PDF items modeling Marinette's two vector strike bars + one shifted ambiguous strike bar:
    // 1. y=574.08 strikes "Goodman" before "Niagara" on the Joint Municipal Court line.
    // 2. y=457.92 strikes old Athelstane Supervisor 1 name "Rowan Lane" at x=170.88; replacement "Morgan Reed" at x=267.60.
    // 3. Shifted strike bar at y=200 overlaps no valid original scope -> parked for visual review!
    const addendumItems: PdfPositionedTextItem[] = [
      { str: 'Joint Municipal Court', x: 36, y: 590, width: 120, height: 10, page: 1 },
      { str: 'Goodman', x: 140, y: 574.08, width: 48, height: 10, page: 1 },
      { str: 'Niagara, Pembine', x: 196, y: 574.08, width: 95, height: 10, page: 1 },

      { str: 'Town of Athelstane', x: 36, y: 475, width: 105, height: 10, page: 1 },
      { str: 'Town Board Supervisor 1', x: 36, y: 457.92, width: 120, height: 10, page: 1 },
      { str: 'Rowan Lane', x: 170.88, y: 457.92, width: 72, height: 10, page: 1 },
      { str: 'Morgan Reed', x: 267.6, y: 457.92, width: 75, height: 10, page: 1 },

      // Ambiguous shifted multi-line text
      { str: 'Unknown Line A', x: 100, y: 210, width: 80, height: 10, page: 1 },
      { str: 'Unknown Line B', x: 100, y: 198, width: 80, height: 10, page: 1 },
    ];

    const strikeRects: PdfStrikethroughRect[] = [
      { page: 1, x: 139, y: 577, width: 50, height: 1.5 }, // strikes Goodman
      { page: 1, x: 170, y: 461, width: 74, height: 1.5 }, // strikes Rowan Lane
      { page: 1, x: 100, y: 196, width: 80, height: 22 }, // ambiguous multi-line overlap -> park!
    ];

    const addendum = applyWiTypeAAddendumCorrections({
      originalPositions: originalParsed.positions,
      addendumTextItems: addendumItems,
      strikethroughRects: strikeRects,
      editionMeta: {
        sourceUrl: 'https://marinette.example.gov/type-a-addendum-2027.pdf',
        digest: 'marinette-addendum-sha',
        revisionOrder: 2,
      },
    });

    expect(addendum.appliedCorrections).toHaveLength(2);
    expect(addendum.parkedCorrections).toHaveLength(1);
    expect(addendum.parkedCorrections[0]).toMatchObject({
      status: 'parked_for_review',
      reason: 'ambiguous_multi_line_overlap',
      infersResignation: false,
      infersReplacementDate: false,
    });

    // Prior revision is retained separately and untouched!
    const priorSup1 = addendum.priorRevision.find(
      (p) => p.governingUnit.name === 'Athelstane' && p.seatLabel === 'Seat 1',
    );
    expect(priorSup1?.incumbentName).toBe('Rowan Lane');

    // Corrected Athelstane Supervisor 1 has ONLY the replacement name (never both concatenated!)
    const correctedSup1 = addendum.correctedPositions.find(
      (p) => p.governingUnit.name === 'Athelstane' && p.seatLabel === 'Seat 1',
    );
    expect(correctedSup1?.incumbentName).toBe('Morgan Reed');
    expect(correctedSup1?.correctedFrom).toBe('Rowan Lane');
    expect(correctedSup1?.revisionOrder).toBe(2);

    // Joint Municipal Court scope removed Goodman while keeping Niagara & Pembine
    const correctedCourt = addendum.correctedPositions.find(
      (p) => p.governingUnit.kind === 'joint_municipal_court',
    );
    expect(correctedCourt?.governingUnit.memberMunicipalities).toEqual(['Niagara', 'Pembine']);

    // Stale mirror guard: a later fetch of an unchanged school mirror (different file hash, fetched later)
    // MUST NEVER revert the corrected county edition!
    const reconciled = reconcileWiTypeACountyEditions([
      {
        sourceUrl: 'https://marinette.example.gov/type-a-addendum-2027.pdf',
        digest: 'marinette-addendum-sha',
        fetchedAt: '2026-12-29T12:00:00Z',
        hasAddendumApplied: true,
        revisionOrder: 2,
        positions: addendum.correctedPositions,
      },
      {
        sourceUrl: 'https://pembine.example.k12.wi.us/marinette-copy-607.pdf',
        digest: 'school-mirror-different-hash-607',
        fetchedAt: '2026-12-30T15:00:00Z', // fetched AFTER the corrected county edition!
        isMirror: true,
        hasAddendumApplied: false,
        revisionOrder: 1,
        positions: originalParsed.positions,
      },
    ]);

    expect(reconciled.staleMirrorRevertsPrevented).toBeGreaterThanOrEqual(2);
    const finalSup1 = reconciled.positions.find(
      (p) => p.governingUnit.name === 'Athelstane' && p.seatLabel === 'Seat 1',
    );
    expect(finalSup1?.incumbentName).toBe('Morgan Reed');
    const finalCourt = reconciled.positions.find(
      (p) => p.governingUnit.kind === 'joint_municipal_court',
    );
    expect(finalCourt?.governingUnit.memberMunicipalities).toEqual(['Niagara', 'Pembine']);
  });
});
