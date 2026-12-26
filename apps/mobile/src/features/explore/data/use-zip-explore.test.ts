import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_EXPLORE_FILTERS } from '../view-models/explore.types';
import { officeListParams } from '../view-models/explore.build';

import { officesBodyOf } from './use-zip-explore';

vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

const ZIP = '00034';

describe('officesBodyOf', () => {
  it('sends every filter of the list in the body’s own types', () => {
    const filters = {
      ...DEFAULT_EXPLORE_FILTERS,
      level: 'county',
      minPayCents: 4000000,
      fitsDayJob: true,
      deadlineWithin: 30,
      openSeat: true,
      voteWithin: 90,
    } as const;
    expect(officesBodyOf(officeListParams(filters, 'climate', [], 20), ZIP)).toEqual({
      sort: 'opportunity',
      level: ['county'],
      minPay: 4000000,
      fitsDayJob: true,
      deadlineWithin: 30,
      openSeat: true,
      voteWithin: 90,
      issue: ['climate'],
      limit: 20,
      zip: ZIP,
    });
  });

  it('leaves out what is not set', () => {
    const body = officesBodyOf(officeListParams(DEFAULT_EXPLORE_FILTERS, null, [], 20), ZIP);
    expect(body).toEqual({ sort: 'opportunity', limit: 20, zip: ZIP });
  });
});
