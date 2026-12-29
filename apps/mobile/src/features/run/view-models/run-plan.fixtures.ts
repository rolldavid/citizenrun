import type { DeclarationView, OfficeDetail, RunPlan, RunPlanStep } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import { runStateFor } from '@/lib/view-models/run-state';

import { calendarEventsOf } from '../data/calendar-events';

import {
  FIXTURE_RUN_CHECKED_AT,
  FIXTURE_RUN_ELECTION_ID,
  FIXTURE_RUN_SOURCE,
  fixtureDate,
  fixtureInstant,
  fixtureRunDetail,
  fixtureRunForms,
  fixtureRunOffice,
  fixtureRunProof,
  fixtureRunSteps,
} from './run-plan.fixture-data';
import { winSourceOf } from './run-plan.build';
import type { RunPlanFill, RunPlanReady, RunPlanViewModel } from './run-plan.types';

// SCR-office-slug-run's states, each derived from the invented base of run-plan.fixture-data.ts.

type PlanReady = Extract<RunPlanReady, { kind: 'plan' }>;

const OFFICE_HREF = '/office/fixture-county-treasurer';
const BASE_PLAN: RunPlan = fixtureRunDetail.plan;
const BASE_DECLARATION: DeclarationView = fixtureRunDetail.declaration;

function ready(data: RunPlanReady, stale = false): RunPlanViewModel {
  return { status: 'ready', data, refreshing: false, stale };
}

const BASE: PlanReady = {
  kind: 'plan',
  declaration: BASE_DECLARATION,
  plan: BASE_PLAN,
  officeHref: OFFICE_HREF,
  forms: fixtureRunForms.map((form) => ({ form, onOpenOfficial: noop })),
  winSource: winSourceOf(fixtureRunOffice.easeInputs),
  saving: null,
  errorCode: null,
  fill: null,
  calendar: {
    oneTap: true,
    updates: false,
    status: 'idle',
    said: 'idle',
    tally: { added: 0, done: 0, changed: 0, total: 0 },
    events: calendarEventsOf(BASE_PLAN),
    onAdd: noop,
    onDownload: noop,
    subscribeHref: '/settings/calendar',
  },
  push: { supported: true, permission: 'granted', onEnable: noop, onOpenSettings: noop },
  filedSurvey: null,
  onToggleStep: noop,
  onOpenForm: noop,
  onRetryForms: noop,
  onChooseBallotLine: noop,
  onSetPublic: noop,
  onSetNameInAlerts: noop,
  onSetPetition: noop,
  onSetFiled: noop,
  onWithdraw: noop,
  onOpenSource: noop,
  onOpenContact: () => Promise.resolve('opened'),
};

const DATES = BASE.calendar.events.length;

/** The base with another plan; the calendar's dates follow the plan. */
function withPlan(plan: RunPlan, rest: Partial<PlanReady> = {}): PlanReady {
  return {
    ...BASE,
    plan,
    calendar: { ...BASE.calendar, events: calendarEventsOf(plan) },
    ...rest,
  };
}

function withDeclaration(
  changes: Partial<DeclarationView>,
  rest: Partial<PlanReady> = {},
): PlanReady {
  return { ...BASE, declaration: { ...BASE_DECLARATION, ...changes }, ...rest };
}

function financeReport(
  rule: string,
  name: string,
  dueOn: string,
): RunPlan['financeReports'][number] {
  return {
    key: `${rule}-${dueOn.slice(0, 4)}`,
    name,
    dueOn,
    periodStart: null,
    periodEnd: null,
    filedWith: 'state_agency',
    agencyName: 'Fixture Finance Agency',
    citation: 'Fixture Code 1-101',
    sourceUrl: FIXTURE_RUN_SOURCE,
    quote: null,
    calendarSourceUrl: null,
    calendarAgrees: null,
    checkedAt: FIXTURE_RUN_CHECKED_AT,
    confidence: 'medium',
  };
}

/** Every dated step, the deadline, the petition and the calendar moved to `date`. */
function closingOn(plan: RunPlan, date: string): RunPlan {
  const track = plan.track === null ? null : { ...plan.track, closesOn: date, petitionDue: date };
  const election =
    plan.election === null
      ? null
      : {
          ...plan.election,
          filingDeadline:
            plan.election.filingDeadline === null
              ? null
              : { ...plan.election.filingDeadline, date },
          petitionDue: date,
          tracks: track === null ? plan.election.tracks : [track],
        };
  return {
    ...plan,
    track,
    election,
    steps: plan.steps.map((item) =>
      item.deadline === null ? item : { ...item, deadline: { ...item.deadline, date } },
    ),
    petition:
      plan.petition.due === null
        ? plan.petition
        : { ...plan.petition, due: { ...plan.petition.due, date } },
  };
}

/** No election for the line: no track, no dates on the steps. */
function withoutElection(plan: RunPlan): RunPlan {
  return {
    ...plan,
    election: null,
    track: null,
    phase: 'no_election',
    steps: plan.steps.map((item) => ({ ...item, deadline: null, deadlineSource: null })),
    petition: { ...plan.petition, due: null },
  };
}

function fill(changes: Partial<RunPlanFill> = {}): RunPlanFill {
  const declarationForm = fixtureRunForms[0];
  if (declarationForm === undefined) {
    throw new Error('the fixture forms are empty');
  }
  return {
    form: declarationForm,
    remembered: null,
    rememberSupported: true,
    outputs: { preview: true, share: true, print: true, download: false },
    status: 'editing',
    failure: null,
    failureDetail: null,
    onFill: noop,
    onOutput: noop,
    onForget: noop,
    onClose: noop,
    ...changes,
  };
}

const NOT_RUNNING_OFFICE: OfficeDetail = {
  ...fixtureRunOffice,
  viewer: { ...fixtureRunOffice.viewer, running: false, declarationId: null },
};
const NOT_RUNNING_STATE = runStateFor(NOT_RUNNING_OFFICE, true);

const PARTISAN_STEPS: RunPlanStep[] = [
  ...fixtureRunSteps.slice(0, 1),
  {
    id: 'choose_ballot_line',
    order: 2,
    deadline: null,
    deadlineSource: null,
    passed: false,
    done: true,
    doneAt: FIXTURE_RUN_CHECKED_AT,
    formKinds: [],
    note: null,
  },
  ...fixtureRunSteps.slice(1).map((item) => ({ ...item, order: item.order + 1 })),
];

const PARTISAN_PLAN: RunPlan = {
  ...BASE_PLAN,
  ballotLine: 'party:democratic',
  ballotLineOptions: [
    { line: 'party:democratic', electionId: FIXTURE_RUN_ELECTION_ID, available: true },
    { line: 'party:republican', electionId: FIXTURE_RUN_ELECTION_ID, available: true },
    { line: 'independent', electionId: FIXTURE_RUN_ELECTION_ID, available: true },
    { line: 'write_in', electionId: FIXTURE_RUN_ELECTION_ID, available: true },
  ],
  steps: PARTISAN_STEPS,
  eligibility: { ...BASE_PLAN.eligibility, hatchActNotice: true },
};

const PARTISAN_DECLARATION: DeclarationView = {
  ...BASE_DECLARATION,
  office: { ...BASE_DECLARATION.office, partisan: true },
  ballotLine: 'party:democratic',
  stepsDone: 2,
};

const UNKNOWN_PLAN: RunPlan = {
  ...BASE_PLAN,
  phase: 'dates_not_known',
  track:
    BASE_PLAN.track === null
      ? null
      : {
          ...BASE_PLAN.track,
          opensOn: null,
          openingBasis: null,
          closesOn: null,
          closesTime: null,
          petitionOpens: null,
          petitionDue: null,
          feeCents: null,
          signatures: null,
          whereToFile: null,
          fieldMeta: {},
        },
  election:
    BASE_PLAN.election === null
      ? null
      : { ...BASE_PLAN.election, filingOpens: null, filingDeadline: null, petitionDue: null },
  fee: { value: null, meta: null },
  whereToFile: { value: null, meta: null },
  signatures: { required: { value: null, meta: null }, rowsPerSheet: null, sheetsToPrint: null },
  petition: { ...BASE_PLAN.petition, required: null, due: null },
  winNumber: {
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    decidedIn: null,
  },
  costToRun: {
    filingFeeCents: null,
    effort: null,
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  },
  eligibility: { checks: null, hatchActNotice: false },
  steps: BASE_PLAN.steps.map((item) =>
    item.deadlineSource === null
      ? item
      : {
          ...item,
          deadline: null,
          deadlineSource: { field: item.deadlineSource.field, meta: null },
        },
  ),
  lowestConfidence: null,
};

const CONFLICT = [
  {
    track: 'nonpartisan' as const,
    field: 'closes_on',
    computed: { value: fixtureDate(12), ruleCitation: 'ZZ Fixture Code 1-2' },
    scraped: {
      value: fixtureDate(10),
      sourceUrl: FIXTURE_RUN_SOURCE,
      quote: 'Filing closes ten days from now.',
      checkedAt: FIXTURE_RUN_CHECKED_AT,
    },
  },
];

const LINE_UNAVAILABLE_PLAN: RunPlan = withoutElection({
  ...PARTISAN_PLAN,
  ballotLine: 'independent',
  ballotLineOptions: PARTISAN_PLAN.ballotLineOptions.map((option) =>
    option.line === 'independent' ? { ...option, electionId: null, available: false } : option,
  ),
});

export const runPlanLoading = { status: 'loading' } satisfies RunPlanViewModel;

export const runPlanNotRunning = ready({
  kind: 'notRunning',
  office: NOT_RUNNING_OFFICE,
  officeHref: OFFICE_HREF,
  actions: {
    runState: NOT_RUNNING_STATE.runState,
    runUnavailable: NOT_RUNNING_STATE.runUnavailable,
    following: false,
    bookmarked: false,
    onRun: noop,
    onToggleFollow: noop,
    onToggleBookmark: noop,
  },
}) satisfies RunPlanViewModel;

export const runPlanOpen = ready({
  ...withPlan({
    ...BASE_PLAN,
    costToRun: {
      ...BASE_PLAN.costToRun,
      notarizationCents: 1000,
      campaignFundsChildcare: {
        allowed: true,
        citation: 'ZZ Fixture Code 1-1',
        quote: 'Campaign funds may be used for child care.',
      },
    },
    trainingLinks: [
      {
        name: 'Fixture Candidate School',
        url: 'https://example.test/training',
        scope: 'ZZ',
        cost: 'Free',
      },
    ],
  }),
  declaration: { ...BASE_DECLARATION, stepsDone: 1 },
}) satisfies RunPlanViewModel;

export const runPlanSoon = ready(
  withPlan(closingOn(BASE_PLAN, fixtureDate(5))),
) satisfies RunPlanViewModel;

export const runPlanNotOpen = ready(
  withPlan(
    (() => {
      const later = closingOn(BASE_PLAN, fixtureDate(30));
      return {
        ...later,
        phase: 'not_open_yet' as const,
        track: later.track === null ? null : { ...later.track, opensOn: fixtureDate(9) },
        election:
          later.election === null ? null : { ...later.election, filingOpens: fixtureDate(9) },
        winNumber: { ...later.winNumber, votesEstimated: true },
      };
    })(),
    { winSource: null },
  ),
) satisfies RunPlanViewModel;

export const runPlanNoElection = ready(
  withPlan(withoutElection(BASE_PLAN)),
) satisfies RunPlanViewModel;

/** A run for an office whose government ended (D-1111): the notice, the office and the way to stop. */
export const runPlanGovernmentEnded = (() => {
  const data = withPlan(withoutElection(BASE_PLAN));
  const { declaration } = data;
  return ready({
    ...data,
    declaration: {
      ...declaration,
      office: {
        ...declaration.office,
        endedOn: fixtureDate(-20),
        nextElection: null,
        filingDeadline: null,
        filingStatus: 'no_election',
      },
    },
  });
})() satisfies RunPlanViewModel;

const GOVERNMENT_ENDS_ON = {
  value: fixtureDate(160),
  meta: fixtureRunProof('The village is dissolved on that day.'),
};

/** A run for an office whose government has a last day on file, after the election (D-1111). */
export const runPlanGovernmentEnds = ready(
  withPlan({ ...BASE_PLAN, governmentEndsOn: GOVERNMENT_ENDS_ON }),
) satisfies RunPlanViewModel;

/** The same with no election before that day. */
export const runPlanGovernmentEndsNoElection = ready(
  withPlan({ ...withoutElection(BASE_PLAN), governmentEndsOn: GOVERNMENT_ENDS_ON }),
) satisfies RunPlanViewModel;

export const runPlanDeadlinePassed = ready(
  withPlan(
    (() => {
      const passed = closingOn(BASE_PLAN, fixtureDate(-3));
      return {
        ...passed,
        phase: 'closed' as const,
        steps: passed.steps.map((item) =>
          item.deadline === null ? item : { ...item, passed: true },
        ),
      };
    })(),
  ),
) satisfies RunPlanViewModel;

export const runPlanAllUnknown = ready(
  withPlan(UNKNOWN_PLAN, { winSource: null }),
) satisfies RunPlanViewModel;

export const runPlanConflict = ready(
  withPlan({
    ...BASE_PLAN,
    deadlineConflict: CONFLICT,
    election:
      BASE_PLAN.election === null ? null : { ...BASE_PLAN.election, deadlineConflict: CONFLICT },
  }),
) satisfies RunPlanViewModel;

/** The clerk of the town, whom the caution under the deadline sends a person to. */
export const runPlanElectionOffice = ready(
  withPlan({
    ...BASE_PLAN,
    electionOffice: {
      desk: 'clerk',
      place: { name: 'Fixture Wren town', kind: 'township', state: 'WI' },
      phone: '(336) 555-2368',
      pageUrl: 'https://www.wrentown.example/clerk',
      sourceUrl: 'https://www.wrentown.example/clerk',
      checkedOn: '2026-12-20',
    },
  }),
) satisfies RunPlanViewModel;

export const runPlanPartisan = ready(
  withPlan(PARTISAN_PLAN, { declaration: PARTISAN_DECLARATION }),
) satisfies RunPlanViewModel;

export const runPlanLineUnavailable = ready(
  withPlan(LINE_UNAVAILABLE_PLAN, {
    declaration: {
      ...PARTISAN_DECLARATION,
      ballotLine: 'independent',
      electionId: null,
      electionDate: null,
    },
  }),
) satisfies RunPlanViewModel;

export const runPlanNoForms = ready({ ...BASE, forms: [] }) satisfies RunPlanViewModel;

export const runPlanFormsLoading = ready({ ...BASE, forms: 'loading' }) satisfies RunPlanViewModel;

export const runPlanFormsError = ready({ ...BASE, forms: 'error' }) satisfies RunPlanViewModel;

export const runPlanFill = ready({ ...BASE, fill: fill() }) satisfies RunPlanViewModel;

export const runPlanFillFilled = ready({
  ...BASE,
  fill: fill({
    status: 'filled',
    remembered: {
      name: 'Dana Fixture',
      address: '100 Fixture Street, Wren, ZZ 00000',
      office: null,
      district: null,
      election_date: null,
      party: null,
    },
  }),
}) satisfies RunPlanViewModel;

export const runPlanFillTooLong = ready({
  ...BASE,
  fill: fill({
    status: 'editing',
    failure: 'value_too_long',
    failureDetail: { source: 'name', maxLength: 40 },
  }),
}) satisfies RunPlanViewModel;

export const runPlanFillChanged = ready({
  ...BASE,
  fill: fill({ status: 'failed', failure: 'changed' }),
}) satisfies RunPlanViewModel;

export const runPlanPublic = ready(
  withDeclaration({ isPublic: true, announcedAt: fixtureInstant(-1), publicListed: true }),
) satisfies RunPlanViewModel;

export const runPlanPublicRefused = ready({
  ...BASE,
  errorCode: 'public_limit',
}) satisfies RunPlanViewModel;

export const runPlanHidden = ready(
  withDeclaration({
    isPublic: true,
    announcedAt: fixtureInstant(-3),
    hiddenAt: fixtureInstant(-1),
    publicListed: false,
  }),
) satisfies RunPlanViewModel;

export const runPlanPushOffer = ready({
  ...BASE,
  push: { ...BASE.push, permission: 'undetermined' },
}) satisfies RunPlanViewModel;

export const runPlanPushBlocked = ready({
  ...BASE,
  push: { ...BASE.push, permission: 'blocked' },
}) satisfies RunPlanViewModel;

export const runPlanWeb = ready({
  ...BASE,
  push: { ...BASE.push, supported: false, permission: 'unsupported' },
  calendar: { ...BASE.calendar, oneTap: false, updates: false },
}) satisfies RunPlanViewModel;

export const runPlanCalendarAdded = ready({
  ...BASE,
  calendar: {
    ...BASE.calendar,
    status: 'added',
    said: 'added',
    tally: { added: DATES, done: DATES, changed: 0, total: DATES },
    updates: false,
  },
}) satisfies RunPlanViewModel;

export const runPlanCalendarPartial = ready({
  ...BASE,
  calendar: {
    ...BASE.calendar,
    status: 'partial',
    said: 'partial',
    tally: { added: 2, done: 2, changed: 0, total: DATES },
  },
}) satisfies RunPlanViewModel;

export const runPlanCalendarChanged = ready({
  ...BASE,
  calendar: {
    ...BASE.calendar,
    status: 'changed',
    said: 'changed',
    tally: { added: 0, done: DATES - 1, changed: 1, total: DATES },
  },
}) satisfies RunPlanViewModel;

export const runPlanCalendarAlready = ready({
  ...BASE,
  calendar: {
    ...BASE.calendar,
    status: 'already',
    said: 'already',
    tally: { added: 0, done: DATES, changed: 0, total: DATES },
  },
}) satisfies RunPlanViewModel;

/** Android, where the app corrects its own events. */
export const runPlanCalendarUnchecked = ready({
  ...BASE,
  calendar: { ...BASE.calendar, status: 'unchecked', said: 'unchecked', updates: true },
}) satisfies RunPlanViewModel;

/** The plan's own report dates among its dates, one of them disputed, and a day only expected. */
export const runPlanReports = ready(
  withPlan({
    ...BASE_PLAN,
    election:
      BASE_PLAN.election === null
        ? null
        : {
            ...BASE_PLAN.election,
            electionDateMeta: {
              ...fixtureRunProof(null, 'low'),
              derived: { rule: 'result_cycle', inputCount: 2 },
            },
          },
    financeReports: [
      financeReport('zz_quarterly', 'Quarterly report', fixtureDate(24)),
      {
        ...financeReport('zz_pre_general', 'Pre-general report', fixtureDate(100)),
        calendarSourceUrl: `${FIXTURE_RUN_SOURCE}/calendar`,
        calendarAgrees: false,
        confidence: 'low',
      },
    ],
  }),
) satisfies RunPlanViewModel;

export const runPlanCalendarBlocked = ready({
  ...BASE,
  calendar: { ...BASE.calendar, status: 'blocked', said: 'blocked' },
}) satisfies RunPlanViewModel;

export const runPlanSaving = ready({ ...BASE, saving: 'public' }) satisfies RunPlanViewModel;

export const runPlanEnded = ready(
  withDeclaration({ endedAt: fixtureInstant(-1) }, { errorCode: 'declaration_ended' }),
) satisfies RunPlanViewModel;

export const runPlanNotFound = {
  status: 'error',
  code: 'not_found',
  onRetry: noop,
} satisfies RunPlanViewModel;

export const runPlanError = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
} satisfies RunPlanViewModel;

export const runPlanOffline = { status: 'offline', onRetry: noop } satisfies RunPlanViewModel;

export const runPlanStale = ready(BASE, true) satisfies RunPlanViewModel;

/** The open plan's ready data, for the states drawn over it. */
function openPlan(): PlanReady {
  const vm: RunPlanViewModel = runPlanOpen;
  if (vm.status !== 'ready' || vm.data.kind !== 'plan') {
    throw new Error('expected the plan');
  }
  return vm.data;
}

// The filing question right after the runner ticked "I filed".
export const runPlanFiledSurvey = (() => {
  const open = openPlan();
  return ready({
    ...open,
    declaration: { ...open.declaration, filed: true },
    plan: { ...open.plan, filed: true },
    filedSurvey: { open: true, onAnswer: noop },
  });
})() satisfies RunPlanViewModel;

// The filing question once after an approved claim linked the plan to a candidacy.
export const runPlanClaimApproved = (() => {
  const open = openPlan();
  return ready({
    ...open,
    declaration: {
      ...open.declaration,
      candidacyId: '01890000-0000-7000-8000-000000000171',
      filed: false,
    },
    filedSurvey: { open: true, onAnswer: noop },
  });
})() satisfies RunPlanViewModel;

// The open plan with every name, place, count and figure at its longest.
export const runPlanLongText = (() => {
  const open = openPlan();
  const { declaration, plan } = open;
  const whereToFile = `${LONG_TEXT.placeName} Board of Elections, 100 Fixture Street`;
  const track =
    plan.track === null
      ? null
      : {
          ...plan.track,
          feeCents: LONG_NUMBERS.moneyCents,
          signatures: LONG_NUMBERS.count,
          whereToFile,
        };
  return ready({
    ...open,
    ...withPlan({
      ...plan,
      track,
      election:
        plan.election === null || track === null
          ? plan.election
          : { ...plan.election, tracks: [track] },
      eligibility: {
        ...plan.eligibility,
        checks:
          plan.eligibility.checks?.map((check) =>
            check.kind === 'residency'
              ? {
                  ...check,
                  value: `resident of ${LONG_TEXT.placeName} for one year before filing`,
                }
              : check,
          ) ?? null,
      },
      whereToFile: { ...plan.whereToFile, value: whereToFile },
      fee: { ...plan.fee, value: LONG_NUMBERS.moneyCents },
      signatures: {
        required: { ...plan.signatures.required, value: LONG_NUMBERS.count },
        rowsPerSheet: 10,
        sheetsToPrint: Math.ceil(LONG_NUMBERS.count / 10),
      },
      petition: {
        ...plan.petition,
        required: LONG_NUMBERS.count,
        collected: LONG_NUMBERS.count,
      },
      costToRun: {
        ...plan.costToRun,
        filingFeeCents: LONG_NUMBERS.moneyCents,
        effort:
          plan.costToRun.effort === null
            ? null
            : { ...plan.costToRun.effort, costCents: LONG_NUMBERS.moneyCents },
        notarizationCents: LONG_NUMBERS.moneyCents,
      },
      winNumber: {
        ...plan.winNumber,
        votesToWin: LONG_NUMBERS.votes,
        votesLow: LONG_NUMBERS.votes,
        votesHigh: LONG_NUMBERS.votes,
      },
      trainingLinks: plan.trainingLinks.map((link) => ({ ...link, url: LONG_TEXT.url })),
    }),
    declaration: {
      ...declaration,
      office: {
        ...declaration.office,
        title: LONG_TEXT.officeTitle,
        jurisdiction: { ...declaration.office.jurisdiction, name: LONG_TEXT.placeName },
        district: { ...declaration.office.district, name: LONG_TEXT.placeName },
        filingFeeCents: LONG_NUMBERS.moneyCents,
        signaturesRequired: LONG_NUMBERS.count,
        votesToWin: LONG_NUMBERS.votes,
        votesLow: LONG_NUMBERS.votes,
        votesHigh: LONG_NUMBERS.votes,
      },
      petition:
        declaration.petition === null
          ? null
          : { ...declaration.petition, collected: LONG_NUMBERS.count },
    },
  });
})() satisfies RunPlanViewModel;
