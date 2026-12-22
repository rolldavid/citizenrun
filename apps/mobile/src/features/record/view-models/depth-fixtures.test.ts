import { findForbiddenKeys } from '@citizenrun/shared/record';
import { expect, it, vi } from 'vitest';

import * as actions from './record-actions.fixtures';
import { recordLegistarVotes, recordMinutesVotes } from './record-issue.fixtures';
import * as section from './record-section.fixtures';
import type { RecordSectionModel } from './record-section.types';
import type { RecordIssueViewModel } from './record-issue.types';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

function readyData(model: RecordSectionModel) {
  if (model === null || model.status !== 'ready') throw new Error('a ready section');
  return model.data;
}

it('executive actions only for the offices that take them', () => {
  expect(readyData(section.recordDirected).record.executive).toBeNull();
  expect(readyData(section.recordDirected).actionsHref).toBeNull();
  const governor = readyData(section.recordExecutiveGovernor);
  expect(governor.record.executive?.latest.map((row) => row.kind)).toEqual([
    'bill_signed',
    'bill_vetoed',
    'executive_order',
  ]);
  expect(governor.actionsHref).toBe('/c/morgan-fixture/record/actions');
  // A 287(g) agreement names the invented agency, as the list would.
  const sheriff = readyData(section.recordExecutive287g).record.executive;
  expect(sheriff?.latest).toMatchObject([
    {
      kind: 'agreement_287g',
      line: {
        template: 'record.exec_287g_jail_enforcement',
        values: { agency: "Fixture County Sheriff's Office", signed: '2025-04-17' },
      },
    },
  ]);
  expect(sheriff?.summary).toEqual([]);
});

it('a held document keeps its title and loses its quote', () => {
  const [open] = readyData(section.recordDocuments).documents?.ethics ?? [];
  const [held] = readyData(section.recordDocumentHeld).documents?.ethics ?? [];
  expect(open).toMatchObject({ underReview: false, quote: expect.any(String) as string });
  expect(held).toMatchObject({ underReview: true, quote: null, title: open?.title });
});

it("the lens fixtures hide topics and keep the record's order", () => {
  const all = readyData(section.recordLensAll);
  const mine = readyData(section.recordLensMine);
  const none = readyData(section.recordLensNoIssues);
  expect(all.topics).toBe(all.record.topics);
  expect(mine.topics.map((topic) => topic.issueId)).toEqual(['topic-b']);
  expect(none.lens.shown).toBe(false);
  expect(none.topics).toBe(none.record.topics);
});

it('vote rows say where they were read', () => {
  const rows = (vm: RecordIssueViewModel) => {
    if (vm.status !== 'ready') throw new Error('a ready page');
    return vm.data.votes.items;
  };
  expect(rows(recordMinutesVotes)).toHaveLength(2);
  for (const row of rows(recordMinutesVotes)) {
    expect(row).toMatchObject({
      readFrom: 'minutes',
      sourceLine: { template: 'record.from_minutes' },
    });
    expect(row.sourceQuote).not.toBeNull();
  }
  for (const row of rows(recordLegistarVotes)) {
    expect(row).toMatchObject({ readFrom: 'structured', sourceQuote: null });
    expect(row.sourceLine).toEqual({
      template: 'record.from_legistar',
      values: { body: 'Fixture City Council' },
    });
  }
});

it('no depth fixture carries a forbidden key', () => {
  for (const model of [
    section.recordAttendance,
    section.recordCommittees,
    section.recordExecutiveGovernor,
    section.recordExecutive287g,
    section.recordDocuments,
    section.recordDepthTextScale,
  ]) {
    const data = readyData(model);
    expect(findForbiddenKeys(data.record)).toEqual([]);
    expect(findForbiddenKeys(data.service)).toEqual([]);
    expect(findForbiddenKeys(data.documents)).toEqual([]);
  }
  if (actions.recordActionsReady.status !== 'ready') throw new Error('a ready page');
  expect(findForbiddenKeys(actions.recordActionsReady.data.items.items)).toEqual([]);
});
