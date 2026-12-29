import type { CardContext } from '@citizenrun/cards';
import {
  formatDate,
  formatNumber,
  outcomeOnFile,
  sentOrNull,
  wereOnBallot,
} from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';

import { partyFactsOf } from '@/lib/view-models/depth';
import type { PersonRowProps } from '@/ui/components/person-row';
import type { SourceLinkProps } from '@/ui/components/source-link';
import { presentPartyFacts, sourceLine } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { plainProof } from './present-office';
import type { OfficePageActions } from './present-office';

type LastBallot = NonNullable<OfficeDetail['lastBallot']>;

/** The rows drawn at first; the rest are one tap away. */
const FIRST_ROWS = 5;

export type LastBallotProps = {
  title: string;
  /** The day of the vote, and that its result, or only its count, is not known yet. */
  line: string;
  rows: PersonRowProps[];
  /** The way to the rest; null where every row is drawn. */
  showAll: string | null;
  /** How many people the answer holds back, once every row is drawn; null for none. */
  more: string | null;
  source: SourceLinkProps;
};

/** One source per page the names were read from, each with the names it stands behind. */
function nameSources(
  ballot: LastBallot,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'proofBind'>,
): ReturnType<typeof plainProof>['sources'] {
  const byPage = new Map<string, { names: string[]; checkedAt: string | null }>();
  for (const { person, sourceUrl, checkedAt } of ballot.people) {
    if (sourceUrl === null) {
      continue;
    }
    const known = byPage.get(sourceUrl);
    if (known === undefined) {
      byPage.set(sourceUrl, { names: [person.name], checkedAt });
    } else {
      known.names.push(person.name);
      // The page is as old as its oldest check.
      if (checkedAt !== null && (known.checkedAt === null || checkedAt < known.checkedAt)) {
        known.checkedAt = checkedAt;
      }
    }
  }
  return [...byPage].flatMap(([sourceUrl, { names, checkedAt }]) =>
    plainProof(
      { label: '', value: '', sourceUrl, quote: null, checkedAt, confidence: null },
      t,
      ctx,
      page.proofBind(null),
    ).sources.map((source) => ({ ...source, value: names.join(', ') })),
  );
}

/**
 * The people of the last ballot while its result is not known: a person row each, by name, with the
 * party the ballot read and no status, so nobody is said to have won or lost. They are said to have
 * been on the ballot only where each is on file as on it; else they filed. Null for none.
 */
export function presentLastBallot(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
  all: boolean,
): LastBallotProps | null {
  const ballot = sentOrNull(office.lastBallot);
  if (ballot === null) {
    return null;
  }
  const { people, peopleCount, electionDate, electionDateMeta } = ballot;
  // Each election of the day has its own proof; an older answer sends the first alone.
  const dayMetas = [electionDateMeta, ...(sentOrNull(ballot.otherDateMetas) ?? [])];
  const title = wereOnBallot(ballot)
    ? t('office:lastBallot.onBallot')
    : t('office:lastBallot.filed');
  const date = formatDate(electionDate, ctx.locale, 'long');
  const shown = all ? people : people.slice(0, FIRST_ROWS);
  return {
    title,
    line: outcomeOnFile(ballot)
      ? t('office:lastBallot.lineNoCount', { date })
      : t('office:lastBallot.line', { date }),
    rows: shown.map(({ person, partyLabel }) => {
      const { tags, note } = presentPartyFacts(
        partyFactsOf(person, office.partisan, partyLabel),
        t,
      );
      return {
        image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
        name: person.name,
        handle: null,
        line: null,
        tags,
        note,
        tag: null,
        action: null,
        href: `/c/${person.slug}`,
        testID: OFFICE_TEST_IDS.lastBallotRow,
      };
    }),
    showAll:
      shown.length < people.length
        ? t('office:running.showAll', { count: formatNumber(people.length, ctx.locale) })
        : null,
    more:
      shown.length === people.length && peopleCount > people.length
        ? t('office:lastBallot.more', {
            count: peopleCount - people.length,
            number: formatNumber(peopleCount - people.length, ctx.locale),
          })
        : null,
    source: {
      confidence: electionDateMeta.confidence,
      text: sourceLine(electionDateMeta, t, ctx),
      onPress: () => {
        const proofOf = (meta: typeof electionDateMeta) =>
          plainProof(
            {
              label: title,
              value: date,
              sourceUrl: meta.sourceUrl,
              quote: meta.quote,
              checkedAt: meta.checkedAt,
              confidence: meta.confidence,
              sourceWithheld: meta.sourceWithheld === true,
            },
            t,
            ctx,
            page.proofBind('election_date'),
          );
        page.openProof({
          ...proofOf(electionDateMeta),
          sources: [
            ...dayMetas.flatMap((meta) => proofOf(meta).sources),
            ...nameSources(ballot, t, ctx, page),
          ],
          ruleCitation: electionDateMeta.ruleCitation,
        });
      },
      testID: OFFICE_TEST_IDS.lastBallotSource,
    },
  };
}
