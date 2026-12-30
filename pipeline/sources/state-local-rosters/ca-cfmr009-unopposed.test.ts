import { describe, expect, it } from 'vitest';
import type { BJurisdiction } from '@citizenrun/shared';
import { jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  CA_CFMR009_REPORTS,
  CA_CFMR009_UNOPPOSED,
  cfmr009WinnersToDirectoryRows,
  formatClerkCandidateName,
  readCaCfmr009Unopposed,
} from './ca-cfmr009-unopposed.ts';
import {
  containsPii,
  parseCaCfmr009Report,
  parseOcAppointmentInLieuCertificate,
  parseSloSufficientCandidatesNotice,
} from './unopposed-winners.ts';

const SJ_2026_TEXT = [
  'November 3 2026 General Election - 11/3/2026',
  'Contest',
  'Stanislaus BOE Trustee Area 1 On Ballot: No2519 Vote For: 1',
  'KIM A ROSEQualified 1 Candidate Stmt Filed? No',
  'Incumbent',
  'Res: 412 Elm St, Modesto CA 95354 Mail: PO Box 100 Main: (209) 555-0144',
  'Email: kim.rose@example.test',
  'Manteca USD Trustee Area 3 Unexpired Term On Ballot: No2633 Vote For: 1',
  'ELENA NAVARROQualified 1 Candidate Stmt Filed? Yes - 7/20/2026',
  'Educator',
  'Res: 55 Oak Rd, Manteca CA 95336',
  'Lockeford Community Services District On Ballot: No4100 Vote For: 3',
  'CARLOS MENDEZQualified 1 Candidate Stmt Filed? No',
  'Res: Do Not Release Res Addr Mail: Do Not Release Mail Addr',
  'San Joaquin Delta CCD Trustee Area 4 On Ballot: Yes2534 Vote For: 1',
  'CONTESTED ONEQualified 1 Candidate Stmt Filed? No',
  'CONTESTED TWOQualified 2 Candidate Stmt Filed? No',
].join('\n');

const SJ_2024_TEXT = [
  'November 5 2024 General Election - 11/5/2024',
  'Contest',
  'United States Senator On Ballot: No1350 Vote For: 1',
  'FEDERAL CANDIDATE DEMQualified 1 Candidate Stmt Filed? No',
  'Manteca USD Trustee Area 3 On Ballot: No2633 Vote For: 1',
  'PRIOR HOLDERQualified 1 Candidate Stmt Filed? No',
  'Banta USD Trustee Area 1 On Ballot: No2641 Vote For: 1',
  'DAVID WALLACEQualified 1 Candidate Stmt Filed? No',
  'Res: 810 Pine Ave, Tracy CA 95376',
  'Email: dwallace@example.test',
  'Banta USD Trustee Area 5 Unexpired Term On Ballot: No2645 Vote For: 1',
  'EXPIRED SHORT TERMQualified 1 Candidate Stmt Filed? No',
  'North S.J. Water Conservation District Division 2 On Ballot: No5202 Vote For: 1',
  'PATRICIA CHENQualified 1 Candidate Stmt Filed? No',
].join('\n');

const TEHAMA_2026_TEXT = [
  'November 3 2026 General Election - 11/3/2026',
  'Contest',
  'Community College District Trustee Area F On Ballot: No3500 Vote For: 1',
  'Michelle HickokQualified 1 Candidate Stmt Filed? No',
  'Email: mhickok@example.test',
  'Los Molinos Unifed School District Tehama Trustee Area On Ballot: No3320 Vote For: 1',
  'HANNAH MERCERQualified 1 Candidate Stmt Filed? No',
  'Sky View Cty Water Dist Director, Short Term On Ballot: No5040 Vote For: 1',
  'SAMUEL ORTIZQualified 1 Candidate Stmt Filed? No',
  // Printed before extended filing closed (4 qualified > Vote For: 3) -> must be rejected!
  'Corning Union Elementary Governing Board Member On Ballot: No3100 Vote For: 3',
  'CANDIDATE ONEQualified 1 Candidate Stmt Filed? No',
  'CANDIDATE TWOQualified 2 Candidate Stmt Filed? No',
  'CANDIDATE THREEQualified 3 Candidate Stmt Filed? No',
  'CANDIDATE FOURQualified 4 Candidate Stmt Filed? No',
].join('\n');

const SLO_2026_TEXT = [
  'COUNTY OF SAN LUIS OBISPO',
  'OFFICE OF THE CLERK-RECORDER',
  'OFFICES WITH SUFFICIENT CANDIDATES - For the following office(s), the number of qualified',
  'candidates does not exceed the number of positions to be filled:',
  'COMMUNITY SERVICES DISTRICTS',
  'HERITAGE RANCH COMMUNITY SERVICES DISTRICT DIRECTOR – MICHAEL CAMOU, BILL BARKER,',
  'JR.',
  'SCHOOL DISTRICTS',
  'SAN LUIS OBISPO COUNTY BOARD OF EDUCATION, GOVERNING BOARD MEMBER – TRUSTEE AREA 2',
  '– KATHRYN MADONNA',
  'SHANDON JOINT UNIFIED SCHOOL DISTRICT GOVERNING BOARD MEMBER, TRUTEE AREA 2 (Partial',
  'Term) – JULIANE STARKS',
  'OFFICES WITH NO CANDIDATE OR AN INSUFFICIENT NUMBER OF CANDIDATES',
  'COMMUNITY SERVICES DISTRICTS',
  'AVILA BEACH COMMUNITY SERVICES DISTRICT DIRECTOR – NO CANDIDATES FILED / 3 REMAINING',
  'OFFICES OPEN',
].join('\n');

const SLO_2024_TEXT = [
  'November 5 2024 General Election - 11/5/2024',
  'Contest',
  'San Luis Obispo County Board of Education GOVERNING BOARD MEMBER TA1 On Ballot: No3611 Vote For: 1',
  'Diane A WardQualified 1 Candidate Stmt Filed? No',
  'Res: Not Authorized to Release Mail: PO Box 3242',
  'Paso Robles CA 93447',
  'Email: dward@example.test',
  'San Luis Obispo County Board of Education GOVERNING BOARD MEMBER TA 5 (Partial Term) On Ballot: No3616 Vote For: 1',
  'Ended Partial TermQualified 1 Candidate Stmt Filed? No',
  'Cambria Community Healthcare District DIRECTOR, DIVISION 1 On Ballot: No4351 Vote For: 1',
  'CLAIRE BENNETTQualified 1 Candidate Stmt Filed? No',
].join('\n');

describe('ca-cfmr009-unopposed directory reader', () => {
  it('formats ALL-CAPS clerk candidate names cleanly', () => {
    expect(formatClerkCandidateName('KIM A ROSE')).toBe('Kim A. Rose');
    expect(formatClerkCandidateName('DENISE MCGREW-KANE')).toBe('Denise McGrew-Kane');
    expect(formatClerkCandidateName('BILL BARKER, JR.')).toBe('Bill Barker, Jr.');
    expect(formatClerkCandidateName('Diane A Ward')).toBe('Diane A Ward');
  });

  it('combines San Joaquin, Tehama, and San Luis Obispo 2024+2026 under one directory key with zero PII and proper term rules', async () => {
    const [sj2026Spec, sj2024Spec, tehama2026Spec, slo2026Spec, slo2024Spec] = CA_CFMR009_REPORTS;
    expect(sj2026Spec).toBeDefined();
    expect(sj2024Spec).toBeDefined();
    expect(tehama2026Spec).toBeDefined();
    expect(slo2026Spec).toBeDefined();
    expect(slo2024Spec).toBeDefined();
    if (
      sj2026Spec === undefined ||
      sj2024Spec === undefined ||
      tehama2026Spec === undefined ||
      slo2026Spec === undefined ||
      slo2024Spec === undefined
    ) {
      return;
    }

    const textByUrl = new Map<string, string>([
      [sj2026Spec.url, SJ_2026_TEXT],
      [sj2024Spec.url, SJ_2024_TEXT],
      [tehama2026Spec.url, TEHAMA_2026_TEXT],
      [slo2026Spec.url, SLO_2026_TEXT],
      [slo2024Spec.url, SLO_2024_TEXT],
    ]);

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(
      bucket,
      Object.fromEntries(
        [...textByUrl.keys()].map((url) => [url, { body: url, contentType: 'application/pdf' }]),
      ),
    );
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-27T12:00:00.000Z'),
    });

    const read = await readCaCfmr009Unopposed(ctx, {
      pdfText: (bytes) => Promise.resolve(textByUrl.get(Buffer.from(bytes).toString('utf8')) ?? ''),
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(CA_CFMR009_UNOPPOSED.key);
    expect(read.counts.documents).toBe(5);
    expect(read.counts.droppedContact).toBe(0);

    // Zero PII anywhere in serialized rows
    const serialized = JSON.stringify(read.rows);
    expect(containsPii(serialized)).toBe(false);
    for (const forbidden of [
      '412 Elm St',
      'PO Box 100',
      'PO Box 3242',
      '209-555-0144',
      '(209) 555-0144',
      'kim.rose@example.test',
      'dwallace@example.test',
      'mhickok@example.test',
      'dward@example.test',
      'Paso Robles CA 93447',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    const summary = read.rows.map((r) => [
      r.unit.kind,
      r.unit.name,
      r.seat,
      r.holder?.full,
      r.termEnd,
    ]);

    expect(summary).toEqual([
      // San Joaquin 2026
      ['county', 'Stanislaus', 'Trustee Area 1', 'Kim A. Rose', '2030-12-13'],
      [
        'school_district',
        'Manteca Unified School District',
        'Trustee Area 3',
        'Elena Navarro',
        '2028-12-08',
      ],
      [
        'special_district',
        'Lockeford Community Services District',
        null,
        'Carlos Mendez',
        '2030-12-06',
      ],
      // Tehama 2026 (4-candidate excess contest excluded; bare CCD expanded)
      [
        'school_district',
        'Shasta-Tehama-Trinity Joint Community College District',
        'Trustee Area F',
        'Michelle Hickok',
        '2030-12-13',
      ],
      [
        'school_district',
        'Los Molinos Unified School District',
        'Tehama Trustee Area',
        'Hannah Mercer',
        '2030-12-13',
      ],
      ['special_district', 'Sky View County Water District', null, 'Samuel Ortiz', '2028-12-01'],
      // San Luis Obispo 2026 (only sufficient section; Partial Term ends 2028-12-08)
      [
        'special_district',
        'Heritage Ranch Community Services District',
        null,
        'Michael Camou',
        '2030-12-06',
      ],
      [
        'special_district',
        'Heritage Ranch Community Services District',
        null,
        'Bill Barker, Jr.',
        '2030-12-06',
      ],
      ['county', 'San Luis Obispo', 'Trustee Area 2', 'Kathryn Madonna', '2030-12-13'],
      [
        'school_district',
        'Shandon Joint Unified School District',
        'Trustee Area 2',
        'Juliane Starks',
        '2028-12-08',
      ],
      // San Joaquin 2024 (Manteca TA3 superseded by 2026 unexpired term; Banta TA5 unexpired dropped; Senator excluded)
      [
        'school_district',
        'Banta Unified School District',
        'Trustee Area 1',
        'David Wallace',
        '2028-12-08',
      ],
      [
        'special_district',
        'North San Joaquin Water Conservation District',
        'Division 2',
        'Patricia Chen',
        '2028-12-01',
      ],
      // San Luis Obispo 2024 (TA5 partial term dropped)
      ['county', 'San Luis Obispo', 'Trustee Area 1', 'Diane A Ward', '2028-12-08'],
      [
        'special_district',
        'Cambria Community Healthcare District',
        'Division 1',
        'Claire Bennett',
        '2028-12-01',
      ],
    ]);
  });

  it('places unsized California special-district directors cleanly through the directory route', () => {
    const sj2026Spec = CA_CFMR009_REPORTS[0];
    const slo2026Spec = CA_CFMR009_REPORTS[3];
    expect(sj2026Spec).toBeDefined();
    expect(slo2026Spec).toBeDefined();
    if (sj2026Spec === undefined || slo2026Spec === undefined) return;

    const sj2026 = parseCaCfmr009Report(SJ_2026_TEXT, {
      jurisdiction: 'San Joaquin County',
      electionDate: '2026-11-03',
      sourceUrl: sj2026Spec.url,
    });
    const slo2026 = parseSloSufficientCandidatesNotice(SLO_2026_TEXT, {
      jurisdiction: 'San Luis Obispo County',
      electionDate: '2026-11-03',
      sourceUrl: slo2026Spec.url,
    });
    const converted = cfmr009WinnersToDirectoryRows(
      [
        { spec: sj2026Spec, winners: sj2026.winners },
        { spec: slo2026Spec, winners: slo2026.winners },
      ],
      '2026-12-27',
    );

    const units: BJurisdiction[] = [
      jurisdiction('census:067700', {
        state: 'CA',
        kind: 'county',
        name: 'San Joaquin County',
        parent_key: 'state:CA',
      }),
      jurisdiction('census:067701', {
        state: 'CA',
        kind: 'special_district',
        name: 'Lockeford Community Services District',
        parent_key: 'state:CA',
      }),
      jurisdiction('census:067901', {
        state: 'CA',
        kind: 'county',
        name: 'San Luis Obispo County',
        parent_key: 'state:CA',
      }),
    ];
    const refs = [
      officeRef('ca-sj-county-ref', {
        jurisdiction_key: 'census:067700',
        county_geoid: '06077',
      }),
      officeRef('ca-lockeford-csd-director', {
        jurisdiction_key: 'census:067701',
        county_geoid: '06077',
      }),
      officeRef('ca-slo-county-board-of-education-member', {
        jurisdiction_key: 'census:067901',
        county_geoid: '06079',
      }),
    ];
    const offices: BodyOffice[] = [
      {
        slug: 'ca-lockeford-csd-director',
        jurisdictionKey: 'census:067701',
        officeTypeId: 'special-district-board',
        label: null,
        seats: 1,
      },
      {
        slug: 'ca-slo-county-board-of-education-member',
        jurisdictionKey: 'census:067901',
        officeTypeId: 'school-board',
        label: null,
        seats: 5,
      },
    ];
    const records = new Map([
      [
        'ca-lockeford-csd-director',
        {
          title: 'Lockeford Community Services District Director',
          placeholder: true,
          seat_count_known: false,
        },
      ],
      [
        'ca-slo-county-board-of-education-member',
        {
          title: 'San Luis Obispo County Board of Education Member',
          placeholder: false,
          seat_count_known: true,
        },
      ],
    ]);

    const holders = converted.rows.map(directoryHolderOf).filter((r) => r !== null);
    const placed = placeDirectoryRows({
      rows: holders,
      units,
      offices,
      refs,
      records,
      outcomes: { 'ca-cfmr009-unopposed': 'ok' },
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    expect(placed.holdings.map((h) => [h.directory, h.officeKey, h.name, h.termEnd])).toEqual([
      ['ca-cfmr009-unopposed', 'ca-lockeford-csd-director', 'Carlos Mendez', '2030-12-06'],
      [
        'ca-cfmr009-unopposed',
        'ca-slo-county-board-of-education-member',
        'Kathryn Madonna',
        '2030-12-13',
      ],
    ]);
  });

  it('parses Orange County registrar certificates (2026 & 2024) with *, **, DIST, OF ORANGE COUNTY, Santiago skip, and expired short-term skip', () => {
    const oc2026Text = [
      'EFFECTIVE SUPERVISORIAL',
      'DISTRICT DATE DISTRICT______',
      'SILVERADO-MODJESKA RECREATION AND PARK DIST, FULL TERM 12/04/26 3RD District',
      'Maya Lin *',
      'EMERALD BAY SERVICE DISTRICT, SHORT TERM 12/04/26 5TH District',
      'Owen Reed **',
      'I',
      'RVINE RANCH WATER DISTRICT, DIVISON 2 12/04/26 2ND & 3RD District',
      'Nora Vega *',
      'MUNICIPAL WATER DISTRICT OF ORANGE COUNTY, DIVISION 1 12/04/26 1ST District',
      'Liam Brooks *',
      'SANTIAGO GEOLOGIC HAZARD ABATEMENT DISTRICT, FULL TERM 12/04/26 3RD District',
      'Ignored Hazard *',
      'SURFSIDE COLONY COMMUNITY SERVICES DISTRICT 12/04/26 1ST District',
      'Clara Hayes (Four-year term)',
      '*Incumbent',
      '**Appointed Incumbent',
    ].join('\n');

    const oc2024Text = [
      'EFFECTIVE SUPERVISORIAL',
      'DISTRICT DATE DISTRICT',
      'EMERALD BAY SERVICE DISTRICT, SHORT TERM 12/06/24 5th District',
      'Expired ShortTerm *',
      'MUNICIPAL WATER DISTRICT OF ORANGE COUNTY, DIVISION 7 12/06/24 3rd District',
      'Hannah Park **',
      'ROSSMOOR/LOS ALAMITOS AREA SEWER DISTRICT 12/06/24 1st District',
      'Victor Cruz *',
      'SANTIAGO GEOLOGIC HAZARD ABATEMENT DISTRICT, FULL TERM 12/06/24 3rd District',
      'Ignored HazardTwo **',
      'WITNESS my hand and Official Seal this 22nd day of October 2024.',
    ].join('\n');

    const ocSpecs = CA_CFMR009_REPORTS.filter((s) => s.format === 'oc-certificate');
    expect(ocSpecs).toHaveLength(4);
    const oc2026Spec = ocSpecs[0];
    const oc2024Spec = ocSpecs[2];
    if (oc2026Spec === undefined || oc2024Spec === undefined) {
      throw new Error('Missing Orange County certificate specs');
    }

    const p2026 = parseOcAppointmentInLieuCertificate(oc2026Text, {
      state: 'CA',
      jurisdiction: 'Orange County',
      electionDate: oc2026Spec.electionDate,
      sourceUrl: oc2026Spec.url,
    });
    const p2024 = parseOcAppointmentInLieuCertificate(oc2024Text, {
      state: 'CA',
      jurisdiction: 'Orange County',
      electionDate: oc2024Spec.electionDate,
      sourceUrl: oc2024Spec.url,
    });

    expect(p2026.winners.map((w) => [w.candidateName, w.seat, w.statusFlag])).toEqual([
      ['Maya Lin', null, 'Appointed in Lieu | Incumbent | Effective 2026-12-04'],
      ['Owen Reed', null, 'Appointed in Lieu | Appointed Incumbent | Effective 2026-12-04'],
      ['Nora Vega', 'Division 2', 'Appointed in Lieu | Incumbent | Effective 2026-12-04'],
      ['Liam Brooks', 'Division 1', 'Appointed in Lieu | Incumbent | Effective 2026-12-04'],
      ['Clara Hayes', null, 'Appointed in Lieu | Effective 2026-12-04'],
    ]);
    expect(p2024.winners.map((w) => [w.candidateName, w.seat, w.statusFlag])).toEqual([
      [
        'Hannah Park',
        'Division 7',
        'Appointed in Lieu | Appointed Incumbent | Effective 2024-12-06',
      ],
      ['Victor Cruz', null, 'Appointed in Lieu | Incumbent | Effective 2024-12-06'],
    ]);

    const converted = cfmr009WinnersToDirectoryRows(
      [
        { spec: oc2026Spec, winners: p2026.winners },
        { spec: oc2024Spec, winners: p2024.winners },
      ],
      '2026-12-29',
    );
    expect(converted.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Silverado-Modjeska Recreation and Park District', null, 'Maya Lin', '2030-12-06'],
      ['Emerald Bay Community Service District', null, 'Owen Reed', '2028-12-01'],
      ['Irvine Ranch Water District', 'Division 2', 'Nora Vega', '2030-12-06'],
      ['Orange County Municipal Water District', 'Division 1', 'Liam Brooks', '2030-12-06'],
      ['Surfside Colony Community Services Tax District', null, 'Clara Hayes', '2030-12-06'],
      ['Orange County Municipal Water District', 'Division 7', 'Hannah Park', '2028-12-01'],
      ['Rossmoor-Los Alamitos Area Sewer District', null, 'Victor Cruz', '2028-12-01'],
    ]);
    expect(converted.rows.every((r) => !containsPii(r.quote))).toBe(true);
  });
});
