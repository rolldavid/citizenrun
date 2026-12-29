import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_ASKTED_BOARD_ROLES,
  TX_ASKTED_DISTRICTS_URL,
  TX_ASKTED_PERSONNEL_URL,
  TX_TEA_SCHOOL_BOARDS,
  buildAskTedFormPayload,
  parseTxTeaSchoolBoardsCsv,
  readTxTeaSchoolBoards,
} from './tx-tea-school-boards.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-24';

const PERSONNEL_HEADER = [
  'District Name',
  'District Number',
  'County Name',
  'County Number',
  'Role',
  'Date Board Member Term Begins',
  'Date Board Member Term Expires',
  'Organization Type',
  'Organization Name',
  'Organization Number',
  'Organization SubType',
  'Charter Type',
  'First Name',
  'Last Name',
  'Full Name',
  'Phone',
  'Email Address',
  'Street Address',
].join(',');

const CAMPUS_HEADER = [
  'District Name',
  'District Number',
  'County Name',
  'County Number',
  'District Type',
  'NCES District ID',
  'District Web Page Address',
  'District State',
].join(',');

function personRow(opts: {
  districtName: string;
  districtNum: string;
  countyName: string;
  countyNum: string;
  role: string;
  begin?: string;
  end?: string;
  subtype?: string;
  charterType?: string;
  first: string;
  last: string;
  full?: string;
}): string {
  const full = opts.full ?? `${opts.first} ${opts.last}`;
  return [
    opts.districtName,
    `'${opts.districtNum}`,
    opts.countyName,
    `'${opts.countyNum}`,
    opts.role,
    opts.begin ?? '',
    opts.end ?? '',
    'district',
    opts.districtName,
    `'${opts.districtNum}`,
    opts.subtype ?? 'INDEPENDENT',
    opts.charterType ?? ' ', // Live AskTED CSV puts a single space in Charter Type for ISDs
    opts.first,
    opts.last,
    full,
    '512-555-0199',
    'private.trustee@example.org',
    '123 Private Ln',
  ].join(',');
}

describe('Texas TEA AskTED statewide school board trustees reader', () => {
  it('reads all independent and common ISDs regardless of board size, handles space Charter Type, undated boards, and strips all PII', () => {
    const csv = [
      PERSONNEL_HEADER,
      // 5-member board with future November 2028 terms and single-space Charter Type
      personRow({
        districtName: 'ARGYLE ISD',
        districtNum: '061910',
        countyName: 'DENTON COUNTY',
        countyNum: '061',
        role: 'BOARD PRESIDENT',
        begin: '11/2024',
        end: '11/2028',
        first: 'Jordan',
        last: 'Mercer',
      }),
      personRow({
        districtName: 'ARGYLE ISD',
        districtNum: '061910',
        countyName: 'DENTON COUNTY',
        countyNum: '061',
        role: 'BOARD VICE-PRESIDENT',
        begin: '11/2024',
        end: '11/2028',
        first: 'Taylor',
        last: 'Brooks',
      }),
      personRow({
        districtName: 'ARGYLE ISD',
        districtNum: '061910',
        countyName: 'DENTON COUNTY',
        countyNum: '061',
        role: 'BOARD SECRETARY',
        begin: '05/2025',
        end: '05/2028',
        first: 'Morgan',
        last: 'Reeves',
      }),
      personRow({
        districtName: 'ARGYLE ISD',
        districtNum: '061910',
        countyName: 'DENTON COUNTY',
        countyNum: '061',
        role: 'BOARD MEMBER',
        begin: '05/2026',
        end: '05/2029',
        first: 'Casey',
        last: 'Patel',
      }),
      personRow({
        districtName: 'ARGYLE ISD',
        districtNum: '061910',
        countyName: 'DENTON COUNTY',
        countyNum: '061',
        role: 'BOARD MEMBER',
        begin: '05/2026',
        end: '05/2029',
        first: 'Avery',
        last: 'Chavez',
      }),
      // 3-member COMMON school district with NO term dates reported (records asOf)
      personRow({
        districtName: 'DOSS CONSOLIDATED CSD',
        districtNum: '086024',
        countyName: 'GILLESPIE COUNTY',
        countyNum: '086',
        role: 'BOARD PRESIDENT',
        subtype: 'COMMON',
        first: 'Hannah',
        last: 'Keller',
      }),
      personRow({
        districtName: 'DOSS CONSOLIDATED CSD',
        districtNum: '086024',
        countyName: 'GILLESPIE COUNTY',
        countyNum: '086',
        role: 'BOARD MEMBER',
        subtype: 'COMMON',
        first: 'Samuel',
        last: 'Vance',
      }),
      personRow({
        districtName: 'DOSS CONSOLIDATED CSD',
        districtNum: '086024',
        countyName: 'GILLESPIE COUNTY',
        countyNum: '086',
        role: 'BOARD MEMBER',
        subtype: 'COMMON',
        first: 'Nadia',
        last: 'Olsen',
      }),
    ].join('\r\n');

    const districtsCsv = [
      CAMPUS_HEADER,
      "ARGYLE ISD,'061910,DENTON COUNTY,'061,INDEPENDENT,'4808640,www.argyleisd.com,TX",
      "ARGYLE ISD,'061910,DENTON COUNTY,'061,INDEPENDENT,'4808640,www.argyleisd.com,TX",
    ].join('\n');

    const parsed = parseTxTeaSchoolBoardsCsv(csv, { readOn: READ_ON, districtsCsv });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(8);
    expect(parsed?.droppedContact).toBe(0);

    const argyle = parsed?.rows.filter((r) => r.unit.name === 'Argyle ISD') ?? [];
    expect(argyle).toHaveLength(5);
    expect(argyle[0]).toMatchObject({
      directory: TX_TEA_SCHOOL_BOARDS.key,
      unit: { state: 'TX', name: 'Argyle ISD', kind: 'school_district', county: 'Denton County' },
      officeTitle: 'Board of Trustees',
      bodyName: 'Argyle ISD Board of Trustees',
      selection: 'elected',
      bodySize: 5,
      unitSite: 'https://www.argyleisd.com/',
      asOf: READ_ON,
    });

    const doss = parsed?.rows.filter((r) => r.unit.name === 'Doss Consolidated CSD') ?? [];
    expect(doss).toHaveLength(3);
    expect(doss[0]).toMatchObject({
      termStart: null,
      termEnd: null,
      bodySize: 3,
      asOf: READ_ON,
    });

    // Zero PII leakage across serialized rows and district summaries
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(parsed)).not.toMatch(/512-555-0199|example\.org|123 Private/i);
  });

  it('holds expired terms, malformed terms, vacancies, charters, state-managed/appointed boards, and oversized boards', () => {
    const oversizedRows = Array.from({ length: 16 }, (_, i) =>
      personRow({
        districtName: 'OVERSIZED REGIONAL ISD',
        districtNum: '031999',
        countyName: 'CAMERON COUNTY',
        countyNum: '031',
        role: 'BOARD MEMBER',
        first: `First${String.fromCharCode(65 + i)}`,
        last: 'Trustee',
      }),
    );

    const csv = [
      PERSONNEL_HEADER,
      // Active trustee
      personRow({
        districtName: 'ALPINE ISD',
        districtNum: '022901',
        countyName: 'BREWSTER COUNTY',
        countyNum: '022',
        role: 'BOARD PRESIDENT',
        begin: '05/2025',
        end: '05/2028',
        first: 'Elena',
        last: 'Gomez',
      }),
      // Duplicate of same person in same district (should dedupe)
      personRow({
        districtName: 'ALPINE ISD',
        districtNum: '022901',
        countyName: 'BREWSTER COUNTY',
        countyNum: '022',
        role: 'BOARD MEMBER',
        begin: '05/2025',
        end: '05/2028',
        first: 'Elena',
        last: 'Gomez',
      }),
      // Expired trustee (term ended more than one year before 2026-12) -> dropped by reader floor
      personRow({
        districtName: 'ALPINE ISD',
        districtNum: '022901',
        countyName: 'BREWSTER COUNTY',
        countyNum: '022',
        role: 'BOARD MEMBER',
        begin: '05/2022',
        end: '11/2025',
        first: 'Marcus',
        last: 'Hale',
      }),
      // Malformed reversed term -> kept as undated (null terms)
      personRow({
        districtName: 'ALPINE ISD',
        districtNum: '022901',
        countyName: 'BREWSTER COUNTY',
        countyNum: '022',
        role: 'BOARD MEMBER',
        begin: '05/2029',
        end: '05/2027',
        first: 'Claire',
        last: 'Vaughn',
      }),
      // Vacant row -> skipped and clears bodySize
      personRow({
        districtName: 'ALPINE ISD',
        districtNum: '022901',
        countyName: 'BREWSTER COUNTY',
        countyNum: '022',
        role: 'BOARD MEMBER',
        first: 'Vacant',
        last: 'Seat',
        full: 'VACANT SEAT',
      }),
      // Charter school -> skipped
      personRow({
        districtName: 'SAMPLE CHARTER ACADEMY',
        districtNum: '227801',
        countyName: 'TRAVIS COUNTY',
        countyNum: '227',
        role: 'BOARD PRESIDENT',
        subtype: 'CHARTER',
        charterType: 'OPEN ENROLLMENT',
        first: 'Devon',
        last: 'Sloan',
      }),
      // State-managed / appointed board (Houston ISD) -> excluded
      personRow({
        districtName: 'HOUSTON ISD',
        districtNum: '101912',
        countyName: 'HARRIS COUNTY',
        countyNum: '101',
        role: 'BOARD PRESIDENT',
        begin: '05/2025',
        end: '05/2029',
        first: 'Riley',
        last: 'Grant',
      }),
      // South Texas ISD (excluded) -> excluded
      personRow({
        districtName: 'SOUTH TEXAS ISD',
        districtNum: '031916',
        countyName: 'CAMERON COUNTY',
        countyNum: '031',
        role: 'BOARD MEMBER',
        first: 'Owen',
        last: 'Cruz',
      }),
      ...oversizedRows,
    ].join('\n');

    const parsed = parseTxTeaSchoolBoardsCsv(csv, { readOn: READ_ON });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => r.holder?.full)).toEqual(['Claire Vaughn', 'Elena Gomez']);
    expect(parsed?.rows[0]?.termStart).toBeNull();
    expect(parsed?.rows[0]?.termEnd).toBeNull();
    expect(parsed?.rows[0]?.bodySize).toBeNull(); // vacancy present -> bodySize null
    expect(parsed?.skippedExpired).toBe(1);
    expect(parsed?.malformedTerms).toBe(1);
    expect(parsed?.skippedVacant).toBe(1);
    expect(parsed?.skippedCharter).toBe(1);
    expect(parsed?.skippedExcludedDistrict).toBe(2);
    expect(parsed?.skippedOversizedBoard).toBe(1);
  });

  it('enforces the minimum row floor to reject truncated statewide exports', () => {
    const csv = [
      PERSONNEL_HEADER,
      personRow({
        districtName: 'ABBOTT ISD',
        districtNum: '109901',
        countyName: 'HILL COUNTY',
        countyNum: '109',
        role: 'BOARD PRESIDENT',
        first: 'Dana',
        last: 'Miller',
      }),
    ].join('\n');

    expect(parseTxTeaSchoolBoardsCsv(csv, { readOn: READ_ON, minRows: 6500 })).toBeNull();
    expect(parseTxTeaSchoolBoardsCsv(csv, { readOn: READ_ON, minRows: 1 })?.rows).toHaveLength(1);
  });

  it('builds the AskTED POST payload with only board roles and streams live through the fetcher', async () => {
    const select =
      '<select multiple name="lstDistrictStaff">' +
      TX_ASKTED_BOARD_ROLES.map((r, i) => `<option value="${String(10 + i)}">${r}</option>`).join(
        '',
      ) +
      '<option value="99">SUPERINTENDENT</option></select>';
    const personnelForm = `<form method="post" action="${TX_ASKTED_PERSONNEL_URL}"><input type="hidden" name="__VIEWSTATE" value="vs1"><input type="hidden" name="secret" value="ignore">${select}<select name="ddlSortOrder"><option selected value="1">District Number</option></select><input type="submit" name="btnDownloadFile" value="Download File"></form>`;
    const districtForm = `<form method="post" action="${TX_ASKTED_DISTRICTS_URL}"><input type="hidden" name="__VIEWSTATE" value="vs2"><select name="ddlSortOrder"><option selected value="1">School Number</option></select><input type="submit" name="btnDownloadFile" value="Download File"></form>`;

    const payload = buildAskTedFormPayload(personnelForm, TX_ASKTED_PERSONNEL_URL);
    expect(payload).not.toBeNull();
    const params = new URLSearchParams(payload ?? '');
    expect(params.getAll('lstDistrictStaff')).toEqual(['10', '11', '12', '13', '14', '15']);
    expect(params.has('secret')).toBe(false);

    const csv = [
      PERSONNEL_HEADER,
      personRow({
        districtName: 'ABBOTT ISD',
        districtNum: '109901',
        countyName: 'HILL COUNTY',
        countyNum: '109',
        role: 'BOARD PRESIDENT',
        begin: '05/2025',
        end: '05/2028',
        first: 'Dana',
        last: 'Miller',
      }),
    ].join('\n');
    const sitesCsv = [
      CAMPUS_HEADER,
      "ABBOTT ISD,'109901,HILL COUNTY,'109,INDEPENDENT,'4807440,www.abbottisd.org,TX",
    ].join('\n');

    const fetcher: Fetcher = {
      ...fakeFetcher(createMemoryBucket(), {}),
      async stream(req, consume) {
        const isPersonnel = req.url === TX_ASKTED_PERSONNEL_URL;
        const isPost = req.method === 'POST';
        expect(req.transientStream).toBe(true);
        expect(req.followRedirect?.('https://other.example/')).toBe(false);
        const bodyText = isPost
          ? isPersonnel
            ? csv
            : sitesCsv
          : isPersonnel
            ? personnelForm
            : districtForm;
        const bytes = Buffer.from(bodyText, 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: isPost ? 'text/csv' : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };

    const result = await readTxTeaSchoolBoards({ fetcher, today: READ_ON }, { minRows: 1 });
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.counts.documents).toBe(2);
      expect(result.counts.holders).toBe(1);
      expect(result.rows[0]?.unitSite).toBe('https://www.abbottisd.org/');
    }
  });
});
