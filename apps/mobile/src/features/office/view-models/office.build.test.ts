import type { OfficeCandidateView, OfficeDetail, PublicDeclarationView } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { runStateFor } from '@/lib/view-models/run-state';

import type { FieldReportState } from '../data/use-field-report';

import { buildOffice, declaredRunnerEntry, officeActionEvent } from './office.build';
import type { OfficeBuildInput } from './office.build';
import * as officeFixtures from './office.fixtures';
import { officeCandidates, officeReady, officeRecordPointer } from './office.fixtures';

function officeOf(vm: typeof officeReady): OfficeDetail {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data.office;
}

const OFFICE = officeOf(officeReady);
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
    issues: [],
    signedIn: true,
    allCandidates: null,
    candidatesComplete: false,
    fieldReport: REPORT,
    declaredRunners: { entries: [], total: 0, onShowAll: null },
    callbacks: {
      onRun: noop,
      onToggleFollow: noop,
      onToggleBookmark: noop,
      onShowAll: noop,
      onSelectIssue: noop,
      onOpenSource: noop,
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
      '/c/luis-marrero',
      null,
    ]);
    expect(built.officeholders[1]?.holder).toBe(linkedHolder);
    expect(built.officeholders.every((each) => each.entry.onToggleFollow === null)).toBe(true);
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
        candidatesComplete: true,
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
