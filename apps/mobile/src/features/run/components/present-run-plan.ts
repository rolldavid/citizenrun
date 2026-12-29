import type { CardContext } from '@citizenrun/cards';
import {
  daysUntil,
  deadlineFlag,
  districtTitle,
  filingStanding,
  filingWindowState,
  formatDate,
  formatLocalTime,
  formatMoney,
  formatNumber,
  partyLabel,
} from '@citizenrun/shared';
import type {
  BallotLine,
  FieldMeta,
  FilingTrack,
  FilingWindowInput,
  FormView,
  RunPlan,
  RunPlanStep,
  TFunction,
} from '@citizenrun/shared';

import { calendarEventKey } from '@/features/run/view-models/calendar-event-key';
import type {
  FormFillValues,
  FormSource,
  RunCalendarEvent,
  RunCalendarTexts,
  RunPlanReady,
} from '@/features/run/view-models/run-plan.types';
import type { CalendarListProps } from '@/ui/components/calendar-list';
import type { ChecklistStepProps } from '@/ui/components/checklist-step';
import type { PetitionTrackerProps } from '@/ui/components/petition-tracker';
import { toDisplayValue } from '@/ui/display-value';
import type { DisplayValue } from '@/ui/display-value';
import {
  deadlineDate,
  deadlineInputOfElection,
  deadlineInputOfTrack,
  sourceDomain,
  sourceLine,
} from '@/ui/present';
import type { DeadlineInput, EligibilityCheck, SourceProof } from '@/ui/present';

// SCR-office-slug-run: the words of the run plan. Pure: each takes `t` and the locale and time it
// formats for, and reads no clock.

export type PresentCtx = CardContext;
export type PlanData = Extract<RunPlanReady, { kind: 'plan' }>;
/** What a person said of one requirement. Kept on the device, in the screen's state only. */
export type EligibilityAnswer = 'meets' | 'check' | 'notSure';

/** The days left at which a step's date is flagged (C-ChecklistStep). */
const FLAG_FROM_DAYS = 7;
const PARTY_LINE = 'party:';
const FORM_SOURCES = [
  'name',
  'address',
  'office',
  'district',
  'election_date',
  'party',
] as const satisfies readonly FormSource[];

function kebab(value: string): string {
  return value.replaceAll('_', '-');
}

/** The radio value of a ballot line. A line is found back by matching the options, never by parsing this. */
export function ballotLineOptionValue(line: BallotLine | null): string {
  if (line === null) {
    return 'nonpartisan';
  }
  if (line.startsWith(PARTY_LINE)) {
    return `party-${kebab(line.slice(PARTY_LINE.length))}`;
  }
  return kebab(line);
}

const STEP_ID = 'run.step';

export function stepTestId(stepId: string): string {
  return `${STEP_ID}-${kebab(stepId)}`;
}

export function stepTitle(stepId: string, t: TFunction, line: BallotLine | null = null): string {
  switch (stepId) {
    case 'check_eligibility':
      return t('run:steps.checkEligibility.title');
    case 'choose_ballot_line':
      if (line === 'write_in') return t('run:steps.writeInRoute.title');
      return t('run:steps.chooseBallotLine.title');
    case 'collect_signatures':
      return t('run:steps.collectSignatures.title');
    case 'prepare_declaration':
      if (line === 'write_in') return t('run:steps.writeInPapers.title');
      return t('run:steps.prepareDeclaration.title');
    case 'pay_filing_fee':
      return t('run:steps.payFilingFee.title');
    case 'file_paperwork':
      return t('run:steps.filePaperwork.title');
    case 'confirm_on_ballot':
      if (line === 'write_in') return t('run:steps.writeInStatus.title');
      return t('run:steps.confirmOnBallot.title');
    case 'register_committee':
      return t('run:steps.registerCommittee.title');
    default:
      // A step a newer server sends.
      return t('run:steps.other.title');
  }
}

export function stepBody(stepId: string, t: TFunction, line: BallotLine | null = null): string {
  switch (stepId) {
    case 'check_eligibility':
      return t('run:steps.checkEligibility.body');
    case 'choose_ballot_line':
      if (line === 'write_in') return t('run:steps.writeInRoute.body');
      return t('run:steps.chooseBallotLine.body');
    case 'collect_signatures':
      return t('run:steps.collectSignatures.body');
    case 'prepare_declaration':
      if (line === 'write_in') return t('run:steps.writeInPapers.body');
      return t('run:steps.prepareDeclaration.body');
    case 'pay_filing_fee':
      return t('run:steps.payFilingFee.body');
    case 'file_paperwork':
      if (line === 'write_in') return t('run:steps.filePaperwork.writeInBody');
      return t('run:steps.filePaperwork.body');
    case 'confirm_on_ballot':
      if (line === 'write_in') return t('run:steps.writeInStatus.body');
      return t('run:steps.confirmOnBallot.body');
    case 'register_committee':
      return t('run:steps.registerCommittee.body');
    default:
      return t('run:steps.other.body');
  }
}

/**
 * A step's date as C-ChecklistStep draws it: null for a step with no date, the unknown words for a
 * date nobody knows, and a flag while filing is open and seven days or fewer remain. The hour is said
 * only where the source states one, in its own zone.
 */
export function stepDeadline(
  step: RunPlanStep,
  filingOpen: boolean,
  t: TFunction,
  ctx: PresentCtx,
): ChecklistStepProps['deadline'] {
  if (step.deadlineSource === null) {
    return null;
  }
  const { deadline } = step;
  if (deadline === null) {
    return { text: t('run:steps.dateUnknown'), flagLabel: null };
  }
  const date = deadlineDate(deadline.date, deadline.timezone, ctx);
  const window = {
    opensOn: null,
    closesOn: deadline.date,
    closesTime: deadline.time,
    zone: deadline.timezone,
  };
  // The plan can outlast the hour on an open screen.
  if (step.passed || filingWindowState(window, ctx.now).state === 'closed') {
    return { text: t('run:steps.wasDue', { date }), flagLabel: null };
  }
  const days = daysUntil(deadline.date, deadline.timezone, ctx.now);
  const flagged = filingOpen && days >= 0 && days <= FLAG_FROM_DAYS;
  const text =
    deadline.time !== null && deadline.timezone !== null
      ? t('run:steps.dueAt', {
          date,
          time: formatLocalTime(deadline.time, deadline.timezone, t),
        })
      : flagged && days === 0 && deadline.time === null
        ? t('run:steps.dueNoHour', { date })
        : t('run:steps.due', { date });
  return { text, flagLabel: flagged ? deadlineFlag(days, t) : null };
}

/** The words of a ballot line. A party is named by L-party-label, never by its key. */
export function lineLabel(line: BallotLine | null, t: TFunction): string {
  if (line === null) {
    return t('run:line.nonpartisan');
  }
  if (line.startsWith(PARTY_LINE)) {
    return t('run:line.party', { party: partyLabel(line.slice(PARTY_LINE.length), t) });
  }
  return line === 'write_in' ? t('run:line.writeIn') : t('run:line.independent');
}

/** What C-EligibilityRow shows of a requirement: the person's own answer, never a verdict. */
export function eligibilityRow(
  check: EligibilityCheck,
  answer: EligibilityAnswer | undefined,
  t: TFunction,
): { status: 'meets' | 'check' | 'unknown'; statusLabel: string } {
  switch (answer) {
    case 'meets':
      return { status: 'meets', statusLabel: t('run:eligibility.meets') };
    case 'check':
      return { status: 'check', statusLabel: t('run:eligibility.check') };
    case 'notSure':
      return { status: 'check', statusLabel: t('run:eligibility.notSure') };
    case undefined:
      return check.quote === null && check.sourceUrl === null && check.confidence === 'low'
        ? { status: 'unknown', statusLabel: t('run:eligibility.noSource') }
        : { status: 'check', statusLabel: t('run:eligibility.unanswered') };
  }
}

type DatePartOptions = {
  date: Date;
  formatParams: {
    date: {
      month?: 'long';
      year?: 'numeric';
      weekday?: 'short';
      day?: 'numeric';
      timeZone: 'UTC';
    };
  };
};
/** `t` as i18next's datetime formatter takes it: a Date and the parts to print. */
type DatePartT = (key: string, options: DatePartOptions) => string;

/** The month, the weekday and the day of a calendar date, read at UTC from its parsed parts. */
function dateWords(
  iso: string,
  translate: TFunction,
): { month: string; weekday: string; day: string } {
  const [year, month, day] = iso.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    throw new RangeError('Not a calendar date.');
  }
  // Never `new Date('YYYY-MM-DD')`: the parts are placed at UTC and read at UTC.
  const date = new Date(Date.UTC(year, month - 1, day));
  const t = translate as unknown as DatePartT;
  const monthOptions: DatePartOptions = {
    date,
    formatParams: { date: { month: 'long', year: 'numeric', timeZone: 'UTC' } },
  };
  const weekdayOptions: DatePartOptions = {
    date,
    formatParams: { date: { weekday: 'short', timeZone: 'UTC' } },
  };
  const dayOptions: DatePartOptions = {
    date,
    formatParams: { date: { day: 'numeric', timeZone: 'UTC' } },
  };
  return {
    month: t('run:calendar.month', monthOptions),
    weekday: t('run:calendar.weekday', weekdayOptions),
    day: t('run:calendar.day', dayOptions),
  };
}

function calendarEventName(event: RunCalendarEvent, t: TFunction): string {
  switch (event.kind) {
    case 'opens':
      return t('run:calendar.opens');
    case 'deadline':
      return t('run:calendar.deadline');
    case 'petition':
      return t('run:calendar.petition');
    case 'election':
      return t('run:calendar.election');
    case 'report':
      return t('run:calendar.report', { report: event.report?.name ?? '' });
  }
}

/** What is said under a day: its closing time, or that the day is not sure. */
function calendarEventNote(event: RunCalendarEvent, t: TFunction): string | null {
  if (event.expected === true) {
    return t('run:calendar.expected');
  }
  if (event.report?.disputed === true) {
    return t('run:calendar.reportDisputed');
  }
  // A time the source does not state is never shown.
  return event.kind === 'deadline' && event.closesTime !== null && event.timezone !== null
    ? t('run:calendar.closesAt', { time: formatLocalTime(event.closesTime, event.timezone, t) })
    : null;
}

/** The plan's dates as C-CalendarList takes them: in date order, under their months. */
export function presentCalendarMonths(
  events: readonly RunCalendarEvent[],
  t: TFunction,
  // The calendar prints whole dates, so the time is not read; the context keeps the presenters alike.
  _ctx: PresentCtx,
): CalendarListProps['months'] {
  // A `YYYY-MM-DD` string sorts as its date does.
  const ordered = [...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  type Month = { id: string; label: string; days: CalendarListProps['months'][number]['days'] };
  const months: (Omit<Month, 'days'> & { days: Month['days'][number][] })[] = [];
  for (const event of ordered) {
    const words = dateWords(event.date, t);
    const id = event.date.slice(0, 7);
    let month = months.at(-1);
    if (month?.id !== id) {
      month = { id, label: words.month, days: [] };
      months.push(month);
    }
    month.days.push({
      id: calendarEventKey(event),
      day: words.day,
      weekday: words.weekday,
      event: calendarEventName(event, t),
      note: calendarEventNote(event, t),
      // A link that is not https is read as no link.
      href: sourceDomain(event.sourceUrl) === null ? null : event.sourceUrl,
    });
  }
  return months;
}

function calendarEventTitle(
  event: RunCalendarEvent,
  office: string,
  place: string,
  t: TFunction,
): string {
  switch (event.kind) {
    case 'opens':
      return t('calendar:events.opens', { office, place });
    case 'deadline':
      return t('calendar:events.deadline', { office, place });
    case 'petition':
      return t('calendar:events.petition', { office, place });
    case 'election':
      return t('calendar:events.election', { office, place });
    case 'report':
      return t('calendar:events.report', { report: event.report?.name ?? '', office, place });
  }
}

/** The titles and notes of the device's calendar events, worded as the calendar file words them (L-ics). */
export function presentCalendarTexts(
  input: { events: readonly RunCalendarEvent[]; officeTitle: string; placeName: string },
  t: TFunction,
): RunCalendarTexts {
  const caution = t('common:confirmBeforeFiling');
  const byKey: Record<string, { title: string; notes: string }> = {};
  for (const event of input.events) {
    const title = calendarEventTitle(event, input.officeTitle, input.placeName, t);
    const key = calendarEventKey(event);
    if (event.kind !== 'deadline') {
      const unsure =
        event.expected === true
          ? `${t('calendar:expectedDay')}\n`
          : event.report?.disputed === true
            ? `${t('calendar:reportDisputed')}\n`
            : '';
      byKey[key] = { title, notes: `${unsure}${caution}` };
      continue;
    }
    const closing =
      event.closesTime !== null
        ? t('calendar:closesAt', { time: formatLocalTime(event.closesTime, event.timezone, t) })
        : t('calendar:closingTimeNotKnown');
    byKey[key] = { title, notes: `${closing}\n${caution}` };
  }
  return { ownCalendarName: t('common:device.calendar.ownCalendarName'), byKey };
}

/** C-PetitionTracker's words: the count, the need and the date the signatures are due. */
export function presentPetition(
  plan: RunPlan,
  t: TFunction,
  ctx: PresentCtx,
): Omit<PetitionTrackerProps, 'onEdit' | 'testID'> {
  // The runner's own tally, not civic data: one they never entered is a count of none.
  const count = plan.petition.collected ?? 0;
  const needed = toDisplayValue(plan.signatures.required, (value) =>
    formatNumber(value, ctx.locale),
  );
  const { due } = plan.petition;
  const date = due === null ? null : deadlineDate(due.date, due.timezone, ctx);
  const collected = formatNumber(count, ctx.locale);
  let label: string;
  if (needed.text === null) {
    label =
      date === null
        ? t('run:petition.unknown', { collected })
        : t('run:petition.unknownDue', { collected, date });
  } else if (needed.about) {
    label =
      date === null
        ? t('run:petition.about', { collected, needed: needed.text })
        : t('run:petition.aboutDue', { collected, needed: needed.text, date });
  } else {
    label =
      date === null
        ? t('run:petition.known', { collected, needed: needed.text })
        : t('run:petition.knownDue', { collected, needed: needed.text, date });
  }
  return {
    collected: count,
    needed,
    neededCount: plan.signatures.required.value,
    label,
    dueLine: date === null ? null : t('run:petition.due', { date }),
    editLabel: t('run:petition.edit'),
  };
}

/** A form's row: its title, its lines (never joined into one string) and what its button does. */
export function presentFormRow(
  form: FormView,
  t: TFunction,
  ctx: PresentCtx,
): { title: string; lines: readonly string[]; action: 'fill' | 'open' } {
  const lines = [
    t('run:forms.checked', { date: formatDate(form.preparedOn, ctx.locale, 'medium') }),
  ];
  if (form.kind === 'petition' && form.sheetsToPrint !== null) {
    lines.push(t('run:forms.sheets', { count: form.sheetsToPrint }));
  }
  return {
    title: form.title,
    lines,
    action: form.status === 'fillable' && form.fieldMap !== null ? 'fill' : 'open',
  };
}

/** One entry per source the form asks for, in the order the map first names each, with its tightest limit. */
export function formFields(
  fieldMap: NonNullable<FormView['fieldMap']>,
): readonly { source: FormSource; maxLength: number | null }[] {
  const fields: { source: FormSource; maxLength: number | null }[] = [];
  for (const field of fieldMap.fields) {
    const known = fields.find((entry) => entry.source === field.source);
    if (known === undefined) {
      fields.push({ source: field.source, maxLength: field.maxLength });
    } else if (field.maxLength !== null) {
      known.maxLength =
        known.maxLength === null ? field.maxLength : Math.min(known.maxLength, field.maxLength);
    }
  }
  return fields;
}

/**
 * What the form sheet's fields hold when it opens: the office, the district, the election date and
 * the party from the plan, and the name and address the device remembers. Only sources the form asks
 * for are filled.
 */
export function formInitialValues(
  input: {
    fields: readonly { source: FormSource }[];
    data: Pick<PlanData, 'declaration' | 'plan'>;
    remembered: FormFillValues | null;
  },
  t: TFunction,
  ctx: PresentCtx,
): Readonly<Record<FormSource, string>> {
  const { declaration, plan } = input.data;
  const line = plan.ballotLine;
  const electionDate = plan.election?.electionDate ?? null;
  const from: Record<FormSource, string> = {
    name: input.remembered?.name ?? '',
    address: input.remembered?.address ?? '',
    office: declaration.office.title,
    district: districtTitle(declaration.office.district.name),
    election_date: electionDate === null ? '' : formatDate(electionDate, ctx.locale, 'long'),
    // Only a party line has a party.
    party:
      line !== null && line.startsWith(PARTY_LINE)
        ? partyLabel(line.slice(PARTY_LINE.length), t)
        : '',
  };
  const asked = new Set(input.fields.map((field) => field.source));
  const values: Record<FormSource, string> = {
    name: '',
    address: '',
    office: '',
    district: '',
    election_date: '',
    party: '',
  };
  for (const source of FORM_SOURCES) {
    if (asked.has(source)) {
      values[source] = from[source];
    }
  }
  return values;
}

/** What `pdf.fill` takes: every source, null where the form does not ask for it or nothing is typed. */
export function toFillValues(
  typed: Readonly<Record<FormSource, string>>,
  fields: readonly { source: FormSource }[],
): FormFillValues {
  const asked = new Set(fields.map((field) => field.source));
  const valueOf = (source: FormSource): string | null => {
    const text = typed[source].trim();
    return asked.has(source) && text !== '' ? text : null;
  };
  return {
    name: valueOf('name'),
    address: valueOf('address'),
    office: valueOf('office'),
    district: valueOf('district'),
    election_date: valueOf('election_date'),
    party: valueOf('party'),
  };
}

/**
 * The source row under the votes to win: the host and the day it was checked, in the words of a
 * page's source line, or the host alone for a source checked at no known time.
 */
export function winSourceText(
  winSource: { url: string; checkedAt: string | null },
  t: TFunction,
  ctx: PresentCtx,
): string {
  if (winSource.checkedAt === null) {
    return sourceDomain(winSource.url) ?? t('run:steps.sourceNotKnown');
  }
  // The line reads the link and the date only; the entry carries no confidence, and none is drawn.
  const proof: SourceProof = {
    sourceUrl: winSource.url,
    checkedAt: winSource.checkedAt,
    quote: null,
    ruleCitation: null,
    confidence: 'low',
  };
  return sourceLine(proof, t, ctx);
}

/** The proof of a track's closing date: the date's own, else the track's. */
export function trackClosesProof(track: FilingTrack): SourceProof {
  return (
    track.fieldMeta.closesOn ?? {
      sourceUrl: track.sourceUrl,
      quote: track.quote,
      confidence: track.confidence,
      checkedAt: track.checkedAt,
      ruleCitation: track.ruleCitation,
    }
  );
}

/**
 * The filing window the plan counts to, with the proof of its closing date and any conflict: the
 * line's own track, else the election's headline window. Null with no next election known.
 */
export function planDeadline(
  data: Pick<PlanData, 'declaration' | 'plan'>,
): Pick<DeadlineInput, 'window' | 'proof' | 'conflict'> | null {
  const { declaration, plan } = data;
  if (plan.election === null) {
    return null;
  }
  if (plan.track !== null) {
    return {
      ...deadlineInputOfTrack(plan.track),
      proof: trackClosesProof(plan.track),
      conflict: plan.deadlineConflict,
    };
  }
  return {
    ...deadlineInputOfElection(plan.election, declaration.office),
    conflict: plan.deadlineConflict,
  };
}

/** Every day of the plan that can pass while it is open: the filing window's and each step's. */
export function planWindows(data: Pick<PlanData, 'declaration' | 'plan'>): FilingWindowInput[] {
  const deadline = planDeadline(data);
  return [
    ...(deadline === null ? [] : [deadline.window]),
    ...data.plan.steps.flatMap((step) =>
      step.deadline === null
        ? []
        : [
            {
              opensOn: null,
              closesOn: step.deadline.date,
              closesTime: step.deadline.time,
              zone: step.deadline.timezone,
            },
          ],
    ),
  ];
}

/** Where the plan's filing stands: closed once its hour has passed, whatever the answer said. */
export function planPhase(
  data: Pick<PlanData, 'declaration' | 'plan'>,
  now: Date,
): RunPlan['phase'] {
  const deadline = planDeadline(data);
  return deadline !== null && filingStanding(deadline.window, now).state === 'closed'
    ? 'closed'
    : data.plan.phase;
}

/** Whether filing is open on the plan's line: only then are days to file counted. */
export function planFilingOpen(data: Pick<PlanData, 'declaration' | 'plan'>, now: Date): boolean {
  const deadline = planDeadline(data);
  return deadline !== null && filingStanding(deadline.window, now).state === 'open';
}

export type TrackFact = { key: string; label: string; value: DisplayValue };

/** A filing track's dates, fee and signatures as facts, each "not known yet" where it has no value. */
export function presentTrackFacts(
  track: FilingTrack,
  t: TFunction,
  ctx: PresentCtx,
): readonly TrackFact[] {
  const { fieldMeta, timezone } = track;
  const closes = (date: string): string => {
    const day = deadlineDate(date, timezone, ctx);
    return track.closesTime !== null && timezone !== null
      ? t('run:track.closesValueAt', {
          date: day,
          time: formatLocalTime(track.closesTime, timezone, t),
        })
      : day;
  };
  return [
    {
      key: 'opensOn',
      label: t('run:track.opens'),
      value: toDisplayValue({ value: track.opensOn, meta: fieldMeta.opensOn ?? null }, (date) =>
        deadlineDate(date, timezone, ctx),
      ),
    },
    {
      key: 'closesOn',
      label: t('run:track.closes'),
      value: toDisplayValue({ value: track.closesOn, meta: fieldMeta.closesOn ?? null }, closes),
    },
    {
      key: 'feeCents',
      label: t('run:track.fee'),
      value: feeValue({ value: track.feeCents, meta: fieldMeta.feeCents ?? null }, t, ctx),
    },
    {
      key: 'signatures',
      label: t('run:track.signatures'),
      value: toDisplayValue(
        { value: track.signatures, meta: fieldMeta.signatures ?? null },
        (count) => formatNumber(count, ctx.locale),
      ),
    },
  ];
}

/** A filing fee as a fact: its amount, and the words for a fee of nothing. */
export function feeValue(
  fee: { value: number | null; meta: FieldMeta | null },
  t: TFunction,
  ctx: PresentCtx,
): DisplayValue {
  return toDisplayValue(fee, (cents) =>
    cents === 0 ? t('office:filing.noFee') : formatMoney(cents, ctx.locale),
  );
}

type Assumption = NonNullable<RunPlan['costToRun']['effort']>['assumptions'][number];

/**
 * One assumption of the cost estimate, in the office page's words. Null for one this build has no
 * words for and for one with no value to state: the fee's own fact says a fee nobody knows.
 */
export function assumptionSentence(
  entry: Assumption,
  t: TFunction,
  ctx: PresentCtx,
): string | null {
  const { value } = entry;
  if (value === null) {
    return null;
  }
  const number = formatNumber(value, ctx.locale);
  switch (entry.key) {
    case 'conversations_per_vote':
      return t('office:effort.conversationsPerVote', { value: number });
    case 'conversations_per_hour':
      return t('office:effort.conversationsPerHour', { value: number });
    case 'paperwork_hours':
      return t('office:effort.paperworkHours', { value: number });
    case 'dollars_per_vote':
      return t('office:effort.dollarsPerVote', { amount: formatMoney(value, ctx.locale) });
    case 'dollars_floor':
      return t('office:effort.dollarsFloor', { amount: formatMoney(value, ctx.locale) });
    case 'filing_fee':
      return t('office:effort.filingFee', { amount: formatMoney(value, ctx.locale) });
    default:
      return null;
  }
}

/** The label of a form field, by the source it fills. */
export function formSourceLabel(source: FormSource, t: TFunction): string {
  switch (source) {
    case 'name':
      return t('forms:sources.name');
    case 'address':
      return t('forms:sources.address');
    case 'office':
      return t('forms:sources.office');
    case 'district':
      return t('forms:sources.district');
    case 'election_date':
      return t('forms:sources.electionDate');
    case 'party':
      return t('forms:sources.party');
  }
}

/** The id part of a form field: its source in kebab-case. */
export function formSourceId(source: FormSource): string {
  return kebab(source);
}
