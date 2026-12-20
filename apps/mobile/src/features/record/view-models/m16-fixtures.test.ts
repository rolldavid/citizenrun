import { findForbiddenKeys } from '@citizenrun/shared/record';
import { expect, it, vi } from 'vitest';

import * as pages from './person-record.fixtures';
import { FX_DANA, FX_ROBIN } from './record-fixture-builders';
import { recordIssueLocal, recordIssueTwoBodies } from './record-issue.fixtures';
import {
  recordDocumentsOnly,
  recordNoRecordedVotes,
  recordPriorOffice,
} from './record-section.fixtures';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

it('each person page carries its matching section', () => {
  const sections = [recordDocumentsOnly, recordNoRecordedVotes, recordPriorOffice];
  const screens = [pages.recordDocumentsOnly, pages.recordNoRecordedVotes, pages.recordPriorOffice];
  for (const [index, screen] of screens.entries()) {
    if (screen.status !== 'ready' || screen.data.section.status !== 'ready')
      throw new Error('missing record section');
    const { person, section } = screen.data;
    expect(section).toBe(sections[index]);
    const { record, personName } = section.data;
    expect(findForbiddenKeys(record)).toEqual([]);
    expect(personName).toBe(person.name);
    expect(record).toMatchObject({ personId: person.id, itemUrl: `${person.href}/record` });
  }
});

it('an earlier office after the current body', () => {
  const { bodies, topics } = recordPriorOffice.data.record;
  expect(bodies.map((body) => body.relation)).toEqual(['current', 'prior_office']);
  const key = `${FX_DANA}|zz-house|topic-a.end-program-a|prior_office_votes`;
  expect(topics[0]?.families).toMatchObject([
    { kind: 'votes', bodyKey: 'zz-senate' },
    {
      kind: 'prior_office_votes',
      bodyKey: 'zz-house',
      claimKey: key,
      reportTarget: { targetType: 'claim', targetKey: key },
      lines: [{ template: 'record.prior_office' }],
    },
  ]);
  expect(topics[0]?.listedCount).toBe(14);
});

it('the minutes link only with documents only', () => {
  const documents = recordDocumentsOnly.data.record;
  const fixed = recordNoRecordedVotes.data.record;
  expect(documents.minutesUrl).toBe('https://fixturecounty.example.org/meetings/minutes');
  expect(fixed.minutesUrl).toBeNull();
  for (const record of [documents, fixed]) {
    expect(record.coverageLine).toEqual({ template: `record.${record.coverage}`, values: {} });
    expect(record.bodies).toEqual([]);
    expect(record.footers).toEqual([]);
    expect(record.topics).toEqual([]);
  }
});

it('local rows carry no direction', () => {
  if (recordIssueLocal.status !== 'ready') throw new Error('missing local votes');
  const { bodyKey, votes, bodies } = recordIssueLocal.data;
  expect(bodyKey).toBeNull();
  expect(bodies).toMatchObject([{ stage: 'listed', bodyKey: 'legistar:fixture-city' }]);
  expect(votes.items.map((row) => [row.contest, row.localLine])).toEqual([
    ['unanimous', { template: 'record.approved_unanimous', values: { yes: 7, no: 0 } }],
    ['contested', null],
    ['unanimous', { template: 'record.approved_unanimous', values: { yes: 6, no: 0 } }],
  ]);
  for (const row of votes.items) {
    expect(findForbiddenKeys(row)).toEqual([]);
    expect(row).toMatchObject({
      bodyKey: 'legistar:fixture-city',
      itemUrl: `/c/robin-fixture/record/topic-c?vote=${encodeURIComponent(row.rollCallKey)}`,
      label: { effect: null, method: 'tag_only', issueId: 'topic-c' },
      counted: null,
      notCountedReason: null,
      partyTallies: null,
      reportTargets: [
        { targetType: 'member_vote', targetKey: `${row.rollCallKey}|${FX_ROBIN}` },
        { targetType: 'measure_label', targetKey: row.measure.key },
      ],
    });
  }
});

it('two bodies select the current one', () => {
  if (recordIssueTwoBodies.status !== 'ready') throw new Error('missing votes');
  const { bodyKey, bodies, votes, topic } = recordIssueTwoBodies.data;
  expect(bodies.map((body) => body.bodyKey)).toEqual(['zz-senate', 'zz-house']);
  expect(bodyKey).toBe(bodies[0]?.bodyKey);
  expect(topic).toEqual(recordPriorOffice.data.record.topics[0]);
  expect(votes.items.map((row) => row.bodyKey)).toEqual(['zz-senate', 'zz-senate', 'zz-senate']);
});
