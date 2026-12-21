// The general election of 2024-11-05, as the Secretary of State's calendar publishes it: the day a
// senior citizen service district elects its trustees (W.S. 18-15-105(b), 18-15-106(f)).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { SENIOR_TRUSTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'wy-2024-general-senior-trustees',
      office: SENIOR_TRUSTEE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote:
        'Tue Nov 5, 2024 GENERAL ELECTION (7am-7pm) Polls open 7:00 am - 7:00pm. (See polling place locator on SOS website) W.S. 22-2-104',
    },
  ],
  cases: [],
};
