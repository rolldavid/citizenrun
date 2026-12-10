import type { Db } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// A person document row of T-person_documents for the E-REC-11 suites: made-up values only.

export type FixtureDocument = {
  id: string;
  sourceKey: string;
};

export type FixtureDocumentInput = {
  personId: string;
  sourceKey: string;
  family: 'financial_disclosure' | 'ethics';
  kind: string;
  publisher: string;
  title: string;
  quote?: string | null;
  reportYear?: number | null;
  filedOn?: string | null;
  publishedOn?: string | null;
  disposition?: string | null;
  filingTypeCode?: string | null;
  documentUrl: string;
  sourceUrl: string;
  matchBasis?: string;
  checkedAt?: Date;
  scope?: string;
};

/** Inserts one person document; the check constraints of the table hold for every call here. */
export async function insertPersonDocument(
  db: Db,
  d: FixtureDocumentInput,
): Promise<FixtureDocument> {
  const id = newId();
  await db.execute(
    sql`insert into person_documents (
          id, source_key, person_id, scope, family, kind, publisher, title, quote, report_year,
          filed_on, published_on, disposition, filing_type_code, document_url, source_url,
          match_basis, checked_at)
        values (
          ${id}::uuid, ${d.sourceKey}, ${d.personId}::uuid, ${d.scope ?? 'US'}, ${d.family},
          ${d.kind}, ${d.publisher}, ${d.title}, ${d.quote ?? null}, ${d.reportYear ?? null},
          ${d.filedOn ?? null}::date, ${d.publishedOn ?? null}::date, ${d.disposition ?? null},
          ${d.filingTypeCode ?? null}, ${d.documentUrl}, ${d.sourceUrl},
          ${d.matchBasis ?? 'title_name'},
          ${(d.checkedAt ?? new Date('2026-12-08T12:00:00.000Z')).toISOString()}::timestamptz)`,
  );
  return { id, sourceKey: d.sourceKey };
}

const FD_INDEX = 'https://disclosures-clerk.house.gov/public_disc/financial-pdfs/2026FD.zip';
const ETHICS_LISTING = 'https://ethics.house.gov/press-releases/';

/** Two filings and two ethics documents of one person, published on different days. */
export async function insertDocumentSet(
  db: Db,
  personId: string,
): Promise<{ filings: FixtureDocument[]; ethics: FixtureDocument[] }> {
  const filing = (docId: string, filedOn: string, checkedAt: string) =>
    insertPersonDocument(db, {
      personId,
      sourceKey: `doc:house-fd:${docId}`,
      family: 'financial_disclosure',
      kind: 'periodic_transaction_report',
      publisher: 'house-fd',
      title: 'Periodic Transaction Report',
      reportYear: Number(filedOn.slice(0, 4)),
      filedOn,
      filingTypeCode: 'P',
      documentUrl: `https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/${docId}.pdf`,
      sourceUrl: FD_INDEX,
      matchBasis: 'state_district_name',
      checkedAt: new Date(checkedAt),
    });
  const statement = (n: number, publishedOn: string, quote: string) =>
    insertPersonDocument(db, {
      personId,
      sourceKey: `doc:house-ethics:${String(n).repeat(40).slice(0, 40)}`,
      family: 'ethics',
      kind: 'committee_statement',
      publisher: 'house-ethics',
      title: `Statement of the Chairman and Ranking Member regarding Fixture Matter ${String(n)}`,
      quote,
      publishedOn,
      documentUrl: `https://ethics.house.gov/fixture-statement-${String(n)}/`,
      sourceUrl: ETHICS_LISTING,
    });
  const filings = [
    await filing('20000001', '2026-03-02', '2026-12-08T12:00:00.000Z'),
    await filing('20000002', '2026-09-15', '2026-12-09T12:00:00.000Z'),
  ];
  const ethics = [
    await statement(
      1,
      '2025-05-01',
      'The Committee has reviewed the matter of Fixture Member One.',
    ),
    await statement(
      2,
      '2026-07-01',
      'The Committee will not take further action regarding Fixture Member One.',
    ),
  ];
  return { filings, ethics };
}
