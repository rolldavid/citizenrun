import type { DeclarationDetail, OfficeDetail } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetRunMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { calendarFake } from '@/test/platform/calendar';
import { queryClientFake } from '@/test/platform/query-client';
import { finishCelebration, sayYes } from '@/test/run';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { calendarEventsOf } from '../data/calendar-events';

import {
  FIXTURE_RUN_CHECKED_AT,
  FIXTURE_RUN_DECLARATION_ID,
  fixtureRunDetail,
  fixtureRunForms,
  fixtureRunOffice,
} from './run-plan.fixture-data';
import type { RunPlanReady, RunPlanViewModel } from './run-plan.types';
import { useRunPlanViewModel } from './use-run-plan-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The office feature's index also exports its screen. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// hook of these tests draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a data test loads no asset');
  },
}));

type Plan = Extract<RunPlanReady, { kind: 'plan' }>;

const SLUG = fixtureRunOffice.slug;
const ID = FIXTURE_RUN_DECLARATION_ID;
const OFFICE_PATH = `/v1/offices/${SLUG}`;
const DECLARATION_PATH = `/v1/declarations/${ID}`;
const FORMS_PATH = `/v1/declarations/${ID}/forms`;
const RUN_PATH = `/v1/offices/${fixtureRunOffice.id}/run`;
const OFFICE_HREF = `/office/${SLUG}`;
const NOT_RUNNING: OfficeDetail = {
  ...fixtureRunOffice,
  viewer: { ...fixtureRunOffice.viewer, running: false, declarationId: null },
};

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  setSessionPresence('present');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetRunMoment();
  resetSessionPresence();
});

type Replies = {
  office?: StubReply;
  declaration?: StubReply;
  patch?: StubRoute['reply'];
  extra?: readonly StubRoute[];
};

/** The office, the declaration and its forms as the fixtures hold them, changed only where given. */
function answer(replies: Replies = {}): void {
  stub.use([
    ...(replies.extra ?? []),
    { method: 'GET', path: OFFICE_PATH, reply: replies.office ?? json(200, fixtureRunOffice) },
    {
      method: 'GET',
      path: DECLARATION_PATH,
      reply: replies.declaration ?? json(200, fixtureRunDetail),
    },
    {
      method: 'GET',
      path: FORMS_PATH,
      reply: json(200, { items: fixtureRunForms, nextCursor: null }),
    },
    {
      method: 'PATCH',
      path: DECLARATION_PATH,
      reply: replies.patch ?? json(200, fixtureRunDetail),
    },
    { method: 'DELETE', path: DECLARATION_PATH, reply: { kind: 'empty', status: 204 } },
  ]);
}

function mount() {
  return renderHookWithClient(() => useRunPlanViewModel(SLUG));
}

function readyData(vm: RunPlanViewModel): RunPlanReady {
  if (vm.status !== 'ready') {
    throw new Error(`the view-model is ${vm.status}`);
  }
  return vm.data;
}

function planOf(vm: RunPlanViewModel): Plan {
  const data = readyData(vm);
  if (data.kind !== 'plan') {
    throw new Error('the view-model is not the plan');
  }
  return data;
}

/** Waits for the plan with its forms loaded. */
async function loadedPlan(result: { current: RunPlanViewModel }): Promise<void> {
  await waitFor(() => {
    expect(Array.isArray(planOf(result.current).forms)).toBe(true);
  });
}

function described(request: RecordedRequest): string {
  return `${request.method} ${request.path}`;
}

function writes(): RecordedRequest[] {
  return stub.requests.filter((request) => request.method !== 'GET');
}

describe('useRunPlanViewModel', () => {
  it('loads the plan through the office', async () => {
    answer();
    const { result } = mount();
    expect(result.current.status).toBe('loading');
    await loadedPlan(result);
    const plan = planOf(result.current);
    expect(plan.declaration.id).toBe(ID);
    expect(plan.plan).toEqual(fixtureRunDetail.plan);
    expect(plan.officeHref).toBe(OFFICE_HREF);
    expect(plan.forms).not.toBe('loading');
    expect(Array.isArray(plan.forms) ? plan.forms.map((entry) => entry.form.id) : []).toEqual(
      fixtureRunForms.map((form) => form.id),
    );
    expect(plan.filedSurvey).toMatchObject({ open: false });
    expect(stub.requests.map(described)).toEqual([
      `GET ${OFFICE_PATH}`,
      `GET ${DECLARATION_PATH}`,
      `GET ${FORMS_PATH}`,
    ]);
  });

  it('not running', async () => {
    answer({ office: json(200, NOT_RUNNING) });
    const { result } = mount();
    await waitFor(() => {
      expect(readyData(result.current).kind).toBe('notRunning');
    });
    const data = readyData(result.current);
    if (data.kind !== 'notRunning') throw new Error('not the notRunning state');
    expect(data.actions.runState).toBe('idle');
    expect(data.actions.runUnavailable).toBeNull();
    expect(data.officeHref).toBe(OFFICE_HREF);
    expect(data.office.id).toBe(fixtureRunOffice.id);
    expect(stub.requests.some((request) => request.path.startsWith('/v1/declarations'))).toBe(
      false,
    );
  });

  it('Run from the plan page shows the plan in place', async () => {
    answer({
      office: json(200, NOT_RUNNING),
      // The plan is read from the Run's answer; the declaration's own GET is never answered.
      declaration: { kind: 'hang' },
      extra: [{ method: 'POST', path: RUN_PATH, reply: json(201, fixtureRunDetail) }],
    });
    const { result } = mount();
    await waitFor(() => {
      expect(readyData(result.current).kind).toBe('notRunning');
    });
    const data = readyData(result.current);
    if (data.kind !== 'notRunning') throw new Error('not the notRunning state');
    act(() => {
      data.actions.onRun();
    });
    // The page stands as it is behind the question, and while the server is asked.
    expect(readyData(result.current).kind).toBe('notRunning');
    await sayYes();
    finishCelebration();
    await waitFor(() => {
      expect(planOf(result.current).declaration.id).toBe(fixtureRunDetail.declaration.id);
    });
    expect(stub.requests.filter((request) => request.path === RUN_PATH)).toHaveLength(1);
    expect(routerCalls).toEqual([]);
  });

  it('an unknown office', async () => {
    answer({ office: apiError(404, 'not_found') });
    const { result } = mount();
    await waitFor(() => {
      expect(result.current).toMatchObject({ status: 'error', code: 'not_found' });
    });
    expect(stub.requests.some((request) => request.path.startsWith('/v1/declarations'))).toBe(
      false,
    );
  });

  it('a declaration the office still names but the API does not know reads the office again once', async () => {
    answer({ declaration: apiError(404, 'not_found') });
    const { result } = mount();
    await waitFor(() => {
      expect(result.current).toMatchObject({ status: 'error', code: 'not_found' });
    });
    await waitFor(() => {
      expect(stub.requests.filter((request) => request.path === OFFICE_PATH)).toHaveLength(2);
    });
    expect(result.current).toMatchObject({ status: 'error', code: 'not_found' });
  });

  it('each writer sends its change', async () => {
    answer();
    const { result } = mount();
    await loadedPlan(result);
    const cases: [(plan: Plan) => void, Plan['saving'], unknown][] = [
      [
        (plan) => {
          plan.onToggleStep('collect_signatures', true);
        },
        'step',
        { steps: { collect_signatures: true } },
      ],
      [
        (plan) => {
          plan.onChooseBallotLine('independent');
        },
        'ballotLine',
        { ballotLine: 'independent' },
      ],
      [
        (plan) => {
          plan.onSetPublic(true);
        },
        'public',
        { isPublic: true },
      ],
      [
        (plan) => {
          plan.onSetNameInAlerts(true);
        },
        'alerts',
        { nameInAlerts: true },
      ],
      [
        (plan) => {
          plan.onSetPetition(70);
        },
        'petition',
        { petitionCollected: 70 },
      ],
      [
        (plan) => {
          plan.onSetFiled(true);
        },
        'filed',
        { filed: true },
      ],
    ];
    for (const [call, saving, body] of cases) {
      const before = writes().length;
      act(() => {
        call(planOf(result.current));
      });
      expect(planOf(result.current).saving).toBe(saving);
      await waitFor(() => {
        expect(planOf(result.current).saving).toBeNull();
      });
      const sent = writes().slice(before);
      expect(sent.map((request) => [described(request), request.body])).toEqual([
        [`PATCH ${DECLARATION_PATH}`, body],
      ]);
    }
    expect(planOf(result.current).errorCode).toBeNull();
  });

  it('withdraw', async () => {
    answer();
    const { result } = mount();
    await loadedPlan(result);
    act(() => {
      planOf(result.current).onWithdraw();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'dismissTo', path: OFFICE_HREF }]);
    });
    expect(writes().map(described)).toEqual([`DELETE ${DECLARATION_PATH}`]);
    expect(calendarFake.calls).toContainEqual({
      op: 'removeDeclarationEvents',
      declarationId: ID,
    });
  });

  it('offline disables writes', async () => {
    answer();
    const { result } = mount();
    await loadedPlan(result);
    act(() => {
      queryClientFake.setOnline(false);
    });
    await waitFor(() => {
      expect(result.current).toMatchObject({ status: 'ready', stale: true });
    });
    const plan = planOf(result.current);
    act(() => {
      plan.onToggleStep('collect_signatures', true);
      plan.onChooseBallotLine('independent');
      plan.onSetPublic(true);
      plan.onSetNameInAlerts(true);
      plan.onSetPetition(70);
      plan.onSetFiled(true);
      plan.onWithdraw();
    });
    expect(planOf(result.current).saving).toBeNull();
    expect(writes()).toEqual([]);
    expect(routerCalls).toEqual([]);
  });

  it("the calendar is the plan's dates", async () => {
    answer();
    const { result } = mount();
    await loadedPlan(result);
    const { calendar } = planOf(result.current);
    expect(calendar.events).toEqual(calendarEventsOf(fixtureRunDetail.plan));
    expect(calendar.events.length).toBeGreaterThan(0);
    expect(calendar.subscribeHref).toBe('/settings/calendar');
  });

  it('the votes to win source comes from the office', async () => {
    answer();
    const first = mount();
    await loadedPlan(first.result);
    expect(planOf(first.result.current).winSource).toEqual({
      url: 'https://example.test/elections',
      checkedAt: FIXTURE_RUN_CHECKED_AT,
    });
    expect(stub.requests.map(described)).toEqual([
      `GET ${OFFICE_PATH}`,
      `GET ${DECLARATION_PATH}`,
      `GET ${FORMS_PATH}`,
    ]);
    first.unmount();

    const estimates: OfficeDetail[] = [
      {
        ...fixtureRunOffice,
        easeInputs: fixtureRunOffice.easeInputs.map((entry) => ({
          ...entry,
          sourceUrl: null,
        })),
      },
      { ...fixtureRunOffice, easeInputs: null },
    ];
    for (const office of estimates) {
      first.client.clear();
      answer({ office: json(200, office) });
      const next = mount();
      await loadedPlan(next.result);
      expect(planOf(next.result.current).winSource).toBeNull();
      next.unmount();
    }
  });

  it('no ballot line in anything but the PATCH body', async () => {
    const marker = 'party:zzmarker';
    const marked: DeclarationDetail = {
      declaration: { ...fixtureRunDetail.declaration, ballotLine: marker },
      plan: {
        ...fixtureRunDetail.plan,
        ballotLine: marker,
        ballotLineOptions: [
          { line: marker, electionId: fixtureRunDetail.plan.election.id, available: true },
          { line: 'independent', electionId: null, available: true },
        ],
      },
    };
    answer({ declaration: json(200, marked), patch: json(200, marked) });
    const { result } = mount();
    await loadedPlan(result);
    expect(planOf(result.current).plan.ballotLine).toBe(marker);
    act(() => {
      planOf(result.current).onToggleStep('collect_signatures', true);
    });
    await waitFor(() => {
      expect(planOf(result.current).saving).toBeNull();
    });
    act(() => {
      planOf(result.current).onChooseBallotLine(marker);
    });
    await waitFor(() => {
      expect(planOf(result.current).saving).toBeNull();
    });
    for (const request of stub.requests) {
      expect(request.path).not.toContain('zzmarker');
      expect(JSON.stringify(request.query)).not.toContain('zzmarker');
    }
    const carrying = stub.requests.filter((request) =>
      JSON.stringify(request.body).includes('zzmarker'),
    );
    expect(carrying.map((request) => [described(request), request.body])).toEqual([
      [`PATCH ${DECLARATION_PATH}`, { ballotLine: marker }],
    ]);
  });
});

describe('the filing question', () => {
  const SURVEY_PATH = '/v1/surveys/filed-using-app';
  const FILED: DeclarationDetail = {
    declaration: { ...fixtureRunDetail.declaration, filed: true },
    plan: { ...fixtureRunDetail.plan, filed: true },
  };
  const CLAIMED: DeclarationDetail = {
    ...fixtureRunDetail,
    declaration: {
      ...fixtureRunDetail.declaration,
      candidacyId: '01890000-0000-7000-8000-000000000171',
      filed: false,
    },
  };

  function surveyRoute(reply: StubRoute['reply'] = { kind: 'empty', status: 204 }): StubRoute {
    return { method: 'POST', path: SURVEY_PATH, reply };
  }

  function surveyRequests(): RecordedRequest[] {
    return stub.requests.filter((request) => request.path === SURVEY_PATH);
  }

  function patches(): RecordedRequest[] {
    return stub.requests.filter(
      (request) => request.method === 'PATCH' && request.path === DECLARATION_PATH,
    );
  }

  function survey(result: { current: RunPlanViewModel }): NonNullable<Plan['filedSurvey']> {
    const { filedSurvey } = planOf(result.current);
    if (filedSurvey === null) throw new Error('the plan has no filing question');
    return filedSurvey;
  }

  /** No request but E-RUN-06 carries the answer, in its body, its path or its query. */
  function expectAnswerOnlyInSurvey(): void {
    for (const request of stub.requests) {
      if (request.path === SURVEY_PATH) continue;
      const text = JSON.stringify([request.path, request.query, request.body ?? null]);
      expect(text, described(request)).not.toMatch(/"answer"|"(yes|no)"/u);
    }
  }

  it('opens the question after I filed', async () => {
    answer({ patch: json(200, FILED), extra: [surveyRoute()] });
    const { result } = mount();
    await loadedPlan(result);
    expect(survey(result).open).toBe(false);
    act(() => {
      planOf(result.current).onSetFiled(true);
    });
    await waitFor(() => {
      expect(survey(result).open).toBe(true);
    });
    expect(patches().map((request) => request.body)).toEqual([{ filed: true }]);
    expect(surveyRequests()).toEqual([]);
    expectAnswerOnlyInSurvey();
  });

  it('does not open it when the box is unticked', async () => {
    answer({ declaration: json(200, FILED), patch: json(200, fixtureRunDetail) });
    const { result } = mount();
    await loadedPlan(result);
    act(() => {
      planOf(result.current).onSetFiled(false);
    });
    await waitFor(() => {
      expect(planOf(result.current).saving).toBeNull();
    });
    expect(patches().map((request) => request.body)).toEqual([{ filed: false }]);
    expect(survey(result).open).toBe(false);
  });

  it('sends yes and closes', async () => {
    answer({ patch: json(200, FILED), extra: [surveyRoute({ kind: 'hang' })] });
    const { result } = mount();
    await loadedPlan(result);
    act(() => {
      planOf(result.current).onSetFiled(true);
    });
    await waitFor(() => {
      expect(survey(result).open).toBe(true);
    });
    act(() => {
      survey(result).onAnswer('yes');
    });
    // Closed at once; the request is still unanswered.
    expect(survey(result).open).toBe(false);
    await waitFor(() => {
      expect(surveyRequests()).toHaveLength(1);
    });
    expect(surveyRequests().map((request) => request.body)).toEqual([{ answer: 'yes' }]);
    // A further press of the closed dialog sends nothing more.
    act(() => {
      survey(result).onAnswer('yes');
    });
    expect(surveyRequests()).toHaveLength(1);
    expect(patches()).toHaveLength(1);
    expectAnswerOnlyInSurvey();
  });

  it('sends nothing on skip', async () => {
    answer({ patch: json(200, FILED), extra: [surveyRoute()] });
    const { result } = mount();
    await loadedPlan(result);
    act(() => {
      planOf(result.current).onSetFiled(true);
    });
    await waitFor(() => {
      expect(survey(result).open).toBe(true);
    });
    act(() => {
      survey(result).onAnswer(null);
    });
    expect(survey(result).open).toBe(false);
    await waitFor(() => {
      expect(planOf(result.current).saving).toBeNull();
    });
    expect(surveyRequests()).toEqual([]);
    expect(patches()).toHaveLength(1);
  });

  it('never retries an answer', async () => {
    answer({ patch: json(200, FILED), extra: [surveyRoute(apiError(500, 'internal'))] });
    const { result } = mount();
    await loadedPlan(result);
    act(() => {
      planOf(result.current).onSetFiled(true);
    });
    await waitFor(() => {
      expect(survey(result).open).toBe(true);
    });
    act(() => {
      survey(result).onAnswer('no');
    });
    await waitFor(() => {
      expect(surveyRequests()).toHaveLength(1);
    });
    // Long enough for a retry to have been sent.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(surveyRequests()).toHaveLength(1);
    expect(survey(result).open).toBe(false);
    expect(planOf(result.current).errorCode).toBeNull();
    expectAnswerOnlyInSurvey();
  });

  it('asks once after a claim and then marks the plan filed', async () => {
    answer({ declaration: json(200, CLAIMED), patch: json(200, FILED), extra: [surveyRoute()] });
    const { result } = mount();
    await loadedPlan(result);
    await waitFor(() => {
      expect(survey(result).open).toBe(true);
    });
    expect(writes()).toEqual([]);
    act(() => {
      survey(result).onAnswer('no');
    });
    expect(survey(result).open).toBe(false);
    await waitFor(() => {
      expect(planOf(result.current).declaration.filed).toBe(true);
    });
    await waitFor(() => {
      expect(planOf(result.current).saving).toBeNull();
    });
    expect(surveyRequests().map((request) => request.body)).toEqual([{ answer: 'no' }]);
    expect(patches().map((request) => request.body)).toEqual([{ filed: true }]);
    // Marking the plan filed never opens the question again.
    expect(survey(result).open).toBe(false);
    expectAnswerOnlyInSurvey();
  });

  it('keeps the answer out of every other request', async () => {
    answer({ declaration: json(200, CLAIMED), patch: json(200, FILED), extra: [surveyRoute()] });
    const { result } = mount();
    await loadedPlan(result);
    await waitFor(() => {
      expect(survey(result).open).toBe(true);
    });
    act(() => {
      survey(result).onAnswer('yes');
    });
    await waitFor(() => {
      expect(planOf(result.current).saving).toBeNull();
    });
    expect(surveyRequests()).toHaveLength(1);
    expect(surveyRequests()[0]?.query).toEqual({});
    expect(surveyRequests()[0]?.path).toBe(SURVEY_PATH);
    expect(stub.requests.length).toBeGreaterThan(1);
    expectAnswerOnlyInSurvey();
  });

  it('does not ask again after the claim question was skipped in this visit', async () => {
    // The mark of the plan fails: the declaration stays unfiled, and the question stays closed.
    answer({
      declaration: json(200, CLAIMED),
      patch: apiError(500, 'internal'),
      extra: [surveyRoute()],
    });
    const { result } = mount();
    await loadedPlan(result);
    await waitFor(() => {
      expect(survey(result).open).toBe(true);
    });
    act(() => {
      survey(result).onAnswer(null);
    });
    await waitFor(() => {
      expect(planOf(result.current).saving).toBeNull();
    });
    expect(surveyRequests()).toEqual([]);
    expect(patches().map((request) => request.body)).toEqual([{ filed: true }]);
    expect(planOf(result.current).declaration.filed).toBe(false);
    expect(survey(result).open).toBe(false);
  });
});
