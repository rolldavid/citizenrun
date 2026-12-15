// The county election officers' published election information the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1). Saline County's 2024
// sheet is no longer on the county's site: it was read from the web.archive.org capture of the
// county's own file (D-955), whose capture time the title names.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const SEDGWICK_2022: FixtureSource = {
  title: 'Sedgwick County, 2022 Election Information',
  url: 'https://www.sedgwickcounty.org/media/61655/2022-election-information.pdf',
  retrievedOn: '2026-12-15',
  sha256: '0283fa3e153126713c992077000eda8452f303cce286f11db2160e09c2b4caeb',
};

export const SALINE_2024: FixtureSource = {
  title:
    'Office of the Saline County Clerk/Election Officer, 2024 Election Information (web.archive.org capture 20240724053532)',
  url: 'https://www.salinecountyks.gov/media/Election%20Office/election/2024%20Election%20Filing%20Information.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'e3564c7a4788b5b1be5bee3e743f4580ff2663a9d513f79b68530311fa6d7df3',
};

export const SALINE_2026: FixtureSource = {
  title: 'Office of the Saline County Clerk/Election Officer, 2026 Election Information',
  url: 'https://www.salinecountyks.gov/media/Election%20Office/Election%20Filing%20Information%202026.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'deb8cefaf1488959b9172cd7c2e171da0981eba00c11b6b874934852583c56f8',
};

/** Each primary party's August primary and the November general, as the module orders them. */
export function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}
