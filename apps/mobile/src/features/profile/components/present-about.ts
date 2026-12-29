import {
  OFFICIAL_HOST,
  PERSON_FACT_KINDS,
  assertNever,
  formatMoney,
  formatPartDay,
} from '@citizenrun/shared';
import type { PersonFactKind, TFunction } from '@citizenrun/shared';

import type { FactLine, RoleLine } from '@/lib/view-models/over-time.types';
import { joinDots, shownRoles } from '@/ui/present/present-over-time';

import { PERSON_TEST_IDS } from './person-test-ids';

/** One line under the portrait: a kind of fact and its words. */
export type AboutLine = {
  kind: PersonFactKind | 'roles';
  label: string;
  text: string;
  testID: string;
};

function kindLabel(kind: PersonFactKind, t: TFunction): string {
  switch (kind) {
    case 'job':
      return t('profile:about.kind.job');
    case 'education':
      return t('profile:about.kind.education');
    case 'military_service':
      return t('profile:about.kind.militaryService');
    case 'public_service':
      return t('profile:about.kind.publicService');
    case 'official_evaluation':
      return t('profile:about.kind.officialEvaluation');
    default:
      return assertNever(kind);
  }
}

/**
 * The words of one fact in the pieces a line may end between. An evaluation is said with who made
 * it; where nobody is named it is not said at all, for the site it stands on is not who made it.
 */
function wordsOf(fact: FactLine, t: TFunction): string[] {
  const { kind, values, year } = fact;
  const issuer = fact.issuer?.trim() === '' ? null : fact.issuer;
  const plain = values.filter((value) => value.trim() !== '');
  const [first, ...rest] = plain;
  if (first === undefined) {
    return [];
  }
  const joined = (words: readonly string[]): string =>
    words.reduce((said, detail) => t('profile:about.detail', { fact: said, detail }));
  const dated = year === null ? [] : [String(year)];
  if (kind === 'official_evaluation') {
    return issuer === null
      ? []
      : [
          t('profile:about.evaluation', {
            issuer: joined([issuer, ...dated]),
            evaluation: joined([first, ...rest]),
          }),
        ];
  }
  const details = [...(issuer === null ? [] : [issuer]), ...dated];
  return details.length === 0 ? plain : [joined([first, ...rest, ...details])];
}

/** A role with what is known of it: "Council president, since Jan 2026, $60,000 a year". */
function wordsOfRole(role: RoleLine, t: TFunction, locale: string): string {
  return joinDots(
    [
      role.text,
      ...(role.since === null
        ? []
        : [t('common:overTime.since', { date: formatPartDay(role.since, locale) })]),
      ...(role.chosenBy === null ? [] : [t('common:overTime.chosenBy', { who: role.chosenBy })]),
      ...(role.pay === null
        ? []
        : [
            t('common:overTime.rolePay', {
              amount: formatMoney(role.pay.annualCents, locale),
            }),
          ]),
    ],
    t,
  );
}

/**
 * The roles inside a body as one line, where more is known of them than the line under the name
 * says: a role it has no room for, since when, who gave it, what it pays. Null where it says it all.
 */
export function presentAboutRoles(
  roles: readonly RoleLine[],
  t: TFunction,
  locale: string,
): AboutLine | null {
  const { rest } = shownRoles(roles);
  const said = [
    ...new Set(
      roles.flatMap((role) => {
        const words = wordsOfRole(role, t, locale);
        return rest.includes(role.text) || words !== role.text ? [words] : [];
      }),
    ),
  ];
  return said.length === 0
    ? null
    : {
        kind: 'roles',
        label: t('common:overTime.role', { count: said.length }),
        text: said.join('\n'),
        testID: `${PERSON_TEST_IDS.about}-roles`,
      };
}

/** Where a person says these things of themselves: on their campaign site, or in a page of somebody else. */
function ownWords(facts: readonly FactLine[], t: TFunction): string {
  return facts.every(({ source: { host } }) => host !== null && !OFFICIAL_HOST.test(host))
    ? t('profile:about.ownSite')
    : t('profile:about.ownWords');
}

/**
 * What is known of a person beside the office, one line for each kind in one fixed order, for
 * everybody alike. What a person says of themselves is said as theirs. Nothing where nothing is known.
 */
export function presentAbout(facts: readonly FactLine[], t: TFunction): AboutLine[] {
  return PERSON_FACT_KINDS.flatMap((kind): AboutLine[] => {
    const pieces = (of: readonly FactLine[]): string[] => [
      ...new Set(of.flatMap((fact) => wordsOf(fact, t))),
    ];
    const about = facts.filter((fact) => fact.kind === kind);
    const known = pieces(about.filter(({ statedBy }) => statedBy !== 'person'));
    const own = about.filter(({ statedBy }) => statedBy === 'person');
    const said = pieces(own).filter((piece) => !known.includes(piece));
    if (known.length + said.length === 0) {
      return [];
    }
    const label = kindLabel(kind, t);
    return [
      {
        kind,
        label,
        // What only the person says of themselves stands apart, with where they say it.
        text: [
          ...(known.length === 0 ? [] : [joinDots(known, t)]),
          ...(said.length === 0 ? [] : [joinDots([...said, ownWords(own, t)], t)]),
        ].join('\n'),
        testID: `${PERSON_TEST_IDS.about}-${kind}`,
      },
    ];
  });
}
