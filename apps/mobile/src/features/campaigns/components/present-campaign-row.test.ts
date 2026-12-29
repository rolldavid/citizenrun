import { createI18n } from '@citizenrun/shared';
import type { CampaignItem, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  fixtureCampaignOffice,
  fixtureCampaignPerson,
} from '../view-models/campaigns-makers.fixtures';

import { presentCampaignRow } from './present-campaign-row';

const t = createI18n().t as unknown as TFunction;
const office = { slug: 'fixture-office', title: 'Mayor', placeName: 'Cedar Bend', state: 'ZZ' };

describe('presentCampaignRow', () => {
  it.each<[string, CampaignItem, string, string]>([
    ['a held office', fixtureCampaignOffice(1), 'Office · Cedar Bend', 'Current holder · Lee Park'],
    [
      'an office of several seats',
      fixtureCampaignOffice(1, { seats: 7, holder: null, holders: 6 }),
      'Office · Cedar Bend',
      '6 current holders known',
    ],
    [
      'a vacant office',
      fixtureCampaignOffice(1, { holder: null, vacant: true }),
      'Office · Cedar Bend',
      'This seat is vacant',
    ],
    [
      'an office with nobody on file, which is not called vacant',
      fixtureCampaignOffice(1, { holder: null }),
      'Office · Cedar Bend',
      'Current holder not known yet',
    ],
    [
      'an office whose government ended',
      fixtureCampaignOffice(1, { ended: true }),
      'Office · Cedar Bend',
      'This government has ended',
    ],
    ['a holder', fixtureCampaignPerson(1, { office }), 'Officeholder · Cedar Bend', 'Mayor'],
    [
      'a holder who runs for another office',
      fixtureCampaignPerson(1, {
        office,
        also: { status: 'runs', office: { ...office, title: 'Senator' } },
      }),
      'Officeholder · Cedar Bend',
      'Mayor · Running for Senator',
    ],
    [
      'a candidate',
      fixtureCampaignPerson(1, { office, status: 'runs' }),
      'Candidate · Cedar Bend',
      'Running for Mayor',
    ],
    [
      'somebody elected who does not sit yet',
      fixtureCampaignPerson(1, { office, status: 'elected' }),
      'Elected · Cedar Bend',
      'Elected to Mayor',
    ],
    [
      'somebody who left',
      fixtureCampaignPerson(1, { office, status: 'held' }),
      'Former officeholder · Cedar Bend',
      'Formerly Mayor',
    ],
    [
      'somebody whose race is over',
      fixtureCampaignPerson(1, { office, status: 'ran' }),
      'Former candidate · Cedar Bend',
      'Ran for Mayor',
    ],
    [
      'somebody of whom it is not known whether they still sit',
      fixtureCampaignPerson(1, { office, status: null }),
      'Person · Cedar Bend',
      'Mayor',
    ],
    [
      'somebody with no office on file',
      fixtureCampaignPerson(1, { office: null, status: null }),
      'Person',
      'Office not known yet',
    ],
  ])('%s', (_name, item, kicker, line) => {
    expect(presentCampaignRow(item, t)).toMatchObject({ kicker, line });
  });
});
