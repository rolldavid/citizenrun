import type { Db } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE, createI18n } from '@citizenrun/shared';
import type { ElectionView, FieldMeta, FilingTrack } from '@citizenrun/shared';
import { buildCalendar } from '@citizenrun/shared/calendar';
import type {
  BuildCalendarInput,
  CalendarDate,
  CalendarDeclaration,
} from '@citizenrun/shared/calendar';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { loadElectionViews } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { loadBallotContexts, selectBallot } from '../run/ballot-select.ts';
import type { DeclarationRow } from '../run/own-declaration.ts';
import { uidHost } from './calendar-token.ts';

// The calendar body of one user's declarations (L-ics input). Only the office, its place and the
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

type Dates = Pick<CalendarDeclaration, 'opens' | 'deadline' | 'petition' | 'election'>;

const NO_DATES: Dates = { opens: null, deadline: null, petition: null, election: null };

function datesFromTrack(election: ElectionView, track: FilingTrack): Dates {
  const deadline = dated(track.closesOn, track.fieldMeta.closesOn);
  return {
    opens: dated(track.opensOn, track.fieldMeta.opensOn),
    deadline: deadline === null ? null : { ...deadline, closesTime: track.closesTime },
    petition: dated(track.petitionDue, track.fieldMeta.petitionDue),
    election: dated(election.electionDate, election.electionDateMeta),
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
  const filing = election.filingDeadline;
  const deadline =
    filing === null ? null : dated(filing.date, headline?.fieldMeta.closesOn ?? null);
  return {
    opens: dated(election.filingOpens, opensProof),
    deadline:
      deadline === null || filing === null ? null : { ...deadline, closesTime: filing.time },
    petition: dated(election.petitionDue, petitionProof),
    election: dated(election.electionDate, election.electionDateMeta),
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

/** One calendar holding the events of the given declarations of one user, built by L-ics in that user's locale. */
export async function buildCalendarBody(
  db: Db,
  input: {
    declarations: readonly DeclarationRow[];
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
      sql`select o.id, o.slug, o.title, j.name as place, j.timezone,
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
    if (selection !== null && selection.electionId !== null) {
      const election = elections.get(selection.electionId);
      const kind = selection.trackKind;
      if (election !== undefined) {
        // From the selected track, else from the election's headline columns (L-ics).
        const track =
          kind === null ? undefined : election.tracks.find((item) => item.track === kind);
        dates = track === undefined ? datesFromHeadline(election) : datesFromTrack(election, track);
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
    });
  }
  const body = buildCalendar({
    t: translatorFor(input.locale),
    appName: input.appName,
    uidHost: uidHost(input.publicUrl),
    officePageBase: input.publicUrl,
    declarations: calendarDeclarations,
  });
  return { body, officeSlugs };
}
