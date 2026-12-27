import type {
  OfficeCandidateView,
  OfficeDetail,
  PersonSummary,
  PublicDeclarationView,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { officeDepthOf } from '@/lib/view-models/depth';
import { runStateFor } from '@/lib/view-models/run-state';

import type { FieldReportState } from '../data/use-field-report';

import { buildCandidates, buildOffice, dealDepthOf, declaredRunnerEntry } from './office.build';
import { officeActionEvent } from './office-answer';
import type { OfficeBuildInput } from './office.build';
import * as officeFixtures from './office.fixtures';
import {
  officeCandidates,
  officeDepthReady,
  officePositionsModel,
  officeSupportLinks,
  officeWinSwitchedOff,
  officePayUpTo,
  officePresident,
  officeReady,
  officeRecordPointer,
} from './office.fixtures';

function officeOf(vm: typeof officeReady): OfficeDetail {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data.office;
}

const OFFICE = officeOf(officeReady);
/** The fixture office's filing closes on November 27 at 5:00 pm in New York. */
const CLOSING = new Date('2026-11-27T22:00:00.000Z');
const BEFORE_CLOSING = new Date(CLOSING.getTime() - 1);
const WITH_CANDIDATES = officeOf(officeCandidates);
const [FIRST_CANDIDACY, SECOND_CANDIDACY] = WITH_CANDIDATES.candidates as [
  OfficeDetail['candidates'][number],
  OfficeDetail['candidates'][number],
];

const noop = (): void => undefined;

const REPORT: FieldReportState = { status: 'idle', errorCode: null, submit: noop, reset: noop };

function input(overrides: Partial<OfficeBuildInput> = {}): OfficeBuildInput {
  return {
    office: OFFICE,
    now: BEFORE_CLOSING,
    issues: [],
    signedIn: true,
    allCandidates: null,
    fieldReport: REPORT,
    publicPage: null,
    userContentPending: false,
    declaredRunners: { entries: [], total: 0, onShowAll: null },
    callbacks: {
      onRun: noop,
      onToggleFollow: noop,
      onToggleBookmark: noop,
      onToggleFollowPerson: noop,
      onShowAll: noop,
      onSelectIssue: noop,
      onOpenSource: noop,
      onOpenContact: () => Promise.resolve('opened'),
      onSignInToReport: noop,
      onRefresh: noop,
      onOpenMap: noop,
    },
    ...overrides,
  };
}

describe('buildOffice', () => {
  it('Run is offered as runStateFor answers', () => {
    const onRun = (): void => undefined;
    const open = buildOffice(input({ callbacks: { ...input().callbacks, onRun } }));
    expect(open.actions.runState).toBe('idle');
    expect(open.actions.runUnavailable).toBeNull();
    expect(open.actions.onRun).toBe(onRun);
    const placeholder = buildOffice(input({ office: { ...OFFICE, placeholder: true } }));
    expect(placeholder.actions).toMatchObject({
      runState: 'unavailable',
      runUnavailable: 'placeholder',
    });
    const running = buildOffice(
      input({ office: { ...OFFICE, viewer: { ...OFFICE.viewer, running: true } } }),
    );
    expect(running.actions.runState).toBe('running');
  });

  it('Run leaves at the closing minute, whatever the answer said', () => {
    expect(OFFICE.filingStatus).toBe('open');
    const before = buildOffice(input({ now: BEFORE_CLOSING }));
    expect(before.actions.runState).toBe('idle');
    expect(before.office).toBe(OFFICE);
    const after = buildOffice(input({ now: CLOSING }));
    expect(after.actions).toMatchObject({ runState: 'unavailable', runUnavailable: 'closed' });
    expect(after.office).toEqual({ ...OFFICE, filingStatus: 'closed' });
    // A runner keeps the plan, and a deadline nobody has sourced closes nothing.
    const running = { ...OFFICE, viewer: { ...OFFICE.viewer, running: true } };
    expect(buildOffice(input({ now: CLOSING, office: running })).actions.runState).toBe('running');
    const unsourced = { ...OFFICE, filingDeadline: null, filingStatus: 'dates_not_known' as const };
    expect(buildOffice(input({ now: CLOSING, office: unsourced })).office).toBe(unsourced);
  });

  it('actions never hidden', () => {
    for (const [name, vm] of Object.entries(officeFixtures)) {
      if (vm.status !== 'ready') continue;
      const { actions, office } = vm.data;
      expect(actions.runState, name).not.toBe('hidden');
      expect({ runState: actions.runState, runUnavailable: actions.runUnavailable }, name).toEqual(
        runStateFor(office, true),
      );
    }
  });

  it('a declared runner links to the claimed person or the user', () => {
    const [declared] = (
      officeFixtures.officeDeclaredRunners.status === 'ready'
        ? officeFixtures.officeDeclaredRunners.data.office.declaredRunners
        : []
    ) as [PublicDeclarationView];
    const unclaimed = declaredRunnerEntry(declared);
    expect(unclaimed.declaration).toBe(declared);
    expect(unclaimed.entry).toEqual({
      user: declared.user,
      href: '/u/test_ames',
      onToggleFollow: null,
    });
    const claimed = declaredRunnerEntry({
      ...declared,
      user: { ...declared.user, claimedPerson: { id: declared.user.id, slug: 'ames-fixture' } },
    });
    expect(claimed.entry.href).toBe('/c/ames-fixture');
    expect(claimed.entry.onToggleFollow).toBeNull();
  });

  it('declared runners pass through with their paging', () => {
    const [declared] = (
      officeFixtures.officeDeclaredRunners.status === 'ready'
        ? officeFixtures.officeDeclaredRunners.data.office.declaredRunners
        : []
    ) as [PublicDeclarationView];
    const onShowAll = (): void => undefined;
    const built = buildOffice(
      input({ declaredRunners: { entries: [declared], total: 5, onShowAll } }),
    );
    expect(built.declaredRunners.total).toBe(5);
    expect(built.declaredRunners.onShowAll).toBe(onShowAll);
    expect(built.declaredRunners.entries).toEqual([declaredRunnerEntry(declared)]);
  });

  it('a pending placeholder draws no declared runner', () => {
    const runners = (
      officeFixtures.officeDeclaredRunners.status === 'ready'
        ? officeFixtures.officeDeclaredRunners.data.office.declaredRunners
        : []
    ) as [PublicDeclarationView, PublicDeclarationView];
    expect(runners).toHaveLength(2);
    const built = buildOffice(
      input({
        office: { ...OFFICE, declaredRunners: runners, declaredRunnersCount: 2 },
        userContentPending: true,
        declaredRunners: { entries: runners, total: 2, onShowAll: noop },
      }),
    );
    expect(built.declaredRunners).toEqual({ entries: [], total: 0, onShowAll: null });
    expect(built.userContentPending).toBe(true);
  });

  it('fetched data builds the declared runners as before', () => {
    const runners = (
      officeFixtures.officeDeclaredRunners.status === 'ready'
        ? officeFixtures.officeDeclaredRunners.data.office.declaredRunners
        : []
    ) as [PublicDeclarationView, PublicDeclarationView];
    const onShowAll = (): void => undefined;
    const built = buildOffice(
      input({
        office: { ...OFFICE, declaredRunners: runners, declaredRunnersCount: 3 },
        userContentPending: false,
        declaredRunners: { entries: runners, total: 3, onShowAll },
      }),
    );
    expect(built.declaredRunners).toEqual({
      entries: runners.map(declaredRunnerEntry),
      total: 3,
      onShowAll,
    });
    expect(built.userContentPending).toBe(false);
  });

  it('publicPage passes through unchanged', () => {
    const chrome = {
      signUpHref: '/sign-in?next=%2Foffice%2Fcounty-treasurer-wren',
      onOpenInApp: noop,
      qr: {
        open: false,
        matrix: null,
        appStoreUrl: null,
        playStoreUrl: null,
        onOpenStore: noop,
        onClose: noop,
      },
      onReady: noop,
    };
    expect(buildOffice(input({ publicPage: chrome })).publicPage).toBe(chrome);
    expect(buildOffice(input({ publicPage: null })).publicPage).toBeNull();
  });

  it('viewer flags pass through', () => {
    const built = buildOffice(
      input({ office: { ...OFFICE, viewer: { ...OFFICE.viewer, following: true } } }),
    );
    expect(built.actions.following).toBe(true);
    expect(built.actions.bookmarked).toBe(false);
  });

  it('single-issue mode', () => {
    const onSelectIssue = (_id: string): void => undefined;
    const single = buildOffice(
      input({
        office: { ...OFFICE, impactMode: 'single_issue', impactIssueId: 'x' },
        callbacks: { ...input().callbacks, onSelectIssue },
      }),
    );
    expect(single.singleIssue?.issueId).toBe('x');
    expect(single.singleIssue?.onSelect).toBe(onSelectIssue);
    expect(buildOffice(input({ office: { ...OFFICE, impactMode: 'personal' } })).singleIssue).toBe(
      null,
    );
  });

  it('roster-only people have no link', () => {
    const rosterHolder = {
      ...OFFICE.officeholders[0],
      person: { ...FIRST_CANDIDACY.person, slug: 'roster-holder', rosterOnly: true },
    } as OfficeDetail['officeholders'][number];
    const linkedHolder = OFFICE.officeholders[0] as OfficeDetail['officeholders'][number];
    const rosterCandidacy: OfficeCandidateView = {
      ...SECOND_CANDIDACY,
      person: { ...SECOND_CANDIDACY.person, rosterOnly: true },
    };
    const built = buildOffice(
      input({
        office: {
          ...WITH_CANDIDATES,
          officeholders: [rosterHolder, linkedHolder],
          candidates: [FIRST_CANDIDACY, rosterCandidacy],
        },
      }),
    );
    expect(built.officeholders.map((each) => each.entry.href)).toEqual([null, '/c/carol-wynn']);
    expect(built.candidates.entries.map((each) => each.entry.href)).toEqual([
      '/c/fixture-candidate-lee',
      null,
    ]);
    expect(built.officeholders[1]?.holder).toBe(linkedHolder);
  });

  it('show all', () => {
    const onShowAll = (): void => undefined;
    const callbacks = { ...input().callbacks, onShowAll };
    const oneSent = buildOffice(
      input({
        office: { ...WITH_CANDIDATES, candidates: [FIRST_CANDIDACY], candidatesCount: 3 },
        callbacks,
      }),
    );
    expect(oneSent.candidates.total).toBe(3);
    expect(oneSent.candidates.entries).toHaveLength(1);
    expect(oneSent.candidates.onShowAll).toBe(onShowAll);

    const third: OfficeCandidateView = {
      ...FIRST_CANDIDACY,
      id: '01890000-0000-7000-8000-000000000123',
    };
    const all = buildOffice(
      input({
        office: { ...WITH_CANDIDATES, candidates: [FIRST_CANDIDACY], candidatesCount: 3 },
        allCandidates: [SECOND_CANDIDACY, FIRST_CANDIDACY, third],
        callbacks,
      }),
    );
    expect(all.candidates.onShowAll).toBeNull();
    expect(all.candidates.entries.map((each) => each.candidacy)).toEqual([
      SECOND_CANDIDACY,
      FIRST_CANDIDACY,
      third,
    ]);
  });

  it('no field report when signed out', () => {
    expect(buildOffice(input({ signedIn: false })).fieldReport).toBeNull();
    const signedIn = buildOffice(input({ fieldReport: { ...REPORT, status: 'sent' } }));
    expect(signedIn.fieldReport).toEqual({
      status: 'sent',
      errorCode: null,
      onSubmit: REPORT.submit,
      onReset: REPORT.reset,
    });
  });

  it('nothing added to the office', () => {
    const given = input();
    expect(buildOffice(given).office).toBe(given.office);
  });

  it('the map row opens the map on an office with an outline', () => {
    const opened: string[] = [];
    const given = input();
    const onOpen = buildOffice({
      ...given,
      callbacks: { ...given.callbacks, onOpenMap: (office) => opened.push(office) },
    }).where.onOpen;
    expect(onOpen).not.toBeNull();
    onOpen?.();
    expect(opened).toEqual([OFFICE.slug]);
  });

  it('the map row has no tap without an outline', () => {
    expect(buildOffice(input({ office: { ...OFFICE, outline: null } })).where.onOpen).toBeNull();
  });

  it('record pointers pass through unchanged', () => {
    const office = officeOf(officeRecordPointer);
    const built = buildOffice(input({ office, allCandidates: null }));
    expect(built.officeholders.map(({ holder }) => holder.recordPointer)).toEqual([
      { countedVotes: 48, issuesCounted: 3 },
    ]);
    expect(built.officeholders.map(({ holder }) => holder)).toEqual(office.officeholders);
    expect(built.candidates.entries.map(({ candidacy }) => candidacy.recordPointer)).toEqual(
      office.candidates.map((each) => each.recordPointer),
    );
    expect(built.candidates.entries.map(({ candidacy }) => candidacy)).toEqual(office.candidates);
  });
});

/** A candidacy of the fixture office with its own id and person. */
function candidacyN(n: number, person: Partial<PersonSummary> = {}): OfficeCandidateView {
  const id = `01890000-0000-7000-8000-${String(300 + n).padStart(12, '0')}`;
  return {
    ...FIRST_CANDIDACY,
    id,
    person: {
      ...FIRST_CANDIDACY.person,
      id: `01890000-0000-7000-8000-${String(400 + n).padStart(12, '0')}`,
      slug: `fixture-candidate-${String(n)}`,
      ...person,
    },
  };
}

function candidatesInput(
  overrides: Partial<Parameters<typeof buildCandidates>[0]> = {},
): Parameters<typeof buildCandidates>[0] {
  return {
    office: WITH_CANDIDATES,
    allPages: null,
    signedIn: true,
    onToggleFollowPerson: noop,
    onShowAll: noop,
    ...overrides,
  };
}

describe('buildCandidates', () => {
  it('lists the office candidates in the order the API sent', () => {
    const three = [candidacyN(3), candidacyN(1), candidacyN(2)];
    const office: OfficeDetail = { ...WITH_CANDIDATES, candidates: three, candidatesCount: 3 };
    const built = buildCandidates(candidatesInput({ office }));
    expect(built.entries.map((each) => each.candidacy)).toEqual(three);
    expect(built.entries.map((each) => each.entry.person)).toEqual(three.map((c) => c.person));
    expect(built.total).toBe(office.candidatesCount);
  });

  it('links each candidate to its person page', () => {
    const office: OfficeDetail = {
      ...WITH_CANDIDATES,
      candidates: [candidacyN(1), candidacyN(2, { rosterOnly: true })],
      candidatesCount: 2,
    };
    const built = buildCandidates(candidatesInput({ office }));
    expect(built.entries.map((each) => each.entry.href)).toEqual(['/c/fixture-candidate-1', null]);
  });

  it('offers show all only while more exist', () => {
    const twenty = Array.from({ length: 20 }, (_each, index) => candidacyN(index));
    const onShowAll = (): void => undefined;
    const more = buildCandidates(
      candidatesInput({
        office: { ...WITH_CANDIDATES, candidates: twenty, candidatesCount: 27 },
        onShowAll,
      }),
    );
    expect(more.onShowAll).toBe(onShowAll);
    const every = buildCandidates(
      candidatesInput({
        office: { ...WITH_CANDIDATES, candidates: twenty, candidatesCount: 20 },
        onShowAll,
      }),
    );
    expect(every.onShowAll).toBeNull();
    const loaded = buildCandidates(
      candidatesInput({
        office: { ...WITH_CANDIDATES, candidates: twenty, candidatesCount: 27 },
        allPages: twenty,
        onShowAll,
      }),
    );
    expect(loaded.onShowAll).toBeNull();
  });

  it('uses every loaded page after show all', () => {
    const pages = Array.from({ length: 26 }, (_each, index) => candidacyN(index));
    const [, second] = pages as [OfficeCandidateView, OfficeCandidateView];
    // The second candidacy is sent again on a later page.
    const withDuplicate = [...pages.slice(0, 13), second, ...pages.slice(13)];
    expect(withDuplicate).toHaveLength(27);
    const built = buildCandidates(
      candidatesInput({
        office: { ...WITH_CANDIDATES, candidates: pages.slice(0, 20), candidatesCount: 27 },
        allPages: withDuplicate,
      }),
    );
    expect(built.entries).toHaveLength(26);
    expect(built.entries.map((each) => each.candidacy.id)).toEqual(pages.map((each) => each.id));
    expect(built.total).toBe(27);
  });

  it('follows only when signed in', () => {
    const office = officeOf(officeCandidates);
    const signedOut = buildOffice(input({ office, signedIn: false }));
    expect(
      [...signedOut.candidates.entries, ...signedOut.officeholders].map(
        (each) => each.entry.onToggleFollow,
      ),
    ).toEqual([...signedOut.candidates.entries, ...signedOut.officeholders].map(() => null));

    const followed: PersonSummary[] = [];
    const onToggleFollowPerson = (person: PersonSummary): void => {
      followed.push(person);
    };
    const signedIn = buildOffice(
      input({ office, callbacks: { ...input().callbacks, onToggleFollowPerson } }),
    );
    const [candidate] = signedIn.candidates.entries;
    candidate?.entry.onToggleFollow?.();
    expect(followed).toEqual([candidate?.entry.person]);
    expect(followed[0]).toBe(office.candidates[0]?.person);
    const [holder] = signedIn.officeholders;
    holder?.entry.onToggleFollow?.();
    expect(followed).toHaveLength(2);
    expect(followed[1]).toBe(holder?.holder.person);
  });
});

describe('officeActionEvent', () => {
  const idle = { following: false, bookmarked: false, runState: 'idle' } as const;

  it('follow reports only when it follows', () => {
    expect(officeActionEvent('follow', idle)).toBe('follow');
    expect(officeActionEvent('follow', { ...idle, following: true })).toBeNull();
  });

  it('bookmark reports only when it bookmarks', () => {
    expect(officeActionEvent('bookmark', idle)).toBe('bookmark');
    expect(officeActionEvent('bookmark', { ...idle, bookmarked: true })).toBeNull();
  });

  it('run reports only from an idle Run', () => {
    expect(officeActionEvent('run', idle)).toBe('run');
    expect(officeActionEvent('run', { ...idle, runState: 'running' })).toBeNull();
    expect(officeActionEvent('run', { ...idle, runState: 'unavailable' })).toBeNull();
  });

  it('each action reads only its own state', () => {
    const allOn = { following: true, bookmarked: true, runState: 'idle' } as const;
    expect(officeActionEvent('run', allOn)).toBe('run');
    expect(officeActionEvent('follow', { ...idle, bookmarked: true, runState: 'running' })).toBe(
      'follow',
    );
  });
});

describe('the depth facts', () => {
  it('the ready data carries depth equal to officeDepthOf of the office', () => {
    for (const vm of [officeDepthReady, officePresident, officePayUpTo, officeReady]) {
      const office = officeOf(vm);
      expect(buildOffice(input({ office })).depth).toEqual(officeDepthOf(office));
    }
  });

  it('the deal line reads the pay maximum and the electoral votes from the depth facts', () => {
    expect(dealDepthOf(officeDepthOf(officeOf(officePayUpTo)))).toEqual({
      payMax: { cents: 1200000, period: 'year' },
      electoral: null,
    });
    expect(dealDepthOf(officeDepthOf(officeOf(officePresident)))).toEqual({
      payMax: null,
      electoral: { votesToWin: 270 },
    });
    // The pay itself known: the maximum is still passed, and the deal line says the pay.
    expect(dealDepthOf(officeDepthOf(officeOf(officeDepthReady))).payMax).toEqual({
      cents: 6000000,
      period: 'year',
    });
    expect(dealDepthOf(officeDepthOf(OFFICE))).toEqual({ payMax: null, electoral: null });
  });
});

describe('the win block, positions and links on the office page', () => {
  const ISSUES = [
    { id: 'property-taxes', name: 'Property taxes', icon: 'property-taxes', sort: 6 },
    { id: 'corporate-subsidies', name: 'Tax breaks', icon: 'corporate-subsidies', sort: 5 },
    { id: 'rent-housing', name: 'Rent and housing costs', icon: 'rent-housing', sort: 1 },
  ];

  it("keys each listed person's positions by person, starred issue first", () => {
    const office = officeOf(officePositionsModel);
    const built = buildOffice(input({ office, issues: ISSUES }));
    const [holder] = office.officeholders;
    const [luis, dana] = office.candidates;
    expect(Object.keys(built.positions).sort()).toEqual(
      [holder?.person.id, luis?.person.id, dana?.person.id].sort(),
    );
    // property-taxes is starred; then the issues' own order: housing (1), then tax breaks (5).
    expect(built.positions[holder?.person.id ?? '']?.map((each) => each.issueId)).toEqual([
      'property-taxes',
      'rent-housing',
      'corporate-subsidies',
    ]);
  });

  it('keys the campaign links by candidacy, leaving out a campaign with none', () => {
    const office = officeOf(officeSupportLinks);
    const built = buildOffice(input({ office }));
    const [luis, dana] = office.candidates;
    expect(built.support[dana?.id ?? '']?.donate?.host).toBe('example.test');
    expect(built.support[luis?.id ?? '']?.donate).toBeNull();
    expect(buildOffice(input()).support).toEqual({});
  });

  it('draws no part the API sends switched off, and opens what the viewer opened', () => {
    const onTogglePart = (): void => undefined;
    const onTogglePerson = (): void => undefined;
    const built = buildOffice(
      input({
        office: officeOf(officeWinSwitchedOff),
        open: { part: 'ballot', person: 'someone' },
        callbacks: { ...input().callbacks, onTogglePart, onTogglePerson },
      }),
    );
    expect(built.win.parts.map((part) => part.key)).toEqual([
      'last_result',
      'votes_to_win',
      'ballot',
    ]);
    expect(built.win.openPart).toBe('ballot');
    expect(built.win.onTogglePart).toBe(onTogglePart);
    expect(built.openPerson).toEqual({ id: 'someone', onToggle: onTogglePerson });
    // Closed at first.
    expect(buildOffice(input()).win.openPart).toBeNull();
    expect(buildOffice(input()).openPerson.id).toBeNull();
  });
});
