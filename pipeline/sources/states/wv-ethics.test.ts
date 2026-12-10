import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { BPersonDocumentSchema } from '@citizenrun/shared/kinds';
import type { BPersonDocument } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../../lib/bucket.ts';
import { readStageRows, runStage } from '../../lib/runner.ts';
import { fixtureDocumentsDeps } from '../../records/__fixtures__/documents/zz-documents.ts';
import {
  DOCUMENTS_STAGE,
  PERSON_DOCUMENTS_FILE,
  makeDocumentsStage,
} from '../../records/documents.ts';
import { buildPeopleFacts } from '../../records/own-words-people.ts';
import type { FakeAnswer } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { storedText } from '../house-ethics.ts';
import { WV_READERS } from './wv-ethics.ts';
import type { StateReadOptions } from './ny-ethics.ts';
import {
  WV_AGREEMENTS_URL,
  WV_DECISIONS_URL,
  WV_STATEMENTS_URL,
  readWvDecisions,
  readWvStatements,
  wvCaseKey,
  wvName,
} from './wv-ethics.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'wv-ethics');
const NOW = new Date('2026-12-09T12:00:00.000Z');
const media = (id: number) => `https://ethics.wv.gov/media/${String(id)}/download?inline`;

async function fixture(n: number): Promise<string> {
  return readFile(join(DIR, `zz-fixture-wv-ethics-${String(n)}.html`), 'utf8');
}

async function textPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  lines.forEach((line, i) => {
    page.drawText(line, { x: 50, y: 740 - i * 18, size: 11, font });
  });
  return doc.save();
}

async function scannedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc
    .addPage([612, 792])
    .drawRectangle({ x: 40, y: 40, width: 500, height: 700, color: rgb(0.7, 0.7, 0.7) });
  return doc.save();
}

const agreement = (name: string) =>
  textPdf([
    'BEFORE THE FIXTURE ETHICS COMMISSION',
    'CONCILIATION AGREEMENT',
    `${name} admits that the conduct described here violated a fixture rule.`,
  ]);

async function answers(): Promise<Record<string, FakeAnswer>> {
  const html = async (n: number): Promise<FakeAnswer> => ({
    body: await fixture(n),
    contentType: 'text/html; charset=utf-8',
  });
  const pdf = (body: Uint8Array): FakeAnswer => ({ body, contentType: 'application/pdf' });
  return {
    [WV_DECISIONS_URL]: await html(1),
    [WV_AGREEMENTS_URL]: await html(2),
    [WV_STATEMENTS_URL]: await html(3),
    [media(102)]: pdf(await agreement('Fixture Member Two')),
    [media(104)]: pdf(
      await textPdf([
        'BEFORE THE FIXTURE ETHICS COMMISSION',
        'FINAL DECISION AND ORDER',
        'The Commission finds that Fixture Member Three violated a fixture rule.',
      ]),
    ),
    [media(105)]: pdf(await scannedPdf()),
    [media(108)]: pdf(await agreement('Fixture Member Five')),
    [media(109)]: pdf(await agreement('Fixture Member Six')),
  };
}

async function run(table?: Record<string, FakeAnswer>, opts: StateReadOptions = {}) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, table ?? (await answers()));
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  const read = await readWvDecisions(ctx, opts);
  return { ctx, read, asked: () => fetcher.requests.map((req) => req.url) };
}

describe('readWvDecisions', () => {
  it('a final order is listed with its disposition', async () => {
    const { ctx, read } = await run();
    const doc = read.documents.find((d) => d.documentUrl === media(104));
    expect(doc).toEqual({
      publisher: 'wv-ethics-decisions',
      documentId: '104',
      kind: 'state_final_order',
      title: 'Final Decision and Order',
      publishedOn: null,
      documentUrl: media(104),
      sourceUrl: WV_DECISIONS_URL,
      textSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      disposition: 'Final Decision and Order',
      namedPersons: ['Fixture Member Three'],
    });
    expect(await storedText(ctx, doc?.textSha256 ?? '')).toContain(
      'The Commission finds that Fixture Member Three violated a fixture rule.',
    );
    expect(read.documents.find((d) => d.documentUrl === media(102))).toMatchObject({
      title: 'Conciliation Agreement',
      disposition: 'Conciliation Agreement',
      namedPersons: ['Fixture Member Two'],
    });
  });

  it('an open matter is skipped', async () => {
    const { read, asked } = await run();
    expect(read.counts.open).toBe(1);
    expect(read.documents.some((d) => d.namedPersons.includes('Fixture Member One'))).toBe(false);
    expect(asked()).not.toContain(media(101));
    // A notice of hearing beside a disposition, and a petition to enforce, are never read.
    expect(asked()).not.toContain(media(103));
    expect(asked()).not.toContain(media(106));
  });

  it('the agreements page adds the agreements the decisions page does not list, once per matter', async () => {
    const { read, asked } = await run();
    expect(asked()).not.toContain(media(107));
    expect(read.documents.map((d) => [d.documentId, d.namedPersons[0], d.sourceUrl])).toEqual([
      ['102', 'Fixture Member Two', WV_DECISIONS_URL],
      ['104', 'Fixture Member Three', WV_DECISIONS_URL],
      ['108', 'Fixture Member Five', WV_AGREEMENTS_URL],
      ['109', 'Fixture Member Six', WV_AGREEMENTS_URL],
    ]);
    // The matter closed with no document, and the scanned amendment, are counted.
    expect(read.counts).toMatchObject({ noDocument: 1, scanned: 1, fetched: 4 });
    expect(read.faults).toEqual([]);
  });

  it('a refusal returns nothing with the fault', async () => {
    const table = await answers();
    table[WV_AGREEMENTS_URL] = { kind: 'challenge', status: 403 };
    const { read } = await run(table);
    expect(read.documents).toEqual([]);
    expect(read.faults).toEqual(['refused']);
  });

  it('a document is not read when the caller declines its text', async () => {
    const { read, asked } = await run(undefined, {
      readText: (doc) => doc.namedPersons.includes('Fixture Member Five'),
    });
    expect(asked()).toEqual([WV_DECISIONS_URL, WV_AGREEMENTS_URL, media(108)]);
    expect(read.counts.textNotRead).toBe(4);
  });
});

describe('readWvStatements', () => {
  it('a listing row gives a statement link', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, await answers()), now: NOW });
    const read = await readWvStatements(ctx);
    expect(read.statements).toEqual([
      {
        publisher: 'wv-ethics-fds',
        kind: 'statement_of_economic_interest',
        documentId: '201',
        filerName: 'Fixture Member Two',
        title: 'Financial Disclosure Statement',
        year: 2026,
        filedOn: null,
        documentUrl: media(201),
        sourceUrl: WV_STATEMENTS_URL,
      },
      expect.objectContaining({ documentId: '202', filerName: 'Fixture Member Seven', year: 2025 }),
    ]);
    expect(read.counts).toEqual({ pages: 1, statements: 2, statementsSkipped: 1 });
  });
});

describe('no output holds an address', () => {
  it("neither the orders nor the statements carry a county, a respondent's title or an office", async () => {
    const { ctx, read } = await run();
    const statements = await readWvStatements(ctx);
    const out = JSON.stringify([read.documents, statements.statements]);
    for (const word of [
      'Fixture County',
      'Board of Education',
      '99th District',
      'Delegate',
      'Mayor',
      'Fixtureville',
      'Lobbyist',
      'Superintendent',
      'House of Delegates',
      'State Senate',
      'Trey',
    ]) {
      expect(out).not.toContain(word);
    }
  });
});

describe('wvName and wvCaseKey', () => {
  it('read the respondent and the matter', () => {
    expect(wvName('Fixture Member "Trey" Three, former Mayor')).toBe('Fixture Member Three');
    expect(wvCaseKey('VCRB 2025-135 & CIC 2026-1')).toBe('2025-135');
    expect(wvCaseKey('VCRB 2024-05')).toBe('2024-5');
    expect(wvCaseKey('no case')).toBeNull();
  });
});

const TWO = 'openstates:ocd-person/00000000-0000-4000-8000-000000000102';
const THREE = 'openstates:ocd-person/00000000-0000-4000-8000-000000000103';

async function documentRows(bucket: DataBucket): Promise<BPersonDocument[]> {
  const out: BPersonDocument[] = [];
  for await (const row of readStageRows(
    bucket,
    DOCUMENTS_STAGE,
    'WV',
    PERSON_DOCUMENTS_FILE,
    BPersonDocumentSchema,
  )) {
    out.push(row);
  }
  return out;
}

describe('the documents stage reads West Virginia through the state reader table', () => {
  it('links by reviewed alias, grounds each quote, reads only linked documents and skips an unchanged run', async () => {
    const bucket = createMemoryBucket();
    const table = await answers();
    const fetcher = fakeFetcher(bucket, table);
    const { deps } = fixtureDocumentsDeps({
      over: {
        people: () =>
          Promise.resolve(
            buildPeopleFacts({
              fullVersion: '20261201T020000Z-full',
              people: [
                {
                  source_key: TWO,
                  name: 'Fixture Member Two',
                  last_name: 'Two',
                  party: null,
                  website: null,
                },
                {
                  source_key: THREE,
                  name: 'Fixture Member Three',
                  last_name: 'Three',
                  party: null,
                  website: null,
                },
              ],
              officeholders: [],
              offices: [],
            }),
          ),
        aliases: (state) =>
          state === 'WV'
            ? [
                { source_name: 'Fixture Member Two', person: TWO },
                { source_name: 'Fixture Member Three', person: THREE },
              ]
            : [],
        text: (ctx, sha) => storedText(ctx, sha),
        stateReaders: { WV: WV_READERS },
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, ['WV'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    const rows = await documentRows(bucket);
    expect(
      rows.map((row) => [row.source_key, row.person_key, row.family, row.match_basis]),
    ).toEqual([
      ['doc:wv-ethics-decisions:102', TWO, 'ethics', 'reviewed_alias'],
      ['doc:wv-ethics-decisions:104', THREE, 'ethics', 'reviewed_alias'],
      ['doc:wv-ethics-fds:201', TWO, 'financial_disclosure', 'reviewed_alias'],
    ]);
    expect(rows[1]).toMatchObject({
      scope: 'WV',
      kind: 'state_final_order',
      publisher: 'wv-ethics-decisions',
      title: 'Final Decision and Order',
      quote: 'The Commission finds that Fixture Member Three violated a fixture rule.',
      disposition: 'Final Decision and Order',
      document_url: media(104),
      source_url: WV_DECISIONS_URL,
    });
    expect(rows[2]).toMatchObject({
      kind: 'statement_of_economic_interest',
      publisher: 'wv-ethics-fds',
      title: 'Financial Disclosure Statement',
      quote: null,
      report_year: 2026,
      document_url: media(201),
      source_url: WV_STATEMENTS_URL,
    });
    // An unlinked name's document is never fetched.
    const asked = fetcher.requests.map((req) => req.url);
    expect(asked).not.toContain(media(108));
    expect(asked).not.toContain(media(109));

    const again = fakeFetcher(bucket, table);
    const later = fixtureContext({
      bucket,
      fetcher: again,
      now: new Date('2026-12-10T12:00:00.000Z'),
    });
    const second = await runStage(makeDocumentsStage(deps, { ifChanged: true }), later, ['WV'], {
      dryRun: false,
    });
    expect(second.exitCode).toBe(0);
    expect(second.summaries[0]?.status).toBe('skipped');
    expect(again.requests.map((req) => req.url)).toEqual([
      WV_DECISIONS_URL,
      WV_AGREEMENTS_URL,
      WV_STATEMENTS_URL,
    ]);
  });
});
