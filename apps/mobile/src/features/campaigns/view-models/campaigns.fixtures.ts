import type { CampaignItem } from '@citizenrun/shared';

import {
  fixtureCampaignOffice,
  fixtureCampaignPerson,
  fixtureCampaigns,
  fixtureCampaignsReady,
  fixtureFollows,
  noop,
  officeRef,
} from './campaigns-makers.fixtures';
import type { CampaignsReady, CampaignsViewModel } from './campaigns.types';

// Made-up offices and people of made-up places: the Campaigns page in every state it has.

const ITEMS = fixtureFollows();

/** Every way a row can read, the long ones included. */
const ALL_KINDS: readonly CampaignItem[] = [
  ...ITEMS,
  fixtureCampaignOffice(5, { title: 'City Council', seats: 7, holder: null, holders: 6 }),
  fixtureCampaignOffice(6, { title: 'County Auditor', holder: null, vacant: true }),
  fixtureCampaignOffice(7, { title: 'Library Trustee', holder: null }),
  fixtureCampaignOffice(8, { title: 'Village Clerk', holder: null, ended: true }),
  fixtureCampaignPerson(9, {
    name: 'Dana Whitfield-Castellanos',
    also: {
      status: 'runs',
      office: officeRef('Board of Supervisors, Eastern Unincorporated District 12'),
    },
  }),
  fixtureCampaignPerson(10, { name: 'Noor Hale', status: 'elected' }),
  fixtureCampaignPerson(11, { name: 'Pat Quill', status: 'held' }),
  fixtureCampaignPerson(12, { name: 'Max Orr', status: 'ran' }),
  fixtureCampaignPerson(13, { name: 'Jo Finch', status: null, office: null }),
];

function ready(data: CampaignsReady, stale = false): Pick<CampaignsViewModel, 'answer'> {
  return { answer: { status: 'ready', data, refreshing: false, stale } };
}

const SEARCHED = { text: 'harbor', busy: false, onText: noop, onClear: noop };

export const campaignsReady: CampaignsViewModel = fixtureCampaigns();
export const campaignsAllKinds: CampaignsViewModel = fixtureCampaigns(
  ready(fixtureCampaignsReady(ALL_KINDS)),
);
export const campaignsPeople: CampaignsViewModel = fixtureCampaigns({
  ...ready(fixtureCampaignsReady(ITEMS.filter((item) => item.kind === 'person'))),
  filter: { value: 'people', onChange: noop },
});
export const campaignsNothingFollowed: CampaignsViewModel = fixtureCampaigns(
  ready(fixtureCampaignsReady([], { none: 'nothingFollowed' })),
);
export const campaignsNoMatch: CampaignsViewModel = fixtureCampaigns({
  ...ready(fixtureCampaignsReady([], { none: 'noMatch' })),
  search: SEARCHED,
  filter: { value: 'offices', onChange: noop },
});
export const campaignsEmptyFilter: CampaignsViewModel = fixtureCampaigns({
  ...ready(fixtureCampaignsReady([], { none: 'noMatch' })),
  filter: { value: 'people', onChange: noop },
});
export const campaignsUnavailable: CampaignsViewModel = fixtureCampaigns(
  ready(
    fixtureCampaignsReady(ITEMS, {
      unavailable: { count: 2, status: 'idle', onRemove: noop },
    }),
  ),
);
export const campaignsMoreFailed: CampaignsViewModel = fixtureCampaigns(
  ready(
    fixtureCampaignsReady(ITEMS, {
      list: { status: 'moreFailed', onEndReached: noop, onRetryMore: noop },
    }),
  ),
);
export const campaignsStale: CampaignsViewModel = fixtureCampaigns(
  ready(fixtureCampaignsReady(), true),
);
export const campaignsLoading: CampaignsViewModel = fixtureCampaigns({
  answer: { status: 'loading' },
});
export const campaignsError: CampaignsViewModel = fixtureCampaigns({
  answer: { status: 'error', code: 'internal', onRetry: noop },
});
export const campaignsOffline: CampaignsViewModel = fixtureCampaigns({
  answer: { status: 'offline', onRetry: noop },
});
