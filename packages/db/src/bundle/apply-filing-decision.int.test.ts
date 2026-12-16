import { civicId, personSlug } from '@citizenrun/shared';
import type { MatchFeatures } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertCandidacy,
  insertDataBundle,
  insertDeclaration,
  insertPerson,
  insertUnmatchedFiling,
  insertUser,
  snapshotCivic,
} from '../testing/index.ts';
import { applyFilingDecision, FilingDecisionError } from './apply-filing-decision.ts';
import type { FilingDecision } from './apply-filing-decision.ts';
import { fixtureFiling, zzElection } from './match.fixtures.ts';
import type { ZzElection } from './match.fixtures.ts';
import { changeRecorderFor } from './match-changes.ts';

// L-apply-filing-decision: E-ADM-56 at the core, shared by the admin route and the
// worker's re-application of a stored decision.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T18:00:00Z');
const ELECTION_DATE = '2027-11-02';

const FEATURES: MatchFeatures = {
  name_sim: 0.6522,
  same_office: true,
  same_place: true,
  alias_hit: false,
  party_match: null,
  last_sim: 1,
  first_sim: 0.4,
  nickname_hit: true,
  suffix_conflict: false,
};

let db: Db;
let zz: ZzElection;

beforeEach(async () => {
  db = getTestDb();
  zz = await zzElection(db, {
    today: TODAY,
    electionDate: ELECTION_DATE,
    officeTitle: 'Fixture Council',
  });
});

/** An open filing row of the queue, its raw the allow-listed fixture row named `name`. */
async function queuedFiling(name: string, party: string | null = null) {
  const filing = fixtureFiling({
    raw: {
      name,
      first_name: name.split(' ')[0] ?? null,
      last_name: name.split(' ').slice(1).join(' ') || null,
      party,
      filed_on: '2027-01-10',
    },
  });
  const row = await insertUnmatchedFiling(db, {
    filingKey: filing.filing_key,
    source: filing.source,
    state: 'ZZ',
    raw: filing.raw,
    reason: 'queue',
  });
  return { filing, row };
}

/** A result row of the queue for the fixture election, with the given winner value. */
async function queuedResult(winner: unknown, electionDate = ELECTION_DATE) {
  return insertUnmatchedFiling(db, {
    filingKey: `result|fixture:results:1|Jane Winner ${String(winner)}`,
    kind: 'result',
    source: 'results',
    state: 'ZZ',
    raw: {
      name: 'Jane Winner',
      party: null,
      votes: 120,
      winner,
      office_key: zz.officeSlug,
      election_date: electionDate,
      kind: 'general',
      source_url: 'https://example.test/zz-results',
    },
  });
}

async function apply(
  unmatchedId: string,
  decision: FilingDecision,
  decidedBy: string | null,
  extra: { features?: MatchFeatures | null; bundleId?: string } = {},
) {
  return db.transaction((tx) =>
    applyFilingDecision(tx, {
      unmatchedId,
      decision,
      decidedBy,
      features: extra.features ?? null,
      now: NOW,
      ...(extra.bundleId === undefined
        ? {}
        : { recordChange: changeRecorderFor(tx, extra.bundleId) }),
    }),
  );
}

async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof FilingDecisionError) {
      return error.code;
    }
    throw error;
  }
  return 'no refusal';
}

async function candidacyRow(id: string) {
  const [row] = await db.execute(
    sql`select id, filing_key, source, person_id, election_id, party, status, status_history,
               filed_on::text as filed_on, raw_name, first_name, last_name, source_url,
               match_confidence::text as match_confidence
        from candidacies where id = ${id}::uuid`,
    'objects',
  );
  return row;
}

async function unmatchedRow(id: string) {
  const [row] = await db.execute(
    sql`select resolution, office_id, person_id, decided_by, resolved_at, features
        from unmatched_filings where id = ${id}::uuid`,
    'objects',
  );
  return row;
}

describe('applyFilingDecision', () => {
  it('match creates a candidacy with the derived id', async () => {
    const admin = await insertUser(db);
    const person = await insertPerson(db, { name: 'Chris Rodriguez' });
    const { filing, row } = await queuedFiling('Chris Rodriguez');
    const result = await apply(
      row.id,
      { action: 'match', officeId: zz.officeId, electionId: zz.electionId, personId: person.id },
      admin.id,
      { features: FEATURES },
    );
    const id = civicId('candidacies', filing.filing_key);
    expect(result).toEqual({
      resolution: 'matched',
      personId: person.id,
      candidacyId: id,
      candidacyCreated: true,
    });
    expect(await candidacyRow(id)).toEqual({
      id,
      filing_key: filing.filing_key,
      source: 'zz-list',
      person_id: person.id,
      election_id: zz.electionId,
      party: null,
      status: 'filed',
      status_history: [
        { status: 'filed', on: '2027-01-10', source_url: 'https://example.test/zz-list' },
      ],
      filed_on: '2027-01-10',
      raw_name: 'Chris Rodriguez',
      first_name: 'Chris',
      last_name: 'Rodriguez',
      source_url: 'https://example.test/zz-list',
      match_confidence: '1',
    });
    const filings = await db.execute<{ candidacy_id: string; status: string }>(
      sql`select candidacy_id, status from candidacy_filings where filing_key = ${filing.filing_key}`,
      'objects',
    );
    expect(filings).toEqual([{ candidacy_id: id, status: 'filed' }]);
    const aliases = await db.execute<{ alias: string }>(
      sql`select alias from person_aliases where person_id = ${person.id}::uuid`,
      'objects',
    );
    expect(aliases.map((a) => a.alias)).toEqual(['Chris Rodriguez']);
  });

  it('a second key for the same person, election and party attaches without a new candidacy', async () => {
    const admin = await insertUser(db);
    const person = await insertPerson(db, { name: 'Ann Lee' });
    const existing = await insertCandidacy(db, { personId: person.id, electionId: zz.electionId });
    const { filing, row } = await queuedFiling('Anne Lee');
    const result = await apply(
      row.id,
      { action: 'match', officeId: zz.officeId, electionId: zz.electionId, personId: person.id },
      admin.id,
    );
    expect(result).toEqual({
      resolution: 'matched',
      personId: person.id,
      candidacyId: existing.id,
      candidacyCreated: false,
    });
    const [count] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from candidacies where person_id = ${person.id}::uuid`,
      'objects',
    );
    expect(count?.n).toBe(1);
    const [attached] = await db.execute<{ candidacy_id: string }>(
      sql`select candidacy_id from candidacy_filings where filing_key = ${filing.filing_key}`,
      'objects',
    );
    expect(attached?.candidacy_id).toBe(existing.id);
  });

  it('create makes the person with the admin origin and the slug', async () => {
    const admin = await insertUser(db);
    const { filing, row } = await queuedFiling('Pat Doe', 'democratic');
    const result = await apply(
      row.id,
      {
        action: 'create',
        officeId: zz.officeId,
        electionId: zz.electionId,
        person: {
          name: 'Pat Q. Doe',
          firstName: null,
          middleName: 'Q.',
          lastName: null,
          suffix: null,
          party: null,
        },
      },
      admin.id,
    );
    const sourceKey = `filing:${filing.filing_key}`;
    const personId = civicId('people', sourceKey);
    expect(result).toMatchObject({ resolution: 'created', personId, candidacyCreated: true });
    const [person] = await db.execute(
      sql`select source_key, slug, name, first_name, middle_name, last_name, party, origin
          from people where id = ${personId}::uuid`,
      'objects',
    );
    expect(person).toEqual({
      source_key: sourceKey,
      slug: personSlug('Pat Q. Doe', sourceKey),
      name: 'Pat Q. Doe',
      first_name: 'Pat',
      middle_name: 'Q.',
      last_name: 'Doe',
      party: 'democratic',
      origin: { created_by: 'admin', key: filing.filing_key, datasets: [] },
    });
    expect((await candidacyRow(civicId('candidacies', filing.filing_key)))?.match_confidence).toBe(
      '1',
    );
  });

  it('the admin features and decided_by are stored with nine keys', async () => {
    const admin = await insertUser(db);
    const person = await insertPerson(db);
    const { row } = await queuedFiling('Chris Rodriguez');
    await apply(
      row.id,
      { action: 'match', officeId: zz.officeId, electionId: zz.electionId, personId: person.id },
      admin.id,
      { features: FEATURES },
    );
    const stored = await unmatchedRow(row.id);
    expect(stored).toMatchObject({
      resolution: 'matched',
      office_id: zz.officeId,
      person_id: person.id,
      decided_by: admin.id,
      features: FEATURES,
    });
    expect(Object.keys(stored?.features as object)).toHaveLength(9);
    const [at] = await db.execute<{ now: boolean }>(
      sql`select resolved_at = ${NOW.toISOString()}::timestamptz as now
          from unmatched_filings where id = ${row.id}::uuid`,
      'objects',
    );
    expect(at?.now).toBe(true);
  });

  it('match_result closes the candidacy and ends linked declarations', async () => {
    const admin = await insertUser(db);
    for (const [winner, status] of [
      [true, 'won'],
      [false, 'lost'],
    ] as const) {
      const candidacy = await insertCandidacy(db, { electionId: zz.electionId });
      const linked = await insertDeclaration(db, {
        officeId: zz.officeId,
        candidacyId: candidacy.id,
      });
      const other = await insertDeclaration(db, { officeId: zz.officeId });
      const result = await queuedResult(winner);
      const applied = await apply(
        result.id,
        { action: 'match_result', candidacyId: candidacy.id },
        admin.id,
      );
      expect(applied).toEqual({
        resolution: 'matched',
        personId: candidacy.personId,
        candidacyId: candidacy.id,
        candidacyCreated: false,
      });
      const row = await candidacyRow(candidacy.id);
      expect(row?.status).toBe(status);
      expect(row?.status_history).toEqual([
        { status, on: ELECTION_DATE, source_url: 'https://example.test/zz-results' },
      ]);
      const ended = await db.execute<{ id: string; ended: boolean }>(
        sql`select id, ended_at is not null as ended from declarations order by id`,
        'objects',
      );
      expect(ended.find((d) => d.id === linked.id)?.ended).toBe(true);
      expect(ended.find((d) => d.id === other.id)?.ended).toBe(false);
      expect(await unmatchedRow(result.id)).toMatchObject({
        resolution: 'matched',
        features: null,
      });
      await db.execute(sql`update declarations set ended_at = now() where ended_at is null`);
    }
  });

  it('a result whose winner is neither true nor false is refused', async () => {
    const admin = await insertUser(db);
    const candidacy = await insertCandidacy(db, { electionId: zz.electionId });
    const linked = await insertDeclaration(db, {
      officeId: zz.officeId,
      candidacyId: candidacy.id,
    });
    const result = await queuedResult(null);
    expect(
      await refusal(
        apply(result.id, { action: 'match_result', candidacyId: candidacy.id }, admin.id),
      ),
    ).toBe('action_not_allowed');
    const row = await candidacyRow(candidacy.id);
    expect(row?.status).toBe('filed');
    expect(row?.status_history).toEqual([]);
    const [declaration] = await db.execute<{ ended_at: string | null }>(
      sql`select ended_at from declarations where id = ${linked.id}::uuid`,
      'objects',
    );
    expect(declaration?.ended_at).toBeNull();
    expect((await unmatchedRow(result.id))?.resolution).toBeNull();
  });

  it('a result on another date is not allowed, and a closed candidacy refuses', async () => {
    const admin = await insertUser(db);
    const candidacy = await insertCandidacy(db, { electionId: zz.electionId });
    const elsewhere = await queuedResult(true, '2026-11-03');
    expect(
      await refusal(
        apply(elsewhere.id, { action: 'match_result', candidacyId: candidacy.id }, admin.id),
      ),
    ).toBe('action_not_allowed');
    await db.execute(sql`update candidacies set status = 'won' where id = ${candidacy.id}::uuid`);
    const result = await queuedResult(false);
    expect(
      await refusal(
        apply(result.id, { action: 'match_result', candidacyId: candidacy.id }, admin.id),
      ),
    ).toBe('candidacy_closed');
    expect((await candidacyRow(candidacy.id))?.status).toBe('won');
  });

  it('an action that does not fit the kind, or a missing row, is refused', async () => {
    const admin = await insertUser(db);
    const person = await insertPerson(db);
    const { row } = await queuedFiling('Chris Rodriguez');
    const candidacy = await insertCandidacy(db, { electionId: zz.electionId });
    expect(
      await refusal(apply(row.id, { action: 'match_result', candidacyId: candidacy.id }, admin.id)),
    ).toBe('action_not_allowed');
    const result = await queuedResult(true);
    expect(
      await refusal(
        apply(
          result.id,
          {
            action: 'match',
            officeId: zz.officeId,
            electionId: zz.electionId,
            personId: person.id,
          },
          admin.id,
        ),
      ),
    ).toBe('action_not_allowed');
    expect(
      await refusal(
        apply(civicId('unmatched_filings', 'no such key'), { action: 'reject' }, admin.id),
      ),
    ).toBe('not_found');
    const other = await zzElection(db, { today: TODAY, window: 'none' });
    expect(
      await refusal(
        apply(
          row.id,
          {
            action: 'match',
            officeId: zz.officeId,
            electionId: other.electionId,
            personId: person.id,
          },
          admin.id,
        ),
      ),
    ).toBe('not_found');
  });

  it('reject changes no civic table', async () => {
    const admin = await insertUser(db);
    const { row } = await queuedFiling('Chris Rodriguez');
    const counts = sql`select (select count(*)::int from candidacies) as candidacies,
                              (select count(*)::int from candidacy_filings) as filings,
                              (select count(*)::int from declarations where ended_at is not null) as ended`;
    const [countsBefore] = await db.execute(counts, 'objects');
    const before = await snapshotCivic(db);
    const result = await apply(row.id, { action: 'reject' }, admin.id, { features: FEATURES });
    expect(result).toEqual({
      resolution: 'rejected',
      personId: null,
      candidacyId: null,
      candidacyCreated: false,
    });
    expect(await snapshotCivic(db)).toEqual(before);
    expect((await db.execute(counts, 'objects'))[0]).toEqual(countsBefore);
    expect(await unmatchedRow(row.id)).toMatchObject({
      resolution: 'rejected',
      office_id: null,
      person_id: null,
      decided_by: admin.id,
      features: null,
    });
  });

  it('a re-application without decidedBy keeps the admin fields', async () => {
    const admin = await insertUser(db);
    const person = await insertPerson(db);
    const { row } = await queuedFiling('Chris Rodriguez');
    await db.execute(
      sql`update unmatched_filings
          set resolution = 'created', office_id = ${zz.officeId}::uuid, person_id = ${person.id}::uuid,
              decided_by = ${admin.id}::uuid, resolved_at = '2027-01-01T00:00:00Z',
              features = ${JSON.stringify(FEATURES)}::jsonb
          where id = ${row.id}::uuid`,
    );
    const stored = await unmatchedRow(row.id);
    const result = await apply(
      row.id,
      { action: 'match', officeId: zz.officeId, electionId: zz.electionId, personId: person.id },
      null,
    );
    expect(result.candidacyCreated).toBe(true);
    expect(await unmatchedRow(row.id)).toEqual(stored);
  });

  it('a merged person is refused for an admin and followed for the worker', async () => {
    const admin = await insertUser(db);
    const survivor = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: survivor.id, retiredAt: NOW });
    const first = await queuedFiling('Chris Rodriguez');
    const decision: FilingDecision = {
      action: 'match',
      officeId: zz.officeId,
      electionId: zz.electionId,
      personId: merged.id,
    };
    expect(await refusal(apply(first.row.id, decision, admin.id))).toBe('person_unavailable');
    const followed = await apply(first.row.id, decision, null);
    expect(followed.personId).toBe(survivor.id);
    const retired = await insertPerson(db, { retiredAt: NOW });
    const second = await queuedFiling('Jane Retired');
    expect(await refusal(apply(second.row.id, { ...decision, personId: retired.id }, null))).toBe(
      'person_unavailable',
    );
  });

  it('with a recorder every write records a change', async () => {
    const admin = await insertUser(db);
    const bundle = await insertDataBundle(db, {
      kind: 'filings',
      version: '20270115T180000Z-filings',
    });
    const { filing, row } = await queuedFiling('Pat Doe');
    const result = await apply(
      row.id,
      {
        action: 'create',
        officeId: zz.officeId,
        electionId: zz.electionId,
        person: {
          name: 'Pat Doe',
          firstName: null,
          middleName: null,
          lastName: null,
          suffix: null,
          party: null,
        },
      },
      admin.id,
      { bundleId: bundle.id },
    );
    const changes = await db.execute<{
      table_name: string;
      row_key: unknown;
      op: string;
      before: unknown;
    }>(
      sql`select table_name, row_key, op, before from bundle_changes
          where bundle_id = ${bundle.id}::uuid order by id`,
      'objects',
    );
    expect(changes).toEqual([
      { table_name: 'people', row_key: { id: result.personId }, op: 'insert', before: null },
      {
        table_name: 'candidacies',
        row_key: { id: result.candidacyId },
        op: 'insert',
        before: null,
      },
      {
        table_name: 'candidacy_filings',
        row_key: { filing_key: filing.filing_key },
        op: 'insert',
        before: null,
      },
      {
        table_name: 'person_aliases',
        row_key: { person_id: result.personId, alias: 'Pat Doe' },
        op: 'insert',
        before: null,
      },
    ]);
    const candidacy = await insertCandidacy(db, { electionId: zz.electionId });
    const linked = await insertDeclaration(db, {
      officeId: zz.officeId,
      candidacyId: candidacy.id,
    });
    const closing = await queuedResult(true);
    await apply(closing.id, { action: 'match_result', candidacyId: candidacy.id }, admin.id, {
      bundleId: bundle.id,
    });
    const closed = await db.execute<{ table_name: string; row_key: unknown; before: unknown }>(
      sql`select table_name, row_key, before from bundle_changes
          where bundle_id = ${bundle.id}::uuid and op = 'update' order by id`,
      'objects',
    );
    expect(closed).toEqual([
      {
        table_name: 'candidacies',
        row_key: { id: candidacy.id },
        before: { status: 'filed', status_history: [] },
      },
      { table_name: 'declarations', row_key: { id: linked.id }, before: { ended_at: null } },
    ]);
  });
});
