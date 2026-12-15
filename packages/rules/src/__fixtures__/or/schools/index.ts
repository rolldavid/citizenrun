// Every fixture of Oregon's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as notice2023 } from './2023-multnomah-notice.fixtures.ts';
import { fixture as manual2024 } from './2024-2025-candidate-manual.fixtures.ts';
import { fixture as manual2026 } from './2026-2027-candidate-manual.fixtures.ts';

export const OR_SCHOOLS_FIXTURES: readonly RulesFixture[] = [notice2023, manual2024, manual2026];

/** One declaration per (track set, track) pair the fixtures exercise. */
export const OR_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'or.or_school_district.nonpartisan',
    trackSet: 'or_school_district',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The deadline is the 61st day before the third Tuesday in May (15 to 21 May), a Thursday from 15 to 21 March; no holiday of ORS 187.010 or of the federal list falls in March, so ORS 246.021 never moves it.',
    },
  },
  {
    id: 'or.or_school_district.incumbent',
    trackSet: 'or_school_district',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The incumbent deadline is seven days before the 61st day before the third Tuesday in May, a Thursday from 8 to 14 March; no holiday of ORS 187.010 or of the federal list falls in March.',
    },
    // ORS 260.034 is operative from 1 January 2026 (Or. Laws 2024, ch. 9, § 23(4)); the 2027
    // regular district election is the first it reaches.
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: {
        citation: 'ORS 260.034',
        sourceUrl: 'https://www.oregonlegislature.gov/bills_laws/ors/ors260.html',
        quote:
          'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
        validFrom: '2026-01-01',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'The incumbent deadline first reaches the regular district election of 18 May 2027; no earlier district election had one.',
    },
  },
];
