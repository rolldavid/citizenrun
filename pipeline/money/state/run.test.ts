import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import {
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  looksPersonal,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixturePdf } from '../../__fixtures__/s06/zz-pdf.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  OAKLAND_F460_SUMMARY_URL,
  SF_F460_FILERS_URL,
  SF_F460_SUMMARY_URL,
} from '../../sources/states/ca-f460-summary.ts';
import {
  civixCandidateSummaryUrl,
  civixSiteReportsUrl,
} from '../../sources/states/civix-cfis-local.ts';
import {
  IL_SBE_CANDIDATES_TXT,
  IL_SBE_CAN_ELECTIONS_TXT,
  IL_SBE_CMTE_CANDIDATE_LINKS_TXT,
  IL_SBE_D2_TOTALS_TXT,
  IL_SBE_FILED_DOCS_TXT,
} from '../../sources/states/il-sbe-cf.ts';
import { ME_ATTACHMENTS_URL, ME_BASE_URL } from '../../sources/finance/me-summary.ts';
import {
  MN_MSP_ELECTION_CYCLES_URL,
  mnMspCandidatesUrl,
  mnMspCashOnHandUrl,
  mnMspContributionsTotalUrl,
  mnMspExpendituresTotalUrl,
} from '../../sources/states/mn-msp-cf.ts';
import { ND_CANDIDATES_URL } from '../../sources/states/nd-sos.ts';
import {
  ND_FILED_REPORTS_URL,
  ndDocumentMetadataUrl,
} from '../../sources/states/nd-sos-statements.ts';
import { NE_RACE_SEARCH_URL } from '../../sources/finance/ne-summary.ts';
import {
  NM_SEARCH_CANDIDATES_URL,
  nmCandidateFilingsUrl,
  nmCandidateSummaryUrl,
} from '../../sources/finance/nm-summary.ts';
import {
  NJ_FILING_CSV_URL,
  NJ_FILING_FILE_HOST,
  njReportDownloadUrl,
} from '../../sources/states/nj-elec-filings.ts';
import {
  NYC_OPEN_SPECIAL_SUMMARY_URL,
  NYC_OPEN_SUMMARY_URL,
} from '../../sources/states/ny-nyccfb-summary.ts';
import { OK_LOCAL_PUBLIC_FILINGS_URL } from '../../sources/states/ok-local-cf.ts';
import { paZipUrl } from '../../sources/states/pa-dos.ts';
import { PR_OCE_SEARCH_URL } from '../../sources/states/pr-oce.ts';
import {
  sdCommitteeFilingsUrl,
  sdCommitteesPageUrl,
  sdFilingRecordUrl,
} from '../../sources/finance/sd-summary.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { writeStageOutput } from '../../testing/filings.ts';
import { BUILD_ENV } from '../build-testing.ts';
import {
  STATE_ADAPTERS,
  STATE_FILED_REPORT_READERS,
  STATE_NO_REPORT_MARK_READERS,
  STATE_PUBLISHED_GIFT_READERS,
} from './adapters.ts';
import {
  StateRunReportSchema,
  readRegisteredFiledReports,
  readRegisteredNoReportMarks,
  readRegisteredPublishedGifts,
  reviewedStates,
  runMoneyState,
} from './run.ts';

const NOW = new Date('2026-12-26T12:00:00.000Z');

function storedZip(entries: readonly { name: string; bytes: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.bytes.length, 18);
    local.writeUInt32LE(entry.bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, entry.bytes);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.bytes.length, 20);
    central.writeUInt32LE(entry.bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + entry.bytes.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function mockStreamContext(handler: (req: FetchRequest) => Buffer | string | Uint8Array | null): {
  ctx: RunContext;
  requests: FetchRequest[];
} {
  const requests: FetchRequest[] = [];
  const fetcher: Fetcher = {
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    download: () => Promise.reject(new Error('unexpected download')),
    async stream(req, consume) {
      requests.push(req);
      const raw = handler(req);
      if (raw === null) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes =
        typeof raw === 'string'
          ? Buffer.from(raw, 'utf8')
          : Buffer.isBuffer(raw)
            ? raw
            : Buffer.from(raw);
      const outcome = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'unit-dispatch-test' },
    now: NOW,
    bucket: createMemoryBucket(),
    fetcher,
    log: captureLogger().log,
  });
  return { ctx, requests };
}

describe('state finance filed-report, no-report-mark, and published-gifts dispatch', () => {
  it('dispatches NJ filed reports and NJ no-report marks cleanly (and skips PDFs on mark-only reads)', async () => {
    const csvBlobUrl = `https://${NJ_FILING_FILE_HOST}/exports/nj-2026.csv`;
    const docId = 'DOC-NJ-2026-1';
    const pdfUrl = njReportDownloadUrl(docId);
    const csvBody = [
      'ENTITY_S,ENTITY_NAME,OFFICE,LOCATION,ELECTION_YEAR,ELECTION_TYPE,FORM,PERIOD,AMENDMENT_NUMBER,DATE_RECEIVED,RECEIVED_AMT,EXPENDED_AMT,DOCID',
      `NJ-100,"HARBOR, MORGAN",STATE SENATE,DISTRICT 12,2026,GENERAL,R-1,29-Day Pre-Election,0,10/15/2026,5000.00,2000.00,${docId}`,
      'NJ-200,"RIVERA, CASEY",GENERAL ASSEMBLY,DISTRICT 12,2026,GENERAL,A-1,Sworn Statement,0,09/20/2026,0.00,0.00,DOC-A1-1',
    ].join('\n');
    const pdfBytes = fixturePdf([
      [
        'Reporting Period: 07/01/2026 to 09/30/2026',
        'Opening Balance: $1,000.00',
        'Total Receipts: $5,000.00',
        'Total Expenditures: $2,000.00',
        'Closing Balance: $4,000.00',
      ].join('\n'),
    ]);

    const { ctx, requests } = mockStreamContext((req) => {
      if (req.url === NJ_FILING_CSV_URL) return JSON.stringify(csvBlobUrl);
      if (req.url === csvBlobUrl) return csvBody;
      if (req.url === pdfUrl) return pdfBytes;
      return null;
    });

    const filed = await readRegisteredFiledReports(ctx, 'NJ', [2026], { njOfficeCodes: ['1'] });
    expect(filed.reports).toHaveLength(1);
    expect(filed.reports[0]).toMatchObject({
      filerId: 'NJ-100',
      reportId: docId,
      openingCashCents: 100_000,
      raisedCents: 500_000,
      spentCents: 200_000,
      closingCashCents: 400_000,
    });
    expect(filed.thresholdMarks).toHaveLength(1);
    expect(filed.thresholdMarks[0]).toMatchObject({
      state: 'NJ',
      kind: 'nj_elec_under_limit',
      candidateName: 'RIVERA, CASEY',
      printedMark: 'A-1',
    });
    expect(requests.some((r) => r.url === pdfUrl)).toBe(true);

    // Mark-only read must emit the NJ A-1 mark without fetching any R-1 PDF.
    const markRun = mockStreamContext((req) => {
      if (req.url === NJ_FILING_CSV_URL) return JSON.stringify(csvBlobUrl);
      if (req.url === csvBlobUrl) return csvBody;
      return null;
    });
    const marks = await readRegisteredNoReportMarks(markRun.ctx, 'NJ', [2026], {
      njOfficeCodes: ['1'],
    });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({
      state: 'NJ',
      kind: 'nj_elec_under_limit',
      candidateName: 'RIVERA, CASEY',
    });
    expect(markRun.requests.some((r) => r.url === pdfUrl)).toBe(false);
  });

  it('dispatches IL, ND, PA, CA-SF, CA-OAK, and NY-NYC filed-report summary readers', async () => {
    // 1. IL bulk TSVs
    const ilFiles: Record<string, string> = {
      [IL_SBE_CANDIDATES_TXT]:
        'ID\tFirstName\tLastName\tOffice\tDistrictType\tDistrict\tResidenceCounty\tPartyAffiliation\tAddress1\tPhone\n' +
        'C10\tAvery\tPrairie\tState Representative\tREP\t18\tCook\tDEM\t999 Secret Rd\t312-555-0199\n',
      [IL_SBE_CAN_ELECTIONS_TXT]: 'CandidateID\tElectionType\tElectionYear\nC10\tGE\t2026\n',
      [IL_SBE_CMTE_CANDIDATE_LINKS_TXT]: 'CommitteeID\tCandidateID\nCM10\tC10\n',
      [IL_SBE_FILED_DOCS_TXT]:
        'ID\tCommitteeID\tRcvDatetime\tRptPdBegDate\tRptPdEndDate\tArchived\tDocName\n' +
        'D101\tCM10\t2026-10-15\t2026-07-01\t2026-09-30\tFalse\tD-2 Quarterly Report\n',
      [IL_SBE_D2_TOTALS_TXT]:
        'ID\tFiledDocID\tCommitteeID\tBegFundsAvail\tTotalReceipts\tTotalInKind\tTotalExpend\tEndFundsAvail\tArchived\n' +
        'T1\tD101\tCM10\t1000.00\t2500.00\t0.00\t1200.00\t2300.00\tFalse\n',
    };
    const ilRun = mockStreamContext((req) => ilFiles[req.url] ?? null);
    const ilRead = await readRegisteredFiledReports(ilRun.ctx, 'IL', [2026]);
    expect(ilRead.reports).toHaveLength(1);
    expect(ilRead.reports[0]).toMatchObject({
      filerId: 'CM10',
      openingCashCents: 100_000,
      raisedCents: 250_000,
      spentCents: 120_000,
      closingCashCents: 230_000,
    });
    expect(looksPersonal(JSON.stringify(ilRead.reports))).toBe(false);

    // 2. ND filed Campaign Financial Statements
    const ndBarCode = 'ND-BAR-2026';
    const ndMetaUrl = ndDocumentMetadataUrl(ndBarCode);
    const ndPdfUrl = 'https://cfrs.sos.nd.gov/docs/nd-statement-2026.pdf';
    const ndPdfBytes = fixturePdf([
      [
        'Campaign Financial Statement',
        'Starting Balance: $500.00',
        'Total Receipts: $3,000.00',
        'Total Expenditures: $1,000.00',
        'Ending Balance: $2,500.00',
      ].join('\n'),
    ]);
    const ndRun = mockStreamContext((req) => {
      if (req.url === ND_CANDIDATES_URL) {
        return JSON.stringify({
          responseData: {
            totalRecords: 1,
            data: [{ entityId: 'ND-55', candidateName: 'Dakota Synthetic', office: 'Governor' }],
          },
        });
      }
      if (req.url === ND_FILED_REPORTS_URL) {
        return JSON.stringify({
          responseData: {
            totalRecords: 1,
            data: [
              {
                orgID: 'ND-55',
                reportID: 'R-ND-1',
                reportVersionID: 1,
                reportFormType: 'Campaign Financial Statement',
                reportName: 'Year End Statement',
                endDate: '2026-12-20',
                filedDate: '2026-12-20',
                documentBarCode: ndBarCode,
              },
            ],
          },
        });
      }
      if (req.url === ndMetaUrl) {
        return JSON.stringify({ responseData: { fileUrl: ndPdfUrl } });
      }
      if (req.url === ndPdfUrl) return ndPdfBytes;
      return null;
    });
    const ndRead = await readRegisteredFiledReports(ndRun.ctx, 'ND', [2026]);
    expect(ndRead.reports).toHaveLength(1);
    expect(ndRead.reports[0]).toMatchObject({
      filerId: 'ND-55',
      openingCashCents: 50_000,
      raisedCents: 300_000,
      spentCents: 100_000,
      closingCashCents: 250_000,
    });

    // 3. PA pairwise-verified archive zip
    const paZip = storedZip([
      {
        name: 'filer_2026.txt',
        bytes: Buffer.from(
          [
            '"CampaignfinanceID","FILERID","EYEAR","SubmittedDate","CYCLE","AMMEND","FILERTYPE","FILERNAME","OFFICE","DISTRICT","BEGINNING","MONETARY","INKIND"',
            '"101","2026001","2026","2026-05-01","1","N","2","Friends of Keystone Sample","STH","42","1000.00","250.00","0.00"',
            '"102","2026001","2026","2026-10-20","2","N","2","Friends of Keystone Sample","STH","42","2250.00","100.00","0.00"',
          ].join('\n'),
          'latin1',
        ),
      },
      {
        name: 'contrib_2026.txt',
        bytes: Buffer.from(
          [
            '"CampaignfinanceID","FilerID","EYEAR","CYCLE","Section","CONTDATE1","CONTAMT1"',
            '"101","2026001","2026","1","IA","2026-04-01","1500.00"',
            '"102","2026001","2026","2","IB","2026-09-01","500.00"',
          ].join('\n'),
          'latin1',
        ),
      },
      {
        name: 'receipt_2026.txt',
        bytes: Buffer.from(
          [
            '"CampaignfinanceID","FILERID","EYEAR","CYCLE","RCPDATE","RCPAMT"',
            '"101","2026001","2026","1","2026-04-10","100.00"',
          ].join('\n'),
          'latin1',
        ),
      },
      {
        name: 'expense_2026.txt',
        bytes: Buffer.from(
          [
            '"CampaignfinanceID","FILERID","EYEAR","CYCLE","EXPDATE","EXPAMT"',
            '"101","2026001","2026","1","2026-04-15","600.00"',
            '"102","2026001","2026","2","2026-09-15","350.00"',
          ].join('\n'),
          'latin1',
        ),
      },
    ]);
    const paRun = mockStreamContext((req) => (req.url === paZipUrl(2026) ? paZip : null));
    const paRead = await readRegisteredFiledReports(paRun.ctx, 'PA', [2026]);
    expect(paRead.reports).toHaveLength(1);
    expect(paRead.reports[0]).toMatchObject({
      filerId: '2026001',
      openingCashCents: 100_000,
      raisedCents: 245_000,
      spentCents: 95_000,
      closingCashCents: 250_000,
    });

    // 4. CA-SF Form 460 summaries
    const sfRun = mockStreamContext((req) => {
      if (req.url.startsWith(SF_F460_SUMMARY_URL)) {
        return JSON.stringify([
          {
            filing_id_number: 'SF-460-1',
            filing_date: '2026-07-31T00:00:00.000',
            filing_type: 'FiledOriginal',
            start_date: '2026-01-01T00:00:00.000',
            end_date: '2026-06-30T00:00:00.000',
            filer_nid: 'SF-701',
            filer_name: 'Bay Synthetic for Supervisor District 3 2026',
            filer_type: 'Candidate or Officeholder',
            form_type: 'FPPC460',
            line_5_col_b: '4000.00',
            line_11_col_b: '1500.00',
            line_12_col_a: '1000.00',
            line_13_col_a: '4000.00',
            line_14_col_a: '0.00',
            line_15_col_a: '1500.00',
            line_16_col_a: '3500.00',
          },
        ]);
      }
      if (req.url.startsWith(SF_F460_FILERS_URL)) {
        return JSON.stringify([
          {
            filer_nid: 'SF-701',
            filer_name: 'Bay Synthetic for Supervisor District 3 2026',
            candidate_name: 'Bay Synthetic',
          },
        ]);
      }
      return null;
    });
    const sfRead = await readRegisteredFiledReports(sfRun.ctx, 'CA-SF', [2026]);
    expect(sfRead.reports).toHaveLength(1);
    expect(sfRead.reports[0]).toMatchObject({
      filerId: 'SF-701',
      openingCashCents: 100_000,
      raisedCents: 400_000,
      spentCents: 150_000,
      closingCashCents: 350_000,
    });

    // 5. CA-OAK Form 460 line-item pivot
    const oakRows = [
      { line_item: '5', amount_b: '6000.00' },
      { line_item: '11', amount_b: '2500.00' },
      { line_item: '12', amount_a: '500.00' },
      { line_item: '13', amount_a: '6000.00' },
      { line_item: '14', amount_a: '0.00' },
      { line_item: '15', amount_a: '2500.00' },
      { line_item: '16', amount_a: '4000.00' },
    ].map((line) => ({
      filer_id: 'OAK-901',
      filer_naml: 'Friends of Alameda Synthetic 2026',
      committee_type: 'CTL',
      form_type: 'F460',
      report_num: '0',
      from_date: '2026-01-01T00:00:00.000',
      thru_date: '2026-06-30T00:00:00.000',
      rpt_date: '2026-07-31T00:00:00.000',
      ...line,
    }));
    const oakRun = mockStreamContext((req) =>
      req.url.startsWith(OAKLAND_F460_SUMMARY_URL) ? JSON.stringify(oakRows) : null,
    );
    const oakRead = await readRegisteredFiledReports(oakRun.ctx, 'CA-OAK', [2026]);
    expect(oakRead.reports).toHaveLength(1);
    expect(oakRead.reports[0]).toMatchObject({
      filerId: 'OAK-901',
      openingCashCents: 50_000,
      raisedCents: 600_000,
      spentCents: 250_000,
      closingCashCents: 400_000,
    });

    // 6. NY-NYC open summaries (cash MUST stay null, public funds separate from private raised)
    const nycRun = mockStreamContext((req) => {
      if (req.url.startsWith(NYC_OPEN_SUMMARY_URL)) {
        return JSON.stringify([
          {
            cand_id: '9001',
            cand_name: 'Borough, Synthetic',
            el_cycle: '2025',
            office: '5',
            boro_dist: '12',
            net_cntns: '32000.00',
            pubfnd_pmt: '80000.00',
            net_expnd: '45000.00',
            outstanding_bills: '1500.00',
            from_stmt: '1',
            to_stmt: '16',
          },
        ]);
      }
      if (req.url.startsWith(NYC_OPEN_SPECIAL_SUMMARY_URL)) {
        return JSON.stringify([]);
      }
      return null;
    });
    const nycRead = await readRegisteredFiledReports(nycRun.ctx, 'NY-NYC', [2025]);
    expect(nycRead.reports).toHaveLength(1);
    expect(nycRead.reports[0]).toMatchObject({
      filerId: '2025-9001',
      raisedCents: 3_200_000,
      spentCents: 4_500_000,
      openingCashCents: null,
      closingCashCents: null,
      debtsCents: 150_000,
    });
  });

  it('dispatches PR OCE published_gifts with zero donor PII and keeps WI strictly excluded', async () => {
    expect(Object.hasOwn(STATE_FILED_REPORT_READERS, 'WI')).toBe(false);
    expect(Object.hasOwn(STATE_NO_REPORT_MARK_READERS, 'WI')).toBe(false);
    expect(Object.hasOwn(STATE_PUBLISHED_GIFT_READERS, 'WI')).toBe(false);

    // WI calls make zero HTTP requests and return empty/null.
    const wiRun = mockStreamContext(() => {
      throw new Error('WI must never make a network request');
    });
    expect(await readRegisteredFiledReports(wiRun.ctx, 'WI', [2026])).toEqual({
      reports: [],
      thresholdMarks: [],
    });
    expect(await readRegisteredNoReportMarks(wiRun.ctx, 'WI', [2026])).toEqual([]);
    expect(await readRegisteredPublishedGifts(wiRun.ctx, 'WI', [2026])).toBeNull();
    expect(wiRun.requests).toEqual([]);

    // PR OCE dispatches and strictly preserves metricKind: 'published_gifts' with zero PII.
    const prRun = mockStreamContext((req) => {
      if (req.url === PR_OCE_SEARCH_URL) {
        return JSON.stringify({
          data: [
            {
              CommitteeName: 'Comite Ejemplo Isla',
              Party: 'PNP',
              Amount: '$400.00',
              Date: '05/12/2026',
              DonorName: 'Private Donor Name',
              City: 'San Juan',
            },
          ],
        });
      }
      return null;
    });
    const prRead = await readRegisteredPublishedGifts(prRun.ctx, 'PR', [2026]);
    expect(prRead).not.toBeNull();
    expect(prRead?.committees).toEqual([
      {
        committeeName: 'Comite Ejemplo Isla',
        party: 'PNP',
        metricKind: 'published_gifts',
        publishedGiftCount: 1,
        publishedGiftTotalCents: 40_000,
        earliestDate: '2026-05-12',
        latestDate: '2026-05-12',
      },
    ]);
    expect(JSON.stringify(prRead)).not.toContain('Private Donor Name');
    expect(JSON.stringify(prRead)).not.toContain('San Juan');
  });

  it('includes summary-only standalone scopes (IL, CA-OAK, PR) in reviewedStates and runs them without a donor CSV', async () => {
    const root = repoRoot();
    const scopes = reviewedStates({ repoRoot: root, adapters: STATE_ADAPTERS });
    for (const scope of ['FL', 'IL', 'MT', 'PR', 'TN', 'CA-OAK']) {
      expect(scopes, scope).toContain(scope);
    }

    const makeOffice = (input: {
      slug: string;
      jurisdiction_key: string;
      district_key: string;
      office_type_id: string;
      title: string;
    }) =>
      BOfficeSchema.parse({
        source_key: input.slug,
        slug: input.slug,
        jurisdiction_key: input.jurisdiction_key,
        district_key: input.district_key,
        office_type_id: input.office_type_id,
        title: input.title,
        placeholder: false,
        seats: 1,
        body_size: null,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: null,
        term_limit_terms: null,
        partisan: null,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        pay_max_cents: null,
        pay_max_period: null,
        pay_max_annual_cents: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: null,
        field_meta: {},
      });
    const makeHolder = (office_key: string, person_key: string) =>
      BOfficeholderSchema.parse({
        source_key: `${office_key}|${person_key}|`,
        office_key,
        person_key,
        seat_label: null,
        since: null,
        until: null,
        term_end: null,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: {},
      });
    const makePerson = (input: {
      source_key: string;
      slug: string;
      name: string;
      first_name: string;
      last_name: string;
    }) =>
      BPersonSchema.parse({
        source_key: input.source_key,
        slug: input.slug,
        name: input.name,
        first_name: input.first_name,
        middle_name: null,
        last_name: input.last_name,
        suffix: null,
        party: null,
        photo: null,
        website: null,
        roster_only: false,
        origin: {
          created_by: 'bundle',
          key: input.source_key,
          datasets: ['openstates'],
        },
      });
    const makeJurisdiction = (input: {
      source_key: string;
      kind: 'state' | 'city';
      name: string;
      state: string;
      parent_key: string | null;
      population: number | null;
    }) =>
      BJurisdictionSchema.parse({
        source_key: input.source_key,
        kind: input.kind,
        name: input.name,
        state: input.state,
        census_id: null,
        parent_key: input.parent_key,
        population: input.population,
        website: null,
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: null,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      });

    // Run IL standalone end-to-end in memory without any data/funding/states/IL/donors.yaml.
    const ilFiles: Record<string, string> = {
      [IL_SBE_CANDIDATES_TXT]:
        'ID\tFirstName\tLastName\tOffice\tDistrictType\tDistrict\tResidenceCounty\tPartyAffiliation\n' +
        'C10\tAvery\tPrairie\tState Representative\tREP\t18\tCook\tDEM\n',
      [IL_SBE_CAN_ELECTIONS_TXT]: 'CandidateID\tElectionType\tElectionYear\nC10\tGE\t2026\n',
      [IL_SBE_CMTE_CANDIDATE_LINKS_TXT]: 'CommitteeID\tCandidateID\nCM10\tC10\n',
      [IL_SBE_FILED_DOCS_TXT]:
        'ID\tCommitteeID\tRcvDatetime\tRptPdBegDate\tRptPdEndDate\tArchived\tDocName\n' +
        'D101\tCM10\t2026-10-15\t2026-07-01\t2026-09-30\tFalse\tD-2 Quarterly Report\n',
      [IL_SBE_D2_TOTALS_TXT]:
        'ID\tFiledDocID\tCommitteeID\tBegFundsAvail\tTotalReceipts\tTotalInKind\tTotalExpend\tEndFundsAvail\tArchived\n' +
        'T1\tD101\tCM10\t1000.00\t2500.00\t0.00\t1200.00\t2300.00\tFalse\n',
    };
    const ilRun = mockStreamContext((req) => ilFiles[req.url] ?? null);
    await writeStageOutput(ilRun.ctx.bucket, 's02-known', 'IL', {
      offices: [
        makeOffice({
          slug: 'il-house-district-18',
          title: 'Illinois State Representative, District 18',
          office_type_id: 'state-house',
          jurisdiction_key: 'state:IL',
          district_key: 'tiger:sldl:17018',
        }),
      ],
      officeholders: [makeHolder('il-house-district-18', 'openstates:ocd-person/il-fixture-18')],
      people: [
        makePerson({
          source_key: 'openstates:ocd-person/il-fixture-18',
          slug: 'avery-prairie-00000018',
          name: 'Avery Prairie',
          first_name: 'Avery',
          last_name: 'Prairie',
        }),
      ],
    });
    const ilOutcome = await runMoneyState(ilRun.ctx, 'IL', { repoRoot: root });
    expect(ilOutcome.outcome).toBe('written');
    const ilReport = await ilRun.ctx.bucket.getJson(
      bucketKeys.stageOut('s07-money-state', 'IL', 'report-state.json'),
      StateRunReportSchema,
    );
    expect(ilReport?.adapter).toBe('il-sbe');
    expect(ilReport?.filed_reports).toEqual({
      read: 1,
      balanced: 1,
      held: 0,
      superseded: 0,
    });

    // Run PR standalone end-to-end in memory, preserving metric_kind: 'published_gifts'.
    const prRun = mockStreamContext((req) =>
      req.url === PR_OCE_SEARCH_URL
        ? JSON.stringify({
            data: [
              {
                CommitteeName: 'Comite Ejemplo Isla',
                Party: 'PNP',
                Amount: '$300.00',
                Date: '04/01/2026',
                DonorName: 'Synthetic Private Donor',
                City: 'Ponce',
              },
            ],
          })
        : null,
    );
    await writeStageOutput(prRun.ctx.bucket, 's02-known', 'PR', {
      offices: [
        makeOffice({
          slug: 'pr-house-district-1',
          title: 'Puerto Rico House of Representatives, District 1',
          office_type_id: 'state-house',
          jurisdiction_key: 'state:PR',
          district_key: 'tiger:sldl:72001',
        }),
      ],
      officeholders: [makeHolder('pr-house-district-1', 'openstates:ocd-person/pr-fixture-1')],
      people: [
        makePerson({
          source_key: 'openstates:ocd-person/pr-fixture-1',
          slug: 'elena-borinquen-00000001',
          name: 'Elena Borinquen',
          first_name: 'Elena',
          last_name: 'Borinquen',
        }),
      ],
    });
    const prOutcome = await runMoneyState(prRun.ctx, 'PR', { repoRoot: root });
    expect(prOutcome.outcome).toBe('written');
    const prReport = await prRun.ctx.bucket.getJson(
      bucketKeys.stageOut('s07-money-state', 'PR', 'report-state.json'),
      StateRunReportSchema,
    );
    expect(prReport?.adapter).toBe('pr-oce');
    expect(prReport?.published_gifts).toEqual({
      metric_kind: 'published_gifts',
      committees: 1,
      total_gifts: 1,
      duplicates_dropped: 0,
    });
    expect(JSON.stringify(prReport)).not.toContain('Synthetic Private Donor');

    // Run CA-OAK standalone end-to-end in memory without any data/funding/states/CA-OAK/donors.yaml.
    const oakRows = [
      { line_item: '5', amount_b: '6000.00' },
      { line_item: '11', amount_b: '2500.00' },
      { line_item: '12', amount_a: '500.00' },
      { line_item: '13', amount_a: '6000.00' },
      { line_item: '14', amount_a: '0.00' },
      { line_item: '15', amount_a: '2500.00' },
      { line_item: '16', amount_a: '4000.00' },
    ].map((line) => ({
      filer_id: 'OAK-901',
      filer_naml: 'Alameda Synthetic',
      committee_type: 'CTL',
      form_type: 'F460',
      report_num: '0',
      from_date: '2026-01-01T00:00:00.000',
      thru_date: '2026-06-30T00:00:00.000',
      rpt_date: '2026-07-31T00:00:00.000',
      ...line,
    }));
    const oakRun = mockStreamContext((req) =>
      req.url.startsWith(OAKLAND_F460_SUMMARY_URL) ? JSON.stringify(oakRows) : null,
    );
    await writeStageOutput(oakRun.ctx.bucket, 's01-base', 'CA', {
      jurisdictions: [
        makeJurisdiction({
          source_key: 'census:123093',
          name: 'Oakland city',
          kind: 'city',
          state: 'CA',
          parent_key: 'state:CA',
          population: 430_000,
        }),
      ],
    });
    await writeStageOutput(oakRun.ctx.bucket, 's02-known', 'CA', {
      offices: [
        makeOffice({
          slug: 'ca-oakland-mayor',
          title: 'Mayor of Oakland',
          office_type_id: 'mayor',
          jurisdiction_key: 'census:123093',
          district_key: 'tiger:place:0653000',
        }),
      ],
      officeholders: [makeHolder('ca-oakland-mayor', 'roster:ca-oakland:mayor-1')],
      people: [
        makePerson({
          source_key: 'roster:ca-oakland:mayor-1',
          slug: 'alameda-synthetic-00000001',
          name: 'Alameda Synthetic',
          first_name: 'Alameda',
          last_name: 'Synthetic',
        }),
      ],
    });
    const oakOutcome = await runMoneyState(oakRun.ctx, 'CA-OAK', { repoRoot: root });
    expect(oakOutcome.outcome).toBe('written');
    const oakReport = await oakRun.ctx.bucket.getJson(
      bucketKeys.stageOut('s07-money-state', 'CA-OAK', 'report-state.json'),
      StateRunReportSchema,
    );
    expect(oakReport?.adapter).toBe('ca-oakland');
    expect(oakRun.requests.some((r) => r.url.startsWith(OAKLAND_F460_SUMMARY_URL))).toBe(true);
  }, 180_000);

  it('dispatches ME, SD, NE, OK-LOCAL, NM-ABQ, CO-AUR, and MN-MSP filed-report readers with zero donor PII', async () => {
    // 1. Maine: publisher-computed cash MUST stay null
    const meCsvUrl = `${ME_BASE_URL}/download/attachments/2763390977/all-filers.csv`;
    const meRun = mockStreamContext((req) => {
      if (req.url === ME_ATTACHMENTS_URL) {
        return JSON.stringify({
          results: [
            {
              id: 'att-me-1',
              title: '2026 All Filers 12212026 1130AM.csv',
              extensions: { fileSize: 1024 },
              version: { when: '2026-12-21T16:30:00.000Z' },
              _links: { download: '/download/attachments/2763390977/all-filers.csv' },
            },
          ],
        });
      }
      if (req.url === meCsvUrl) {
        return [
          'filer_id,candidate_name,office,district,election_year,total_raised,total_spent,cash_on_hand,email,phone',
          'ME-101,Pinecone Synthetic,State Representative,12,2026,18000.00,9500.00,8500.00,hidden@example.test,207-555-0100',
        ].join('\n');
      }
      return null;
    });
    const meRead = await readRegisteredFiledReports(meRun.ctx, 'ME', [2026]);
    expect(meRead.reports).toHaveLength(1);
    expect(meRead.reports[0]).toMatchObject({
      filerId: 'ME-101',
      raisedCents: 1_800_000,
      spentCents: 950_000,
      openingCashCents: null,
      closingCashCents: null,
    });
    expect(looksPersonal(JSON.stringify(meRead.reports))).toBe(false);

    // 2. South Dakota: balanced four-figure disclosure record
    const sdRun = mockStreamContext((req) => {
      if (req.url === sdCommitteesPageUrl(1)) {
        return JSON.stringify({
          data: [
            {
              committeeType: 'Legislative Committee',
              name: 'Friends of Badlands Synthetic',
              office: 'State Senator',
              slug: 'friends-of-badlands-synthetic',
            },
          ],
          meta: { lastPage: 1 },
        });
      }
      if (req.url === sdCommitteeFilingsUrl('friends-of-badlands-synthetic', 1)) {
        return JSON.stringify({
          data: [
            {
              id: 'sd-disc-1',
              type: 'disclosure',
              periodStart: '2026-01-01',
              periodEnd: '2026-10-19',
              filed: '2026-10-20',
            },
          ],
        });
      }
      if (req.url === sdFilingRecordUrl('sd-disc-1')) {
        return JSON.stringify({
          record: {
            balanceOpening: '1000.00',
            receipts: '4000.00',
            disbursements: '1500.00',
            balanceClosing: '3500.00',
          },
        });
      }
      return null;
    });
    const sdRead = await readRegisteredFiledReports(sdRun.ctx, 'SD', [2026]);
    expect(sdRead.reports).toHaveLength(1);
    expect(sdRead.reports[0]).toMatchObject({
      filerId: 'friends-of-badlands-synthetic',
      openingCashCents: 100_000,
      raisedCents: 400_000,
      spentCents: 150_000,
      closingCashCents: 350_000,
    });

    // 3. Nebraska: two-step WebForms postback with ddlYearToShow=-2
    let neStep = 0;
    const neRun = mockStreamContext((req) => {
      if (req.url !== NE_RACE_SEARCH_URL) return null;
      neStep += 1;
      if (neStep === 1) {
        return (
          `<form action="${NE_RACE_SEARCH_URL}">` +
          '<input type="hidden" name="__VIEWSTATE" value="VS1" />' +
          '<input type="hidden" name="__EVENTVALIDATION" value="EV1" />' +
          '<select name="ddlElectionYear"><option value="2026">2026</option></select>' +
          '<select name="ddlOffice"><option value="-2">All</option></select>' +
          '<select name="ddlYearToShow"><option value="-2">All</option></select>' +
          '<input type="submit" name="btnSearch" value="Search" /></form>'
        );
      }
      if (neStep === 2) {
        return (
          `<form action="${NE_RACE_SEARCH_URL}">` +
          '<input type="hidden" name="__VIEWSTATE" value="VS2" />' +
          '<input type="hidden" name="__EVENTVALIDATION" value="EV2" />' +
          '<input type="image" name="ucExport$ibtnCSV" /></form>'
        );
      }
      return [
        'CommitteeID,CandidateName,Office,District,ElectionYear,TotalReceipts,TotalExpenditures,CashOnHand,LastFiledDate,Amended',
        'NE-22,"Prairie, Synthetic",State Senator,22,2026,12000.00,7000.00,5000.00,10/26/2026,N',
      ].join('\n');
    });
    const neRead = await readRegisteredFiledReports(neRun.ctx, 'NE', [2026]);
    expect(neRead.reports).toHaveLength(1);
    expect(neRead.reports[0]).toMatchObject({
      filerId: 'NE-22',
      openingCashCents: null,
      raisedCents: 1_200_000,
      spentCents: 700_000,
      closingCashCents: 500_000,
    });

    // 3b. New Mexico: keyless CFIS candidate index, summary totals, and filing dates
    const nmRun = mockStreamContext((req) => {
      if (req.url === NM_SEARCH_CANDIDATES_URL) {
        const body = req.body
          ? (JSON.parse(Buffer.from(req.body).toString('utf8')) as { ElectionYear?: string })
          : {};
        if (body.ElectionYear === '2026') {
          return JSON.stringify([
            {
              IDNumber: 'NM-SYN-69',
              CandidateName: 'Zia, Synthetic',
              OfficeName: 'State Representative',
              District: 'DISTRICT 69',
              ElectionYear: 2026,
              FinanceType: 'Candidate',
              OfficeId: 14,
              DistrictId: 113,
              TotalRows: 1,
              CandidateAddress: '123 Private Ln, Santa Fe, NM 87501',
              CandidateEmail: 'private@example.test',
            },
          ]);
        }
        return JSON.stringify([]);
      }
      if (req.url === nmCandidateSummaryUrl('NM-SYN-69', 0)) {
        return JSON.stringify([
          {
            TotalContributions: 18000,
            TotalInkindContributions: 2000,
            TotalExpenditures: 11000,
            TotalCashonHand: 9000,
            TotalDebtBalance: 0,
          },
        ]);
      }
      if (
        req.url ===
        nmCandidateFilingsUrl({ officeId: 14, committeeId: 'NM-SYN-69', districtId: 113 })
      ) {
        return JSON.stringify([
          {
            ReportID: 9101,
            ReportName: 'Third General Report',
            FilingStartDate: '2026-01-01T00:00:00',
            FilingEndDate: '2026-10-27T00:00:00',
            FiledDate: '2026-10-29T00:00:00',
            Amended: 0,
            ElectionYear: 2026,
          },
        ]);
      }
      return null;
    });
    const nmRead = await readRegisteredFiledReports(nmRun.ctx, 'NM', [2026]);
    expect(nmRead.reports).toHaveLength(1);
    expect(nmRead.reports[0]).toMatchObject({
      filerId: 'NM-SYN-69',
      reportId: 'nm-cfis:9101',
      raisedCents: 2_000_000,
      spentCents: 1_100_000,
      closingCashCents: 900_000,
    });
    expect(looksPersonal(JSON.stringify(nmRead.reports))).toBe(false);

    // 4. OK-LOCAL, NM-ABQ, CO-AUR, MN-MSP
    const okRun = mockStreamContext((req) =>
      req.url === OK_LOCAL_PUBLIC_FILINGS_URL
        ? JSON.stringify({
            sessions: [
              {
                id: 'ok-s1',
                filerName: 'Sooner Synthetic',
                committeeName: 'Sooner for OKC Council 2026',
                officeSought: 'Oklahoma City Council, Ward 1',
                county: 'Oklahoma City',
                reviewedAt: '2026-11-10T10:00:00.000Z',
                totalContributions: 9000,
                totalExpenditures: 4000,
                endingBalance: 5000,
              },
            ],
          })
        : null,
    );
    const okRead = await readRegisteredFiledReports(okRun.ctx, 'OK-LOCAL', [2026]);
    expect(okRead.reports).toHaveLength(1);
    expect(okRead.reports[0]).toMatchObject({
      raisedCents: 900_000,
      spentCents: 400_000,
      closingCashCents: 500_000,
    });

    const abqRun = mockStreamContext((req) => {
      if (req.url === civixSiteReportsUrl('NM-ABQ')) {
        return JSON.stringify([
          {
            ReportId: 77,
            MemberId: 'ABQ-77',
            FilerName: 'Mesa, Synthetic',
            FilerType: 'Candidate',
            Office: 'CITY COUNCIL',
            Jurisdiction: 'City of Albuquerque',
            District: 'DISTRICT 2',
            StartofPeriod: '2026-01-01T00:00:00',
            EndOfPeriod: '2026-06-30T00:00:00',
            FiledDate: '2026-07-05T00:00:00',
            Amended: 'Original',
            ElectionYear: 2026,
            TotalRows: 1,
          },
        ]);
      }
      if (req.url === civixCandidateSummaryUrl('NM-ABQ', 'ABQ-77', 0)) {
        return JSON.stringify([
          {
            TotalContributions: 15000,
            TotalInkindContributions: 0,
            TotalExpenditures: 6000,
            TotalInkindExpenditures: 0,
            TotalCashonHand: 9000,
            TotalDebtBalance: 0,
          },
        ]);
      }
      return null;
    });
    const abqRead = await readRegisteredFiledReports(abqRun.ctx, 'NM-ABQ', [2026]);
    expect(abqRead.reports).toHaveLength(1);
    expect(abqRead.reports[0]).toMatchObject({
      filerId: 'ABQ-77',
      raisedCents: 1_500_000,
      spentCents: 600_000,
      closingCashCents: 900_000,
    });

    const aurRun = mockStreamContext((req) => {
      if (req.url === civixSiteReportsUrl('CO-AUR')) {
        return JSON.stringify([
          {
            ReportId: 88,
            MemberId: 'AUR-88',
            FilerName: 'Colfax, Synthetic',
            FilerType: 'Candidate',
            Office: 'City Council',
            Jurisdiction: 'Aurora',
            District: '5',
            StartofPeriod: '2026-01-01T00:00:00',
            EndOfPeriod: '2026-09-30T00:00:00',
            FiledDate: '2026-10-10T00:00:00',
            Amended: 'Original',
            ElectionYear: 2026,
            TotalRows: 1,
          },
        ]);
      }
      if (req.url === civixCandidateSummaryUrl('CO-AUR', 'AUR-88', 0)) {
        return JSON.stringify([
          {
            TotalContributions: 7500,
            TotalInkindContributions: 0,
            TotalExpenditures: 2500,
            TotalInkindExpenditures: 0,
            TotalCashonHand: 5000,
            TotalDebtBalance: 0,
          },
        ]);
      }
      return null;
    });
    const aurRead = await readRegisteredFiledReports(aurRun.ctx, 'CO-AUR', [2026]);
    expect(aurRead.reports).toHaveLength(1);
    expect(aurRead.reports[0]).toMatchObject({
      filerId: 'AUR-88',
      raisedCents: 750_000,
      spentCents: 250_000,
      closingCashCents: 500_000,
    });

    const mspRun = mockStreamContext((req) => {
      if (req.url === MN_MSP_ELECTION_CYCLES_URL) {
        return JSON.stringify([
          {
            electionCycleId: 6,
            name: '2025 Election',
            startDate: '2025-01-01T06:00:00',
            endDate: '2025-12-31T06:00:00',
            electionDate: '2025-11-04T06:00:00',
          },
        ]);
      }
      if (req.url === mnMspCandidatesUrl(6)) {
        return JSON.stringify([
          {
            fullName: 'Lakeside Synthetic',
            committeeId: 199,
            filerId: 99,
            officeSought: 'City Council',
            district: '3',
          },
        ]);
      }
      if (req.url === mnMspContributionsTotalUrl(99, 6)) return JSON.stringify({ total: 22000 });
      if (req.url === mnMspExpendituresTotalUrl(99, 6)) return JSON.stringify({ total: 11000 });
      if (req.url === mnMspCashOnHandUrl(99)) {
        return JSON.stringify({ effectiveDate: '12/31/2025 6:00:00\u202FAM', cashOnHand: 11000 });
      }
      return null;
    });
    const mspRead = await readRegisteredFiledReports(mspRun.ctx, 'MN-MSP', [2026]);
    expect(mspRead.reports).toHaveLength(1);
    expect(mspRead.reports[0]).toMatchObject({
      filerId: 'mn-msp:99',
      raisedCents: 2_200_000,
      spentCents: 1_100_000,
      closingCashCents: 1_100_000,
    });

    const allJson = JSON.stringify([meRead, sdRead, neRead, okRead, abqRead, aurRead, mspRead]);
    expect(looksPersonal(allJson)).toBe(false);
    expect(Object.hasOwn(STATE_FILED_REPORT_READERS, 'WI')).toBe(false);
  });
});
