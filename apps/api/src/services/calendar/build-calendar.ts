import { electionStandsSql, officeZoneSql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  FALLBACK_TIME_ZONE,
  LIMITS,
  createI18n,
  disputedWindow,
  sendableAddress,
  sureWindow,
} from '@citizenrun/shared';
import type { ElectionView, FieldMeta, FilingTrack } from '@citizenrun/shared';
import { buildCalendar } from '@citizenrun/shared/calendar';
import type {
  BuildCalendarInput,
  CalendarDate,
  CalendarDeclaration,
  CalendarOfficeElection,
  CalendarReport,
} from '@citizenrun/shared/calendar';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { loadElectionViews } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { loadBallotContexts, selectBallot } from '../run/ballot-select.ts';
import { loadRunPlanFinanceReports } from '../run/finance-reports.ts';
import type { DeclarationRow } from '../run/own-declaration.ts';
import { uidHost } from './calendar-token.ts';

// The calendar body of one user's declarations and followed offices (L-ics input). Only the office, its place and the
// dates with their proofs are copied: the ballot line, the election's party and the plan never
// reach the builder, whose input has no field for them (INV-06).

type OfficeRow = {
  id: string;
  slug: string;
  title: string;
  place: string;
  timezone: string | null;
  changedAt: string;
};

// One instance per process, made on the first build: importing this file creates nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

type CalendarT = BuildCalendarInput['t'];

// The user's locale, falling back to English for a locale with no catalog.
function translatorFor(locale: string): CalendarT {
  i18n ??= createI18n({ lng: 'en' });
  const t = i18n.getFixedT(locale);
  return t as unknown as CalendarT; // the typed t accepts catalog keys only; L-ics passes each key as a plain string
}

function compareText(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/** A date with its proof's source, null when the proof is null. */
function dated(date: string | null, proof: FieldMeta | null | undefined): CalendarDate | null {
  if (date === null) {
    return null;
  }
  return { date, sourceUrl: proof?.sourceUrl ?? null };
}

/**
 * The headline track of an election (L-office-summary): of the tracks closing on the headline
 * date, the earliest known closing time first, then the track name in text order.
 */
function headlineTrack(election: ElectionView): FilingTrack | null {
  const deadline = election.filingDeadline;
  if (deadline === null) {
    return null;
  }
  const closing = election.tracks
    .filter((track) => track.closesOn === deadline.date)
    .sort((a, b) => {
      if (a.closesTime !== b.closesTime) {
        if (a.closesTime === null) {
          return 1;
        }
        if (b.closesTime === null) {
          return -1;
        }
        return compareText(a.closesTime, b.closesTime);
      }
      return compareText(a.track, b.track);
    });
  return closing[0] ?? null;
}

type Dates = Pick<
  CalendarDeclaration,
  'opens' | 'deadline' | 'petition' | 'election' | 'electionExpected'
>;

const NO_DATES: Dates = {
  opens: null,
  deadline: null,
  petition: null,
  election: null,
  electionExpected: false,
};

/** The election days of followed offices one feed holds at most, the nearest first. */
export const CALENDAR_FOLLOWED_OFFICES_MAX = LIMITS.calendarFollowedOffices;

/** An election day that was worked out or estimated: no source states it (D-073, D-942). */
function isExpected(proof: FieldMeta | null | undefined): boolean {
  return (
    proof !== null &&
    proof !== undefined &&
    (proof.confidence === 'low' || proof.derived !== undefined)
  );
}

/** A day or an hour the election's sources differ on is no event (D-1175). */
function datesFromTrack(election: ElectionView, track: FilingTrack): Dates {
  const { opensOn, closesOn, closesTime } = sureWindow(track, election.deadlineConflict);
  const deadline = dated(closesOn, track.fieldMeta.closesOn);
  const { petition } = disputedWindow(election.deadlineConflict);
  return {
    opens: dated(opensOn, track.fieldMeta.opensOn),
    deadline: deadline === null ? null : { ...deadline, closesTime },
    petition: petition ? null : dated(track.petitionDue, track.fieldMeta.petitionDue),
    election: dated(election.electionDate, election.electionDateMeta),
    electionExpected: isExpected(election.electionDateMeta),
  };
}

function datesFromHeadline(election: ElectionView): Dates {
  const headline = headlineTrack(election);
  const opensProof =
    headline !== null && headline.opensOn === election.filingOpens
      ? headline.fieldMeta.opensOn
      : null;
  const petitionProof =
    headline !== null && headline.petitionDue === election.petitionDue
      ? headline.fieldMeta.petitionDue
      : null;
  const { opensOn, closesOn, closesTime } = sureWindow(
    {
      opensOn: election.filingOpens,
      closesOn: election.filingDeadline?.date ?? null,
      closesTime: election.filingDeadline?.time ?? null,
    },
    election.deadlineConflict,
  );
  const deadline = dated(closesOn, headline?.fieldMeta.closesOn ?? null);
  return {
    opens: dated(opensOn, opensProof),
    deadline: deadline === null ? null : { ...deadline, closesTime },
    petition: disputedWindow(election.deadlineConflict).petition
      ? null
      : dated(election.petitionDue, petitionProof),
    election: dated(election.electionDate, election.electionDateMeta),
    electionExpected: isExpected(election.electionDateMeta),
  };
}

/**
 * When the dates a calendar shows of office `o` in jurisdiction `j` last changed: the write time of
 * the office, which every load, revert and scoring that changes them moves on, its change time,
 * which keeps a correction made while a load ran, or the midnight after its latest election day that
 * has passed, when a ballot line moves on to the next election with nothing written.
 */
function datesChangedAt(now: Date): SQL {
  const zone = sql`coalesce(j.timezone, ${FALLBACK_TIME_ZONE})`;
  const dayAfter = sql`((e.election_date + 1)::timestamp at time zone ${zone})`;
  // index: elections_contest_key (office_id prefix)
  return sql`greatest(o.updated_at, o.changed_at, (
    select max(${dayAfter}) from elections e
    where e.office_id = o.id and e.retired_at is null
      and ${dayAfter} <= ${now.toISOString()}::timestamptz))`;
}

type FollowedRow = Omit<CalendarOfficeElection, 'election'> & {
  electionDate: string;
  sourceUrl: string | null;
};

/**
 * The next election day of each office the user follows, by the day in the office's zone: days a
 * source states and that will be held, never one that was only worked out. A retired office and one
 * of `besides`, whose day the user's own declaration already gives, are left out.
 */
async function loadFollowedElections(
  db: Db,
  input: { userId: string; besides: readonly string[]; now: Date },
): Promise<CalendarOfficeElection[]> {
  // index: follows_follower, offices_pkey, jurisdictions_pkey, elections_contest_key (office_id prefix)
  const rows = await db.execute<FollowedRow>(
    sql`select o.id as "officeId", o.title as "officeTitle", o.slug as "officeSlug",
               j.name as "placeName", next.day::text as "electionDate", next."sourceUrl",
               to_char(${datesChangedAt(input.now)} at time zone 'UTC',
                       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "changedAt"
        from follows f
        join offices o on o.id = f.target_id
        join jurisdictions j on j.id = o.jurisdiction_id
        cross join lateral (
          select e.election_date as day,
                 e.field_meta -> 'election_date' ->> 'source_url' as "sourceUrl"
          from elections e
          where e.office_id = o.id
            and e.retired_at is null
            and e.election_date >= (${input.now.toISOString()}::timestamptz
                  at time zone coalesce(j.timezone, ${FALLBACK_TIME_ZONE}))::date
            and e.field_meta -> 'election_date' ->> 'confidence' in ('high', 'medium')
            and e.field_meta -> 'election_date' -> 'derived' is null
            and ${electionStandsSql('e', 'j')}
          order by e.election_date, e.id
          limit 1
        ) next
        where f.follower_id = ${input.userId}::uuid
          and f.target_type = 'office'
          and o.retired_at is null
          and o.id <> all(${sql.param(input.besides)}::uuid[])
        order by next.day, o.id
        limit ${CALENDAR_FOLLOWED_OFFICES_MAX}`,
    'objects',
  );
  return rows.map(({ electionDate, sourceUrl, ...office }) => ({
    ...office,
    election: { date: electionDate, sourceUrl: sendableAddress(sourceUrl) },
  }));
}

/**
 * One calendar holding the events of the given declarations of one user and, when `followerId` is
 * set, the election days of the offices that user follows, built by L-ics in that user's locale.
 */
export async function buildCalendarBody(
  db: Db,
  input: {
    declarations: readonly DeclarationRow[];
    /** The user whose followed offices join the calendar; null for a file of one declaration. */
    followerId: string | null;
    locale: string;
    publicUrl: string;
    /** The display name of the API's brand variant. */
    appName: string;
    now: Date;
    ctx: CivicReadContext;
  },
): Promise<{ body: string; officeSlugs: ReadonlyMap<string, string> }> {
  const officeIds = [...new Set(input.declarations.map((row) => row.officeId))];
  const offices = new Map<string, OfficeRow>();
  if (officeIds.length > 0) {
    // index: offices_pkey, jurisdictions_pkey
    const rows = await db.execute<OfficeRow>(
      sql`select o.id, o.slug, o.title, j.name as place, ${officeZoneSql('j')} as timezone,
                 to_char(${datesChangedAt(input.now)} at time zone 'UTC',
                         'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "changedAt"
          from offices o join jurisdictions j on j.id = o.jurisdiction_id
          where o.id = any(${sql.param(officeIds)}::uuid[])`,
      'objects',
    );
    for (const row of rows) {
      offices.set(row.id, row);
    }
  }
  const contexts = await loadBallotContexts(db, officeIds, input.now);
  const selections = new Map(
    input.declarations.map((row) => {
      const context = contexts.get(row.officeId);
      return [row.id, context === undefined ? null : selectBallot(context, row.ballotLine)];
    }),
  );
  const electionIds = [...selections.values()].flatMap((selection) =>
    selection === null || selection.electionId === null ? [] : [selection.electionId],
  );
  const elections = await loadElectionViews(db, {
    ids: electionIds,
    now: input.now,
    ctx: input.ctx,
  });

  const calendarDeclarations: CalendarDeclaration[] = [];
  const officeSlugs = new Map<string, string>();
  for (const row of input.declarations) {
    const office = offices.get(row.officeId);
    if (office === undefined) {
      continue;
    }
    officeSlugs.set(office.id, office.slug);
    const selection = selections.get(row.id) ?? null;
    let dates = NO_DATES;
    let reports: CalendarReport[] = [];
    if (selection !== null && selection.electionId !== null) {
      const election = elections.get(selection.electionId);
      const kind = selection.trackKind;
      if (election !== undefined) {
        // From the selected track, else from the election's headline columns (L-ics).
        const track =
          kind === null ? undefined : election.tracks.find((item) => item.track === kind);
        dates = track === undefined ? datesFromHeadline(election) : datesFromTrack(election, track);
        const due = await loadRunPlanFinanceReports(db, {
          officeId: row.officeId,
          election: { electionDate: election.electionDate, kind: election.kind },
          now: input.now,
          ctx: input.ctx,
        });
        // A due day the agency's own calendar gives differently is no entry.
        reports = due
          .filter(({ view }) => view.calendarAgrees !== false)
          .map(({ view, changedAt }) => ({
            key: view.key,
            name: view.name,
            date: view.dueOn,
            sourceUrl: view.sourceUrl,
            changedAt: changedAt ?? office.changedAt,
          }));
      }
    }
    calendarDeclarations.push({
      declarationId: row.id,
      officeTitle: office.title,
      officeSlug: office.slug,
      placeName: office.place,
      zone: office.timezone,
      changedAt: office.changedAt,
      ...dates,
      reports,
    });
  }
  const followed =
    input.followerId === null
      ? []
      : await loadFollowedElections(db, {
          userId: input.followerId,
          besides: input.declarations
            .filter((row) =>
              calendarDeclarations.some((d) => d.declarationId === row.id && d.election),
            )
            .map((row) => row.officeId),
          now: input.now,
        });
  const body = buildCalendar({
    t: translatorFor(input.locale),
    appName: input.appName,
    uidHost: uidHost(input.publicUrl),
    officePageBase: input.publicUrl,
    declarations: calendarDeclarations,
    offices: followed,
  });
  return { body, officeSlugs };
}
