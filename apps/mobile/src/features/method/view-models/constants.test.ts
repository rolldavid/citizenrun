import { MONEY_CHANNELS } from '@citizenrun/shared/funding';
import { expect, it } from 'vitest';

import { METHOD_KIND_CHANNELS } from './constants';

it('the kinds table lists every channel in order', () => {
  expect(METHOD_KIND_CHANNELS).toEqual(MONEY_CHANNELS);
  expect(METHOD_KIND_CHANNELS).toHaveLength(12);
  expect(METHOD_KIND_CHANNELS.slice(-3)).toEqual(['bundled_3l', 'state_direct', 'state_ie']);
});
