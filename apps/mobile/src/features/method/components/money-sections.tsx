import { formatMoney } from '@citizenrun/shared';
import { cycleLabel } from '@citizenrun/shared/funding';
import { formatList } from '@citizenrun/shared/pages/words';
import type { JSX, RefObject } from 'react';
import type { ViewInstance } from 'react-native';

import { MethodSection } from '@/ui/components/method-section';
import { MethodTable } from '@/ui/components/method-table';
import type { DisplayValue } from '@/ui/display-value';

import { METHOD_KIND_CHANNELS } from '../view-models/constants';
import { placesOf } from '../view-models/how-we-count.build';
import type { MethodAnchor, MethodSectionAnchor } from '../view-models/how-we-count.build';
import type { HowWeCountViewModel } from '../view-models/how-we-count.types';

import { DonorGroupParts } from './donor-groups';
import type { MethodT, MethodWords } from './method-words';
import { PlaceParts } from './place-section';
import { Paragraphs } from './prose-parts';
import { NotShownParts, StatusParts } from './status-parts';

type ReadyData = Extract<HowWeCountViewModel, { status: 'ready' }>['data'];
/** The money part of the page as the view-model hands it over. */
export type MoneyPart = NonNullable<ReadyData['money']>;
/** The published money rules and today's counts. */
export type Money = Extract<MoneyPart, { status: 'ready' }>['data'];

/** Every anchor a section of the page is drawn under. */
export type PageAnchor = MethodSectionAnchor;
/** The anchors of the sections the money part draws. */
type MoneyAnchor = Exclude<MethodAnchor, 'corrections'>;

/** The page's sections that say how money is shown, in the page's order. */
export const MONEY_ANCHORS = [
  'money',
  'places',
  'kinds',
  'numbers',
  'order',
  'pages',
  'platforms',
  'sources',
  'status',
  'not-shown',
  'cannot-show',
] as const satisfies readonly MoneyAnchor[];

const UNKNOWN: DisplayValue = { text: null, about: false };

/** The base of a section's id. */
const SECTION_ID = 'method.section';

function known(text: string): DisplayValue {
  return { text, about: false };
}

/** The headings of the page's sections, by anchor: an anchor is a part of an address, not a key. */
export function sectionTitles(t: MethodT): Readonly<Record<PageAnchor, string>> {
  return {
    money: t('method:section.money'),
    places: t('method:section.places'),
    kinds: t('method:section.kinds'),
    numbers: t('method:section.numbers'),
    order: t('method:section.order'),
    pages: t('method:section.pages'),
    platforms: t('method:section.platforms'),
    sources: t('method:sources.title'),
    executive: t('method:executive.title'),
    status: t('method:section.status'),
    'not-shown': t('method:section.notShown'),
    'cannot-show': t('method:section.cannotShow'),
    topics: t('method:section.topics'),
    record: t('method:section.record'),
    counting: t('method:section.counting'),
    rubric: t('method:section.rubric'),
    motions: t('method:section.motions'),
    coverage: t('method:section.coverage'),
    corrections: t('method:section.corrections'),
  };
}

/** The id of a section, and of a table in it. */
export function sectionTestID(anchor: PageAnchor): string {
  return `${SECTION_ID}-${anchor}`;
}

function tableTestID(anchor: MoneyAnchor): string {
  return `${sectionTestID(anchor)}-table`;
}

export type MoneySectionsProps = {
  money: Money;
  titles: Readonly<Record<MoneyAnchor, string>>;
  /** The anchor the page lands on, and where its heading is handed over; null for none. */
  landing: string | null;
  landingRef: RefObject<ViewInstance | null>;
  words: MethodWords;
};

/**
 * The eleven sections that say how money is shown: what Funding lists, where it is covered, the
 * kinds of row, the numbers the rules use, the order, which committees have a page, the payment
 * platforms, how donors are grouped, how complete each committee's rows are in one period, whose
 * rows are not shown, and what no public record shows. Every figure is the one that was sent. An
 * older answer has no list of places, and the page then has no section for them.
 */
export function MoneySections({
  money,
  titles,
  landing,
  landingRef,
  words,
}: MoneySectionsProps): JSX.Element {
  const { t, plain, locale } = words;
  const { thresholds, ruleM } = money;
  const section = (
    anchor: MoneyAnchor,
  ): { anchor: string; title: string; ref?: RefObject<ViewInstance | null>; testID: string } => ({
    anchor,
    title: titles[anchor],
    ...(landing === anchor ? { ref: landingRef } : {}),
    testID: sectionTestID(anchor),
  });

  // A sentence that words an amount or a share takes the number itself, which its format words;
  // the typed t takes such a value only as text.
  const figures = { t: plain };
  const numbers = [
    figures.t('method:numbers.rowFloor', { floorCents: thresholds.rowFloorCents }),
    t('method:numbers.smallGroup', { count: thresholds.smallGroup }),
    t('method:numbers.median', { count: thresholds.medianMinCampaigns }),
    figures.t('method:numbers.shortList', {
      max: thresholds.shortListDirectMax,
      directCents: thresholds.shortListDirectMinCents,
      spendingCents: thresholds.shortListSpendingMinCents,
      floorCents: thresholds.rowFloorCents,
    }),
    figures.t('method:numbers.typeBreakdown', { shareBp: thresholds.typeBreakdownMinBp }),
  ];

  const places = placesOf(money);

  return (
    <>
      <MethodSection {...section('money')}>
        <Paragraphs texts={[t('method:money.intro'), t('method:statements.disclosure')]} />
      </MethodSection>

      {places === null ? null : (
        <MethodSection {...section('places')}>
          <PlaceParts
            places={places}
            loaded={money.loaded}
            words={words}
            testID={sectionTestID('places')}
          />
        </MethodSection>
      )}

      <MethodSection {...section('kinds')}>
        <MethodTable
          caption={titles.kinds}
          columns={[
            { id: 'kind', header: t('funding:ui.column.kind') },
            { id: 'what', header: t('method:kinds.colWhat'), prose: true },
            { id: 'source', header: t('method:kinds.colSource'), prose: true },
          ]}
          rows={METHOD_KIND_CHANNELS.map((channel, index) => ({
            id: String(index),
            cells: {
              kind: known(t(`funding:ui.channel.${channel}`)),
              what: known(t(`method:channel.${channel}`)),
              source: known(t(`method:channelSource.${channel}`)),
            },
          }))}
          testID={tableTestID('kinds')}
        />
      </MethodSection>

      <MethodSection {...section('numbers')}>
        <MethodTable
          caption={titles.numbers}
          columns={[{ id: 'rule', header: titles.numbers }]}
          rows={numbers.map((sentence, index) => ({
            id: String(index),
            cells: { rule: known(sentence) },
          }))}
          testID={tableTestID('numbers')}
        />
      </MethodSection>

      <MethodSection {...section('order')}>
        <Paragraphs
          texts={[
            t('method:order.rows'),
            t('method:order.limit'),
            t('method:order.median'),
            t('method:order.context'),
            t('method:order.noRank'),
          ]}
        />
      </MethodSection>

      <MethodSection {...section('pages')}>
        <Paragraphs texts={[t('method:ruleM.intro')]} />
        <MethodTable
          caption={titles.pages}
          columns={[
            { id: 'periods', header: t('method:ruleM.periods') },
            { id: 'direct', header: t('method:ruleM.direct'), numeric: true },
            { id: 'independent', header: t('method:ruleM.independent'), numeric: true },
            { id: 'earmarked', header: t('method:ruleM.earmarked'), numeric: true },
          ]}
          rows={[
            {
              id: '0',
              cells: {
                periods:
                  ruleM.cycles.length === 0
                    ? UNKNOWN
                    : known(formatList(ruleM.cycles.map(cycleLabel), plain)),
                direct: known(formatMoney(ruleM.directCents, locale)),
                independent: known(formatMoney(ruleM.independentCents, locale)),
                earmarked: known(formatMoney(ruleM.earmarkedCents, locale)),
              },
            },
          ]}
          testID={tableTestID('pages')}
        />
        <Paragraphs
          texts={[figures.t('method:ruleM.note', { floorCents: thresholds.rowFloorCents })]}
        />
      </MethodSection>

      <MethodSection {...section('platforms')}>
        <Paragraphs texts={[t('method:platforms.intro')]} />
        {money.platforms.length === 0 ? null : (
          <MethodTable
            caption={titles.platforms}
            columns={[
              { id: 'name', header: t('method:platforms.name') },
              { id: 'basis', header: t('method:platforms.basis') },
            ]}
            rows={money.platforms.map((platform, index) => ({
              id: String(index),
              cells: { name: known(platform.name), basis: known(platform.basis) },
            }))}
            testID={tableTestID('platforms')}
          />
        )}
      </MethodSection>

      <MethodSection {...section('sources')}>
        <DonorGroupParts money={money} words={words} testID={sectionTestID('sources')} />
      </MethodSection>

      <MethodSection {...section('status')}>
        <StatusParts money={money} words={words} testID={sectionTestID('status')} />
      </MethodSection>

      <MethodSection {...section('not-shown')}>
        <NotShownParts
          notShown={money.notShown}
          words={words}
          testID={sectionTestID('not-shown')}
        />
      </MethodSection>

      <MethodSection {...section('cannot-show')}>
        <Paragraphs
          texts={[t('method:statements.cannotShow'), t('method:statements.partyCoordinated')]}
        />
      </MethodSection>
    </>
  );
}
