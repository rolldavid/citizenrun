import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { expect, it } from 'vitest';
import { deadlineItem, fixtureFeedOffice, setLocationItem } from '@/lib/optimistic-feed.fixtures';
import {
  presentHomeToast,
  presentItemReason,
  presentReasonLabel,
  suggestionLine,
} from './present-home';

const i18n = createI18n();
const t = i18n.t.bind(i18n) as unknown as TFunction;
it('uses only available reason parameters and falls back for missing or future reasons', () => {
  const reason = setLocationItem(0).reason;
  for (const [field, label] of [
    ['name', 'followUser'],
    ['name', 'followPerson'],
    ['office', 'deadline'],
    ['office', 'followOffice'],
    ['state', 'state'],
    ['place', 'district'],
    ['issue', 'issue'],
  ] as const) {
    const labelKey = 'feed:why.' + label;
    expect(
      presentReasonLabel(
        { ...reason, labelKey, params: { ...reason.params, [field]: 'Sample' } },
        t,
      ),
    ).toContain('Sample');
    expect(
      presentReasonLabel({ ...reason, labelKey, params: { ...reason.params, [field]: null } }, t),
    ).toBe(t('feed:why.popular'));
  }
  expect(presentReasonLabel({ ...reason, labelKey: 'future' }, t)).toBe(t('feed:why.popular'));
});
it('checks the reminder election independently of the next election and keeps other reasons', () => {
  const item = deadlineItem(0, fixtureFeedOffice(1));
  const reason = {
    code: 'deadline' as const,
    labelKey: 'feed:why.deadline',
    params: { ...item.reason.params, office: item.office.title },
  };
  const election = {
    ...item.election,
    filingDeadline: { date: '2026-11-20', time: '17:00', timezone: 'America/Chicago' },
  };
  const ctx = { now: new Date('2026-11-20T23:00:00Z'), locale: 'en' };
  expect(presentItemReason({ ...item, election, reason }, t, ctx)).toBe(
    'Filing closed Fri, Nov 20.',
  );
  expect(presentItemReason({ ...item, election }, t, ctx)).toBe(
    "It's in Fixture County, one of your districts",
  );
  expect(presentItemReason({ ...item, reason }, t, ctx)).toContain('is coming up');
  expect(
    presentItemReason({ ...item, reason, election: { ...election, filingDeadline: null } }, t, ctx),
  ).toBe('Filing deadline not known yet. Confirm with your election office.');
});
it('uses translated suggestion reasons and a stable toast target', () => {
  for (const reason of [
    'co_follow',
    'declared_in_district',
    'posts_in_district',
    'candidate_in_district',
    'candidate_on_issue',
    'similar_office',
  ] as const)
    expect(suggestionLine(reason, t)).not.toMatch(/:|\{\{/);
  expect(presentHomeToast({ kind: 'hidden', seq: 1 }, t)).toEqual({
    kind: 'success',
    text: t('feed:hide.done'),
    testID: 'feed.toast',
  });
  expect(presentHomeToast({ kind: 'approximate', seq: 2 }, t).kind).toBe('warning');
  expect(presentHomeToast({ kind: 'location', failure: 'services_off', seq: 3 }, t).text).toBe(
    t('common:device.location.servicesOff'),
  );
  expect(presentHomeToast({ kind: 'notCovered', territory: 'PR', seq: 4 }, t).text).toContain(
    t('common:state.pr'),
  );
});
