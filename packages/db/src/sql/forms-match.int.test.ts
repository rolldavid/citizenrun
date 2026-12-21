import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { officeTypes } from '../schema/reference.ts';
import { declarations } from '../schema/social.ts';
import {
  getTestDb,
  insertDeclaration,
  insertForm,
  insertJurisdiction,
  insertOffice,
} from '../testing/index.ts';
import { FORMS_PER_DECLARATION_MAX, formsForDeclaration } from './civic.ts';

const NOW = new Date('2027-03-05T18:00:00.000Z');

async function twoOfficeTypes(db: Db): Promise<[string, string]> {
  const rows = await db
    .select({ id: officeTypes.id })
    .from(officeTypes)
    .orderBy(asc(officeTypes.id))
    .limit(2);
  const [first, second] = rows;
  if (first === undefined || second === undefined) {
    throw new Error('The reference data holds fewer than two office types.');
  }
  return [first.id, second.id];
}

/** A fixture office of the first office type in a ZZ county, and its open declaration. */
async function declared(db: Db, ballotLine: string | null = null) {
  const [typeId, otherTypeId] = await twoOfficeTypes(db);
  const jurisdiction = await insertJurisdiction(db);
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, officeTypeId: typeId });
  const declaration = await insertDeclaration(
    db,
    { officeId: office.id, ballotLine },
    { now: NOW },
  );
  return { typeId, otherTypeId, jurisdictionId: jurisdiction.id, declaration };
}

async function matchedIds(db: Db, declarationId: string): Promise<string[]> {
  return (await formsForDeclaration(db, declarationId)).map((form) => form.id);
}

describe('formsForDeclaration', () => {
  it('statewide, jurisdiction and office-type forms apply', async () => {
    const db = getTestDb();
    const { typeId, jurisdictionId, declaration } = await declared(db);
    const statewide = await insertForm(db, { kind: 'declaration' }, { now: NOW });
    const local = await insertForm(db, { kind: 'petition', jurisdictionId }, { now: NOW });
    const typed = await insertForm(db, { kind: 'other', officeTypeId: typeId }, { now: NOW });
    const rows = await formsForDeclaration(db, declaration.id);
    expect(rows.map((form) => form.id)).toEqual([statewide.id, local.id, typed.id]);
    // Whole rows with Drizzle's camelCase keys.
    expect(rows[0]).toEqual(statewide);
  });

  it('a form for another office type does not', async () => {
    const db = getTestDb();
    const { otherTypeId, declaration } = await declared(db);
    await insertForm(db, { officeTypeId: otherTypeId }, { now: NOW });
    expect(await matchedIds(db, declaration.id)).toEqual([]);
  });

  it('a form for another jurisdiction does not', async () => {
    const db = getTestDb();
    const { declaration } = await declared(db);
    const other = await insertJurisdiction(db);
    await insertForm(db, { jurisdictionId: other.id }, { now: NOW });
    expect(await matchedIds(db, declaration.id)).toEqual([]);
  });

  it('a form for another state does not', async () => {
    const db = getTestDb();
    const { declaration } = await declared(db);
    await insertForm(db, { state: 'ZY' }, { now: NOW });
    expect(await matchedIds(db, declaration.id)).toEqual([]);
  });

  it('a ballot-line form applies to its line only', async () => {
    const db = getTestDb();
    const independent = await declared(db, 'independent');
    const form = await insertForm(db, { ballotLine: 'independent' }, { now: NOW });
    expect(await matchedIds(db, independent.declaration.id)).toEqual([form.id]);
    const none = await declared(db, null);
    expect(await matchedIds(db, none.declaration.id)).toEqual([]);
    const party = await declared(db, 'party:democratic');
    expect(await matchedIds(db, party.declaration.id)).toEqual([]);
  });

  it('matches each supported ballot line of a shared blank once without crossing into write-ins', async () => {
    const db = getTestDb();
    const sourceUrl = 'https://example.test/primary.pdf';
    const blank = (ballotLine: string) =>
      insertForm(
        db,
        {
          ballotLine,
          sourceUrl,
          sourceKey: `ZZ|${sourceUrl}#ballot-line=${ballotLine}`,
          sha256: 'd'.repeat(64),
        },
        { now: NOW },
      );
    const first = await blank('party:alpha');
    const second = await blank('party:beta');
    const write = await insertForm(db, { ballotLine: 'write_in' }, { now: NOW });
    expect(first.objectKey).toBe(second.objectKey);
    for (const [line, expected] of [
      ['party:alpha', [first.id]],
      ['party:beta', [second.id]],
      ['party:other', []],
      ['independent', []],
      [null, []],
      ['write_in', [write.id]],
    ] as const) {
      const { declaration } = await declared(db, line);
      expect(await matchedIds(db, declaration.id)).toEqual(expected);
    }
  });

  it('order', async () => {
    const db = getTestDb();
    const { typeId, jurisdictionId, declaration } = await declared(db);
    const form = (overrides: Parameters<typeof insertForm>[1]) =>
      insertForm(db, overrides, { now: NOW });
    const other = await form({ kind: 'other', title: 'A other' });
    const finance = await form({ kind: 'finance_registration', title: 'A finance' });
    const petition = await form({ kind: 'petition', title: 'A petition' });
    const statewideAnyType = await form({ kind: 'declaration', title: 'A statewide' });
    const statewideTyped = await form({
      kind: 'declaration',
      title: 'Z statewide',
      officeTypeId: typeId,
    });
    const localAnyType = await form({ kind: 'declaration', title: 'Z local', jurisdictionId });
    const localTyped = await form({
      kind: 'declaration',
      title: 'Z local typed',
      jurisdictionId,
      officeTypeId: typeId,
    });
    const localB = await form({ kind: 'declaration', title: 'B local', jurisdictionId });
    // Same title: the id breaks the tie.
    const localB2 = await form({ kind: 'declaration', title: 'B local', jurisdictionId });
    const [first, second] = localB.id < localB2.id ? [localB, localB2] : [localB2, localB];
    expect(await matchedIds(db, declaration.id)).toEqual([
      // Declaration forms: jurisdiction-specific first, then office-type-specific, then title, then id.
      localTyped.id,
      first.id,
      second.id,
      localAnyType.id,
      statewideTyped.id,
      statewideAnyType.id,
      // Then petition, finance registration, other.
      petition.id,
      finance.id,
      other.id,
    ]);
  });

  it('at most fifty', async () => {
    const db = getTestDb();
    const { declaration } = await declared(db);
    for (let i = 0; i < 55; i += 1) {
      await insertForm(db, { title: `Fixture Form ${String(i).padStart(2, '0')}` }, { now: NOW });
    }
    const rows = await formsForDeclaration(db, declaration.id);
    expect(FORMS_PER_DECLARATION_MAX).toBe(50);
    expect(rows).toHaveLength(50);
    expect(rows.at(-1)?.title).toBe('Fixture Form 49');
  });

  it('the line is read from the row', async () => {
    const db = getTestDb();
    const { declaration } = await declared(db, null);
    const form = await insertForm(db, { ballotLine: 'independent' }, { now: NOW });
    await db.transaction(async (tx) => {
      await tx
        .update(declarations)
        .set({ ballotLine: 'independent' })
        .where(eq(declarations.id, declaration.id));
      expect((await formsForDeclaration(tx, declaration.id)).map((row) => row.id)).toEqual([
        form.id,
      ]);
    });
  });

  it('an unknown declaration matches nothing', async () => {
    const db = getTestDb();
    await insertForm(db, {}, { now: NOW });
    expect(await matchedIds(db, '00000000-0000-7000-8000-00000000dead')).toEqual([]);
  });
});
