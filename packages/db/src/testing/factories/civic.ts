import { createHash } from 'node:crypto';
import { civicId } from '@citizenrun/shared';
import { asc, eq } from 'drizzle-orm';
import type { Db, Tx } from '../../client.ts';
import {
  elections,
  filingTracks,
  forms,
  officeIssues,
  officePowers,
  officeScoreSnapshots,
  offices,
  results,
  searchSynonyms,
} from '../../schema/civic.ts';
import type {
  ElectionRow,
  FilingTrackRow,
  FormRow,
  NewElectionRow,
  NewFilingTrackRow,
  NewFormRow,
  NewOfficePowerRow,
  NewOfficeRow,
  NewOfficeScoreSnapshotRow,
  NewResultRow,
  NewSearchSynonymRow,
  OfficeIssueRow,
  OfficePowerRow,
  OfficeRow,
  OfficeScoreSnapshotRow,
  ResultRow,
  SearchSynonymRow,
} from '../../schema/civic.ts';
import { writeNextVotes } from '../../sql/next-votes.ts';
import { districts, jurisdictions } from '../../schema/geo.ts';
import { officeTypes, powers } from '../../schema/reference.ts';
import { recomputeHeadlineDeadlines } from '../../sql/headline-deadline.ts';
import { nextSequence } from '../sequence.ts';
import { DAY_MS, defaultFactoryContext, shiftMs } from './context.ts';
import type { FactoryContext } from './context.ts';
import { fixtureSourceKey, insertDistrict, insertJurisdiction } from './geo.ts';

// The office and election factories (TEST-harness-factories). Every fact stays null
// unless the test sets it (00 section 4.5).

/** The UTC calendar date `days` days after `at`, as `YYYY-MM-DD`. */
function utcDatePlus(at: Date, days: number): string {
  return shiftMs(at, days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * An office titled `Fixture Office <seq>`, slug `fixture-office-<seq>`, keyed
 * `fixture:offices:<seq>`, not a placeholder, one seat, every fact null. The office type and the
 * parents are the test's to give; insertOffice reads the first office type by id and creates the
 * parents it lacks.
 */
export function makeOffice(
  overrides: Partial<NewOfficeRow> &
    Pick<NewOfficeRow, 'officeTypeId' | 'jurisdictionId' | 'districtId' | 'state'>,
): NewOfficeRow {
  const seq = nextSequence();
  const sourceKey = overrides.sourceKey ?? fixtureSourceKey('offices', seq);
  return {
    title: `Fixture Office ${String(seq)}`,
    slug: `fixture-office-${String(seq)}`,
    placeholder: false,
    seats: 1,
    // D-943 item 4, D-948: the stored rank columns stay null until a test sets them.
    paySortCents: null,
    paySortBasis: null,
    termPayCents: null,
    effectiveHourlyCents: null,
    payFactor: null,
    relevanceBasis: null,
    confidenceFactor: null,
    overallBase: null,
    retentionOnly: null,
    recordActivity: null,
    ...overrides,
    id: overrides.id ?? civicId('offices', sourceKey),
    sourceKey,
  };
}

/**
 * Writes an office in one transaction. Without a `jurisdictionId` it inserts a jurisdiction, and
 * without a `districtId` a district of that jurisdiction; `state` is the jurisdiction's and the
 * office type is the first `office_types` row by id, unless given.
 */
export async function insertOffice(
  db: Db | Tx,
  overrides: Partial<NewOfficeRow> = {},
): Promise<OfficeRow> {
  return db.transaction(async (tx) => {
    let jurisdictionId = overrides.jurisdictionId;
    let districtId = overrides.districtId;
    if (jurisdictionId === undefined && districtId !== undefined) {
      const [district] = await tx
        .select({ jurisdictionId: districts.jurisdictionId })
        .from(districts)
        .where(eq(districts.id, districtId));
      jurisdictionId = district?.jurisdictionId;
    }
    jurisdictionId ??= (await insertJurisdiction(tx)).id;
    districtId ??= (await insertDistrict(tx, { jurisdictionId })).id;
    let state = overrides.state;
    if (state === undefined) {
      const [jurisdiction] = await tx
        .select({ state: jurisdictions.state })
        .from(jurisdictions)
        .where(eq(jurisdictions.id, jurisdictionId));
      state = jurisdiction?.state;
    }
    let officeTypeId = overrides.officeTypeId;
    if (officeTypeId === undefined) {
      const [first] = await tx
        .select({ id: officeTypes.id })
        .from(officeTypes)
        .orderBy(asc(officeTypes.id))
        .limit(1);
      officeTypeId = first?.id;
    }
    if (state === undefined || officeTypeId === undefined) {
      throw new Error('The office factory found no jurisdiction state or office type.');
    }
    const [row] = await tx
      .insert(offices)
      .values(makeOffice({ ...overrides, jurisdictionId, districtId, state, officeTypeId }))
      .returning();
    if (row === undefined) {
      throw new Error('The offices insert returned no row.');
    }
    return row;
  });
}

/** A power of an office at relevance 1 and `low` confidence, with no quote, source or check. */
export function makeOfficePower(
  overrides: Partial<NewOfficePowerRow> & Pick<NewOfficePowerRow, 'officeId' | 'powerId'>,
): NewOfficePowerRow {
  return {
    relevance: 1,
    confidence: 'low',
    quote: null,
    sourceUrl: null,
    checkedAt: null,
    ...overrides,
  };
}

/**
 * Writes makeOfficePower; without an `officeId` it inserts an office, and the power is the first
 * `powers` row by id unless given.
 */
export async function insertOfficePower(
  db: Db | Tx,
  overrides: Partial<NewOfficePowerRow> = {},
): Promise<OfficePowerRow> {
  return db.transaction(async (tx) => {
    const officeId = overrides.officeId ?? (await insertOffice(tx)).id;
    let powerId = overrides.powerId;
    if (powerId === undefined) {
      const [first] = await tx
        .select({ id: powers.id })
        .from(powers)
        .orderBy(asc(powers.id))
        .limit(1);
      powerId = first?.id;
    }
    if (powerId === undefined) {
      throw new Error('The office power factory found no power.');
    }
    const [row] = await tx
      .insert(officePowers)
      .values(makeOfficePower({ ...overrides, officeId, powerId }))
      .returning();
    if (row === undefined) {
      throw new Error('The office_powers insert returned no row.');
    }
    return row;
  });
}

/** One issue relevance of setOfficeIssues. */
export type OfficeIssuePick = { issueId: string; relevance: 1 | 2 | 3 };

/** Replaces the office's `office_issues` rows with `rows` in one transaction; returns them. */
export async function setOfficeIssues(
  db: Db | Tx,
  officeId: string,
  rows: readonly OfficeIssuePick[],
): Promise<OfficeIssueRow[]> {
  return db.transaction(async (tx) => {
    await tx.delete(officeIssues).where(eq(officeIssues.officeId, officeId));
    if (rows.length === 0) {
      return [];
    }
    return tx
      .insert(officeIssues)
      .values(rows.map((row) => ({ officeId, issueId: row.issueId, relevance: row.relevance })))
      .returning();
  });
}

/**
 * A nonpartisan general election 120 days after `ctx.now` (its UTC date), keyed
 * `fixture:elections:<seq>`, turnout class `standalone_local`, the five headline columns null.
 * Without an `officeId` the row names the civic id of a fixture key; insertElection then creates
 * an office.
 */
export function makeElection(
  overrides: Partial<NewElectionRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewElectionRow {
  const seq = nextSequence();
  const sourceKey = overrides.sourceKey ?? fixtureSourceKey('elections', seq);
  return {
    officeId: civicId('offices', fixtureSourceKey('offices', seq)),
    kind: 'general',
    party: null,
    electionDate: utcDatePlus(ctx.now, 120),
    turnoutClass: 'standalone_local',
    filingOpens: null,
    filingDeadline: null,
    filingDeadlineTime: null,
    petitionDue: null,
    deadlineBasis: null,
    ...overrides,
    id: overrides.id ?? civicId('elections', sourceKey),
    sourceKey,
  };
}

/** Writes makeElection, creating its office when none is given; returns the stored row. */
export async function insertElection(
  db: Db | Tx,
  overrides: Partial<NewElectionRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<ElectionRow> {
  return db.transaction(async (tx) => {
    const officeId = overrides.officeId ?? (await insertOffice(tx)).id;
    const [row] = await tx
      .insert(elections)
      .values(makeElection({ ...overrides, officeId }, ctx))
      .returning();
    if (row === undefined) {
      throw new Error('The elections insert returned no row.');
    }
    return row;
  });
}

/**
 * A vote on the office on the day `voteOn`, stated by a page, with the row of office_next_votes that a
 * scoring run stores for it.
 */
export async function insertNextVote(
  db: Db | Tx,
  vote: { officeId: string; voteOn: string },
): Promise<ElectionRow> {
  const election = await insertElection(db, {
    officeId: vote.officeId,
    electionDate: vote.voteOn,
    fieldMeta: {
      election_date: {
        source_url: 'https://example.test/calendar',
        quote: null,
        confidence: 'low',
        checked_at: '2026-06-01T00:00:00.000Z',
      },
    },
  });
  await writeNextVotes(db, [vote]);
  return election;
}

/** The overrides of the FilingTrack factory: any column, and the election's key for the default key. */
export type FilingTrackOverrides = Partial<NewFilingTrackRow> & { electionSourceKey?: string };

/**
 * A `nonpartisan`, `computed` track opening 60 and closing 74 days after `ctx.now` (UTC dates),
 * no closing time, a fixture source and quote at `medium` confidence, checked at `ctx.now`; every
 * other fact null. Its key is `<election source key>|<track>` when the election's key is
 * given, else `fixture:filing_tracks:<seq>`.
 */
export function makeFilingTrack(
  overrides: FilingTrackOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewFilingTrackRow {
  const { electionSourceKey, ...columns } = overrides;
  const seq = nextSequence();
  const track = columns.track ?? 'nonpartisan';
  const sourceKey =
    columns.sourceKey ??
    (electionSourceKey === undefined
      ? fixtureSourceKey('filing_tracks', seq)
      : `${electionSourceKey}|${track}`);
  return {
    electionId: civicId('elections', fixtureSourceKey('elections', seq)),
    opensOn: utcDatePlus(ctx.now, 60),
    openingBasis: null,
    closesOn: utcDatePlus(ctx.now, 74),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    feeCents: null,
    signatures: null,
    whereToFile: null,
    ruleCitation: null,
    basis: 'computed',
    sourceUrl: 'https://example.test/fixture-source',
    quote: 'Fixture quote.',
    confidence: 'medium',
    checkedAt: ctx.now,
    ...columns,
    track,
    id: columns.id ?? civicId('filing_tracks', sourceKey),
    sourceKey,
  };
}

/**
 * Writes makeFilingTrack in one transaction, creating its election when none is given, then
 * recomputes that election's headline deadline with L-headline-deadline in the same transaction
 * (TEST-harness-factories rule 5). A track that makes the headline invalid rolls back whole.
 */
export async function insertFilingTrack(
  db: Db | Tx,
  overrides: FilingTrackOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<FilingTrackRow> {
  return db.transaction(async (tx) => {
    let electionId = overrides.electionId;
    let electionSourceKey = overrides.electionSourceKey;
    if (electionId === undefined) {
      const election = await insertElection(tx, {}, ctx);
      electionId = election.id;
      electionSourceKey ??= election.sourceKey;
    } else if (electionSourceKey === undefined) {
      const [election] = await tx
        .select({ sourceKey: elections.sourceKey })
        .from(elections)
        .where(eq(elections.id, electionId));
      electionSourceKey = election?.sourceKey;
    }
    const [row] = await tx
      .insert(filingTracks)
      .values(
        makeFilingTrack(
          {
            ...overrides,
            electionId,
            ...(electionSourceKey === undefined ? {} : { electionSourceKey }),
          },
          ctx,
        ),
      )
      .returning();
    if (row === undefined) {
      throw new Error('The filing_tracks insert returned no row.');
    }
    await recomputeHeadlineDeadlines(tx, [electionId]);
    return row;
  });
}

/**
 * An uncertified general-election result for an office, dated 365 days before `ctx.now` (its UTC
 * date), keyed `fixture:results:<seq>`, turnout class `standalone_local`, with no election row,
 * no party and every count, the candidates, the source and the check time null. Without an
 * `officeId` the row names the civic id of a fixture key; insertResult then creates an office.
 */
export function makeResult(
  overrides: Partial<NewResultRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewResultRow {
  const seq = nextSequence();
  const sourceKey = overrides.sourceKey ?? fixtureSourceKey('results', seq);
  return {
    officeId: civicId('offices', fixtureSourceKey('offices', seq)),
    electionId: null,
    electionDate: utcDatePlus(ctx.now, -365),
    kind: 'general',
    party: null,
    turnoutClass: 'standalone_local',
    totalVotes: null,
    winnerVotes: null,
    marginVotes: null,
    contested: null,
    candidates: null,
    certified: false,
    sourceUrl: null,
    checkedAt: null,
    ...overrides,
    id: overrides.id ?? civicId('results', sourceKey),
    sourceKey,
  };
}

/** Writes makeResult, creating its office when none is given; returns the stored row. */
export async function insertResult(
  db: Db | Tx,
  overrides: Partial<NewResultRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<ResultRow> {
  return db.transaction(async (tx) => {
    const officeId = overrides.officeId ?? (await insertOffice(tx)).id;
    const [row] = await tx
      .insert(results)
      .values(makeResult({ ...overrides, officeId }, ctx))
      .returning();
    if (row === undefined) {
      throw new Error('The results insert returned no row.');
    }
    return row;
  });
}

/** A synonym `fixture<seq>` (lower case) that expands to `fixture`. */
export function makeSearchSynonym(
  overrides: Partial<NewSearchSynonymRow> = {},
): NewSearchSynonymRow {
  const seq = nextSequence();
  return {
    term: `fixture${String(seq)}`,
    expandsTo: ['fixture'],
    ...overrides,
  };
}

/** Writes makeSearchSynonym(overrides) and returns the stored row. */
export async function insertSearchSynonym(
  db: Db | Tx,
  overrides: Partial<NewSearchSynonymRow> = {},
): Promise<SearchSynonymRow> {
  const [row] = await db.insert(searchSynonyms).values(makeSearchSynonym(overrides)).returning();
  if (row === undefined) {
    throw new Error('The search_synonyms insert returned no row.');
  }
  return row;
}

/**
 * A snapshot taken on the UTC date of `ctx.now`, with `ease`, `ease_inputs` and `votes_to_win`
 * null. Without an `officeId` or an `electionId` the row names the civic ids of fixture keys;
 * insertOfficeScoreSnapshot then creates the office and the election.
 */
export function makeOfficeScoreSnapshot(
  overrides: Partial<NewOfficeScoreSnapshotRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewOfficeScoreSnapshotRow {
  const seq = nextSequence();
  return {
    officeId: civicId('offices', fixtureSourceKey('offices', seq)),
    electionId: civicId('elections', fixtureSourceKey('elections', seq)),
    takenOn: utcDatePlus(ctx.now, 0),
    ease: null,
    easeInputs: null,
    votesToWin: null,
    ...overrides,
  };
}

/**
 * Writes makeOfficeScoreSnapshot in one transaction. Without an `electionId` it inserts an
 * election of the given office, or of a new office when none is given; with an `electionId` and
 * no `officeId` the office is the election's. Returns the stored row.
 */
export async function insertOfficeScoreSnapshot(
  db: Db | Tx,
  overrides: Partial<NewOfficeScoreSnapshotRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<OfficeScoreSnapshotRow> {
  return db.transaction(async (tx) => {
    let { officeId, electionId } = overrides;
    if (electionId === undefined) {
      const election = await insertElection(tx, officeId === undefined ? {} : { officeId }, ctx);
      electionId = election.id;
      officeId ??= election.officeId;
    } else if (officeId === undefined) {
      const [election] = await tx
        .select({ officeId: elections.officeId })
        .from(elections)
        .where(eq(elections.id, electionId));
      if (election === undefined) {
        throw new Error('insertOfficeScoreSnapshot was given an election that does not exist.');
      }
      officeId = election.officeId;
    }
    const [row] = await tx
      .insert(officeScoreSnapshots)
      .values(makeOfficeScoreSnapshot({ ...overrides, officeId, electionId }, ctx))
      .returning();
    if (row === undefined) {
      throw new Error('The office_score_snapshots insert returned no row.');
    }
    return row;
  });
}

/** The field map a `fillable` fixture form stores when the test gives none (the keys of 02 4.2). */
export const FIXTURE_FIELD_MAP: Record<string, unknown> = {
  fields: [
    {
      pdf_name: 'FixtureName',
      type: 'text',
      source: 'name',
      option_value: null,
      max_length: null,
      note: null,
    },
  ],
  never_fill: [],
  flatten: true,
  rows_per_sheet: null,
};

/**
 * A `link_only` declaration form of state `ZZ` titled `Fixture Form <seq>`, keyed
 * `fixture:forms:<seq>`, its hash the SHA-256 of `fixture-form-<seq>` and its object key
 * `civic/forms/<sha256>.pdf`, checked at `ctx.now`; office type, jurisdiction, ballot line and
 * field map null. A `fillable` form with no `fieldMap` gets FIXTURE_FIELD_MAP.
 */
export function makeForm(
  overrides: Partial<NewFormRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewFormRow {
  const seq = nextSequence();
  const sourceKey = overrides.sourceKey ?? fixtureSourceKey('forms', seq);
  const sha256 =
    overrides.sha256 ??
    createHash('sha256')
      .update(`fixture-form-${String(seq)}`)
      .digest('hex');
  const status = overrides.status ?? 'link_only';
  return {
    state: 'ZZ',
    officeTypeId: null,
    jurisdictionId: null,
    kind: 'declaration',
    ballotLine: null,
    title: `Fixture Form ${String(seq)}`,
    sourceUrl: 'https://example.test/fixture-form.pdf',
    objectKey: `civic/forms/${sha256}.pdf`,
    fieldMap: status === 'fillable' ? FIXTURE_FIELD_MAP : null,
    checkByHand: false,
    checkedAt: ctx.now,
    ...overrides,
    id: overrides.id ?? civicId('forms', sourceKey),
    sourceKey,
    sha256,
    status,
  };
}

/** Writes makeForm(overrides) and returns the stored row. */
export async function insertForm(
  db: Db | Tx,
  overrides: Partial<NewFormRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<FormRow> {
  const [row] = await db.insert(forms).values(makeForm(overrides, ctx)).returning();
  if (row === undefined) {
    throw new Error('The forms insert returned no row.');
  }
  return row;
}
