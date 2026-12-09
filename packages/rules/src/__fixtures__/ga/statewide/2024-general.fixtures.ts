import type { RulesFixture } from '../../../types.ts';
import { BIENNIAL_OFFICES, cases } from './offices.ts';

// The Secretary of State's 2024 Election Calendar, as Decatur County publishes it: an independent
// candidate's notice of candidacy in the qualifying week and nomination petition, and the write-in
// candidate's notice of intent, for the November election.
const QUOTE_OPENS =
  'March 4, 2024 9:00 am FIRST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL The qualifying period for a candidate to file and qualify to appear on the ballot. O.C.G.A. § 21-2-132(d)';
const QUOTE_CLOSES =
  'March 8, 2024 12:00 noon LAST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL Last day for a candidate to file and pay fees, file a pauper’s affidavit. O.C.G.A. § 21-2-132(d)';
const QUOTE_PETITION_OPENS =
  'June 24, 2024 9:00 am FIRST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE First day political body or independent candidate may file a nomination petition.';
const QUOTE_PETITION_DUE =
  'July 9, 2024 12:00 p.m. LAST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE Last day a political body or independent candidate may file a nomination petition with the local filing officer or SOS, if federal or state office.';
const QUOTE_WRITE_IN =
  'September 3, 2024 DEADLINE FOR WRITE-IN CANDIDATE TO FILE AND PUBLISH NOTICE OF INTENT Last day for write-in candidate to file notice of intent and run publication. O.C.G.A. § 21-2-133(a)';
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2024 Election Calendar',
    url: 'https://decaturcountyga.gov/wp-content/uploads/2023/12/2024-Georgia-State-Elections-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: '2e70903e499a48016612013ebf7d79319a083f71bfa3a3fe5263521f1a8a7f05',
  },
  contests: [],
  cases: [
    ...cases(
      2024,
      GENERAL,
      BIENNIAL_OFFICES,
      'independent-opens',
      { track: 'independent', opensOn: '2024-03-04' },
      QUOTE_OPENS,
    ),
    ...cases(
      2024,
      GENERAL,
      BIENNIAL_OFFICES,
      'independent',
      { track: 'independent', closesOn: '2024-03-08', closesTime: '12:00' },
      QUOTE_CLOSES,
    ),
    ...cases(
      2024,
      GENERAL,
      BIENNIAL_OFFICES,
      'petition-opens',
      { track: 'independent', petitionOpens: '2024-06-24' },
      QUOTE_PETITION_OPENS,
    ),
    ...cases(
      2024,
      GENERAL,
      BIENNIAL_OFFICES,
      'petition-due',
      { track: 'independent', petitionDue: '2024-07-09' },
      QUOTE_PETITION_DUE,
    ),
    ...cases(
      2024,
      GENERAL,
      BIENNIAL_OFFICES,
      'write-in',
      { track: 'write_in', closesOn: '2024-09-03', closesTime: null },
      QUOTE_WRITE_IN,
    ),
  ],
};
