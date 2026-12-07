// The county offices' November 3, 2026 general election, as the Secretary of State's 2026 Election
// Calendar publishes the unaffiliated candidates' petition dates and the write-in deadline
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SOS_CALENDAR_2026 } from './calendars.ts';
import { GILPIN_OFFICES } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: SOS_CALENDAR_2026,
  contests: [],
  cases: [
    ...GILPIN_OFFICES.map((office) => ({
      id: `co-2026-general-${office.templateKey}-unaffiliated`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-05-14',
          closesOn: '2026-07-09',
          closesTime: '17:00',
          petitionOpens: '2026-05-14',
          petitionDue: '2026-07-09',
        } as const,
      ],
      quote:
        '14-May (Thursday) First day an unaffiliated candidate may circulate or obtain signatures on a petition for nomination for the General Election. (No earlier than 173 days before the General Election) 1-4-802(1)(d)(I) | 9-July (Thursday) Deadline for unaffiliated candidates running for partisan postitions to file their petitions. (No later than 5:00 p.m. on the 117th day before the 2026 General Election) 1-4-802(1)(f)(I)',
    })),
    ...GILPIN_OFFICES.map((office) => ({
      id: `co-2026-general-${office.templateKey}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-07-16' } as const],
      quote:
        '16-July (Thursday) Last day for a write-in candidate to file an Affidavit of Intent for the 2026 General Election. (By the close of business on the 110th day before the General Election) 1-4-1102(1)',
    })),
  ],
};
