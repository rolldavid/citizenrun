// The Secretary of State's published candidate guides and elections calendar the counties family's
// fixtures reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1). The 2018, 2022
// and 2024 guides are read from the copies county clerks publish on their own hosts, since the
// Secretary of State's site no longer serves them; the 2026 calendar is the Secretary of State's own.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const GUIDE_2018: FixtureSource = {
  title: 'West Virginia Secretary of State, Running for Office in West Virginia 2018 (Monongalia County Clerk copy)',
  url: 'https://www.monongaliacountyclerk.com/myfiles/elections/2018CandidateFilingInformationandForms/2018_Running_for_Office_Booklet.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'b81553af7a6ab1aac96752bcbcfa5e07649414d6b587ac92de2d67c2a87fa791',
};

export const GUIDE_2022: FixtureSource = {
  title: 'West Virginia Secretary of State, 2022 Running for Office Guide (Monongalia County Clerk copy)',
  url: 'https://www.monongaliacountyclerk.com/myfiles/elections/2022Primary/Candidate_Filing_Information/Running_for_Office_Guide_2022.pdf',
  retrievedOn: '2026-12-07',
  sha256: '859f90cc6fd558f7bf1a78833719f8fedae5e244d871a901c6ba2e42581f2c44',
};

export const GUIDE_2024: FixtureSource = {
  title: 'West Virginia Secretary of State, 2024 Running for Office Guide (Putnam County Clerk copy)',
  url: 'https://putnamcountywv.gov/county-clerk/wp-content/uploads/sites/3/2023/09/Running-for-Office.pdf',
  retrievedOn: '2026-12-07',
  sha256: '5c86d87b5155ffe21fc263eee4b532298317464c6b4e632c84628c522e03e352',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'West Virginia Secretary of State, 2026 Elections Calendar (revised July 27, 2026)',
  url: 'https://sos.wv.gov/media/467/download?inline=',
  retrievedOn: '2026-12-07',
  sha256: '7300cac51a622452919660a96e13abd37e6597b076894943e59d39b060cd5363',
};
