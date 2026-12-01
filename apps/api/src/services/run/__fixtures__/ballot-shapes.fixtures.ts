import { offices } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { addDays } from '@citizenrun/rules';
import { localDateTimeIn } from '@citizenrun/shared';
import type { Clock, ElectionKind, TrackKind } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { BallotContext, UpcomingElection } from '../ballot-select.ts';

// Five structural ballot shapes of fixture offices in the fixture state ZZ: the
// same shape written to the database by insertBallotShape and built in memory by ballotContextOf.
// Every date is a number of days from today in the jurisdiction's zone. The unit tests import this
// file too, so the database factories are loaded only when a shape is written: importing the
// testing entry sets up the database harness.

export const BALLOT_SHAPES = [
  'PARTY_PRIMARIES',
  'TOP_TWO',
  'NONPARTISAN_WITH_INCUMBENT',
  'NO_ELECTION',
  'FILING_CLOSED',
] as const;

export type BallotShape = (typeof BALLOT_SHAPES)[number];

/** The name of one election of a shape. */
export type ShapeElectionKey = 'dem1' | 'dem2' | 'rep' | 'general' | 'green' | 'primary' | 'past';

type TrackSpec = {
  track: TrackKind;
  opens?: number;
  closes: number;
  closesTime?: string;
  petitionDue?: number;
  signatures?: number;
  feeCents?: number;
};

type ElectionSpec = {
  key: ShapeElectionKey;
  kind: ElectionKind;
  party: string | null;
  days: number;
  retired?: boolean;
  tracks: readonly TrackSpec[];
};

type ShapeSpec = {
  partisan: boolean | null;
  nextElection: ShapeElectionKey | null;
  elections: readonly ElectionSpec[];
};

const SHAPES: Readonly<Record<BallotShape, ShapeSpec>> = {
  PARTY_PRIMARIES: {
    partisan: true,
    nextElection: 'dem1',
    elections: [
      {
        key: 'dem1',
        kind: 'primary',
        party: 'democratic',
        days: 120,
        tracks: [
          {
            track: 'party_primary',
            opens: 60,
            closes: 74,
            closesTime: '12:00',
            petitionDue: 70,
            signatures: 500,
            feeCents: 10_000,
          },
        ],
      },
      {
        key: 'dem2',
        kind: 'primary',
        party: 'democratic',
        days: 400,
        tracks: [{ track: 'party_primary', closes: 370 }],
      },
      {
        key: 'rep',
        kind: 'primary',
        party: 'republican',
        days: 120,
        tracks: [{ track: 'party_primary', closes: 74 }],
      },
      {
        key: 'general',
        kind: 'general',
        party: null,
        days: 300,
        tracks: [
          { track: 'independent', closes: 200, petitionDue: 190, signatures: 800 },
          { track: 'write_in', closes: 280 },
        ],
      },
      {
        key: 'green',
        kind: 'primary',
        party: 'green',
        days: 130,
        retired: true,
        tracks: [{ track: 'party_primary', closes: 100 }],
      },
    ],
  },
  TOP_TWO: {
    partisan: true,
    nextElection: null,
    elections: [
      {
        key: 'primary',
        kind: 'primary',
        party: null,
        days: 100,
        tracks: [{ track: 'nonpartisan', closes: 70 }],
      },
      {
        key: 'general',
        kind: 'general',
        party: null,
        days: 250,
        tracks: [{ track: 'nonpartisan', closes: 220 }],
      },
    ],
  },
  NONPARTISAN_WITH_INCUMBENT: {
    partisan: false,
    nextElection: 'general',
    elections: [
      {
        key: 'general',
        kind: 'general',
        party: null,
        days: 150,
        tracks: [
          { track: 'nonpartisan', closes: 90, signatures: 0, feeCents: 0 },
          { track: 'incumbent', closes: 80 },
        ],
      },
    ],
  },
  NO_ELECTION: {
    partisan: null,
    nextElection: null,
    elections: [{ key: 'past', kind: 'general', party: null, days: -10, tracks: [] }],
  },
  FILING_CLOSED: {
    partisan: false,
    nextElection: null,
    elections: [
      {
        key: 'general',
        kind: 'general',
        party: null,
        days: 30,
        tracks: [{ track: 'nonpartisan', opens: -20, closes: -5 }],
      },
    ],
  },
};

/** The zone a shape's jurisdiction has unless the test gives another. */
export const SHAPE_ZONE = 'America/Chicago';

/** The ids a shape was written or built with. */
export type BallotShapeIds = {
  officeId: string;
  jurisdictionId: string;
  elections: Readonly<Partial<Record<ShapeElectionKey, string>>>;
};

/** The id of one election of a shape; throws for a key the shape lacks. */
export function electionIdOf(ids: BallotShapeIds, key: ShapeElectionKey): string {
  const id = ids.elections[key];
  if (id === undefined) {
    throw new Error(`The shape has no election ${key}.`);
  }
  return id;
}

// A fixed version 7 uuid per number, for shapes built in memory.
function fixtureUuid(n: number): string {
  return `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** Fixed ids for a shape built in memory, when no database rows exist. */
export function syntheticShapeIds(shape: BallotShape): BallotShapeIds {
  const base = (BALLOT_SHAPES.indexOf(shape) + 1) * 100;
  const elections: Partial<Record<ShapeElectionKey, string>> = {};
  SHAPES[shape].elections.forEach((election, index) => {
    elections[election.key] = fixtureUuid(base + 10 + index);
  });
  return { officeId: fixtureUuid(base + 1), jurisdictionId: fixtureUuid(base + 2), elections };
}

/**
 * Writes the shape: a fixture jurisdiction in `zone`, its office, the elections and tracks, then
 * the office's next_election_id. Dates are counted from today in `zone` at `clock.now()`.
 */
export async function insertBallotShape(
  db: Db,
  shape: BallotShape,
  clock: Clock,
  zone: string = SHAPE_ZONE,
): Promise<BallotShapeIds & { today: string }> {
  const { insertElection, insertFilingTrack, insertJurisdiction, insertOffice } = await import(
    '@citizenrun/db/testing'
  );
  const spec = SHAPES[shape];
  const now = clock.now();
  const today = localDateTimeIn(zone, now).date;
  const ctx = { now };
  const jurisdiction = await insertJurisdiction(db, { timezone: zone });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    partisan: spec.partisan,
  });
  const elections: Partial<Record<ShapeElectionKey, string>> = {};
  for (const election of spec.elections) {
    const row = await insertElection(
      db,
      {
        officeId: office.id,
        kind: election.kind,
        party: election.party,
        electionDate: addDays(today, election.days),
        ...(election.retired === true ? { retiredAt: now } : {}),
      },
      ctx,
    );
    elections[election.key] = row.id;
    for (const track of election.tracks) {
      await insertFilingTrack(
        db,
        {
          electionId: row.id,
          track: track.track,
          opensOn: track.opens === undefined ? null : addDays(today, track.opens),
          closesOn: addDays(today, track.closes),
          closesTime: track.closesTime ?? null,
          petitionDue: track.petitionDue === undefined ? null : addDays(today, track.petitionDue),
          signatures: track.signatures ?? null,
          feeCents: track.feeCents ?? null,
        },
        ctx,
      );
    }
  }
  const ids = { officeId: office.id, jurisdictionId: jurisdiction.id, elections };
  if (spec.nextElection !== null) {
    await db
      .update(offices)
      .set({ nextElectionId: electionIdOf(ids, spec.nextElection) })
      .where(eq(offices.id, office.id));
  }
  return { ...ids, today };
}

const KIND_ORDER: readonly ElectionKind[] = [
  'primary',
  'primary_runoff',
  'general',
  'general_runoff',
  'special',
];

function textOrder(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/**
 * The BallotContext of the shape in memory, as loadBallotContexts reads it on `today` in the
 * shape's zone: non-retired elections on or after today, in the context order.
 */
export function ballotContextOf(
  shape: BallotShape,
  today: string,
  ids: BallotShapeIds = syntheticShapeIds(shape),
  zone: string = SHAPE_ZONE,
): BallotContext {
  const spec = SHAPES[shape];
  const upcoming: UpcomingElection[] = spec.elections
    .filter((election) => election.retired !== true && election.days >= 0)
    .map((election) => ({
      id: electionIdOf(ids, election.key),
      kind: election.kind,
      party: election.party,
      electionDate: addDays(today, election.days),
      trackKinds: election.tracks.map((track) => track.track).sort(textOrder),
    }))
    .sort(
      (a, b) =>
        textOrder(a.electionDate, b.electionDate) ||
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        textOrder(a.party ?? '', b.party ?? '') ||
        textOrder(a.id, b.id),
    );
  return {
    officeId: ids.officeId,
    partisan: spec.partisan,
    nextElectionId: spec.nextElection === null ? null : electionIdOf(ids, spec.nextElection),
    timezone: zone,
    upcoming,
  };
}
