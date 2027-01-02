import { Readable } from 'node:stream';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import { runStage } from '../lib/runner.ts';
import {
  BOARDBOOK_KEY,
  KEYSTONE_AGENDA_KEY,
  boardBookDownloadPdfUrl,
  keystoneDownloadPdfUrl,
} from '../sources/boardbook.ts';
import { PA_LIQUID_FUELS_AUDITS } from '../sources/audit-rosters/pa-liquid-fuels-audits.ts';
import {
  OK_SCHOOL_AUDITS,
  okSchoolAuditsIndexUrl,
} from '../sources/audit-rosters/ok-school-audits.ts';
import {
  OK_SAI_BUDGET_INDEX_URL,
  OK_SAI_TOWN_BUDGETS,
} from '../sources/state-local-rosters/ok-town-budgets.ts';
import { CIVICCLERK_ROSTERS_KEY } from '../sources/state-local-rosters/civicclerk-rosters.ts';
import { FL_AUDITOR_MUNICIPAL } from '../sources/audit-rosters/fl-auditor-municipal.ts';
import { NE_BUDGET_MINUTES_KEY } from '../sources/audit-rosters/ne-budget-minutes.ts';
import { directoryRow as makeDirectoryRow } from '../sources/state-local-rosters/types.ts';
import type { DirectoryRead } from '../sources/state-local-rosters/types.ts';
import {
  jurisdiction as rowJurisdiction,
  office as rowOffice,
  officeRef,
} from '../bundle/testing/rows.ts';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { OFFICE_REFS_FILE } from './shared/office-ref.ts';
import { StoredDirectoriesSchema, readRosterState } from './local/state.ts';
import { discovery } from './local/zz-local.fixtures.ts';
import {
  LOCAL_REQUEST_BUDGET,
  LOCAL_ROSTERS,
  ROSTER_REFRESH_DAYS,
  directoryHolderOf,
  makeS09Local,
  placeDirectoryRows,
  type LocalRosterDeps,
} from './s09-local.ts';

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const text of lines) {
    page.drawText(text, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return doc.save();
}

function emptyRosters(): LocalRosterDeps {
  return {
    judges: () => Promise.resolve({ entries: [], counts: {}, edition: null }),
    directories: () => Promise.resolve([]),
    specialDistricts: () => Promise.resolve(null),
    bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
    charters: () =>
      Promise.resolve({
        records: [],
        counts: { due: 0, read: 0, hydrated: 0, no_charter: 0, skipped_failed: 0, calls: 0 },
        stopped: null,
      }),
    elections: () => Promise.resolve([]),
    refreshDays: ROSTER_REFRESH_DAYS,
  };
}

describe('s09-local rotating nightly slices, incremental merge, and per-reader checkpointing', () => {
  it('merges TX BoardBook partial rotated slices across consecutive nights without dropping unvisited boards', async () => {
    const bucket = createMemoryBucket();
    const cedar = {
      key: 'census:480001',
      name: 'Cedar Creek Independent School District',
      slug: 'tx-cedar-creek-isd-board',
    };
    const oak = {
      key: 'census:480002',
      name: 'Oak Ridge Independent School District',
      slug: 'tx-oak-ridge-isd-board',
    };
    const pine = {
      key: 'census:480003',
      name: 'Pine Valley Independent School District',
      slug: 'tx-pine-valley-isd-board',
    };
    const units = [cedar, oak, pine];

    await writeStageOutput(bucket, 's01-base', 'TX', {
      jurisdictions: units.map((u) =>
        rowJurisdiction(u.key, { state: 'TX', kind: 'school_district', name: u.name }),
      ),
    });
    await writeStageOutput(bucket, 's04-expand', 'TX', {
      offices: units.map((u) =>
        rowOffice(u.slug, {
          jurisdiction_key: u.key,
          district_key: `school:${u.key.slice(7)}`,
          office_type_id: 'school-board',
          title: `${u.name} Board of Education Member`,
          placeholder: false,
          seats: 5,
          body_size: 5,
        }),
      ),
      [OFFICE_REFS_FILE]: units.map((u) =>
        officeRef(u.slug, {
          jurisdiction_kind: 'school_district',
          jurisdiction_key: u.key,
          district_key: `school:${u.key.slice(7)}`,
          office_type_id: 'school-board',
          seats: 5,
          body_size: 5,
        }),
      ),
    });

    const boardRow = (
      unitName: string,
      orgId: string,
      docId: string,
      holder: string,
      readOn: string,
    ) => {
      const [first, last] = holder.split(' ');
      return makeDirectoryRow({
        directory: BOARDBOOK_KEY,
        unit: { state: 'TX', kind: 'school_district', name: unitName, county: null },
        officeTitle: 'Board of Education Member',
        bodyName: 'Board of Education',
        holder: {
          full: holder,
          first: first ?? null,
          middle: null,
          last: last ?? null,
          suffix: null,
          nickname: null,
        },
        selection: 'elected',
        sourceUrl: boardBookDownloadPdfUrl(docId, orgId),
        quote: `Present: ${holder}`,
        readOn,
      });
    };

    const makeBoardRead = (rows: ReturnType<typeof boardRow>[]): DirectoryRead => ({
      kind: 'ok',
      directory: BOARDBOOK_KEY,
      rows,
      counts: {
        rows: rows.length,
        holders: rows.length,
        documents: rows.length,
        droppedContact: 0,
        unread: 0,
      },
      refused: [],
      failed: [],
      unreadLines: [],
    });

    // Night 1 (2026-12-30): partial slice covers boards 2001 and 2002.
    const ctxNight1 = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      {
        now: '2026-12-30T03:17:00.000Z',
      },
    );
    const stageNight1 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...emptyRosters(),
        directories: () =>
          Promise.resolve([
            makeBoardRead([
              boardRow(cedar.name, '2001', '1001', 'Avery Vance', '2026-12-30'),
              boardRow(cedar.name, '2001', '1001', 'Jordan Mercer', '2026-12-30'),
              boardRow(oak.name, '2002', '1002', 'Elena Brooks', '2026-12-30'),
              boardRow(oak.name, '2002', '1002', 'Devon Caldwell', '2026-12-30'),
            ]),
          ]),
      },
    });
    expect((await runStage(stageNight1, ctxNight1, ['TX'], { dryRun: false })).exitCode).toBe(0);

    // Night 2 (2026-12-31): daily rotating due triggers automatically (even within the 7-day cadence).
    // Night 2 returns ONLY boards 2001 (updated) and 2003 (new); board 2002 is NOT in tonight's slice.
    let night2Called = false;
    const ctxNight2 = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      {
        now: '2026-12-31T03:17:00.000Z',
      },
    );
    const stageNight2 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...emptyRosters(),
        directories: (_ctx, _state, skip) => {
          expect(skip?.has(BOARDBOOK_KEY)).toBe(false);
          night2Called = true;
          return Promise.resolve([
            makeBoardRead([
              boardRow(cedar.name, '2001', '1009', 'Avery Vance', '2026-12-31'),
              boardRow(cedar.name, '2001', '1009', 'Morgan Ellis', '2026-12-31'),
              boardRow(pine.name, '2003', '1003', 'Nadia Okafor', '2026-12-31'),
              boardRow(pine.name, '2003', '1003', 'Casey Lin', '2026-12-31'),
            ]),
          ]);
        },
      },
    });
    expect((await runStage(stageNight2, ctxNight2, ['TX'], { dryRun: false })).exitCode).toBe(0);
    expect(night2Called).toBe(true);

    const saved = await readRosterState(ctxNight2, 'TX', 'directories', StoredDirectoriesSchema);
    const boardRows = saved?.payload.rows.filter((r) => r.directory === BOARDBOOK_KEY) ?? [];
    expect(boardRows.map((r) => `${r.unit_name}:${r.name ?? ''}`).sort()).toEqual([
      // Board 2001 updated cleanly (Jordan Mercer -> Morgan Ellis).
      'Cedar Creek Independent School District:Avery Vance',
      'Cedar Creek Independent School District:Morgan Ellis',
      // Board 2002 unvisited on Night 2: preserved untouched!
      'Oak Ridge Independent School District:Devon Caldwell',
      'Oak Ridge Independent School District:Elena Brooks',
      // Board 2003 newly added on Night 2.
      'Pine Valley Independent School District:Casey Lin',
      'Pine Valley Independent School District:Nadia Okafor',
    ]);
  });

  it('checkpoints Phase 1 OK readers before OK SAI starts and skips already-read SAI PDFs on Night 2', async () => {
    const bucket = createMemoryBucket();
    const townUnit = rowJurisdiction('census:400001', {
      state: 'OK',
      kind: 'city',
      name: 'Oakwood town',
    });
    const schoolUnit = rowJurisdiction('census:400002', {
      state: 'OK',
      kind: 'school_district',
      name: 'Sample Public Schools I-12',
    });

    await writeStageOutput(bucket, 's01-base', 'OK', {
      jurisdictions: [townUnit, schoolUnit],
    });
    await writeStageOutput(bucket, 's04-expand', 'OK', {
      offices: [
        rowOffice('ok-oakwood-board-of-trustees', {
          jurisdiction_key: townUnit.source_key,
          district_key: 'place:400001',
          office_type_id: 'city-council',
          title: 'Oakwood town Board of Trustees',
          placeholder: false,
          seats: 5,
          body_size: 5,
        }),
        rowOffice('ok-sample-i12-school-board', {
          jurisdiction_key: schoolUnit.source_key,
          district_key: 'school:400002',
          office_type_id: 'school-board',
          title: 'Sample Public Schools I-12 Board of Education Member',
          placeholder: false,
          seats: 5,
          body_size: 5,
        }),
      ],
      [OFFICE_REFS_FILE]: [
        officeRef('ok-oakwood-board-of-trustees', {
          jurisdiction_kind: 'city',
          jurisdiction_key: townUnit.source_key,
          district_key: 'place:400001',
          office_type_id: 'city-council',
          seats: 5,
          body_size: 5,
        }),
        officeRef('ok-sample-i12-school-board', {
          jurisdiction_kind: 'school_district',
          jurisdiction_key: schoolUnit.source_key,
          district_key: 'school:400002',
          office_type_id: 'school-board',
          seats: 5,
          body_size: 5,
        }),
      ],
    });

    const townPdfBytes = await buildSyntheticPdf([
      'Town of Oakwood, Oklahoma FY 2027 Budget',
      'CERTIFICATE - GOVERNING BOARD',
      '/s/ Alice Prairie',
      'Chairman of Board',
      '/s/ Brian Redbud',
      'Member',
      'Attest:',
      '/s/ Pat Clerkstaff',
    ]);
    const schoolPdfBytes = await buildSyntheticPdf([
      'SCHOOL DISTRICT OFFICIALS — JUNE 30, 2025',
      'Sample Public Schools I-12 Board of Education',
      'President .............. Avery Vance',
      'Vice-President ......... Jordan Mercer',
      'Clerk .................. Elena Brooks',
    ]);

    const townPdfUrl =
      'https://www.sai.ok.gov/Search%20Reports/database/Dewey-%20Oakwood%2C%20Town%20of%20FY27.pdf';
    const schoolPdfUrl = 'https://www.sai.ok.gov/olps/uploads/sample_i12_2025_audit.pdf';

    const makeOkFetcher = (
      log: string[],
      onSaiRequest?: (url: string) => Promise<void>,
    ): Fetcher => {
      const streamRoutes = new Map<string, Buffer | Uint8Array | string>([
        [
          `${OK_SAI_BUDGET_INDEX_URL}&pg=1`,
          `<html><body><a href="${townPdfUrl}">Oakwood</a></body></html>`,
        ],
        [`${OK_SAI_BUDGET_INDEX_URL}&pg=2`, '<html><body></body></html>'],
        [townPdfUrl, townPdfBytes],
        [okSchoolAuditsIndexUrl(2026), '<table></table>'],
        [
          okSchoolAuditsIndexUrl(2025),
          `<table><tr><td>Sample Public Schools I-12</td><td>Comanche County</td><td>2026-01-15</td><td><a href="${schoolPdfUrl}">PDF</a></td></tr></table>`,
        ],
        [schoolPdfUrl, schoolPdfBytes],
      ]);
      const base = scriptFetcher(bucket, () => undefined);
      return {
        ...base,
        async stream(req: FetchRequest, consume) {
          log.push(req.url);
          if (onSaiRequest && req.url.includes('www.sai.ok.gov')) {
            await onSaiRequest(req.url);
          }
          const payload = streamRoutes.get(req.url);
          if (payload === undefined) {
            return {
              kind: 'streamed' as const,
              finalUrl: req.url,
              status: 404,
              bytes: 0,
              aborted: false,
            };
          }
          const buf =
            typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
          await consume(Readable.from([buf]), {
            status: 200,
            contentType:
              buf.subarray(0, 4).toString('ascii') === '%PDF' ? 'application/pdf' : 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: buf.byteLength,
          });
          return {
            kind: 'streamed' as const,
            finalUrl: req.url,
            status: 200,
            bytes: buf.byteLength,
            aborted: false,
          };
        },
      };
    };

    // Night 1 (2026-12-30): verify Phase 1 checkpoint happens BEFORE ok-sai-town-budgets,
    // and ok-sai-town-budgets checkpoint happens BEFORE ok-school-audits!
    const night1Log: string[] = [];
    const checkpoints: {
      beforeTowns: Record<string, string> | null;
      beforeAudits: {
        readonly outcomes: Record<string, string>;
        readonly townRows: number;
      } | null;
    } = {
      beforeTowns: null,
      beforeAudits: null,
    };

    const ctxNight1 = s09Context(
      bucket,
      makeOkFetcher(night1Log, async (url) => {
        if (url === `${OK_SAI_BUDGET_INDEX_URL}&pg=1` && checkpoints.beforeTowns === null) {
          const saved = await readRosterState(
            s09Context(
              bucket,
              scriptFetcher(bucket, () => undefined),
            ),
            'OK',
            'directories',
            StoredDirectoriesSchema,
          );
          checkpoints.beforeTowns = saved ? { ...saved.payload.outcomes } : null;
        }
        if (url === okSchoolAuditsIndexUrl(2026) && checkpoints.beforeAudits === null) {
          const saved = await readRosterState(
            s09Context(
              bucket,
              scriptFetcher(bucket, () => undefined),
            ),
            'OK',
            'directories',
            StoredDirectoriesSchema,
          );
          checkpoints.beforeAudits =
            saved === null
              ? null
              : {
                  outcomes: { ...saved.payload.outcomes },
                  townRows: saved.payload.rows.filter(
                    (r) => r.directory === OK_SAI_TOWN_BUDGETS.key,
                  ).length,
                };
        }
      }),
      { now: '2026-12-30T03:17:00.000Z' },
    );

    const stageNight1 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...emptyRosters(),
        directories: LOCAL_ROSTERS.directories,
      },
    });
    expect((await runStage(stageNight1, ctxNight1, ['OK'], { dryRun: false })).exitCode).toBe(0);

    // Phase 1 checkpoint existed before ok-sai-town-budgets started (and did NOT yet have SAI keys).
    expect(checkpoints.beforeTowns).not.toBeNull();
    expect(checkpoints.beforeTowns?.[OK_SAI_TOWN_BUDGETS.key]).toBeUndefined();
    expect(checkpoints.beforeTowns?.[OK_SCHOOL_AUDITS.key]).toBeUndefined();

    // ok-sai-town-budgets was checkpointed to S3 BEFORE ok-school-audits started!
    expect(checkpoints.beforeAudits?.outcomes[OK_SAI_TOWN_BUDGETS.key]).toBe('ok');
    expect(checkpoints.beforeAudits?.townRows).toBe(2);

    const afterNight1 = await readRosterState(
      ctxNight1,
      'OK',
      'directories',
      StoredDirectoriesSchema,
    );
    expect(afterNight1?.payload.checked_report_urls?.[OK_SAI_TOWN_BUDGETS.key]).toEqual([
      townPdfUrl,
    ]);
    expect(afterNight1?.payload.checked_report_urls?.[OK_SCHOOL_AUDITS.key]).toEqual([
      schoolPdfUrl,
    ]);
    expect(
      afterNight1?.payload.rows
        .filter((r) => r.directory === OK_SAI_TOWN_BUDGETS.key)
        .map((r) => r.name)
        .sort(),
    ).toEqual(['Alice Prairie', 'Brian Redbud']);
    expect(
      afterNight1?.payload.rows
        .filter((r) => r.directory === OK_SCHOOL_AUDITS.key)
        .map((r) => r.name)
        .sort(),
    ).toEqual(['Avery Vance', 'Elena Brooks', 'Jordan Mercer']);

    // Night 2 (2026-12-31): both PDFs are ALREADY read -> ZERO PDF downloads on www.sai.ok.gov,
    // while ALL previously stored town and school audit rows remain intact!
    const night2Log: string[] = [];
    const ctxNight2 = s09Context(bucket, makeOkFetcher(night2Log), {
      now: '2026-12-31T03:17:00.000Z',
    });
    const stageNight2 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...emptyRosters(),
        directories: LOCAL_ROSTERS.directories,
      },
    });
    expect((await runStage(stageNight2, ctxNight2, ['OK'], { dryRun: false })).exitCode).toBe(0);

    // Index pages on www.sai.ok.gov were checked, but NEITHER already-read SAI PDF was downloaded again!
    expect(night2Log.some((u) => u.includes('www.sai.ok.gov'))).toBe(true);
    expect(night2Log.filter((u) => u.includes('www.sai.ok.gov') && u.endsWith('.pdf'))).toEqual([]);

    const afterNight2 = await readRosterState(
      ctxNight2,
      'OK',
      'directories',
      StoredDirectoriesSchema,
    );
    expect(afterNight2?.payload.outcomes[OK_SAI_TOWN_BUDGETS.key]).toBe('ok');
    expect(afterNight2?.payload.outcomes[OK_SCHOOL_AUDITS.key]).toBe('ok');
    expect(
      afterNight2?.payload.rows
        .filter((r) => r.directory === OK_SAI_TOWN_BUDGETS.key)
        .map((r) => r.name)
        .sort(),
    ).toEqual(['Alice Prairie', 'Brian Redbud']);
    expect(
      afterNight2?.payload.rows
        .filter((r) => r.directory === OK_SCHOOL_AUDITS.key)
        .map((r) => r.name)
        .sort(),
    ).toEqual(['Avery Vance', 'Elena Brooks', 'Jordan Mercer']);
  });

  it('merges PA Keystone Agenda and PA Liquid Fuels rotated slices across nights without dropping unvisited bodies', async () => {
    const bucket = createMemoryBucket();
    const sd1 = rowJurisdiction('census:420001', {
      state: 'PA',
      kind: 'school_district',
      name: 'Allegheny Valley School District',
    });
    const sd2 = rowJurisdiction('census:420002', {
      state: 'PA',
      kind: 'school_district',
      name: 'Pine Richland School District',
    });
    const boro = rowJurisdiction('census:420003', {
      state: 'PA',
      kind: 'city',
      name: 'Howard Borough',
    });
    const twp = rowJurisdiction('census:420004', {
      state: 'PA',
      kind: 'township',
      name: 'Howard Township',
    });

    await writeStageOutput(bucket, 's01-base', 'PA', {
      jurisdictions: [sd1, sd2, boro, twp],
    });
    await writeStageOutput(bucket, 's04-expand', 'PA', {
      offices: [
        rowOffice('pa-allegheny-valley-sd-board', {
          jurisdiction_key: sd1.source_key,
          district_key: 'school:420001',
          office_type_id: 'school-board',
          title: 'Allegheny Valley School District Board of Education Member',
          placeholder: false,
          seats: 9,
          body_size: 9,
        }),
        rowOffice('pa-pine-richland-sd-board', {
          jurisdiction_key: sd2.source_key,
          district_key: 'school:420002',
          office_type_id: 'school-board',
          title: 'Pine Richland School District Board of Education Member',
          placeholder: false,
          seats: 9,
          body_size: 9,
        }),
      ],
      [OFFICE_REFS_FILE]: [
        officeRef('pa-allegheny-valley-sd-board', {
          jurisdiction_kind: 'school_district',
          jurisdiction_key: sd1.source_key,
          district_key: 'school:420001',
          office_type_id: 'school-board',
          seats: 9,
          body_size: 9,
        }),
        officeRef('pa-pine-richland-sd-board', {
          jurisdiction_kind: 'school_district',
          jurisdiction_key: sd2.source_key,
          district_key: 'school:420002',
          office_type_id: 'school-board',
          seats: 9,
          body_size: 9,
        }),
      ],
    });

    const ksRow = (
      unitName: string,
      orgId: string,
      docId: string,
      holder: string,
      readOn: string,
    ) => {
      const [first, last] = holder.split(' ');
      return makeDirectoryRow({
        directory: KEYSTONE_AGENDA_KEY,
        unit: { state: 'PA', kind: 'school_district', name: unitName, county: null },
        officeTitle: 'Board of Education Member',
        bodyName: 'Board of Education',
        holder: {
          full: holder,
          first: first ?? null,
          middle: null,
          last: last ?? null,
          suffix: null,
          nickname: null,
        },
        selection: 'elected',
        sourceUrl: keystoneDownloadPdfUrl(docId, orgId),
        quote: `Present: ${holder}`,
        readOn,
      });
    };

    const lfRow = (
      unitName: string,
      kind: 'borough' | 'township',
      holder: string,
      url: string,
      readOn: string,
    ) => {
      const [first, last] = holder.split(' ');
      return makeDirectoryRow({
        directory: PA_LIQUID_FUELS_AUDITS.key,
        unit: { state: 'PA', kind, name: unitName, county: 'Centre County' },
        officeTitle: kind === 'borough' ? 'Borough Council' : 'Board of Supervisors',
        bodyName: kind === 'borough' ? 'Borough Council' : 'Board of Supervisors',
        holder: {
          full: holder,
          first: first ?? null,
          middle: null,
          last: last ?? null,
          suffix: null,
          nickname: null,
        },
        selection: 'elected',
        sourceUrl: url,
        quote: `${unitName} | ${holder}`,
        readOn,
        asOf: '2026-03-14',
      });
    };

    // Night 1: Keystone returns sd1, Liquid Fuels returns Howard Borough.
    const ctxNight1 = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      {
        now: '2026-12-30T03:17:00.000Z',
      },
    );
    const stageNight1 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...emptyRosters(),
        directories: () =>
          Promise.resolve([
            {
              kind: 'ok',
              directory: KEYSTONE_AGENDA_KEY,
              rows: [ksRow(sd1.name, '4135', '101', 'Alex Mercer', '2026-12-30')],
              counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: PA_LIQUID_FUELS_AUDITS.key,
              rows: [
                lfRow(
                  'Howard Borough',
                  'borough',
                  'Henry Alvarez',
                  'https://www.paauditor.gov/Media/Default/Reports/howard-borough-2025.pdf',
                  '2026-12-30',
                ),
              ],
              counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
          ]),
      },
    });
    expect((await runStage(stageNight1, ctxNight1, ['PA'], { dryRun: false })).exitCode).toBe(0);

    // Night 2: both Keystone and Liquid Fuels rotate daily; Night 2 returns sd2 and Howard Township.
    // Night 1's sd1 and Howard Borough MUST be preserved!
    const ctxNight2 = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      {
        now: '2026-12-31T03:17:00.000Z',
      },
    );
    const stageNight2 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...emptyRosters(),
        directories: (_ctx, _state, skip) => {
          expect(skip?.has(KEYSTONE_AGENDA_KEY)).toBe(false);
          expect(skip?.has(PA_LIQUID_FUELS_AUDITS.key)).toBe(false);
          return Promise.resolve([
            {
              kind: 'ok',
              directory: KEYSTONE_AGENDA_KEY,
              rows: [ksRow(sd2.name, '4136', '102', 'Jordan Vance', '2026-12-31')],
              counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: PA_LIQUID_FUELS_AUDITS.key,
              rows: [
                lfRow(
                  'Howard Township',
                  'township',
                  'Alice Mercer',
                  'https://www.paauditor.gov/Media/Default/Reports/howard-township-2024.pdf',
                  '2026-12-31',
                ),
              ],
              counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
          ]);
        },
      },
    });
    expect((await runStage(stageNight2, ctxNight2, ['PA'], { dryRun: false })).exitCode).toBe(0);

    const saved = await readRosterState(ctxNight2, 'PA', 'directories', StoredDirectoriesSchema);
    expect(
      saved?.payload.rows
        .filter((r) => r.directory === KEYSTONE_AGENDA_KEY)
        .map((r) => `${r.unit_name}:${r.name ?? ''}`)
        .sort(),
    ).toEqual([
      'Allegheny Valley School District:Alex Mercer',
      'Pine Richland School District:Jordan Vance',
    ]);
    expect(
      saved?.payload.rows
        .filter((r) => r.directory === PA_LIQUID_FUELS_AUDITS.key)
        .map((r) => `${r.unit_name}:${r.name ?? ''}`)
        .sort(),
    ).toEqual(['Howard Borough:Henry Alvarez', 'Howard Township:Alice Mercer']);
  });

  it('merges CivicClerk and FL Auditor Municipal rotated slices across nights and never solo-seats NE village budget minutes', async () => {
    const bucket = createMemoryBucket();
    const bonifay = rowJurisdiction('census:120001', {
      state: 'FL',
      kind: 'city',
      name: 'Bonifay city',
    });
    const havana = rowJurisdiction('census:120002', {
      state: 'FL',
      kind: 'city',
      name: 'Havana town',
    });
    await writeStageOutput(bucket, 's01-base', 'FL', { jurisdictions: [bonifay, havana] });
    await writeStageOutput(bucket, 's04-expand', 'FL', {
      offices: [
        rowOffice('fl-bonifay-city-council', {
          jurisdiction_key: bonifay.source_key,
          district_key: 'place:120001',
          office_type_id: 'city-council',
          title: 'Bonifay city City Council Member',
          placeholder: false,
          seats: 5,
          body_size: 5,
        }),
        rowOffice('fl-havana-town-council', {
          jurisdiction_key: havana.source_key,
          district_key: 'place:120002',
          office_type_id: 'city-council',
          title: 'Havana town Town Council Member',
          placeholder: false,
          seats: 5,
          body_size: 5,
        }),
      ],
      [OFFICE_REFS_FILE]: [
        officeRef('fl-bonifay-city-council', {
          jurisdiction_kind: 'city',
          jurisdiction_key: bonifay.source_key,
          district_key: 'place:120001',
          office_type_id: 'city-council',
          seats: 5,
          body_size: 5,
        }),
        officeRef('fl-havana-town-council', {
          jurisdiction_kind: 'city',
          jurisdiction_key: havana.source_key,
          district_key: 'place:120002',
          office_type_id: 'city-council',
          seats: 5,
          body_size: 5,
        }),
      ],
    });

    const mkFlRow = (
      directory: string,
      unitName: string,
      holder: string,
      sourceUrl: string,
      readOn: string,
    ) => {
      const [first, last] = holder.split(' ');
      return makeDirectoryRow({
        directory,
        unit: { state: 'FL', kind: 'city', name: unitName, county: null },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        holder: {
          full: holder,
          first: first ?? null,
          middle: null,
          last: last ?? null,
          suffix: null,
          nickname: null,
        },
        selection: 'elected',
        sourceUrl,
        quote: `${unitName} | ${holder}`,
        readOn,
        asOf: '2026-09-30',
      });
    };

    const night1 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...emptyRosters(),
        directories: () =>
          Promise.resolve([
            {
              kind: 'ok',
              directory: CIVICCLERK_ROSTERS_KEY,
              rows: [
                mkFlRow(
                  CIVICCLERK_ROSTERS_KEY,
                  'Bonifay',
                  'Avery Vance',
                  'https://bonifayfl.api.civicclerk.com/v1/Meetings/101',
                  '2026-12-30',
                ),
              ],
              counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: FL_AUDITOR_MUNICIPAL.key,
              rows: [
                mkFlRow(
                  FL_AUDITOR_MUNICIPAL.key,
                  'Bonifay',
                  'Elena Brooks',
                  'https://flauditor.gov/pages/pdf_files/2026-bonifay.pdf',
                  '2026-12-30',
                ),
              ],
              counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
          ]),
      },
    });
    expect(
      (
        await runStage(
          night1,
          s09Context(
            bucket,
            scriptFetcher(bucket, () => undefined),
            { now: '2026-12-30T03:17:00.000Z' },
          ),
          ['FL'],
          { dryRun: false },
        )
      ).exitCode,
    ).toBe(0);

    const ctxNight2 = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2026-12-31T03:17:00.000Z' },
    );
    const night2 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...emptyRosters(),
        directories: (_ctx, _state, skip) => {
          expect(skip?.has(FL_AUDITOR_MUNICIPAL.key)).toBe(false);
          return Promise.resolve([
            {
              kind: 'ok',
              directory: CIVICCLERK_ROSTERS_KEY,
              rows: [
                mkFlRow(
                  CIVICCLERK_ROSTERS_KEY,
                  'Havana',
                  'Jordan Mercer',
                  'https://havanafl.api.civicclerk.com/v1/Meetings/202',
                  '2026-12-31',
                ),
              ],
              counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: FL_AUDITOR_MUNICIPAL.key,
              rows: [
                mkFlRow(
                  FL_AUDITOR_MUNICIPAL.key,
                  'Havana',
                  'Nadia Okafor',
                  'https://flauditor.gov/pages/pdf_files/2026-havana.pdf',
                  '2026-12-31',
                ),
              ],
              counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
          ]);
        },
      },
    });
    expect((await runStage(night2, ctxNight2, ['FL'], { dryRun: false })).exitCode).toBe(0);

    const saved = await readRosterState(ctxNight2, 'FL', 'directories', StoredDirectoriesSchema);
    expect(
      saved?.payload.rows
        .filter((r) => r.directory === FL_AUDITOR_MUNICIPAL.key)
        .map((r) => `${r.unit_name}:${r.name ?? ''}`)
        .sort(),
    ).toEqual(['Bonifay:Elena Brooks', 'Havana:Nadia Okafor']);
    // Bonifay CivicClerk row from Night 1 is also preserved if Night 2 visited Havana.
    expect(
      saved?.payload.rows
        .filter((r) => r.directory === CIVICCLERK_ROSTERS_KEY)
        .map((r) => `${r.unit_name}:${r.name ?? ''}`)
        .sort(),
    ).toEqual(expect.arrayContaining(['Bonifay:Avery Vance']));

    // Verify existing corroboration guard: a NE village budget-minutes row marked
    // requiresSecondProof: true is strictly never solo-seated by placeDirectoryRows.
    const neVillageUnit = rowJurisdiction('census:310001', {
      state: 'NE',
      kind: 'city',
      name: 'Cedar Bend village',
    });
    const neVillageRow = directoryHolderOf(
      makeDirectoryRow({
        directory: NE_BUDGET_MINUTES_KEY,
        unit: { state: 'NE', kind: 'village', name: 'Village of Cedar Bend', county: 'Saunders' },
        officeTitle: 'Village Trustee',
        bodyName: 'Board of Trustees',
        holder: {
          full: 'Avery Vance',
          first: 'Avery',
          middle: null,
          last: 'Vance',
          suffix: null,
          nickname: null,
        },
        selection: 'elected',
        requiresSecondProof: true,
        sourceUrl: 'https://auditors.nebraska.gov/Budgets_Filed/2027/Cedar_Bend_B2627.pdf',
        quote: 'Present: Avery Vance',
        readOn: '2026-12-30',
        asOf: '2026-09-14',
      }),
    );
    expect(neVillageRow).not.toBeNull();
    expect(neVillageRow?.requires_second_proof).toBe(true);
    const placed = placeDirectoryRows({
      rows: neVillageRow ? [neVillageRow] : [],
      units: [neVillageUnit],
      offices: [
        {
          slug: 'ne-cedar-bend-board-of-trustees',
          jurisdictionKey: neVillageUnit.source_key,
          officeTypeId: 'city-council',
          seats: 5,
          label: null,
          title: 'Board of Trustees',
        },
      ],
      checkedAt: '2026-12-30T03:17:00.000Z',
      today: '2026-12-30',
    });
    expect(placed.holdings).toHaveLength(0);
  });
});
