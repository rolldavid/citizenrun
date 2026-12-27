import { BPersonDocumentSchema } from '@citizenrun/shared/kinds';
import type { BPersonDocument } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readRecordsPolls } from '../lib/freshness.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, readEditionRecord } from '../sources/dataset.ts';
import {
  DOCUMENTS_QUEUE_FILE,
  DOCUMENTS_REPORT_FILE,
  DOCUMENTS_STAGE,
  DOCUMENT_TEXTS_FILE,
  DocumentTextRowSchema,
  DocumentsQueueSchema,
  DocumentsReportSchema,
  DocumentsStateSchema,
  FD_KIND_BY_CODE,
  HOUSE_FD_UNKNOWN_CODE,
  PERSON_DOCUMENTS_FILE,
  documentIdFor,
  documentsStateKey,
  makeDocumentsStage,
  unknownFdCodes,
} from './documents.ts';
import { buildPeopleFacts } from './own-words-people.ts';
import {
  ANN,
  CASEY,
  EDITION,
  DREW,
  LEE,
  QUOTE_ONE,
  ROBERT,
  fdFiling,
  fixtureDocumentsDeps,
  fixtureFilings,
  sha256,
  TEXT_ONE,
  TEXT_TWO,
} from './__fixtures__/documents/zz-documents.ts';

const NOW = '2026-12-08T12:00:00.000Z';
const LATER = '2026-12-09T12:00:00.000Z';

function context(bucket: DataBucket, now = NOW) {
  const { log, lines } = captureLogger();
  return {
    ctx: filingsRunContext({ bucket, now, runId: `fixture-${now.slice(0, 10)}`, log }),
    lines,
  };
}

async function rowsOf(bucket: DataBucket, scope: string): Promise<BPersonDocument[]> {
  const out: BPersonDocument[] = [];
  for await (const row of readStageRows(
    bucket,
    DOCUMENTS_STAGE,
    scope,
    PERSON_DOCUMENTS_FILE,
    BPersonDocumentSchema,
  )) {
    out.push(row);
  }
  return out;
}

async function jsonOf<T>(bucket: DataBucket, scope: string, file: string, schema: z.ZodType<T>) {
  return bucket.getJson(bucketKeys.stageOut(DOCUMENTS_STAGE, scope, file), schema);
}

describe('the filing type codes', () => {
  it('an unknown filing type code fails the run', async () => {
    expect(unknownFdCodes([{ filingType: 'P' }, { filingType: 'Q' }, { filingType: 'Z' }])).toEqual(
      ['Q', 'Z'],
    );
    const bucket = createMemoryBucket();
    const { deps } = fixtureDocumentsDeps({
      filings: [...fixtureFilings(), fdFiling({ docId: '20000009', filingType: 'Q' })],
    });
    const { ctx } = context(bucket);
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, ['US'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(1);
    expect(run.summaries[0]?.failedChecks).toEqual([HOUSE_FD_UNKNOWN_CODE]);
    // The scope keeps its last good output (here none), and its change-test state is not written.
    expect(await readStageMeta(bucket, DOCUMENTS_STAGE, 'US')).toBeNull();
    expect(await bucket.getBytes(documentsStateKey('house-fd'))).toBeNull();
    // Every code the table lists has a title; each kind is the kind of one code only.
    for (const entry of Object.values(FD_KIND_BY_CODE)) {
      expect(entry.title.length).toBeGreaterThan(0);
    }
    const kinds = Object.values(FD_KIND_BY_CODE)
      .map((entry) => entry.kind)
      .filter((kind) => kind !== null);
    expect(new Set(kinds).size).toBe(kinds.length);
  });

  it('every filing type code the Clerk names maps cleanly, and the scope publishes', async () => {
    // The codes of the Clerk's yearly indexes, each named in the Clerk's search results.
    const codes = ['A', 'B', 'C', 'D', 'E', 'G', 'H', 'O', 'P', 'T', 'W', 'X'];
    expect(Object.keys(FD_KIND_BY_CODE).sort()).toEqual(codes);
    expect(unknownFdCodes(codes.map((filingType) => ({ filingType })))).toEqual([]);
    expect(FD_KIND_BY_CODE['O']).toEqual({ kind: 'annual_report', title: 'FD Original' });
    expect(FD_KIND_BY_CODE['A']).toEqual({ kind: 'amendment', title: 'FD Amendment' });
    expect(FD_KIND_BY_CODE['C']?.kind).toBe('candidate_report');
    expect(FD_KIND_BY_CODE['H']).toEqual({ kind: 'new_member_report', title: 'New Filer' });
    expect(FD_KIND_BY_CODE['T']).toEqual({ kind: 'termination_report', title: 'Termination' });
    expect(FD_KIND_BY_CODE['X']).toEqual({ kind: 'extension', title: 'Extension' });
    for (const code of ['B', 'D', 'E', 'G', 'W']) expect(FD_KIND_BY_CODE[code]?.kind).toBeNull();

    const bucket = createMemoryBucket();
    const { deps } = fixtureDocumentsDeps({
      filings: codes.map((filingType, i) => fdFiling({ docId: String(30000001 + i), filingType })),
    });
    const run = await runStage(
      makeDocumentsStage(deps, { ifChanged: false }),
      context(bucket).ctx,
      ['US'],
      { dryRun: false },
    );
    expect(run.exitCode).toBe(0);
    expect(run.summaries[0]?.failedChecks ?? []).not.toContain(HOUSE_FD_UNKNOWN_CODE);
    const report = await jsonOf(bucket, 'US', DOCUMENTS_REPORT_FILE, DocumentsReportSchema);
    expect(report?.unknown_codes).toEqual([]);
    const counts = report?.sources.find((source) => source.id === 'house-fd')?.counts;
    expect(counts?.unknown_code).toBeUndefined();
    // A code that is no kind of report is known and counted, and writes no row.
    for (const code of ['b', 'd', 'e', 'g', 'w']) expect(counts?.[`no_kind_${code}`]).toBe(1);
    // Each Member's report links to the Member by seat, with its kind and the Clerk's title.
    const fd = (await rowsOf(bucket, 'US')).filter((row) => row.publisher === 'house-fd');
    expect(
      fd
        .filter((row) => row.person_key === ROBERT)
        .map((row) => [row.filing_type_code, row.kind, row.title]),
    ).toEqual([
      ['A', 'amendment', 'FD Amendment'],
      ['H', 'new_member_report', 'New Filer'],
      ['O', 'annual_report', 'FD Original'],
      ['P', 'periodic_transaction_report', 'Periodic Transaction Report'],
      ['T', 'termination_report', 'Termination'],
      ['X', 'extension', 'Extension'],
    ]);
    expect(fd.find((row) => row.filing_type_code === 'O')?.document_url).toBe(
      'https://disclosures-clerk.house.gov/public_disc/financial-pdfs/2026/30000008.pdf',
    );
    for (const code of ['B', 'D', 'E', 'G', 'W']) {
      expect(fd.some((row) => row.filing_type_code === code)).toBe(false);
    }
  });
});

describe('freshness of unchanged sources', () => {
  it('a House FD index that answered 304 counts as fetched on the day it was confirmed', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.dataset('house-fd', EDITION, EDITION_RECORD_FILE),
      {
        dataset: 'house-fd',
        edition: EDITION,
        downloaded_on: EDITION,
        confirmed_on: '2026-12-08',
        source_url: 'https://disclosures-clerk.house.gov/public_disc/financial-pdfs/2026FD.zip',
        seeded: false,
        files: [],
      },
      EditionRecordSchema,
    );
    const { deps } = fixtureDocumentsDeps();
    const run = await runStage(
      makeDocumentsStage(
        {
          ...deps,
          // As the reader does: the stored copy's record is read, and a 304 confirmed it today.
          readHouseFd: async (ctx, years) => {
            await readEditionRecord(ctx, 'house-fd', EDITION);
            return deps.readHouseFd(ctx, years);
          },
        },
        { ifChanged: false },
      ),
      context(bucket).ctx,
      ['US'],
      { dryRun: false },
    );
    expect(run.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, DOCUMENTS_STAGE, 'US');
    expect(meta?.datasets['house-fd']).toMatchObject({
      edition: EDITION,
      downloaded_on: EDITION,
      confirmed_on: '2026-12-08',
    });
  });

  it('--if-changed records a poll of each source it found unchanged, and none of a refused one', async () => {
    const bucket = createMemoryBucket();
    const first = fixtureDocumentsDeps();
    await runStage(
      makeDocumentsStage(first.deps, { ifChanged: true }),
      context(bucket).ctx,
      ['US'],
      {
        dryRun: false,
      },
    );
    expect((await readRecordsPolls(context(bucket).ctx)).sources).toEqual({});
    const again = fixtureDocumentsDeps();
    const skipped = await runStage(
      makeDocumentsStage(
        {
          ...again.deps,
          checkSenateEthics: () =>
            Promise.resolve({ changed: false, listings: [], faults: ['refused'] }),
        },
        { ifChanged: true },
      ),
      context(bucket, LATER).ctx,
      ['US'],
      { dryRun: false },
    );
    expect(skipped.summaries[0]?.status).toBe('skipped');
    // The stage output is not rewritten, so the poll is what shows the sources were read today.
    expect((await readRecordsPolls(context(bucket).ctx)).sources).toEqual({
      'house-fd': LATER,
      'house-ethics': LATER,
    });
    // A dry run writes no poll.
    const dry = createMemoryBucket();
    await runStage(makeDocumentsStage(first.deps, { ifChanged: true }), context(dry).ctx, ['US'], {
      dryRun: false,
    });
    await runStage(
      makeDocumentsStage(fixtureDocumentsDeps().deps, { ifChanged: true }),
      context(dry, LATER).ctx,
      ['US'],
      { dryRun: true },
    );
    expect((await readRecordsPolls(context(dry).ctx)).sources).toEqual({});
  });
});

describe('records-documents for US', () => {
  it('links filings and documents, grounds each quote, and writes the texts, report and queue', async () => {
    const bucket = createMemoryBucket();
    const { deps } = fixtureDocumentsDeps();
    const { ctx, lines } = context(bucket);
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, ['US'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    const rows = await rowsOf(bucket, 'US');
    const fd = rows.filter((row) => row.publisher === 'house-fd');
    // The Member's filing links by seat and nickname; the officer and the other name do not.
    expect(fd.map((row) => [row.source_key, row.person_key, row.match_basis])).toEqual([
      ['doc:house-fd:20000001', ROBERT, 'state_district_name'],
    ]);
    expect(fd[0]).toMatchObject({
      family: 'financial_disclosure',
      kind: 'periodic_transaction_report',
      quote: null,
      filing_type_code: 'P',
      document_url: 'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/20000001.pdf',
      source_url: 'https://disclosures-clerk.house.gov/public_disc/financial-pdfs/2026FD.zip',
      checked_at: NOW,
    });
    const ethics = rows.filter((row) => row.family === 'ethics');
    const one = ethics.find((row) => row.quote_text_sha256 === sha256(TEXT_ONE));
    expect(one).toMatchObject({ person_key: ROBERT, quote: QUOTE_ONE, match_basis: 'title_name' });
    // Two people named in one document each get a row of it, with the person in the key.
    const two = ethics.filter((row) => row.quote_text_sha256 === sha256(TEXT_TWO));
    expect(two.map((row) => row.person_key).sort()).toEqual([ANN, ROBERT].sort());
    const twoId = two[0]?.source_key.split(':')[2]?.split('.')[0] ?? '';
    expect(two.map((row) => row.source_key).sort()).toEqual(
      [ANN, ROBERT].map((key) => `doc:house-ethics:${documentIdFor(twoId, key, true)}`).sort(),
    );
    // The statement whose text never names Fixturewell writes no row for her.
    expect(ethics.filter((row) => row.person_key === ANN)).toHaveLength(1);
    expect(ethics.find((row) => row.publisher === 'senate-ethics')).toMatchObject({
      person_key: LEE,
      kind: 'public_letter',
    });
    for (const row of rows) {
      expect(BPersonDocumentSchema.safeParse(row).success).toBe(true);
      if (row.quote !== null) expect(row.quote.length).toBeGreaterThanOrEqual(20);
    }
    // The texts the quotes ground in, each once.
    const texts: string[] = [];
    for await (const row of readStageRows(
      bucket,
      DOCUMENTS_STAGE,
      'US',
      DOCUMENT_TEXTS_FILE,
      DocumentTextRowSchema,
    )) {
      expect(sha256(row.text)).toBe(row.sha256);
      for (const ethicsRow of ethics.filter((e) => e.quote_text_sha256 === row.sha256)) {
        expect(row.text.includes(ethicsRow.quote ?? '\u0000')).toBe(true);
      }
      texts.push(row.sha256);
    }
    expect(texts.sort()).toEqual([...new Set(ethics.map((r) => r.quote_text_sha256))].sort());
    const report = await jsonOf(bucket, 'US', DOCUMENTS_REPORT_FILE, DocumentsReportSchema);
    const fdCounts = report?.sources.find((source) => source.id === 'house-fd')?.counts;
    expect(fdCounts).toMatchObject({
      filings: 3,
      unlinked_no_seat: 1,
      unlinked_name_disagrees: 1,
      linked_state_district_name: 1,
    });
    // The filing whose seat named a Member with another name is listed by DocID under M1.
    expect(report?.name_disagrees).toEqual({ m1: ['20000003'], m2: [] });
    const houseCounts = report?.sources.find((source) => source.id === 'house-ethics')?.counts;
    expect(houseCounts?.no_quote).toBe(1);
    expect(await jsonOf(bucket, 'US', DOCUMENTS_QUEUE_FILE, DocumentsQueueSchema)).toEqual({
      scope: 'US',
      proposals: [],
    });
    // The change-test state is written after the output: hashes and ids, no name.
    const state = await bucket.getJson(documentsStateKey('house-ethics'), DocumentsStateSchema);
    expect(state?.listings).toHaveLength(1);
    expect(JSON.stringify(state)).not.toContain('Fixtureson');
    const fdState = await bucket.getJson(documentsStateKey('house-fd'), DocumentsStateSchema);
    expect(fdState?.editions['2026']).toBe('2026-12-01');
    // Logs carry counts, never a name.
    expect(JSON.stringify(lines)).not.toContain('Fixturewell');
    const meta = await readStageMeta(bucket, DOCUMENTS_STAGE, 'US');
    expect(Object.keys(meta?.datasets ?? {}).sort()).toEqual([
      'house-ethics',
      'house-fd',
      'senate-ethics',
    ]);
  });

  it("a candidate report whose seat's filed candidate has another name is listed under M2", async () => {
    const bucket = createMemoryBucket();
    const { deps } = fixtureDocumentsDeps({
      filings: [
        ...fixtureFilings(),
        fdFiling({
          docId: '10000002',
          filingType: 'C',
          stateDistrict: 'ZZ07',
          lastName: 'Fixturefar',
          firstName: 'Jordan',
        }),
        fdFiling({
          docId: '10000001',
          filingType: 'C',
          stateDistrict: 'ZZ07',
          lastName: 'Fixturefield',
          firstName: 'Morgan',
        }),
      ],
      over: {
        fdKinds: {
          ...FD_KIND_BY_CODE,
          C: { kind: 'candidate_report', title: 'Fixture Candidate Report' },
        },
      },
    });
    const { ctx } = context(bucket);
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, ['US'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    const report = await jsonOf(bucket, 'US', DOCUMENTS_REPORT_FILE, DocumentsReportSchema);
    expect(report?.name_disagrees).toEqual({ m1: ['20000003'], m2: ['10000002'] });
    // The candidate whose name agrees links through the filing key; the other links nobody.
    const fd = (await rowsOf(bucket, 'US')).filter((row) => row.publisher === 'house-fd');
    expect(fd.map((row) => [row.source_key, row.person_key])).toEqual([
      ['doc:house-fd:10000001', 'filing:fixture-zz-07-1'],
      ['doc:house-fd:20000001', ROBERT],
    ]);
  });

  it('--if-changed with every edition unchanged runs nothing and prints changed=false', async () => {
    const bucket = createMemoryBucket();
    const first = fixtureDocumentsDeps();
    const run = await runStage(
      makeDocumentsStage(first.deps, { ifChanged: true }),
      context(bucket).ctx,
      ['US'],
      { dryRun: false },
    );
    // No state yet: the scope runs.
    expect(run.summaries[0]?.status).toBe('done');
    const meta = await readStageMeta(bucket, DOCUMENTS_STAGE, 'US');
    const again = fixtureDocumentsDeps();
    const second = await runStage(
      makeDocumentsStage(again.deps, { ifChanged: true }),
      context(bucket, LATER).ctx,
      ['US'],
      { dryRun: false },
    );
    expect(second.exitCode).toBe(0);
    expect(second.summaries[0]?.status).toBe('skipped');
    // Only the current year's index and the listings' first pages were checked; nothing was read.
    expect(again.calls.houseFdYears).toEqual([[2026]]);
    expect(again.calls.checks).toBe(2);
    expect(again.calls.fullReads).toBe(0);
    expect(await readStageMeta(bucket, DOCUMENTS_STAGE, 'US')).toEqual(meta);
    // A changed listing runs the scope again.
    const changed = fixtureDocumentsDeps({ houseListing: 'fixture listing v2' });
    const third = await runStage(
      makeDocumentsStage(changed.deps, { ifChanged: true }),
      context(bucket, LATER).ctx,
      ['US'],
      { dryRun: false },
    );
    expect(third.summaries[0]?.status).toBe('done');
    expect(changed.calls.fullReads).toBe(2);
  });

  it('a refusal writes no rows for that source and keeps its state', async () => {
    const bucket = createMemoryBucket();
    const { deps } = fixtureDocumentsDeps({
      over: {
        readSenateEthics: () =>
          Promise.resolve({
            documents: [],
            listings: [],
            seen: [],
            changed: false,
            counts: {
              listingPages: 0,
              entries: 0,
              noMember: 0,
              fetched: 0,
              reused: 0,
              scanned: 0,
              unreadable: 0,
            },
            faults: ['refused'],
          }),
      },
    });
    const run = await runStage(
      makeDocumentsStage(deps, { ifChanged: false }),
      context(bucket).ctx,
      ['US'],
      { dryRun: false },
    );
    expect(run.exitCode).toBe(0);
    expect((await rowsOf(bucket, 'US')).some((row) => row.publisher === 'senate-ethics')).toBe(
      false,
    );
    const report = await jsonOf(bucket, 'US', DOCUMENTS_REPORT_FILE, DocumentsReportSchema);
    expect(report?.sources.find((s) => s.id === 'senate-ethics')?.faults).toEqual(['refused']);
    const meta = await readStageMeta(bucket, DOCUMENTS_STAGE, 'US');
    expect(meta?.datasets['senate-ethics']).toBeUndefined();
  });
});

describe('records-documents for WA', () => {
  it('a reviewed alias links the final order and the statement; an officeholder with no alias is proposed', async () => {
    const bucket = createMemoryBucket();
    const { deps } = fixtureDocumentsDeps();
    const run = await runStage(
      makeDocumentsStage(deps, { ifChanged: false }),
      context(bucket).ctx,
      ['WA'],
      { dryRun: false },
    );
    expect(run.exitCode).toBe(0);
    const rows = await rowsOf(bucket, 'WA');
    expect(rows.map((row) => [row.publisher, row.kind, row.person_key, row.match_basis])).toEqual([
      ['wa-pdc-enforcement-attachments', 'state_final_order', CASEY, 'reviewed_alias'],
      ['wa-pdc-f1', 'statement_of_economic_interest', CASEY, 'reviewed_alias'],
    ]);
    expect(rows[0]).toMatchObject({
      scope: 'WA',
      disposition: 'Resolved through Statement of Understanding (SOU)',
    });
    const queue = await jsonOf(bucket, 'WA', DOCUMENTS_QUEUE_FILE, DocumentsQueueSchema);
    expect(queue?.proposals).toEqual([
      {
        name: 'Drew Fixturemont',
        publisher: 'wa-pdc-enforcement',
        basis: 'name_tokens',
        documents: 1,
        candidates: [
          { person_key: DREW, name: 'Drew Fixturemont', shared_tokens: ['DREW', 'FIXTUREMONT'] },
        ],
      },
    ]);
  });

  it('reads WA enforcement PDF text only for documents whose respondent links through a reviewed alias', async () => {
    const bucket = createMemoryBucket();
    const { deps } = fixtureDocumentsDeps();
    const decisions: [string[], boolean][] = [];
    const wrapped: typeof deps = {
      ...deps,
      readWaEnforcement: async (ctx, opts) => {
        const read = await deps.readWaEnforcement(ctx, opts);
        expect(opts.readText).toBeDefined();
        for (const doc of read.documents) {
          decisions.push([[...doc.namedPersons], opts.readText?.(doc) ?? false]);
        }
        return read;
      },
    };
    const run = await runStage(
      makeDocumentsStage(wrapped, { ifChanged: false }),
      context(bucket).ctx,
      ['WA'],
      { dryRun: false },
    );
    expect(run.exitCode).toBe(0);
    expect(decisions).toEqual([
      [['Casey Fixturebrook'], true],
      [['Drew Fixturemont'], false],
    ]);
  });

  it('links WA F-1 current and earlier yearly statements by seat + name and exact person_id while keeping enforcement alias-only', async () => {
    const bucket = createMemoryBucket();
    const waPeople = buildPeopleFacts({
      fullVersion: 'fixture-wa',
      people: [
        {
          source_key: 'roster:wa-duvall-council:sara-taylor',
          name: 'Sara Taylor',
          last_name: 'Taylor',
          party: null,
          website: null,
        },
        {
          source_key: 'roster:wa-benton-pud:jeffrey-hall',
          name: 'Jeffrey Hall',
          last_name: 'Hall',
          party: null,
          website: null,
        },
      ],
      jurisdictions: [
        { source_key: 'census:wa-duvall', name: 'Duvall city', state: 'WA', kind: 'city' },
        {
          source_key: 'census:wa-benton-pud',
          name: 'Benton PUD 01',
          state: 'WA',
          kind: 'special_district',
        },
      ],
      offices: [
        {
          source_key: 'wa-duvall-city-council-pos-3',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:wa-duvall',
          title: 'Duvall City Council',
        },
        {
          source_key: 'wa-benton-pud-pos-2',
          office_type_id: 'public-power-board',
          jurisdiction_key: 'census:wa-benton-pud',
          title: 'Benton PUD Commissioner',
        },
      ],
      officeholders: [
        {
          person_key: 'roster:wa-duvall-council:sara-taylor',
          office_key: 'wa-duvall-city-council-pos-3',
          seat_label: 'Position 3',
          until: null,
        },
        {
          person_key: 'roster:wa-benton-pud:jeffrey-hall',
          office_key: 'wa-benton-pud-pos-2',
          seat_label: 'Position 2',
          until: null,
          field_meta: {
            person: {
              source_url:
                'https://my.pdc.wa.gov/financial-affairs/public/-#/public/statement/136547',
            },
          },
        },
      ],
    });

    const { deps } = fixtureDocumentsDeps({
      over: {
        people: () => Promise.resolve(waPeople),
        aliases: () => [],
        readWaEnforcement: () =>
          Promise.resolve({
            documents: [
              {
                publisher: 'wa-pdc-enforcement',
                documentId: '1'.repeat(40),
                kind: 'state_final_order',
                title: 'Statement of understanding',
                publishedOn: '2026-11-20',
                documentUrl:
                  'https://wapdc-document-images-prod.s3.us-west-2.amazonaws.com/enforcement/1.pdf',
                sourceUrl:
                  'https://www.pdc.wa.gov/rules-enforcement/enforcement/enforcement-cases/1',
                textSha256: sha256('Sara Taylor resolved the enforcement matter.'),
                disposition: 'Resolved through Statement of Understanding (SOU)',
                namedPersons: ['Sara Taylor'],
              },
            ],
            listings: [],
            seen: [],
            changed: true,
            counts: {
              cases: 1,
              open: 0,
              unknownStatus: 0,
              noDocument: 0,
              fetched: 1,
              reused: 0,
              scanned: 0,
              unreadable: 0,
              textNotRead: 0,
              statements: 0,
              statementsSkipped: 0,
            },
            faults: [],
          }),
        readWaStatements: () =>
          Promise.resolve({
            statements: [
              // 2026 current filing linked by (state, seat/office, full name).
              {
                publisher: 'wa-pdc-f1',
                kind: 'statement_of_economic_interest',
                documentId: '136546',
                personId: '51121',
                filerName: 'Sara Taylor',
                seats: [
                  {
                    state: 'WA',
                    officeTypeId: 'city-council',
                    officeTitle: 'City Council Member',
                    jurisdictionName: 'Duvall',
                    seatLabel: 'Position 3',
                  },
                ],
                year: 2026,
                filedOn: '2026-12-22',
                documentUrl:
                  'https://my.pdc.wa.gov/financial-affairs/public/-#/public/statement/136546',
                sourceUrl: 'https://data.wa.gov/d/ehbc-shxw',
              },
              // Earlier 2019 filing (no offices array, www.pdc.wa.gov host, legacy surname-first)
              // linked via exact person_id=51121 proven by the 2026 filing!
              {
                publisher: 'wa-pdc-f1',
                kind: 'statement_of_economic_interest',
                documentId: '10001',
                personId: '51121',
                filerName: 'TAYLOR SARA',
                year: 2019,
                filedOn: '2020-03-15',
                documentUrl: 'https://www.pdc.wa.gov/browse/request-agency-records',
                sourceUrl: 'https://data.wa.gov/d/ehbc-shxw',
              },
              // 2026 filing linked via exact statement URL proof on the officeholder.
              {
                publisher: 'wa-pdc-f1',
                kind: 'statement_of_economic_interest',
                documentId: '136547',
                personId: '5987',
                filerName: 'Jeffrey Hall',
                year: 2025,
                filedOn: '2026-12-23',
                documentUrl:
                  'https://my.pdc.wa.gov/financial-affairs/public/-#/public/statement/136547',
                sourceUrl: 'https://data.wa.gov/d/ehbc-shxw',
              },
              // Earlier 2018 filing for person_id=5987.
              {
                publisher: 'wa-pdc-f1',
                kind: 'statement_of_economic_interest',
                documentId: '9001',
                personId: '5987',
                filerName: 'Jeffrey Hall',
                year: 2018,
                filedOn: '2019-04-01',
                documentUrl: 'https://www.pdc.wa.gov/browse/request-agency-records',
                sourceUrl: 'https://data.wa.gov/d/ehbc-shxw',
              },
            ],
            listings: [],
            changed: true,
            counts: {},
            faults: [],
          }),
      },
    });

    const run = await runStage(
      makeDocumentsStage(deps, { ifChanged: false }),
      context(bucket).ctx,
      ['WA'],
      { dryRun: false },
    );
    expect(run.exitCode).toBe(0);
    const rows = await rowsOf(bucket, 'WA');
    // Enforcement order MUST NOT link without a reviewed alias!
    expect(rows.filter((r) => r.family === 'ethics')).toEqual([]);
    // All 4 F-1 statements (2 current + 2 earlier years) link cleanly to their exact holders!
    expect(rows.map((r) => [r.source_key, r.person_key, r.report_year, r.match_basis])).toEqual([
      ['doc:wa-pdc-f1:10001', 'roster:wa-duvall-council:sara-taylor', 2019, 'state_district_name'],
      ['doc:wa-pdc-f1:136546', 'roster:wa-duvall-council:sara-taylor', 2026, 'state_district_name'],
      ['doc:wa-pdc-f1:136547', 'roster:wa-benton-pud:jeffrey-hall', 2025, 'state_district_name'],
      ['doc:wa-pdc-f1:9001', 'roster:wa-benton-pud:jeffrey-hall', 2018, 'state_district_name'],
    ]);
  });
});
