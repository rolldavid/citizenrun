// The August 4, 2022 county general election in Shelby County: school board papers by the first Thursday in April (Tenn. Code Ann. 2-5-101(a)(3) before P.A. 2024 ch. 822).
import type { RulesFixture } from '../../../types.ts';
import { SHELBY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title:
      'Shelby County Election Commission: County General Election and State/Federal Primary Election, Thursday, August 4, 2022, Key Dates',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2025/09/Key-Dates-and-Offices-to-be-Elected-August-2022-Election-with-Arlington-and-Revised-Senate-Date_0.pdf',
    retrievedOn: '2026-12-04',
    sha256: '220a062bcb81ee46fc38bb804790dfa393db6564c39e8164a2c2ad3566ff5263',
  },
  contests: [],
  cases: [
    {
      id: 'tn-2022-august-shelbyBoardOfEducation',
      office: SHELBY_BOARD,
      contest: { date: '2022-08-04', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-02-07',
          closesOn: '2022-04-07',
          closesTime: '12:00',
          withdrawalDeadline: '2022-04-14',
        },
      ],
      quote:
        'County School Board, Division 1 … First Day to Pick up Petitions Monday, February 7, 2022 Qualifying Deadline Thursday, April 7, 2022 12:00 Noon** for all except State Senate … Withdrawal Deadline Thursday, April 14, 2022 … Election Day Thursday, August 4, 2022 **Please note that this deadline applies only to those offices that were not on the May 3, 2022 primary ballot.',
    },
  ],
};
