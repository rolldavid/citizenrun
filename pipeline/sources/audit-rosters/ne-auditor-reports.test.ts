import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  NE_AUDITOR_INDEX_URL,
  NE_AUDITOR_SID_KEY,
  NE_AUDITOR_VILLAGE_WAIVER_KEY,
  NE_SUBTYPE_CITIES_AND_VILLAGES,
  NE_SUBTYPE_SIDS,
  buildNeAuditorIndexBody,
  diffNeAuditorIndexSnapshots,
  extractNeSidTrusteesFromPages,
  extractNeVillageWaiverFromPages,
  isMinutesAfterFirstDecemberMeeting,
  isSidTrusteesPage,
  isVillageAuditWaiverFirstPage,
  neAuditorReportUrl,
  parseNeAuditorIndexHtml,
  parseVillageWaiverCoverPage,
  readNeSidAudits,
  readNeVillageWaivers,
} from './ne-auditor-reports.ts';

function transposedIndexHtml(
  columns: readonly {
    readonly county: string;
    readonly type: string;
    readonly name: string;
    readonly year: string;
    readonly href: string;
    readonly filingType: string;
  }[],
): string {
  const tds = (values: readonly string[]) =>
    values.map((v) => `<td align="right">${v}</td>`).join('');
  return `
    <table>
      <tr><th>County</th>${tds(columns.map((c) => c.county))}</tr>
      <tr><th>Type of Subdivision</th>${tds(columns.map((c) => c.type))}</tr>
      <tr><th>Name of Subdivision</th>${tds(columns.map((c) => c.name))}</tr>
      <tr><th>Data for Fiscal Year</th>${tds(columns.map((c) => c.year))}</tr>
      <tr><th>Link to Report if Available</th>${tds(
        columns.map((c) => `<a href="${c.href}">View PDF</a>`),
      )}</tr>
      <tr><th>Filing Type</th>${tds(columns.map((c) => c.filingType))}</tr>
    </table>
  `;
}

describe('Nebraska Auditor index query, parser, and weekly watcher', () => {
  it('builds POST body for type=audit with csv=0 and subtype', () => {
    const body = new TextDecoder().decode(
      buildNeAuditorIndexBody({
        year: 2026,
        subtype: NE_SUBTYPE_CITIES_AND_VILLAGES,
      }),
    );
    const params = new URLSearchParams(body);
    expect(params.get('type')).toBe('audit');
    expect(params.get('year')).toBe('2026');
    expect(params.get('subtype')).toBe('Cities and Villages');
    expect(params.get('csv')).toBe('0');
  });

  it('validates report URLs strictly onto official Nebraska hosts', () => {
    expect(
      neAuditorReportUrl('https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf'),
    ).toBe('https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf');
    expect(
      neAuditorReportUrl('http://auditors.nebraska.gov/Audits_Filed/2026/Cedar_SID_1_FY2026.pdf'),
    ).toBe('https://auditors.nebraska.gov/Audits_Filed/2026/Cedar_SID_1_FY2026.pdf');
    expect(neAuditorReportUrl('https://evil.example.test/fake.pdf')).toBeNull();
    expect(neAuditorReportUrl('javascript:void(0)')).toBeNull();
  });

  it('parses the transposed Nebraska Auditor HTML table preserving Audit and Waiver rows', () => {
    const html = transposedIndexHtml([
      {
        county: 'Cedar County',
        type: NE_SUBTYPE_CITIES_AND_VILLAGES,
        name: 'Meadowbrook',
        year: '2026',
        href: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
        filingType: 'Audit',
      },
      {
        county: 'Dixon County',
        type: NE_SUBTYPE_CITIES_AND_VILLAGES,
        name: 'Oakvale',
        year: '2026',
        href: 'https://auditors.nebraska.gov/Audits_Filed/2026/Oakvale_FY2026.pdf',
        filingType: 'Waiver',
      },
      {
        county: 'Cass County',
        type: NE_SUBTYPE_SIDS,
        name: 'Cass County SID 99',
        year: '2026',
        href: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Cass_County_SID_99_B2627.pdf',
        filingType: 'Waiver',
      },
      {
        county: 'Hall County',
        type: NE_SUBTYPE_CITIES_AND_VILLAGES,
        name: 'Untrusted Village',
        year: '2026',
        href: 'https://offhost.example.test/evil.pdf',
        filingType: 'Audit',
      },
    ]);

    const entries = parseNeAuditorIndexHtml(html);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      county: 'Cedar',
      subdivisionType: NE_SUBTYPE_CITIES_AND_VILLAGES,
      entityName: 'Meadowbrook',
      fiscalYear: 2026,
      filingType: 'Audit',
      reportUrl: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
      isBudgetFile: false,
    });
    expect(entries[1]?.filingType).toBe('Waiver');
    expect(entries[2]?.isBudgetFile).toBe(true);
  });

  it('diffs weekly snapshots to flag new filings and Audit-to-Waiver status transitions', () => {
    const week1 = {
      capturedOn: '2026-12-26',
      fiscalYear: 2026,
      subtype: NE_SUBTYPE_CITIES_AND_VILLAGES,
      entries: parseNeAuditorIndexHtml(
        transposedIndexHtml([
          {
            county: 'Cedar County',
            type: NE_SUBTYPE_CITIES_AND_VILLAGES,
            name: 'Meadowbrook',
            year: '2026',
            href: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
            filingType: 'Audit',
          },
        ]),
      ),
    };
    const week2 = {
      capturedOn: '2027-01-04',
      fiscalYear: 2026,
      subtype: NE_SUBTYPE_CITIES_AND_VILLAGES,
      entries: parseNeAuditorIndexHtml(
        transposedIndexHtml([
          {
            county: 'Cedar County',
            type: NE_SUBTYPE_CITIES_AND_VILLAGES,
            name: 'Meadowbrook',
            year: '2026',
            href: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
            filingType: 'Waiver',
          },
          {
            county: 'Seward County',
            type: NE_SUBTYPE_CITIES_AND_VILLAGES,
            name: 'Pinecrest',
            year: '2026',
            href: 'https://auditors.nebraska.gov/Audits_Filed/2026/Pinecrest_FY2026.pdf',
            filingType: 'Audit',
          },
        ]),
      ),
    };

    const diff = diffNeAuditorIndexSnapshots(week1, week2);
    expect(diff.added.map((e) => e.entityName)).toEqual(['Pinecrest']);
    expect(diff.filingTypeChanged).toHaveLength(1);
    expect(diff.filingTypeChanged[0]?.previous.filingType).toBe('Audit');
    expect(diff.filingTypeChanged[0]?.current.filingType).toBe('Waiver');
    expect(diff.removed).toEqual([]);
  });
});

describe('Nebraska SID audit trustee schedule extractor', () => {
  const sidUnit = {
    state: 'NE',
    name: 'Cass County SID 405',
    kind: 'special_district' as const,
    county: 'Cass',
  };

  it('extracts a 5-member SID Board of Trustees from District Trustees and Related Bonds while skipping TOC and staff', () => {
    const tocPage = [
      'TABLE OF CONTENTS',
      'Independent Auditor Report 1 - 3',
      'BASIC FINANCIAL STATEMENTS',
      'OTHER SUPPLEMENTAL INFORMATION',
      'District Trustees and Related Bonds\t22',
    ].join('\n');

    const schedulePage = [
      'Sanitary and Improvement District No. 405 of Cass County, Nebraska',
      'District Trustees and Related Bonds\tSchedule 4',
      'June 30, 2026',
      '-----------Trustees----------- ----------Bonds----------',
      'Name\tOffice\tInsurer\tAmount',
      'Alice Carter\tChairman\tPrairie Surety Company\t$\t5,000',
      'Robert Hayes\tClerk\tPrairie Surety Company\t$\t20,000',
      'Diane Brooks\tTrustee',
      'Samuel Ortiz\tTrustee',
      'Claire Bennett\tTrustee',
      'Martin Shaw\tAttorney',
      'See Independent Auditors Report.',
    ].join('\n');

    expect(isSidTrusteesPage(tocPage)).toBe(false);
    expect(isSidTrusteesPage(schedulePage)).toBe(true);

    const pages = [
      ...Array.from({ length: 20 }, () => 'Financial statement notes'),
      tocPage,
      schedulePage,
    ];
    const result = extractNeSidTrusteesFromPages(pages, {
      unit: sidUnit,
      sourceUrl: 'https://auditors.nebraska.gov/Audits_Filed/2026/Cass_County_SID_405_FY2026.pdf',
      today: '2026-12-26',
      lastElectionDate: '2025-09-09',
    });

    expect(result.rejectedReason).toBeNull();
    expect(result.asOfDate).toBe('2026-06-30');
    expect(result.matchedPages).toEqual([22]);
    expect(result.droppedStaff).toBe(1);
    expect(result.rows).toHaveLength(5);
    expect(result.rows.map((r) => [r.holder?.full, r.officeTitle, r.role])).toEqual([
      ['Alice Carter', 'Trustee', 'Chairman'],
      ['Robert Hayes', 'Trustee', 'Clerk'],
      ['Diane Brooks', 'Trustee', null],
      ['Samuel Ortiz', 'Trustee', null],
      ['Claire Bennett', 'Trustee', null],
    ]);
    expect(result.rows.every((r) => r.selection === 'elected')).toBe(true);
    expect(result.rows.every((r) => r.bodyName === 'Board of Trustees')).toBe(true);
  });

  it('rejects stale pre-election SID audits (e.g., June 2025 audit after September 2025 election)', () => {
    const staleSchedule = [
      'TRUSTEES AND RELATED BONDS',
      'June 30, 2025',
      'NAME\tOFFICE\tINSURER\tAMOUNT',
      'Alice Carter\tChairperson\tPrairie Surety\t$5,000',
      'Robert Hayes\tClerk\tPrairie Surety\t$20,000',
      'Diane Brooks\tTrustee',
    ].join('\n');

    const result = extractNeSidTrusteesFromPages([staleSchedule], {
      unit: sidUnit,
      sourceUrl: 'https://auditors.nebraska.gov/Audits_Filed/2025/Cass_County_SID_405_FY2025.pdf',
      today: '2026-12-26',
      lastElectionDate: '2025-09-09',
    });

    expect(result.rows).toEqual([]);
    expect(result.rejectedReason).toBe('stale_pre_election');
    expect(result.droppedStale).toBe(3);
  });

  it('rejects SIDs under a court-appointed administrator pursuant to Neb. Rev. Stat. 31-771', () => {
    const adminSchedule = [
      'District Trustees and Related Bonds',
      'June 30, 2026',
      'An administrator appointed pursuant to sections 31-771 to 31-780 exercises authority.',
      'Name\tOffice',
      'Alice Carter\tChairperson',
    ].join('\n');

    const result = extractNeSidTrusteesFromPages([adminSchedule], {
      unit: sidUnit,
      sourceUrl: 'https://auditors.nebraska.gov/Audits_Filed/2026/Cass_County_SID_405_FY2026.pdf',
      today: '2026-12-26',
      lastElectionDate: '2025-09-09',
    });

    expect(result.rows).toEqual([]);
    expect(result.rejectedReason).toBe('appointed_board');
  });

  it('reads SID audits via readNeSidAudits and skips Budgets_Filed waiver PDFs', async () => {
    const indexHtml = transposedIndexHtml([
      {
        county: 'Cass County',
        type: NE_SUBTYPE_SIDS,
        name: 'Cass County SID 10',
        year: '2026',
        href: 'https://auditors.nebraska.gov/Audits_Filed/2026/Cass_County_SID_10_FY2026.pdf',
        filingType: 'Audit',
      },
      {
        county: 'Cass County',
        type: NE_SUBTYPE_SIDS,
        name: 'Cass County SID 2',
        year: '2026',
        href: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Cass_County_SID_2_B2627.pdf',
        filingType: 'Waiver',
      },
    ]);

    const { ctx } = scriptedRun((url) => {
      if (url === NE_AUDITOR_INDEX_URL) {
        return { kind: 'body', contentType: 'text/html', body: indexHtml };
      }
      if (url.endsWith('Cass_County_SID_10_FY2026.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'SID_PDF' };
      }
      return undefined;
    }, new Date('2026-12-26T12:00:00Z'));

    const res = await readNeSidAudits(ctx, {
      fiscalYear: 2026,
      resolveLastElectionDate: () => '2025-09-09',
      extractPdf: (_bytes, opts) =>
        Promise.resolve(
          extractNeSidTrusteesFromPages(
            [
              [
                'District Trustees and Related Bonds',
                'June 30, 2026',
                'Name\tOffice\tInsurer\tAmount',
                'Elena Morales\tChairman\tSurety Co\t$5,000',
                'Grant Miller\tClerk\tSurety Co\t$20,000',
                'Nora Patel\tTrustee',
                'Owen Foster\tTrustee',
                'Hannah Reed\tTrustee',
              ].join('\n'),
            ],
            opts,
          ),
        ),
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(NE_AUDITOR_SID_KEY);
    expect(res.counts.documents).toBe(1);
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Elena Morales',
      'Grant Miller',
      'Nora Patel',
      'Owen Foster',
      'Hannah Reed',
    ]);
  });
});

describe('Nebraska Village Audit Waiver Request Form watcher and parser', () => {
  const villageUnit = {
    state: 'NE',
    name: 'Meadowbrook',
    kind: 'village' as const,
    county: 'Cedar',
  };

  const waiverCoverPage = [
    'Village of\tMeadowbrook\tCedar\tCounty',
    'VILLAGE AUDIT WAIVER REQUEST FORM',
    'OCTOBER 1, 2025, THROUGH SEPTEMBER 30, 2026',
    'SUBMIT BY DECEMBER 31, 2026.',
    'ENTITY OFFICIAL ADDRESS',
    '100 Main Street',
    'Meadowbrook, NE 68751',
    '402-555-0100',
    'BOARD CHAIRPERSON\tPREPARER\tOTHER CONTACT',
    'Martha Ellis\tKenneth Cole, CPA\tLinda Park',
    '(Name)\t(Name)\t(Name)',
    'Chairperson\tPrairie CPA PC\tVillage Clerk/Treasurer',
    '(Title / Firm Name)\t(Title / Firm Name)\t(Title / Firm Name)',
    '402-555-0101\t402-555-0102\t402-555-0103',
    'chair@meadowbrook.example\tcpa@prairie.example\tclerk@meadowbrook.example',
  ].join('\n');

  it('detects Village Audit Waiver Request Form on page 1 and extracts ONLY Board Chairperson with PII stripped', () => {
    expect(isVillageAuditWaiverFirstPage(waiverCoverPage)).toBe(true);
    expect(isVillageAuditWaiverFirstPage('CITY OF PRAIRIE VIEW\nINDEPENDENT AUDITORS REPORT')).toBe(
      false,
    );

    const cover = parseVillageWaiverCoverPage(waiverCoverPage);
    expect(cover.isWaiverForm).toBe(true);
    expect(cover.villageName).toBe('Meadowbrook');
    expect(cover.county).toBe('Cedar');
    expect(cover.fiscalPeriodEnd).toBe('2026-09-30');
    expect(cover.chairperson?.full).toBe('Martha Ellis');
    expect(cover.piiTokensStripped).toBeGreaterThan(0);
  });

  it('enforces Neb. Rev. Stat. 17-202 post-first-December-meeting gate on minutes dates', () => {
    // Before December of election year: always rejected.
    expect(isMinutesAfterFirstDecemberMeeting('2026-04-28', { electionYear: 2026 })).toBe(false);
    expect(isMinutesAfterFirstDecemberMeeting('2026-10-27', { electionYear: 2026 })).toBe(false);
    expect(isMinutesAfterFirstDecemberMeeting('2026-11-24', { electionYear: 2026 })).toBe(false);

    // December without known first-meeting date or reorganization proof: rejected.
    expect(isMinutesAfterFirstDecemberMeeting('2026-12-03', { electionYear: 2026 })).toBe(false);
    // December with explicit post-oath reorganization: accepted.
    expect(
      isMinutesAfterFirstDecemberMeeting('2026-12-07', {
        electionYear: 2026,
        isPostReorganization: true,
      }),
    ).toBe(true);

    // Explicit firstDecemberMeetingDate supplied: strictly greater required.
    expect(
      isMinutesAfterFirstDecemberMeeting('2026-12-07', {
        electionYear: 2026,
        firstDecemberMeetingDate: '2026-12-07',
      }),
    ).toBe(false);
    expect(
      isMinutesAfterFirstDecemberMeeting('2026-12-15', {
        electionYear: 2026,
        firstDecemberMeetingDate: '2026-12-07',
      }),
    ).toBe(true);

    // January+ of the next year: always strictly after the first December meeting.
    expect(isMinutesAfterFirstDecemberMeeting('2027-01-05', { electionYear: 2026 })).toBe(true);
  });

  it('refuses to seat trustees or chairperson when only pre-December minutes (April & October) are attached', () => {
    const octMinutes = [
      'VILLAGE OF MEADOWBROOK',
      'MEETING MINUTES, Oct. 27th, 2026',
      'The Village Board of Trustees met in regular session on Oct. 27th, 2026.',
      'Roll Call:',
      'Present: Chair Martha Ellis, Trustees Thomas Webb, Rachel Diaz, Peter Long, Sarah Kim',
    ].join('\n');

    const aprilMinutes = [
      'VILLAGE OF MEADOWBROOK',
      'MEETING MINUTES, April 28th, 2026',
      'The Village Board of Trustees met in regular session on April 28th, 2026.',
      'Present: Chairperson Martha Ellis, Trustees Thomas Webb, Rachel Diaz',
    ].join('\n');

    const result = extractNeVillageWaiverFromPages([waiverCoverPage, octMinutes, aprilMinutes], {
      unit: villageUnit,
      sourceUrl: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
      today: '2026-12-26',
      electionYear: 2026,
    });

    expect(result.isWaiverForm).toBe(true);
    expect(result.rows).toEqual([]);
    expect(result.rejectedReason).toBe('pre_december_seating');
    expect(result.droppedPreSeatingMinutes).toBe(2);
  });

  it('seats full board from January 2027 minutes while dropping April 2026 minutes and non-board staff', () => {
    const aprilMinutes = [
      'VILLAGE OF MEADOWBROOK',
      'MEETING MINUTES, April 28, 2026',
      'The Village Board of Trustees met in regular session on April 28, 2026.',
      'Present: Chairperson Outgoing Leader, Trustees Former Member, Old Trustee',
    ].join('\n');

    const janMinutes = [
      'VILLAGE OF MEADOWBROOK',
      'MEETING MINUTES, January 5, 2027',
      'The Village Board of Trustees met in regular session on January 5, 2027.',
      'Roll Call:',
      'Present: Chairperson Martha Ellis, Trustees Daniel Ward, Sofia Nguyen, Caleb Price - Absent: Grace Ortiz; Also Present: Clerk Linda Park',
    ].join('\n');

    const result = extractNeVillageWaiverFromPages([waiverCoverPage, aprilMinutes, janMinutes], {
      unit: villageUnit,
      sourceUrl: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
      today: '2027-01-12',
      electionYear: 2026,
    });

    expect(result.rejectedReason).toBeNull();
    expect(result.droppedPreSeatingMinutes).toBe(1);
    expect(result.qualifyingMinutesDates).toEqual(['2027-01-05']);
    expect(result.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Martha Ellis', 'Chairperson'],
      ['Daniel Ward', null],
      ['Sofia Nguyen', null],
      ['Caleb Price', null],
      ['Grace Ortiz', null],
    ]);

    const serialized = JSON.stringify(result.rows);
    expect(serialized).not.toContain('Outgoing Leader');
    expect(serialized).not.toContain('Kenneth Cole');
    expect(serialized).not.toContain('Linda Park');
    expect(serialized).not.toContain('402-555');
    expect(serialized).not.toContain('@meadowbrook.example');
  });

  it('resolves chair surname against Page 1 and never fabricates surname-only trustee tokens', () => {
    const janMinutes = [
      'VILLAGE OF MEADOWBROOK',
      'MEETING MINUTES, January 12, 2027',
      'The Village Board of Trustees met in regular session on January 12, 2027.',
      'Present: Chair Ellis, Trustees Ward, Nguyen - Absent Price',
    ].join('\n');

    const result = extractNeVillageWaiverFromPages([waiverCoverPage, janMinutes], {
      unit: villageUnit,
      sourceUrl: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
      today: '2027-01-20',
      electionYear: 2026,
    });

    expect(result.rejectedReason).toBeNull();
    expect(result.rows.map((r) => [r.holder?.full, r.role])).toEqual([['Martha Ellis', 'Chair']]);
    expect(result.surnameOnlyTokens).toEqual(['Ward', 'Nguyen', 'Price']);
  });

  it('seats only the post-oath board from a December reorganization meeting', () => {
    const decReorgMinutes = [
      'VILLAGE OF MEADOWBROOK',
      'MEETING MINUTES, December 8, 2026',
      'The Village Board of Trustees met in regular session on December 8, 2026.',
      'Present: Chair Outgoing Person, Trustees Retired One, Retired Two',
      'Motion to adjourn sine die carried.',
      'New trustees took the oath of office and the new board was called to order.',
      'Roll Call:',
      'Present: Chairperson Martha Ellis, Trustees Daniel Ward, Sofia Nguyen',
    ].join('\n');

    const result = extractNeVillageWaiverFromPages([waiverCoverPage, decReorgMinutes], {
      unit: villageUnit,
      sourceUrl: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
      today: '2026-12-26',
      electionYear: 2026,
    });

    expect(result.rejectedReason).toBeNull();
    expect(result.rows.map((r) => r.holder?.full)).toEqual([
      'Martha Ellis',
      'Daniel Ward',
      'Sofia Nguyen',
    ]);
  });

  it('readNeVillageWaivers inspects "Audit"-listed entries, takes Village Audit Waiver forms, and skips full audits', async () => {
    const indexHtml = transposedIndexHtml([
      {
        county: 'Cedar County',
        type: NE_SUBTYPE_CITIES_AND_VILLAGES,
        name: 'Meadowbrook',
        year: '2026',
        href: 'https://auditors.nebraska.gov/Audits_Filed/2026/Meadowbrook_FY2026.pdf',
        // Newly uploaded 2026 village waiver listed as "Audit" — must NOT be filtered out!
        filingType: 'Audit',
      },
      {
        county: 'Howard County',
        type: NE_SUBTYPE_CITIES_AND_VILLAGES,
        name: 'River City',
        year: '2026',
        href: 'https://auditors.nebraska.gov/Audits_Filed/2026/River_City_FY2026.pdf',
        // Full city audit also listed as "Audit" — skipped after Page 1 inspection.
        filingType: 'Audit',
      },
    ]);

    const { ctx } = scriptedRun((url) => {
      if (url === NE_AUDITOR_INDEX_URL) {
        return { kind: 'body', contentType: 'text/html', body: indexHtml };
      }
      if (url.endsWith('Meadowbrook_FY2026.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'WAIVER_PDF' };
      }
      if (url.endsWith('River_City_FY2026.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'CITY_AUDIT_PDF' };
      }
      return undefined;
    }, new Date('2027-01-15T12:00:00Z'));

    const res = await readNeVillageWaivers(ctx, {
      fiscalYear: 2026,
      extractPdf: (bytes, opts) => {
        const tag = Buffer.from(bytes).toString('utf8');
        if (tag === 'CITY_AUDIT_PDF') {
          return Promise.resolve(
            extractNeVillageWaiverFromPages(
              ['CITY OF RIVER CITY\nINDEPENDENT AUDITORS REPORT'],
              opts,
            ),
          );
        }
        return Promise.resolve(
          extractNeVillageWaiverFromPages(
            [
              waiverCoverPage,
              [
                'VILLAGE OF MEADOWBROOK',
                'MEETING MINUTES, January 5, 2027',
                'The Village Board of Trustees met in regular session on January 5, 2027.',
                'Present: Chairperson Martha Ellis, Trustees Daniel Ward, Sofia Nguyen',
              ].join('\n'),
            ],
            opts,
          ),
        );
      },
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(NE_AUDITOR_VILLAGE_WAIVER_KEY);
    // Only the waiver PDF counts as a processed waiver document; the full city audit was skipped.
    expect(res.counts.documents).toBe(1);
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Martha Ellis',
      'Daniel Ward',
      'Sofia Nguyen',
    ]);
  });
});
