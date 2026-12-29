import { formsForDeclaration, officeZoneSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { addDays, runPlanTemplate, TRAINING_LINKS } from '@citizenrun/rules';
import {
  assertNever,
  EffortSchema,
  fieldFamily,
  fieldMetaEntries,
  filingWindowState,
  GENERIC_ANCHOR_FALLBACK,
  genericRunPlanTemplate,
  localDateTimeIn,
  partisanStepHolds,
  readPlanState,
  standingWindow,
  toFieldMeta,
  trackDispute,
} from '@citizenrun/shared';
import type {
  BallotLine,
  Confidence,
  ElectionOfficeView,
  ElectionView,
  FieldMeta,
  FilingTrack,
  RunFinanceReportView,
  RunPlan,
  RunPlanStep,
  RunPlanTemplate,
  RunPlanTemplateStep,
  Sourced,
  TrackKind,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { loadElectionViews } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { electionOfficeRowsSql, electionOfficeView } from '../offices/election-office.ts';
import type { ElectionOfficeRow } from '../offices/election-office.ts';
import { filingStatusFor } from '../offices/filing-status.ts';
import { ballotOptions, loadBallotContext, selectBallot } from './ballot-select.ts';
import { loadRunPlanFinanceReports } from './finance-reports.ts';
import type { BallotContext, BallotSelection } from './ballot-select.ts';
import { sheetsToPrint } from './petition.ts';

// L-run-plan: the RunPlan of one declaration, built on request from the track its ballot line
// selects. The loader reads; the assembler is pure; nothing is written (rule 5 is syncElectionId's).

/** What the plan reads of the declaration. */
export type RunPlanDeclaration = {
  id: string;
  officeId: string;
  ballotLine: BallotLine | null;
  planState: unknown;
};

/** The template in force for a state, office type and track on a date; runPlanTemplate by default. */
export type TemplateLookup = (
  state: string,
  officeTypeId: string,
  track: TrackKind | null,
  on: string,
) => RunPlanTemplate | null;

/** What the plan reads of the office. */
export type RunPlanOffice = {
  id: string;
  state: string;
  officeTypeId: string;
  partisan: boolean | null;
  timezone: string | null;
  signaturesRequired: Sourced<number>;
  filingFeeCents: Sourced<number>;
  whereToFile: Sourced<string>;
  /** The last day of its government while it has not come; null once it has. */
  governmentEndsOn: Sourced<string>;
  eligibility: RunPlan['eligibility']['checks'];
  effort: RunPlan['costToRun']['effort'];
  winNumber: RunPlan['winNumber'];
  electionOffice: ElectionOfficeView | null;
};

/** Everything assembleRunPlan reads. */
export type RunPlanContext = {
  declaration: RunPlanDeclaration;
  office: RunPlanOffice;
  ballot: BallotContext;
  selection: BallotSelection;
  election: ElectionView | null;
  rowsPerSheet: number | null;
  /** The selected election's report deadlines (loadRunPlanFinanceReports). */
  financeReports: RunFinanceReportView[];
};

type StoredEligibility = {
  kind: NonNullable<RunPlan['eligibility']['checks']>[number]['kind'];
  value: string;
  quote?: string | null;
  source_url?: string | null;
  confidence: Confidence;
};

type OfficeDbRow = {
  id: string;
  state: string;
  office_type_id: string;
  partisan: boolean | null;
  signatures_required: number | null;
  filing_fee_cents: number | string | null;
  where_to_file: string | null;
  field_meta: unknown;
  eligibility: StoredEligibility[] | null;
  effort: unknown;
  votes_to_win: number | null;
  votes_low: number | null;
  votes_high: number | null;
  votes_estimated: boolean | null;
  decided_in: 'primary' | 'general' | null;
  timezone: string | null;
  government_ends_on: string | null;
  government_ends_meta: unknown;
  election_office: ElectionOfficeRow[];
};

/** `offices.effort` with `costCents` the stored `dollars` unchanged, which holds integer cents (PB-05). */
function effortOf(stored: unknown): RunPlanOffice['effort'] {
  if (stored === null || stored === undefined) {
    return null;
  }
  const parsed = EffortSchema.safeParse(stored);
  if (!parsed.success) {
    throw new Error('A stored effort value does not parse.');
  }
  return {
    hours: parsed.data.hours,
    costCents: parsed.data.dollars,
    assumptions: parsed.data.assumptions.map((item) => ({
      key: item.key,
      value: item.value,
      unit: item.unit,
    })),
  };
}

// A bigint column comes back from node-postgres as text.
function cents(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

async function loadRunPlanOffice(
  db: Db | Tx,
  officeId: string,
  now: Date,
  ctx: CivicReadContext,
): Promise<RunPlanOffice> {
  // index: offices_pkey, jurisdictions_pkey, and electionOfficeRowsSql's
  const rows = await db.execute<OfficeDbRow>(
    sql`select o.id, o.state::text as state, o.office_type_id, o.partisan, o.signatures_required,
               o.filing_fee_cents, o.where_to_file, o.field_meta, o.eligibility, o.effort,
               o.votes_to_win, o.votes_low, o.votes_high, o.votes_estimated, o.decided_in,
               ${officeZoneSql('j')} as timezone, j.ended_on::text as government_ends_on,
               j.field_meta -> 'ended_on' as government_ends_meta,
               array(select to_jsonb(e) from (${electionOfficeRowsSql({ officeId, now })}) e) as election_office
        from offices o
        join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = ${officeId}`,
    'objects',
  );
  const [row] = rows;
  if (row === undefined) {
    throw new Error('The declaration names an office that does not exist.');
  }
  const signaturesRequired = row.signatures_required;
  const filingFeeCents = cents(row.filing_fee_cents);
  const whereToFile = row.where_to_file;
  const { entries, invalid } = fieldMetaEntries(
    row.field_meta,
    [
      ['signaturesRequired', 'signatures_required', signaturesRequired],
      ['filingFeeCents', 'filing_fee_cents', filingFeeCents],
      ['whereToFile', 'where_to_file', whereToFile],
    ],
    { table: 'offices', now },
  );
  for (const column of invalid) {
    ctx.log.warn('civic.field_meta_invalid', { column });
  }
  const endsOn =
    row.government_ends_on !== null &&
    row.government_ends_on > localDateTimeIn(row.timezone, now).date
      ? row.government_ends_on
      : null;
  const endsMeta =
    endsOn === null || row.government_ends_meta === null
      ? null
      : toFieldMeta(row.government_ends_meta, {
          family: fieldFamily('jurisdictions', 'ended_on'),
          now,
        });
  if (endsOn !== null && endsMeta === null) {
    ctx.log.warn('civic.field_meta_invalid', { column: 'ended_on' });
  }
  return {
    id: row.id,
    state: row.state,
    officeTypeId: row.office_type_id,
    partisan: row.partisan,
    timezone: row.timezone,
    // A null value has no proof.
    signaturesRequired: {
      value: signaturesRequired,
      meta: signaturesRequired === null ? null : (entries.signaturesRequired ?? null),
    },
    filingFeeCents: {
      value: filingFeeCents,
      meta: filingFeeCents === null ? null : (entries.filingFeeCents ?? null),
    },
    whereToFile: {
      value: whereToFile,
      meta: whereToFile === null ? null : (entries.whereToFile ?? null),
    },
    governmentEndsOn: { value: endsOn, meta: endsMeta },
    eligibility:
      row.eligibility === null
        ? null
        : row.eligibility.map((item) => ({
            kind: item.kind,
            value: item.value,
            quote: item.quote ?? null,
            sourceUrl: item.source_url ?? null,
            confidence: item.confidence,
          })),
    effort: effortOf(row.effort),
    winNumber: {
      votesToWin: row.votes_to_win,
      votesLow: row.votes_low,
      votesHigh: row.votes_high,
      votesEstimated: row.votes_estimated,
      decidedIn: row.decided_in,
    },
    electionOffice: electionOfficeView(row.election_office),
  };
}

function rowsPerSheetOf(fieldMap: Record<string, unknown> | null): number | null {
  if (fieldMap === null) {
    return null;
  }
  // The stored map keeps its snake_case keys.
  const value = fieldMap['rows_per_sheet'];
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
}

/** The reads of L-run-plan: the office with its election office, the ballot context (unless given), the selected election, its report deadlines and the petition form. */
export async function loadRunPlanContext(
  db: Db | Tx,
  declaration: RunPlanDeclaration,
  now: Date,
  ctx: CivicReadContext,
  ballot?: BallotContext,
): Promise<RunPlanContext> {
  const [office, ballotContext, forms] = await Promise.all([
    loadRunPlanOffice(db, declaration.officeId, now, ctx),
    ballot ?? loadBallotContext(db, declaration.officeId, now),
    formsForDeclaration(db, declaration.id),
  ]);
  const selection = selectBallot(ballotContext, declaration.ballotLine);
  const electionId = selection.electionId;
  const election =
    electionId === null
      ? null
      : ((await loadElectionViews(db, { ids: [electionId], now, ctx })).get(electionId) ?? null);
  const financeReports = await loadRunPlanFinanceReports(db, {
    officeId: declaration.officeId,
    election:
      election === null ? null : { electionDate: election.electionDate, kind: election.kind },
    now,
    ctx,
  });
  const petitionForm = forms.find((form) => form.kind === 'petition');
  return {
    declaration,
    office,
    ballot: ballotContext,
    selection,
    election,
    rowsPerSheet: petitionForm === undefined ? null : rowsPerSheetOf(petitionForm.fieldMap),
    financeReports: financeReports.map((report) => report.view),
  };
}

type AnchorField = NonNullable<RunPlanStep['deadlineSource']>['field'];
type TrackDateField = Exclude<AnchorField, 'election_date'>;

// The FilingTrack key of each track date column.
const TRACK_DATE_KEYS = {
  opens_on: 'opensOn',
  closes_on: 'closesOn',
  petition_opens: 'petitionOpens',
  petition_due: 'petitionDue',
} as const satisfies Record<TrackDateField, keyof FilingTrack & keyof FilingTrack['fieldMeta']>;

const CONFIDENCE_RANK: Readonly<Record<Confidence, number>> = { low: 0, medium: 1, high: 2 };

/**
 * A headline can come from just one track of the next election (PIPE-deadlines step 3).
 * It carries no route ID. Keep the office overview before a line is chosen, but never
 * turn another route's numbers or address into instructions for a selected line.
 */
function canUseOfficeHeadline(ctx: RunPlanContext): boolean {
  const { ballot, declaration, election, selection } = ctx;
  if (selection.trackKind === null) {
    // A saved line can disappear after an update. That is not an undecided candidacy.
    return (
      declaration.ballotLine === null && (ballot.partisan === true || !election?.tracks.length)
    );
  }
  // A write-in declaration does not share the ordinary nomination requirements,
  // even when no ordinary filing route is published for the upcoming election.
  if (selection.trackKind === 'write_in') return false;
  const [first, second] = ballot.upcoming;
  // The ballot loader orders by date. Multiple contests on the first day can have
  // different parties and filing rules even when both tracks have the same kind.
  return (
    election !== null &&
    first !== undefined &&
    first.electionDate !== second?.electionDate &&
    first.id === ballot.nextElectionId &&
    first.id === selection.electionId &&
    first.id === election.id &&
    first.electionDate === election.electionDate &&
    first.kind === election.kind &&
    first.party === election.party &&
    first.trackKinds.length === 1 &&
    first.trackKinds[0] === selection.trackKind &&
    election.tracks.length === 1 &&
    election.tracks[0]?.track === selection.trackKind
  );
}

/** Keep value and proof together, including a sourced zero or an unknown. */
function trackOrOffice<T>(
  trackValue: T | null | undefined,
  trackMeta: FieldMeta | undefined,
  office: Sourced<T> | null,
): Sourced<T> {
  if (trackValue === null || trackValue === undefined) {
    return office ?? { value: null, meta: null };
  }
  return { value: trackValue, meta: trackMeta ?? null };
}

function lowestOf(values: ReadonlyArray<Confidence | null | undefined>): Confidence | null {
  let lowest: Confidence | null = null;
  for (const value of values) {
    if (value === null || value === undefined) {
      continue;
    }
    if (lowest === null || CONFIDENCE_RANK[value] < CONFIDENCE_RANK[lowest]) {
      lowest = value;
    }
  }
  return lowest;
}

/** The RunPlan of a loaded context, in 03b's step order. Pure: it reads no clock but `now` and writes nothing. */
export function assembleRunPlan(
  ctx: RunPlanContext,
  now: Date,
  templateFor: TemplateLookup = runPlanTemplate,
): RunPlan {
  const { declaration, office, ballot, selection, election } = ctx;
  const zone = office.timezone;
  const planState = readPlanState(declaration.planState);

  // 1. Today in the office's zone; the selected track and the incumbent track beside it.
  const today = localDateTimeIn(zone, now).date;
  const track =
    selection.trackKind === null
      ? null
      : (election?.tracks.find((item) => item.track === selection.trackKind) ?? null);
  const incumbentTrack = election?.tracks.find((item) => item.track === 'incumbent') ?? null;

  // 2. The state's template, else the generic one (D-415).
  const found = templateFor(office.state, office.officeTypeId, track?.track ?? null, today);
  const isGeneric = found === null;
  const template = found ?? genericRunPlanTemplate(office.state);

  // 3. A missing track field stays unknown if the office headline could be from another route.
  const headline = canUseOfficeHeadline(ctx) ? office : null;
  const signatures = trackOrOffice(
    track?.signatures,
    track?.fieldMeta.signatures,
    headline?.signaturesRequired ?? null,
  );
  const fee = trackOrOffice(
    track?.feeCents,
    track?.fieldMeta.feeCents,
    headline?.filingFeeCents ?? null,
  );
  const whereToFile = trackOrOffice(
    track?.whereToFile,
    track?.fieldMeta.whereToFile,
    headline?.whereToFile ?? null,
  );

  // 4. Steps. The ballot-line step asks the runner to pick a line, so it is kept only where the
  // plan's picker is drawn, a partisan office with more than one line (06b block 3), and never on a
  // top-two election, where every line selects the one nonpartisan track (D-959).
  const ballotLineOptions = ballotOptions(ballot);
  const holds = (when: RunPlanTemplateStep['when']): boolean => {
    switch (when) {
      case 'always':
        return true;
      case 'partisan':
        // Not on a nonpartisan-only election, where the line chooses nothing (D-959).
        return (
          ballotLineOptions.length > 1 &&
          partisanStepHolds(
            office.partisan,
            election === null ? null : election.tracks.map((item) => item.track),
          )
        );
      case 'signatures':
        return signatures.value !== null && signatures.value > 0;
      case 'fee':
        return fee.value !== null && fee.value > 0;
      default:
        return assertNever(when);
    }
  };
  const dateOf = (field: AnchorField): { date: string | null; meta: FieldMeta | null } => {
    if (field === 'election_date') {
      return { date: election?.electionDate ?? null, meta: election?.electionDateMeta ?? null };
    }
    if (track === null) {
      return { date: null, meta: null };
    }
    const key = TRACK_DATE_KEYS[field];
    return { date: track[key], meta: track.fieldMeta[key] ?? null };
  };
  // The window filing is called open or closed by: the last day a source gives.
  const standing =
    track === null
      ? { opensOn: null, closesOn: null, closesTime: null }
      : standingWindow(
          { opensOn: track.opensOn, closesOn: track.closesOn, closesTime: track.closesTime },
          trackDispute(track, election?.deadlineConflict),
        );
  const steps: RunPlanStep[] = template.steps
    .filter((step) => holds(step.when))
    .map((step, index) => {
      const stored = planState.steps[step.id];
      const base = {
        id: step.id,
        order: index + 1,
        done: stored?.done ?? false,
        doneAt: stored?.doneAt ?? null,
        formKinds: [...step.formKinds],
        note:
          step.note === null
            ? null
            : {
                quote: step.note.quote,
                sourceUrl: step.note.sourceUrl,
                ruleCitation: step.note.ruleCitation,
              },
      };
      if (step.anchor === null) {
        return { ...base, deadline: null, deadlineSource: null, passed: false };
      }
      let field: AnchorField = step.anchor;
      let anchored = dateOf(field);
      // The generic template's "petition_due, else closes_on"; a state template never falls back.
      const fallback = GENERIC_ANCHOR_FALLBACK[step.id];
      if (isGeneric && anchored.date === null && fallback !== undefined) {
        field = fallback;
        anchored = dateOf(field);
      }
      if (anchored.date === null) {
        return {
          ...base,
          deadline: null,
          deadlineSource: { field, meta: null },
          passed: false,
        };
      }
      const deadline = {
        date: addDays(anchored.date, step.offsetDays),
        // The closing hour belongs to closes_on itself, never to a day offset from it.
        time: field === 'closes_on' && step.offsetDays === 0 ? (track?.closesTime ?? null) : null,
        timezone: zone,
      };
      const last = field === 'closes_on' ? standing.closesOn : null;
      return {
        ...base,
        deadline,
        deadlineSource: { field, meta: anchored.meta },
        // With its closing hour, by the rule of the phase (L-filing-window-state).
        passed:
          filingWindowState(
            {
              opensOn: null,
              closesOn: last === null ? deadline.date : addDays(last, step.offsetDays),
              closesTime: deadline.time === null ? null : standing.closesTime,
              zone,
            },
            now,
          ).state === 'closed',
      };
    });

  // 5. Phase: the track's window, else the election's status, else no election.
  let phase: RunPlan['phase'];
  if (election === null) {
    phase = 'no_election';
  } else if (track !== null) {
    phase = filingStatusFor({ ...standing, openingBasis: track.openingBasis, zone }, now);
  } else {
    phase = election.filingStatus;
  }

  // 6. The rest of RunPlan.
  return {
    declarationId: declaration.id,
    generatedAt: now.toISOString(),
    state: office.state,
    ballotLine: declaration.ballotLine,
    ballotLineOptions,
    election,
    track,
    incumbentTrack,
    phase,
    eligibility: { checks: office.eligibility, hatchActNotice: office.partisan === true },
    steps,
    governmentEndsOn: office.governmentEndsOn,
    whereToFile,
    electionOffice: office.electionOffice,
    fee,
    signatures: {
      required: signatures,
      rowsPerSheet: ctx.rowsPerSheet,
      sheetsToPrint: sheetsToPrint(signatures.value, ctx.rowsPerSheet),
    },
    petition: {
      required: signatures.value,
      collected: planState.petition?.collected ?? null,
      updatedAt: planState.petition?.updatedAt ?? null,
      due:
        track?.petitionDue == null ? null : { date: track.petitionDue, time: null, timezone: zone },
    },
    costToRun: {
      filingFeeCents: fee.value,
      effort: office.effort,
      notarizationCents: template.notarizationCents,
      requiredAdsCents: template.requiredAdsCents,
      campaignFundsChildcare:
        template.campaignFundsChildcare === null ? null : { ...template.campaignFundsChildcare },
    },
    winNumber: { ...office.winNumber },
    trainingLinks: TRAINING_LINKS.map((link) => ({
      name: link.name,
      url: link.url,
      scope: link.scope,
      cost: link.cost,
    })),
    deadlineConflict: election?.deadlineConflict ?? null,
    lowestConfidence: lowestOf([
      track?.confidence,
      whereToFile.meta?.confidence,
      fee.meta?.confidence,
      signatures.meta?.confidence,
    ]),
    noticeKey: 'common:confirmBeforeFiling',
    filed: planState.filed,
    financeReports: ctx.financeReports,
  };
}

/** The RunPlan of one declaration (L-run-plan); reads five times at most and writes nothing. */
export async function buildRunPlan(
  db: Db | Tx,
  declaration: RunPlanDeclaration,
  now: Date,
  ctx: CivicReadContext,
  options?: { ballot?: BallotContext; templateFor?: TemplateLookup },
): Promise<RunPlan> {
  const context = await loadRunPlanContext(db, declaration, now, ctx, options?.ballot);
  return assembleRunPlan(context, now, options?.templateFor);
}
