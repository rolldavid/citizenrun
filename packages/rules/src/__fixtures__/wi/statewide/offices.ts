// The fixture offices of Wisconsin's statewide family, the documents the fixtures reproduce, and the
// case builder the three notices share.
import type { OfficeRef, RulesFixture } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function constitutional(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: true,
    schedule: 'wi_statewide',
    trackSet: 'wi_partisan',
  };
}

/** The constitutional officers: four-year terms from 1970 (Wis. Const. art. V, sec. 1; art. VI, sec. 1). */
export const GOVERNOR = constitutional('governor', 'governor');
export const LIEUTENANT_GOVERNOR = constitutional('lieutenant-governor', 'statewide-executive-other');
export const ATTORNEY_GENERAL = constitutional('attorney-general', 'attorney-general');
export const SECRETARY_OF_STATE = constitutional('secretary-of-state', 'secretary-of-state');
export const STATE_TREASURER = constitutional('state-treasurer', 'state-treasurer');

/** A senator of an odd-numbered district (group A: 2022, 2026). */
export const STATE_SENATE_ODD: Office = {
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'wi_senate',
  trackSet: 'wi_partisan',
  staggerGroup: 'A',
};

/** A senator of an even-numbered district (group B: 2024, 2028). */
export const STATE_SENATE_EVEN: Office = { ...STATE_SENATE_ODD, staggerGroup: 'B' };

/** A member of the Assembly: chosen biennially (Wis. Const. art. IV, sec. 4). */
export const STATE_HOUSE: Office = {
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'wi_general',
  trackSet: 'wi_partisan',
};

/** A representative in Congress: elected at every general election (Wis. Stat. 5.02 (5)). */
export const US_HOUSE: Office = {
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'wi_general',
  trackSet: 'wi_partisan',
};

/** The day each fixture's document was saved and hashed. */
export const RETRIEVED_ON = '2026-12-14';

export const SOURCE_2022: RulesFixture['source'] = {
  title:
    'NOTICE OF ELECTION Partisan Primary – August 9, 2022 And General Election – November 8, 2022 (Rusk County Clerk, April 4, 2022)',
  url: 'https://ruskcounty.org/vertical/Sites/%7B0E3C6206-148D-4975-AF41-4ECFC3FF0AF0%7D/uploads/Type_A_fall_2022_1.pdf',
  retrievedOn: RETRIEVED_ON,
  sha256: 'e93c4d4bd0e182bade9d0f1fa73f42a81c67ed11a0b46e2c2e90cdcde4c75172',
};

export const SOURCE_2024: RulesFixture['source'] = {
  title:
    'NOTICE OF ELECTION Partisan Primary – August 13, 2024 And General Election – November 5, 2024 (Manitowoc County Clerk, April 1, 2024)',
  url: 'https://manitowoccountywi.gov/wp-content/uploads/2024/04/2024-Type-A-Fall-1.pdf',
  retrievedOn: RETRIEVED_ON,
  sha256: '229cbfc91c5fe93b1274be93845787075299bf9ac8866f8bc58935cf2904433a',
};

export const SOURCE_2026: RulesFixture['source'] = {
  title:
    'NOTICE OF ELECTION Partisan Primary – August 11, 2026 And General Election – November 3, 2026 (Manitowoc County Clerk, April 2, 2026)',
  url: 'https://manitowoccountywi.gov/wp-content/uploads/2026/04/Notice-of-November-3-2026-General-Election.pdf',
  retrievedOn: RETRIEVED_ON,
  sha256: 'f1b96518c1025a9dea2dbffac9ce46eb26f7d0e88b076b8dceece9ba9d425dca',
};

type Case = RulesFixture['cases'][number];

/** The notice's dates for one year: the contests, and the nomination papers' window. */
export type NoticeYear = {
  readonly year: number;
  readonly primary: string;
  readonly general: string;
  readonly circulate: string; // the first day to circulate nomination papers
  readonly file: string; // the final day for filing them, by 5:00 p.m.
  readonly quote: string; // the notice's sentences that state those dates
};

/**
 * A party case (the office's primary of one party) and an independent case (its general) for each
 * office: both file nomination papers circulated from April 15 by 5:00 p.m. on the final day
 * (Wis. Stat. 8.15 (1), 8.20 (8) (a)).
 */
export function noticeCases(
  notice: NoticeYear,
  offices: readonly (readonly [string, Office])[],
): Case[] {
  const papers = {
    petitionOpens: notice.circulate,
    closesOn: notice.file,
    closesTime: '17:00',
    petitionDue: notice.file,
  } as const;
  return offices.flatMap(([name, office]): Case[] => [
    {
      id: `wi-${String(notice.year)}-primary-${name}-papers`,
      office,
      contest: { date: notice.primary, kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', ...papers }],
      quote: notice.quote,
    },
    {
      id: `wi-${String(notice.year)}-general-${name}-independent`,
      office,
      contest: { date: notice.general, kind: 'general', party: null },
      expect: [{ track: 'independent', ...papers }],
      quote: notice.quote,
    },
  ]);
}
