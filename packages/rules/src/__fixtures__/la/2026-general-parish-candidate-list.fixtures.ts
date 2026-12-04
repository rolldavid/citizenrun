import type { RulesFixture } from '../../types.ts';

export const fixture: RulesFixture = {
  state: 'LA',
  source: {
    title: '2026 Nov 3 CANDIDATE LIST Calcasieu NUMBERED (Calcasieu Parish Clerk of Court)',
    url: 'https://www.calcasieuclerk.gov/_files/ugd/f77c15_38ac66d958d341aebcf412e999789755.docx?dn=2026%20Nov%203%20CANDIDATE%20LIST%20Calcasieu%20NUMBERED.docx',
    retrievedOn: '2026-12-04',
    sha256: '7b82f1f6c06a0c2158a3dfc3279595f1f06bfcc53b60143926ccd489b7d8b8f6',
  },
  contests: [
    {
      // R.S. 13:589(A): the magistrate judge was first elected in the fall of 2020 for a six-year
      // term; the clerk's list of the offices on the November 3, 2026 ballot names the office.
      id: 'la-2026-fourteenth-district-magistrate-contests',
      office: {
        templateKey: 'district-court-14-magistrate',
        officeTypeId: 'trial-judge',
        schedule: 'la_trial_court',
        trackSet: 'la_qualifying',
      },
      year: 2026,
      expect: [
        { date: '2026-11-03', kind: 'primary', party: null },
        { date: '2026-12-12', kind: 'general', party: null },
      ],
      quote:
        'ELECTION DAY: Tues November 3, 2026 (Runoff if Needed Sat Dec 12, 2026) ... Magistrate Judge 14th Judicial District Court',
    },
  ],
  cases: [],
};
