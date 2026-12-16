// The published election information the courts family's fixtures reproduce, each downloaded once
// and hashed (PIPE-rules-fixtures rule 1). Saline County's 2024 sheet is no longer on the county's
// site: it was read from the web.archive.org capture of the county's own file (D-955), whose
// capture time the title names.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

const RETRIEVED = '2026-12-15';

/** The Secretary of State's guide "How to Become a Candidate", 2022 edition. */
export const GUIDE_2022: FixtureSource = {
  title: 'Kansas Secretary of State, How to Become a Candidate (2022)',
  url: 'https://sos.ks.gov/Pubs/Elections/Become-Candidate.pdf',
  retrievedOn: RETRIEVED,
  sha256: '79b9e3ec41dec22811701b599fd73ce9a5c3ef7f5e263b5acdd8a4c7a160804a',
};

/** Sedgwick County's 2022 election information, with the courts to be elected or retained. */
export const SEDGWICK_2022: FixtureSource = {
  title: 'Sedgwick County, 2022 Election Information',
  url: 'https://www.sedgwickcounty.org/media/61655/2022-election-information.pdf',
  retrievedOn: RETRIEVED,
  sha256: '0283fa3e153126713c992077000eda8452f303cce286f11db2160e09c2b4caeb',
};

/** The Secretary of State's release of 30 May 2024, the filing deadline reminder. */
export const RELEASE_2024: FixtureSource = {
  title:
    'Kansas Secretary of State, press release of 30 May 2024: Schwab Issues Filing Deadline Reminder',
  url: 'https://sos.ks.gov/media/press-releases/2024/05-30-24-schwab-issues-filing-deadline-reminder.html',
  retrievedOn: RETRIEVED,
  sha256: '631ec7d1cad41ec9f842aa64ee98c81dd406e4deae83b0e623d81607e1948ebf',
};

export const SALINE_2024: FixtureSource = {
  title:
    'Office of the Saline County Clerk/Election Officer, 2024 Election Information (web.archive.org capture 20240724053532)',
  url: 'https://www.salinecountyks.gov/media/Election%20Office/election/2024%20Election%20Filing%20Information.pdf',
  retrievedOn: RETRIEVED,
  sha256: 'e3564c7a4788b5b1be5bee3e743f4580ff2663a9d513f79b68530311fa6d7df3',
};

/** The Secretary of State's Candidate Information page, with the 2026 filing deadlines. */
export const CANDIDATES_2026: FixtureSource = {
  title: 'Kansas Secretary of State, Elections, Candidate Information (2026)',
  url: 'https://sos.ks.gov/elections/candidate-information.html',
  retrievedOn: RETRIEVED,
  sha256: '19938cd6a2f044ae1aa0f8baa2e97e18b4ebcbb9b5b4b50ee53a5e857f04ea35',
};

export const SALINE_2026: FixtureSource = {
  title: 'Office of the Saline County Clerk/Election Officer, 2026 Election Information',
  url: 'https://www.salinecountyks.gov/media/Election%20Office/Election%20Filing%20Information%202026.pdf',
  retrievedOn: RETRIEVED,
  sha256: 'deb8cefaf1488959b9172cd7c2e171da0981eba00c11b6b874934852583c56f8',
};

/** Each primary party's August primary and the November general, as the part orders them. */
export function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** The retention question at the November general. */
export function retainedYear(general: string): readonly ContestRef[] {
  return [{ date: general, kind: 'retention', party: null }];
}
