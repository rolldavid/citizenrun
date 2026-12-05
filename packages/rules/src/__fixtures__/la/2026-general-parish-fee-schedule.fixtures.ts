import type { RulesFixture } from '../../types.ts';

export const fixture: RulesFixture = {
  state: 'LA',
  source: {
    title: 'Qualifying Fee _ Fall 2026 (Calcasieu Parish Clerk of Court)',
    url: 'https://www.calcasieuclerk.gov/_files/ugd/f77c15_fa93d3dbb1f24a68a5f6a40c65ed4d1c.doc?dn=Qualifying%20Fee%20_%20Fall%202026.doc',
    retrievedOn: '2026-12-04',
    sha256: '16a5ff4b58575955d4ea39658bcd75c22542b1bdd9a313662eba5d793a26cbb6',
  },
  contests: [],
  cases: [
    {
      id: 'la-2026-fall-fourteenth-district-magistrate-qualifying',
      office: {
        templateKey: 'district-court-14-magistrate',
        officeTypeId: 'trial-judge',
        schedule: 'la_trial_court',
        trackSet: 'la_qualifying',
      },
      contest: { date: '2026-11-03', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2026-08-05', closesOn: '2026-08-07' }],
      quote: 'QUALIFYING PERIOD August 5-7, 2026 ... Magistrate Judge 14th JDC',
    },
  ],
};
