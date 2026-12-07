// The county offices' November 5, 2024 general election, as the Boulder County Clerk & Recorder's
// May 2024 candidate guide publishes the unaffiliated candidates' petition dates and the write-in
// deadline (PIPE-rules-fixtures). The guide, printed before S.B. 24-210 took effect on June 6,
// 2024, gives the petition's old 3 p.m. hour, so the case states no hour.
import type { RulesFixture } from '../../../types.ts';
import { BOULDER_GUIDE_2024 } from './calendars.ts';
import { GILPIN_CLERK, GILPIN_OFFICES } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: BOULDER_GUIDE_2024,
  contests: [],
  cases: [
    ...GILPIN_OFFICES.map((office) => ({
      id: `co-2024-general-${office.templateKey}-unaffiliated`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2024-05-16',
          closesOn: '2024-07-11',
          petitionOpens: '2024-05-16',
          petitionDue: '2024-07-11',
        } as const,
      ],
      quote:
        'First day an unaffiliated candidate may circulate or obtain signatures on a petition for nomination for the November 5th General Election | May 16 | Last day to file an unaffiliated candidate nomination petition for the November 5th General Election. No later than 3 p.m. at the county clerk’s office | July 11',
    })),
    {
      id: 'co-2024-general-county-clerk-and-recorder-write-in',
      office: GILPIN_CLERK,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-07-18' }],
      quote:
        'Last day to file an affidavit of intent as a write-in candidate for the 2024 General Election by close of business | July 18',
    },
  ],
};
