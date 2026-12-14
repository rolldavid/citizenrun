import type { Db, Tx } from '@citizenrun/db';
import { activeHoldsFor, activeOverridesFor, personDocumentsFor } from '@citizenrun/db/records';
import type { PersonDocumentReadRow, TargetRef } from '@citizenrun/db/records';
import type { PersonDocument, PersonDocuments } from '@citizenrun/shared';
import { documentsShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { resolvePerson } from '../people/resolve-person.ts';

// A person's financial disclosure filings and ethics documents (E-REC-11): each document's own
// title, date, publisher and links, and for an ethics document its own grounded sentence naming the
// person, as the records bundle carries them. A held document is sent with its quote null and
// `underReview`; a withdrawn one is left out. Nothing here is a score, a count or a model's
// sentence (D-942), and holds and overrides are read on every request (PC12C-01).

/**
 * The attribution of each publisher of person documents, as data/sources.yaml gives it for the
 * source id. A publisher the table does not name is sent under its source id.
 */
export const DOCUMENT_PUBLISHER_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'house-fd': 'Office of the Clerk, U.S. House of Representatives',
  'house-ethics':
    'Committee on Ethics and Office of Congressional Conduct, U.S. House of Representatives',
  'senate-ethics': 'Select Committee on Ethics, U.S. Senate',
  'wa-pdc-f1': 'Washington State Public Disclosure Commission',
  'wa-pdc-enforcement-attachments': 'Washington State Public Disclosure Commission',
  'ny-ethics-enforcement': 'New York State Commission on Ethics and Lobbying in Government',
  'ny-ethics-fds': 'New York State Commission on Ethics and Lobbying in Government',
  'wv-ethics-decisions': 'West Virginia Ethics Commission',
  'wv-ethics-fds': 'West Virginia Ethics Commission',
});

const TARGET_TYPE = 'person_document';

function targetOf(row: PersonDocumentReadRow): TargetRef {
  return { targetType: TARGET_TYPE, targetKey: row.sourceKey };
}

function documentOf(row: PersonDocumentReadRow, held: boolean): PersonDocument {
  return {
    key: row.sourceKey,
    family: row.family,
    kind: row.kind,
    publisher: {
      sourceId: row.publisher,
      name: DOCUMENT_PUBLISHER_NAMES[row.publisher] ?? row.publisher,
    },
    title: row.title,
    quote: held ? null : row.quote,
    year: row.reportYear,
    date: row.family === 'ethics' ? row.publishedOn : row.filedOn,
    disposition: row.disposition,
    documentUrl: row.documentUrl,
    sourceUrl: row.sourceUrl,
    checkedAt: row.checkedAt.toISOString(),
    underReview: held,
    reportTarget: { targetType: TARGET_TYPE, targetKey: row.sourceKey },
  };
}

/**
 * E-REC-11: the person's documents by family, newest first in each, or `not_found` when
 * `disclosures_on` is off or the person does not resolve (L-person-resolve). Writes nothing.
 */
export async function personDocuments(
  tx: Db | Tx,
  ctx: RecordContext,
  personId: string,
): Promise<PersonDocuments | 'not_found'> {
  // The switch first: while it is off nothing is read and the answer is the unknown id's.
  if (!documentsShown(ctx, true)) {
    return 'not_found';
  }
  const person = await resolvePerson(tx, personId);
  if (!documentsShown(ctx, person !== null) || person === null) {
    return 'not_found';
  }
  const rows = await personDocumentsFor(tx, person.id);
  const targets = rows.map(targetOf);
  const holds = await activeHoldsFor(tx, targets);
  const overrides = await activeOverridesFor(tx, targets);
  const held = new Set(
    holds.filter((hold) => hold.targetType === TARGET_TYPE).map((hold) => hold.targetKey),
  );
  const withdrawn = new Set(
    overrides
      .filter((row) => row.targetType === TARGET_TYPE && row.value.action === 'withdraw')
      .map((row) => row.targetKey),
  );
  const shown = rows.filter((row) => !withdrawn.has(row.sourceKey));
  const newest = shown.reduce<Date | null>(
    (latest, row) => (latest === null || row.checkedAt > latest ? row.checkedAt : latest),
    null,
  );
  return {
    personId: person.id,
    financialDisclosures: shown
      .filter((row) => row.family === 'financial_disclosure')
      .map((row) => documentOf(row, held.has(row.sourceKey))),
    ethics: shown
      .filter((row) => row.family === 'ethics')
      .map((row) => documentOf(row, held.has(row.sourceKey))),
    asOf: newest === null ? null : newest.toISOString(),
  };
}
