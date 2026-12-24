import { createI18n } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { FIXTURE_EXPLORE_NOW, FIXTURE_EXPLORE_OFFICES } from './__fixtures__/explore-offices';
import { officeSubjectDetail } from './office-subject';

// The words are pure; the parts that draw load modules only a page or a phone can.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_EXPLORE_NOW };

describe('officeSubjectDetail', () => {
  it('names the place, and when filing closes only where that is known', () => {
    const [office] = FIXTURE_EXPLORE_OFFICES as [OfficeSummary, ...OfficeSummary[]];
    const unknown = officeSubjectDetail({ ...office, filingDeadline: null }, t, ctx);
    expect(unknown).toContain(office.jurisdiction.name);
    expect(unknown).not.toContain(' · ');
    if (office.filingDeadline === null) throw new Error('the fixture has no filing date');
    expect(officeSubjectDetail(office, t, ctx).startsWith(`${unknown} · `)).toBe(true);
  });
});
