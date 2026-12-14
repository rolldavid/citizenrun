import type { Db } from '@citizenrun/db';
import { insertRecordHold, insertRecordOverride } from '@citizenrun/db/testing';
import { PersonDocumentsSchema, newId } from '@citizenrun/shared';
import { findForbiddenKeys } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from './context.ts';
import { DOCUMENT_PUBLISHER_NAMES, personDocuments } from './documents.ts';
import { insertRecordFixture, turnRecordSwitches } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';
import { insertDocumentSet } from './testing/person-documents.ts';

// E-REC-11: the service of GET /v1/people/:id/documents over the record fixture's member.

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
});

async function disclosures(on: boolean): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { disclosures: on });
  resetRecordContextCache();
}

async function read(personId: string = f.member.id) {
  const ctx = await resolveRecordContext(testApp.deps, testApp.deps.clock.now());
  return personDocuments(db, ctx, personId);
}

async function shown(personId: string = f.member.id) {
  const body = await read(personId);
  if (body === 'not_found') {
    throw new Error('expected the documents');
  }
  return PersonDocumentsSchema.parse(body);
}

describe('personDocuments (E-REC-11)', () => {
  it('switch off gives not_found, as for an unknown person', async () => {
    await insertDocumentSet(db, f.member.id);
    expect(await read()).toBe('not_found');
    expect(await read(newId())).toBe('not_found');
    await disclosures(true);
    expect(await read(newId())).toBe('not_found');
    expect((await shown()).ethics).toHaveLength(2);
    await disclosures(false);
    expect(await read()).toBe('not_found');
  });

  it('two families ordered, newest first in each, with asOf the newest check', async () => {
    const set = await insertDocumentSet(db, f.member.id);
    await disclosures(true);
    const body = await shown();
    expect(body.personId).toBe(f.member.id);
    expect(body.financialDisclosures.map((d) => [d.key, d.date, d.year])).toEqual([
      [set.filings[1]?.sourceKey, '2026-09-15', 2026],
      [set.filings[0]?.sourceKey, '2026-03-02', 2026],
    ]);
    expect(body.ethics.map((d) => [d.key, d.date])).toEqual([
      [set.ethics[1]?.sourceKey, '2026-07-01'],
      [set.ethics[0]?.sourceKey, '2025-05-01'],
    ]);
    expect(body.asOf).toBe('2026-12-09T12:00:00.000Z');
    expect(body.ethics[0]).toEqual({
      key: set.ethics[1]?.sourceKey,
      family: 'ethics',
      kind: 'committee_statement',
      publisher: { sourceId: 'house-ethics', name: DOCUMENT_PUBLISHER_NAMES['house-ethics'] },
      title: 'Statement of the Chairman and Ranking Member regarding Fixture Matter 2',
      quote: 'The Committee will not take further action regarding Fixture Member One.',
      year: null,
      date: '2026-07-01',
      disposition: null,
      documentUrl: 'https://ethics.house.gov/fixture-statement-2/',
      sourceUrl: 'https://ethics.house.gov/press-releases/',
      checkedAt: '2026-12-08T12:00:00.000Z',
      underReview: false,
      reportTarget: { targetType: 'person_document', targetKey: set.ethics[1]?.sourceKey },
    });
    expect(body.financialDisclosures[0]).toMatchObject({
      family: 'financial_disclosure',
      kind: 'periodic_transaction_report',
      publisher: {
        sourceId: 'house-fd',
        name: 'Office of the Clerk, U.S. House of Representatives',
      },
      quote: null,
    });
    // Another person's documents are not this person's.
    expect(await shown(f.other.id)).toEqual({
      personId: f.other.id,
      financialDisclosures: [],
      ethics: [],
      asOf: null,
    });
  });

  it('a merged person resolves to the survivor', async () => {
    await insertDocumentSet(db, f.member.id);
    await disclosures(true);
    await db.execute(
      sql`update people set merged_into = ${f.member.id}::uuid where id = ${f.other.id}::uuid`,
    );
    const body = await shown(f.other.id);
    expect(body.personId).toBe(f.member.id);
    expect(body.ethics).toHaveLength(2);
  });

  it("a held document's quote is null and underReview true", async () => {
    const set = await insertDocumentSet(db, f.member.id);
    const held = set.ethics[0];
    if (held === undefined) throw new Error('no fixture document');
    await insertRecordHold(db, {
      targetType: 'person_document',
      targetKey: held.sourceKey,
      targetId: held.id,
      personId: f.member.id,
    });
    await disclosures(true);
    const doc = (await shown()).ethics.find((d) => d.key === held.sourceKey);
    expect(doc).toMatchObject({ underReview: true, quote: null });
    expect(doc?.title.length).toBeGreaterThan(0);
    expect((await shown()).ethics.find((d) => d.key !== held.sourceKey)?.underReview).toBe(false);
  });

  it('a withdraw override hides it', async () => {
    const set = await insertDocumentSet(db, f.member.id);
    const gone = set.filings[1];
    if (gone === undefined) throw new Error('no fixture document');
    await insertRecordOverride(db, {
      targetType: 'person_document',
      targetKey: gone.sourceKey,
      targetId: gone.id,
      personId: f.member.id,
      action: 'withdraw',
      value: { target_type: 'person_document', action: 'withdraw' },
    });
    await disclosures(true);
    const body = await shown();
    expect(body.financialDisclosures.map((d) => d.key)).toEqual([set.filings[0]?.sourceKey]);
    // The withdrawn document's check no longer sets asOf.
    expect(body.asOf).toBe('2026-12-08T12:00:00.000Z');
  });

  it('no field holds an amount, a model sentence or a forbidden key', async () => {
    await insertDocumentSet(db, f.member.id);
    await disclosures(true);
    const body = await shown();
    expect(findForbiddenKeys(body)).toEqual([]);
    const keys = new Set(
      [...body.financialDisclosures, ...body.ethics].flatMap((d) => Object.keys(d)),
    );
    expect([...keys].sort()).toEqual(
      [
        'key',
        'family',
        'kind',
        'publisher',
        'title',
        'quote',
        'year',
        'date',
        'disposition',
        'documentUrl',
        'sourceUrl',
        'checkedAt',
        'underReview',
        'reportTarget',
      ].sort(),
    );
    for (const key of keys) {
      expect(key).not.toMatch(/amount|cents|value|total|count|score|rank|summary|line/i);
    }
    // Every quote is the stored sentence, verbatim: the server writes none of its own.
    const stored = await db.execute<{ quote: string }>(
      sql`select quote from person_documents where quote is not null order by quote`,
      'objects',
    );
    expect(body.ethics.map((d) => d.quote).sort()).toEqual(stored.map((row) => row.quote));
  });
});
