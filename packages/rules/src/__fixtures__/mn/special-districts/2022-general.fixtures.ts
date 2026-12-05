// The November 8, 2022 general election: Lake County's notice of the offices to be voted for, among them two soil and water conservation district supervisors, and of the filing period.
import type { RulesFixture } from '../../../types.ts';
import { SWCD_SUPERVISOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title:
      'Lake County: Notice of offices to be voted for at the general election on November 8, 2022',
    url: 'https://silvercreekmnlakeco.gov/_files/ugd/3b7e99_84aee90abc134ef4aaa7a12f74375af7.pdf',
    retrievedOn: '2026-12-04',
    sha256: '93c405e8933fcd01eb4cd37de922a5a379db6ef879ad5a24fd9c518d4f0b5483',
  },
  contests: [],
  cases: [
    {
      id: 'mn-2022-general-swcdSupervisor',
      office: SWCD_SUPERVISOR,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-05-17',
          closesOn: '2022-05-31',
          closesTime: '17:00',
        },
      ],
      quote:
        'The filing period begins May 17, 2022, at 8:00 a.m. and ends May 31, 2022, at 5:00 p.m.',
    },
  ],
};
