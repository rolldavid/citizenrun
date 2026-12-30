import { describe, expect, it } from 'vitest';
import {
  CO_DOCUMENTED_LINEAGE_RULES,
  canLinkByPriorName,
  evaluateCoDolaActivation,
  hasExplicitCoCancellationElectionDeclaration,
  parseCoDolaRegistryWithCounties,
  parseCoSchoolBoardCards,
} from './co-dola-reconciliation.ts';
import {
  isBallotIssueOnlyCertificate,
  parseDistrictNumberSet,
  validateDistrictAttachmentScope,
} from './co-district-sites.ts';
import { isCoNoticeTemplatePlaceholder, parseCoDisclosureBoardLines } from './co-notices.ts';
import { collectUnmatchedCoNoticeLeads } from '../../stages/local/co-notices.ts';

describe('Colorado disclosures, district-site attachment guards, and DOLA reconciliation', () => {
  it('parses DOLA lginfo.csv joined with lg2cnty.csv preserving 5-digit zero-padded LG_IDs and multi-county sets', () => {
    const lginfo = [
      'LG_ID,DLGNAME,PREV_NAME,TYPENAME,TYPE_CATEGORY,DESCRIPTION,URL',
      '07011,Four Mile Fire Protection District,,Fire Protection Districts,Special District,Active,https://example.invalid/boulder-fm',
      '60018,Four Mile Fire Protection District,,Fire Protection Districts,Special District,Active,https://example.invalid/teller-fm',
      '65018,Prairie Point Metropolitan District No. 1,Kings Point Metropolitan District No. 1,Metropolitan Districts,Special District,Active,https://example.invalid/pp1',
      '68053,Twin Mesa Metropolitan District,,Metropolitan Districts,Special District,Pending Formation,NA',
    ].join('\n');
    const lg2cnty = [
      'LG_ID,COUNTY_NAME',
      '07011,Boulder',
      '60018,Teller',
      '65018,Arapahoe',
      '65018,Douglas',
    ].join('\n');

    const regs = parseCoDolaRegistryWithCounties(lginfo, lg2cnty);
    expect(regs).not.toBeNull();
    expect(regs?.map((r) => [r.lgId, r.counties, r.priorName, r.status])).toEqual([
      ['07011', ['Boulder'], null, 'Active'],
      ['60018', ['Teller'], null, 'Active'],
      ['65018', ['Arapahoe', 'Douglas'], 'Kings Point Metropolitan District No. 1', 'Active'],
      ['68053', [], null, 'Pending Formation'],
    ]);

    const boulderFm = regs?.[0];
    const pp1 = regs?.[2];
    const twinMesa = regs?.[3];
    if (!boulderFm || !pp1 || !twinMesa) return;

    expect(
      evaluateCoDolaActivation({ registration: boulderFm, issuerDeclaresInactive: false }),
    ).toEqual({
      allowActiveOffice: true,
      status: 'active',
    });
    expect(
      evaluateCoDolaActivation({ registration: boulderFm, issuerDeclaresInactive: true }),
    ).toEqual({
      allowActiveOffice: false,
      status: 'hold_issuer_inactive',
    });
    expect(
      evaluateCoDolaActivation({ registration: twinMesa, issuerDeclaresInactive: false }),
    ).toEqual({
      allowActiveOffice: false,
      status: 'hold_pending_formation',
    });

    expect(canLinkByPriorName('Kings Point Metropolitan District No. 1', pp1)).toBe(true);
    expect(canLinkByPriorName('Foundry Metropolitan District No. 5', pp1)).toBe(false);
    expect(CO_DOCUMENTED_LINEAGE_RULES.some((r) => r.sourceLgIds.includes('07011'))).toBe(true);

    // Owner hold: landowner/taxpaying-only and appointed-excluded CO districts must never flip
    // into general resident-elected active offices; resident-elected Grand Valley Drainage may.
    const restrictedTypes = [
      'Soil Conservation District',
      'Ground Water Management District',
      'Irrigation Districts',
      'Drainage Districts',
    ];
    for (const typeName of restrictedTypes) {
      expect(
        evaluateCoDolaActivation({
          registration: { ...boulderFm, typeName },
          issuerDeclaresInactive: false,
        }),
      ).toEqual({
        allowActiveOffice: false,
        status: 'hold_restricted_electorate',
      });
    }
    expect(
      evaluateCoDolaActivation({
        registration: { ...boulderFm, typeName: 'Cemetery District' },
        issuerDeclaresInactive: false,
      }),
    ).toEqual({
      allowActiveOffice: false,
      status: 'hold_appointed_excluded',
    });
    expect(
      evaluateCoDolaActivation({
        registration: { ...boulderFm, typeName: 'Drainage Districts' },
        issuerDeclaresInactive: false,
        unitKey: 'census:143878',
      }),
    ).toEqual({
      allowActiveOffice: true,
      status: 'active',
    });
  });

  it('requires explicit election declarations on cancellation orders and separates school board conflicts', () => {
    expect(
      hasExplicitCoCancellationElectionDeclaration(
        'Notice of Election Cancellation: The following candidates are hereby declared elected pursuant to C.R.S. 1-13.5-513.',
      ),
    ).toBe(true);
    expect(
      hasExplicitCoCancellationElectionDeclaration(
        'Notice of 2025 Election Cancellation: The May election has been canceled. Candidates filed: Elena Brooks, Jordan Mercer.',
      ),
    ).toBe(false);

    const board = parseCoSchoolBoardCards(
      [
        {
          rawName: 'Elena Brooks',
          rawRole: 'President',
          districtLabel: 'District A',
          selectionMethod: 'elected',
          termEnd: '2029-11',
        },
        {
          rawName: 'Jordan Mercer',
          rawRole: 'Member',
          districtLabel: 'District B',
          selectionMethod: 'appointed',
          termEnd: '2027-11',
        },
        {
          rawName: 'Sam Rivera',
          rawRole: 'Director',
          districtLabel: 'District C',
          conflictingDistrictLabel: 'District D',
          selectionMethod: 'unknown',
          termEnd: '2029-11',
        },
      ],
      {
        districtName: 'Sample Valley School District RE-3',
        county: 'Weld',
        sourceUrl: 'https://example.invalid/school-board',
        readOn: '2026-12-29',
      },
    );
    expect(board.rows.map((r) => [r.holder?.full, r.seat])).toEqual([
      ['Elena Brooks', 'District A'],
      ['Jordan Mercer', 'District B'],
    ]);
    expect(board.appointedCount).toBe(1);
    expect(board.heldConflicts).toHaveLength(1);
  });

  it('rejects template placeholders, repairs split years, preserves starred 2029 vacancies, and keeps unmatched SDA leads', () => {
    expect(isCoNoticeTemplatePlaceholder('Name, Position')).toBe(true);
    expect(isCoNoticeTemplatePlaceholder('Elena Brooks, President')).toBe(false);

    const parsed = parseCoDisclosureBoardLines(
      [
        '* Elena Brooks, President - Term May 2027',
        'Jordan Mercer, Treasurer - Term May 202 9',
        '* Vacant - Term May 2029',
        '* Name, Position - Term May 2027',
      ],
      2027,
    );
    expect(parsed).toEqual([
      {
        kind: 'member',
        name: 'Elena Brooks',
        printedTermEndYear: 2027,
        hasNextBallotMarker: true,
        needsEarlyUnexpiredBallotCheck: false,
      },
      {
        kind: 'member',
        name: 'Jordan Mercer',
        printedTermEndYear: 2029,
        hasNextBallotMarker: false,
        needsEarlyUnexpiredBallotCheck: false,
      },
      {
        kind: 'vacancy',
        name: null,
        printedTermEndYear: 2029,
        hasNextBallotMarker: true,
        needsEarlyUnexpiredBallotCheck: true,
      },
    ]);

    const targets = new Map([
      [
        'sample creek metropolitan district 1',
        {
          office: 'co-sample-creek-md-1',
          county: 'Weld',
          unit: 'census:111111',
          name: 'Sample Creek Metropolitan District No. 1',
          aliases: new Set<string>(),
        },
      ],
    ]);
    const leads = collectUnmatchedCoNoticeLeads(
      [
        { id: 'a2xVw0000000001AAA', name: 'Sample Creek Metropolitan District No. 1' },
        { id: 'a2xVw0000000002AAA', name: 'Unmodeled Ridge Metropolitan District No. 7' },
      ],
      targets,
    );
    expect(leads).toEqual([
      {
        noticeId: 'a2xVw0000000002AAA',
        districtName: 'Unmodeled Ridge Metropolitan District No. 7',
        normalizedName: 'unmodeled ridge metropolitan district 7',
        url: 'https://www.sdaco.org/transparency-notice?notice=a2xVw0000000002AAA',
        publishAuthority: false,
      },
    ]);
  });

  it('parses disjoint district ranges, rejects mislabeled duplicate PDFs by SHA-256, and flags ballot-issue-only certificates', () => {
    expect(parseDistrictNumberSet('Waters Edge Metropolitan Districts Nos. 1, 3-5')).toEqual([
      1, 3, 4, 5,
    ]);
    expect(parseDistrictNumberSet('Redlands 360 Metropolitan Districts 1 and 9')).toEqual([1, 9]);
    expect(parseDistrictNumberSet('Redlands 360 Metropolitan Districts 2 through 8')).toEqual([
      2, 3, 4, 5, 6, 7, 8,
    ]);

    expect(
      isBallotIssueOnlyCertificate(
        'Statement and Certificate of Election Results: Ballot Issue A (Property Tax Revenue Waiver) - Yes 9, No 0.',
      ),
    ).toBe(true);
    expect(
      isBallotIssueOnlyCertificate(
        'Certificate of Election Results: Elena Brooks is declared elected for a four-year term.',
      ),
    ).toBe(false);

    const seenHashes = new Map<
      string,
      { readonly district: string; readonly numbers: readonly number[] }
    >();
    const pdfBytes = new TextEncoder().encode(
      'Sample Place Metropolitan District No. 4 2026 Notice',
    );

    const first = validateDistrictAttachmentScope({
      requestedDistrict: 'Sample Place Metropolitan District No. 4',
      pdfBytes,
      innerHeadingText: '2026 Disclosure Notice - Sample Place Metropolitan District No. 4',
      seenHashes,
    });
    expect(first.ok).toBe(true);

    // Identical bytes linked under a completely different district must fail on inner title / hash.
    const mislabeled = validateDistrictAttachmentScope({
      requestedDistrict: 'Other Valley Metropolitan District No. 4',
      pdfBytes,
      innerHeadingText: '2026 Disclosure Notice - Sample Place Metropolitan District No. 4',
      seenHashes,
    });
    expect(mislabeled.ok).toBe(false);
    if (!mislabeled.ok) expect(mislabeled.reason).toBe('inner_title_mismatch');

    // Same family but unlisted number (No. 5 pointing to No. 4's PDF) must fail.
    const wrongNum = validateDistrictAttachmentScope({
      requestedDistrict: 'Sample Place Metropolitan District No. 5',
      pdfBytes,
      innerHeadingText: '2026 Disclosure Notice - Sample Place Metropolitan District No. 4',
      seenHashes,
    });
    expect(wrongNum.ok).toBe(false);
    if (!wrongNum.ok) expect(wrongNum.reason).toBe('district_number_not_in_document');

    // BID vs Metropolitan District scope mismatch must fail even with matching stem/number.
    const bidMismatch = validateDistrictAttachmentScope({
      requestedDistrict: 'Sample Prairie Metropolitan District No. 1',
      pdfBytes: new TextEncoder().encode('BID 1'),
      innerHeadingText: 'Sample Prairie Business Improvement District No. 1',
    });
    expect(bidMismatch.ok).toBe(false);
    if (!bidMismatch.ok) expect(bidMismatch.reason).toBe('authority_or_bid_scope_mismatch');
  });
});
