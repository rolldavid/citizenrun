import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { BarRow } from '@/ui/components/bar-row';
import { Button } from '@/ui/components/button';
import { MoneyPurposes } from '@/ui/components/campaign-money';
import { ChoiceControl } from '@/ui/components/choice-control';
import { useLargerText } from '@/ui/components/crowded-beside';
import { DetailScroll } from '@/ui/components/detail-scroll';
import { FundingGroup } from '@/ui/components/funding-period';
import type { FundingPeriodProps } from '@/ui/components/funding-period';
import { GiftFigures } from '@/ui/components/gift-figures';
import { GradientFill } from '@/ui/components/gradient-fill';
import { GroupCard } from '@/ui/components/group-card';
import { IconButton } from '@/ui/components/icon-button';
import { Link } from '@/ui/components/link';
import { MoneyFacts } from '@/ui/components/money-facts';
import { MoneyHistoryFacts } from '@/ui/components/money-history';
import type { MoneyHistoryEntryProps } from '@/ui/components/money-history';
import type { MoneyRowProps } from '@/ui/components/money-row';
import type { OutsideKind } from '@/ui/components/outside-totals';
import { SectionHeader } from '@/ui/components/section-header';
import { Sheet } from '@/ui/components/sheet';
import { Skeleton } from '@/ui/components/skeleton';
import { SplitBar } from '@/ui/components/split-bar';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { outsideShares } from '@/ui/present/present-money-depth';
import { presentMoneySplit } from '@/ui/present/present-money-split';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { radius, size, space } from '@/ui/tokens';

import type { FundingSectionData } from '../view-models/funding-section.types';

import { FUNDING_TEST_IDS } from './funding-ids';
import { useFundingWords } from './funding-words';
import { MoneyShare } from './money-share';
import { MoneySources } from './money-sources';
import { useFundingShown } from './use-funding-shown';
import type { FundingShown } from './use-funding-shown';

/** The ids of the money on a person's page. A row that opens a sheet adds its own name. */
export const PERSON_MONEY_TEST_IDS = {
  raised: 'funding.raised-card',
  split: 'funding.split',
  row: 'funding.calm-row',
  all: 'funding.calm-all',
  about: 'funding.calm-about',
  who: 'funding.calm-who',
  campaign: 'funding.calm-campaign',
  detail: 'funding.calm-detail',
  sheet: 'funding.calm-sheet',
  showPeriod: 'funding.calm-show-period',
} as const;

type Group = FundingPeriodProps['groups'][number];

/** The rows of a list before the one that leads to all of them. */
const ROWS_SHOWN = 5;

const PARTS: ViewStyle = { gap: space.x6 };
const COLUMNS: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x4 };
const COLUMN: ViewStyle = { flex: 1, minWidth: 0, gap: space.x6 };
const RAISED: ViewStyle = {
  borderRadius: radius.card,
  overflow: 'hidden',
  padding: space.x4 + space.x1,
};
const VALUE: ViewStyle = { marginTop: space.x1, alignItems: 'flex-start' };
const UNDER: ViewStyle = { marginTop: space.x1 };
const SPLIT: ViewStyle = { marginTop: space.x4 };
const LEAD: ViewStyle = { gap: space.x2 + space.pip };
const TILES: ViewStyle = { flexDirection: 'row', gap: space.x2 + space.pip };
const TILES_STACKED: ViewStyle = { gap: space.x2 + space.pip };
const TILE: ViewStyle = { flex: 1, minWidth: 0 };
const NOTE: ViewStyle = { paddingVertical: space.x1 };
const LINES: ViewStyle = { gap: space.x3 };
const COMMITTEE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const SHARE: ViewStyle = { position: 'absolute', top: space.x2, right: space.x2 };
const BESIDE_SHARE: ViewStyle = { marginRight: size.target };
/** The most characters of an amount that stands in its larger size on a phone, and at large text. */
const LARGE_MAX = 11;
const LARGE_MAX_LARGER_TEXT = 9;

/** What stands open over the page. A group is named, so its rows grow as they come. */
type Open =
  | { kind: 'committee'; row: MoneyRowProps; about: string }
  | { kind: 'group'; id: string }
  | { kind: 'about'; id: string }
  | { kind: 'campaign'; id: string }
  | { kind: 'amounts' | 'sources' | 'spending' | 'gifts' | 'howTo' };

/** The money while it loads, in the place its card and rows will take. */
export function PersonMoneyLoading(): JSX.Element {
  return (
    <View aria-busy={true} testID={FUNDING_TEST_IDS.section}>
      <GroupCard>
        <Skeleton shape="line" lines={6} />
      </GroupCard>
    </View>
  );
}

function Block({
  label,
  trailing = null,
  children,
}: {
  label: string;
  trailing?: JSX.Element | null;
  children: ReactNode;
}): JSX.Element {
  return (
    <View role="group" aria-label={label}>
      <SectionHeader label={label} level={3} {...(trailing === null ? {} : { trailing })} />
      {children}
    </View>
  );
}

/** What was raised, once, with the bar of where it came from. */
function Raised({ shown }: { shown: FundingShown }): JSX.Element | null {
  const { funding, ctx } = useFundingWords();
  const layout = useBreakpoint();
  const most = useLargerText() ? LARGE_MAX_LARGER_TEXT : LARGE_MAX;
  const { period, props, total, share } = shown;
  const raised = props?.glance?.raised ?? null;
  if (period === null || raised === null || total === null) {
    return null;
  }
  const parts = presentMoneySplit(period, total, funding, ctx);
  const day = props?.glance?.day ?? null;
  const beside = layout.breakpoint !== 'compact' && parts.length > 0;
  return (
    <View style={RAISED} testID={PERSON_MONEY_TEST_IDS.raised}>
      <GradientFill gradient="wash" />
      <View style={beside ? [COLUMNS, { alignItems: 'center' }] : null}>
        <View style={beside ? TILE : null}>
          <View style={share === null || beside ? null : BESIDE_SHARE}>
            <Text role="eyebrow" tone="secondary">
              {raised.label}
            </Text>
          </View>
          <WordSpace />
          <View style={VALUE}>
            <Text
              role={raised.value.length > most ? 'numeralTitle' : 'numeralDisplay'}
              tabular={true}
              selectable={true}
            >
              {raised.value}
            </Text>
          </View>
          {day === null ? null : (
            <View style={UNDER}>
              <Text role="caption" tone="secondary">
                {day}
              </Text>
            </View>
          )}
        </View>
        {parts.length === 0 ? null : (
          <View style={beside ? [TILE, share === null ? null : BESIDE_SHARE] : SPLIT}>
            <SplitBar parts={parts} testID={PERSON_MONEY_TEST_IDS.split} />
          </View>
        )}
      </View>
      {share === null ? null : (
        <View style={SHARE}>
          <MoneyShare {...share} />
        </View>
      )}
    </View>
  );
}

/** What was spent and what was left, a tile each, then what qualifies the amounts. */
function Balances({
  glance,
}: {
  glance: NonNullable<FundingPeriodProps['glance']>;
}): JSX.Element | null {
  const large = useLargerText();
  const { beside, lines } = glance;
  if (beside.length === 0 && lines.length === 0) {
    return null;
  }
  return (
    <View style={LEAD}>
      {beside.length === 0 ? null : (
        <View style={large ? TILES_STACKED : TILES}>
          {beside.map(({ id, label, value, detail = null, said }) => (
            <View
              key={id}
              style={large ? null : TILE}
              accessible={true}
              {...(said === null ? {} : { 'aria-label': said })}
              testID={`funding.balance-${id}`}
            >
              <GroupCard>
                <Text role="eyebrow" tone="secondary">
                  {label}
                </Text>
                <WordSpace />
                <View style={UNDER}>
                  <Text role="numeralHeading" tabular={true}>
                    {value ?? ''}
                  </Text>
                </View>
                {detail === null ? null : (
                  <View style={UNDER}>
                    <Text role="caption" tone="secondary">
                      {detail}
                    </Text>
                  </View>
                )}
              </GroupCard>
            </View>
          ))}
        </View>
      )}
      {lines.map((line) => (
        <Text key={line} role="caption" tone="secondary">
          {line}
        </Text>
      ))}
    </View>
  );
}

/** One committee on its sheet: the amount, the limit or the middle of the field right under it, then the rest. */
function CommitteeFacts({
  row,
  onLeave,
}: {
  row: MoneyRowProps;
  onLeave: () => void;
}): JSX.Element {
  const { figure, line, sideLine, notes, committee } = row;
  return (
    <View style={LINES}>
      {figure === null && sideLine === null ? null : (
        <View>
          {figure === null ? null : (
            <Text role="numeralTitle" tabular={true} selectable={true}>
              {figure.text}
            </Text>
          )}
          {sideLine === null ? null : (
            <View style={UNDER}>
              <Text role="body" selectable={true}>
                {sideLine}
              </Text>
            </View>
          )}
        </View>
      )}
      {[line, ...notes].map((each, index) => (
        // The lines stand in the order sent, so a line's place is its key.
        <Text key={index} role="caption" tone="secondary" selectable={true}>
          {each}
        </Text>
      ))}
      {committee === null ? null : (
        <Link
          href={committee.href}
          row={COMMITTEE}
          label={committee.said}
          onPress={onLeave}
          testID="funding.calm-committee"
        >
          {committee.label}
        </Link>
      )}
    </View>
  );
}

/** The name of a group on this page: a few words, with the sentence it was sent under behind them. */
function useGroupName(): (group: Group) => string {
  const { t } = useFundingWords();
  return (group) => {
    switch (group.id) {
      case 'campaign':
        return t('funding:ui.calm.largest');
      case 'earmarked':
        return t('funding:ui.calm.passedOn');
      case 'state':
        return t('funding:ui.calm.organizations');
      case 'leadership':
        return t('funding:ui.calm.leadership');
      case 'jfc':
        return t('funding:ui.calm.jfc');
      case 'bundled':
        return t('funding:ui.calm.bundled');
      default:
        return group.heading.text;
    }
  };
}

/** The groups with a card of their own; every other one stands behind a row of the details. */
const ON_CARDS: ReadonlySet<string> = new Set(['campaign', 'earmarked', 'state']);

/** The rows of a group that name who gave, the largest first as they were sent. */
function CardOfRows({
  group,
  count,
  onOpen,
}: {
  group: Group;
  count: number;
  onOpen: (open: Open) => void;
}): JSX.Element {
  const { t } = useFundingWords();
  const label = useGroupName()(group);
  const named = group.rows.filter((row) => row.name !== null).slice(0, ROWS_SHOWN);
  const isWhole = named.length === group.rows.length && group.showAll === null;
  // The words over the first list say it all; the others have a sentence of their own to read.
  const explained = group.id === 'campaign' ? null : group.heading.text;
  return (
    <Block
      label={label}
      trailing={
        explained === null ? null : (
          <IconButton
            icon="info"
            size="sm"
            variant="plain"
            label={t('funding:ui.calm.about')}
            onPress={() => {
              onOpen({ kind: 'about', id: group.id });
            }}
            testID={`${PERSON_MONEY_TEST_IDS.about}-${group.id}`}
          />
        )
      }
    >
      <View testID={group.testID}>
        <GroupCard>
          {named.map((row) => (
            <BarRow
              key={row.testID}
              title={row.name ?? ''}
              figure={row.figure?.text ?? null}
              share={row.figure?.share ?? null}
              onPress={() => {
                onOpen({ kind: 'committee', row, about: label });
              }}
              testID={row.testID}
            />
          ))}
          {isWhole ? null : (
            <BarRow
              title={t('funding:ui.calm.seeAll', { count })}
              figure={null}
              onPress={() => {
                onOpen({ kind: 'group', id: group.id });
              }}
              testID={`${PERSON_MONEY_TEST_IDS.all}-${group.id}`}
            />
          )}
        </GroupCard>
      </View>
    </Block>
  );
}

/** What others spent, for and against as two bars of one look; no kind is added to another. */
function SpentByOthers({
  kinds,
  share,
  hasRows,
  onOpen,
}: {
  kinds: readonly OutsideKind[];
  share: (kind: string, side: string) => number | null;
  hasRows: boolean;
  onOpen: (open: Open) => void;
}): JSX.Element {
  const { t } = useFundingWords();
  return (
    <Block label={t('funding:ui.calm.byOthers')}>
      <View testID="funding.outside">
        <GroupCard>
          {kinds.map((kind) => (
            <View key={kind.id}>
              <Text role="caption" tone="secondary">
                {kind.label}
              </Text>
              {kind.sides.map((side) => (
                <BarRow
                  key={side.id}
                  title={side.label}
                  figure={side.value}
                  share={share(kind.id, side.id)}
                  bar="thick"
                  {...(side.said === null ? {} : { said: side.said })}
                  testID={`funding.outside-${kind.id}-${side.id}`}
                />
              ))}
            </View>
          ))}
          <View style={NOTE}>
            <Text role="caption" tone="secondary">
              {t('funding:ui.calm.notReceived')}
            </Text>
          </View>
          {hasRows ? (
            <BarRow
              title={t('funding:ui.outside.who')}
              figure={null}
              onPress={() => {
                onOpen({ kind: 'group', id: 'others' });
              }}
              testID={PERSON_MONEY_TEST_IDS.who}
            />
          ) : null}
        </GroupCard>
      </View>
    </Block>
  );
}

/**
 * A person's money behind its row on their page: what was raised as one large amount with the bar of
 * where it came from, what was spent and what was left, the largest committees, what others spent, and one
 * row for each other campaign. Each amount stands once. Every sentence of the reports, the averages and
 * the lists in full stand on the sheet behind their row; the law's limit and the middle of the field stand
 * right under a committee's amount there. Nothing is added up, and no color says for or against.
 */
export function PersonMoney({ data }: { data: FundingSectionData }): JSX.Element {
  const { t } = useFundingWords();
  const layout = useBreakpoint();
  const shown = useFundingShown(data, ROWS_SHOWN);
  const groupName = useGroupName();
  const { period, props, history, lobbying, sources, periods } = shown;
  // What was opened last stays drawn while its sheet leaves.
  const [open, setOpen] = useState<{ of: Open; up: boolean } | null>(null);
  const close = (): void => {
    setOpen((now) => (now === null ? null : { ...now, up: false }));
  };
  const groups: readonly Group[] = [
    ...(props?.groups ?? []),
    ...(props?.outsideGroups ?? []),
    ...(lobbying === null ? [] : [lobbying]),
  ];
  const show = (of: Open): void => {
    // The whole list is asked for as it is opened.
    if (of.kind === 'group') {
      groups.find(({ id }) => id === of.id)?.showAll?.onPress();
    }
    setOpen({ of, up: true });
  };

  const countOf = (id: string): number =>
    period?.groups.find(({ group }) => group === id)?.rowCount ?? 0;
  const spending = groups.find(({ id }) => id === 'spending');
  const purposes = props?.campaign?.purposes ?? null;
  const others = groups.filter(({ id }) => id === 'others');
  const onCards = groups.filter(({ id, rows }) => ON_CARDS.has(id) && rows.length > 0);
  const behind = groups.filter(
    ({ id }) => id !== 'others' && id !== 'spending' && !onCards.some((card) => card.id === id),
  );
  const glance = props?.glance ?? null;
  const outside = props?.outside ?? null;
  const totals = props?.totals ?? [];
  // A campaign that took no committee money says so where the committees would stand.
  const noCommittee = totals.find(({ id }) => id === 'noCommitteeMoney') ?? null;
  const said = totals.filter((line) => line !== noCommittee);
  const howTo = [
    ...said.map(({ text }) => text),
    ...(shown.seatLine === null ? [] : [shown.seatLine]),
    ...(history?.notes ?? []),
    ...(shown.footer === '' ? [] : [shown.footer]),
  ];

  const campaigns = (history?.entries ?? []).filter(({ shownAbove }) => shownAbove === null);
  const selected = data.selectedCycle ?? 0;
  /** The period and the scope an entry of the list is of, as its id has them. */
  const placeOf = (id: string): { scope: string; cycle: number } => {
    const at = id.lastIndexOf(':');
    return { scope: id.slice(0, at), cycle: Number(id.slice(at + 1)) };
  };
  const areEarlier = campaigns.every(({ id }) => placeOf(id).cycle < selected);
  const listed = new Set((history?.entries ?? []).map(({ id }) => id));
  // The rows of the other campaigns choose the period; without them a control does.
  const needsChoice =
    periods.length > 1 &&
    periods.some(({ cycle }) => !listed.has(`${data.money.scope}:${String(cycle)}`));

  const details: { of: Open; title: string }[] = [
    ...(glance?.detail == null
      ? []
      : [{ of: { kind: 'amounts' as const }, title: t('funding:ui.calm.amounts') }]),
    ...(sources === null
      ? []
      : [{ of: { kind: 'sources' as const }, title: t('funding:ui.calm.industries') }]),
    ...(purposes === null && spending === undefined
      ? []
      : [{ of: { kind: 'spending' as const }, title: t('funding:ui.calm.spentOn') }]),
    ...(props?.gifts == null
      ? []
      : [{ of: { kind: 'gifts' as const }, title: t('funding:ui.calm.gifts') }]),
    ...behind.map((group) => ({
      of: { kind: 'group' as const, id: group.id },
      title: groupName(group),
    })),
    ...(howTo.length === 0
      ? []
      : [{ of: { kind: 'howTo' as const }, title: t('funding:ui.calm.howTo') }]),
  ];

  const lead = (
    <View style={LEAD}>
      <Raised shown={shown} />
      {(props?.parts ?? []).map(({ id, label, value }) => (
        <GroupCard key={id}>
          <BarRow title={label} figure={value} testID={`funding.part-${id}`} />
        </GroupCard>
      ))}
      {glance === null ? null : <Balances glance={glance} />}
    </View>
  );
  const committees =
    onCards.length === 0 && noCommittee === null ? null : (
      <>
        {noCommittee === null ? null : <Text role="body">{noCommittee.text}</Text>}
        {onCards.map((group) => (
          <CardOfRows key={group.id} group={group} count={countOf(group.id)} onOpen={show} />
        ))}
      </>
    );
  const spentByOthers =
    outside === null ? (
      others.length === 0 ? null : (
        <Block label={t('funding:ui.calm.byOthers')}>
          <GroupCard>
            <Text role="caption" tone="secondary">
              {t('funding:ui.calm.notReceived')}
            </Text>
            <BarRow
              title={t('funding:ui.outside.who')}
              figure={null}
              onPress={() => {
                show({ kind: 'group', id: 'others' });
              }}
              testID={PERSON_MONEY_TEST_IDS.who}
            />
          </GroupCard>
        </Block>
      )
    ) : (
      <SpentByOthers
        kinds={outside.kinds}
        share={outsideShares(period?.outside)}
        hasRows={others.length > 0}
        onOpen={show}
      />
    );
  const otherCampaigns =
    campaigns.length === 0 ? null : (
      <Block label={areEarlier ? t('funding:ui.calm.earlier') : t('funding:ui.calm.others')}>
        <View testID="funding.history">
          <GroupCard>
            {campaigns.map((entry) => (
              <BarRow
                key={entry.id}
                title={entry.heading}
                figure={entry.amount}
                lines={entry.office === null ? [] : [{ text: entry.office.title, quiet: true }]}
                onPress={() => {
                  show({ kind: 'campaign', id: entry.id });
                }}
                testID={`${PERSON_MONEY_TEST_IDS.campaign}-${entry.id}`}
              />
            ))}
          </GroupCard>
        </View>
      </Block>
    );
  const more =
    details.length === 0 ? null : (
      <Block label={t('funding:ui.calm.details')}>
        <GroupCard>
          {details.map(({ of, title }) => (
            <BarRow
              key={'id' in of ? of.id : of.kind}
              title={title}
              figure={null}
              onPress={() => {
                show(of);
              }}
              testID={`${PERSON_MONEY_TEST_IDS.detail}-${'id' in of ? of.id : of.kind}`}
            />
          ))}
        </GroupCard>
      </Block>
    );
  const blocks = [
    { id: 'committees', drawn: committees },
    { id: 'others', drawn: spentByOthers },
    { id: 'campaigns', drawn: otherCampaigns },
    { id: 'details', drawn: more },
  ].flatMap(({ id, drawn }) =>
    drawn === null
      ? []
      : [
          <View key={id} style={PARTS}>
            {drawn}
          </View>,
        ],
  );
  const beside = layout.breakpoint !== 'compact' && blocks.length > 1;

  return (
    <View style={PARTS} aria-busy={shown.periodLoading} testID={FUNDING_TEST_IDS.section}>
      {shown.scope === undefined ? null : (
        <ChoiceControl
          label={shown.scope.label}
          value={shown.scope.value}
          options={shown.scope.options}
          wrapValue={true}
          onChange={shown.scope.onChange}
          testID="funding.scope"
        />
      )}
      {shown.periodLoading ? (
        <PersonMoneyLoading />
      ) : (
        <>
          {shown.coverageLine === null ? null : (
            <Text role="body" selectable={true}>
              {shown.coverageLine}
            </Text>
          )}
          {needsChoice ? (
            <ChoiceControl
              label={t('funding:ui.screen.title')}
              value={data.selectedCycle === null ? null : String(data.selectedCycle)}
              options={periods.map(({ cycle, label }) => ({ value: String(cycle), label }))}
              onChange={(value) => {
                data.onSelectCycle(Number(value));
              }}
              testID={FUNDING_TEST_IDS.period}
            />
          ) : null}
          {props?.coverageLine == null || shown.coverageLine !== null ? null : (
            <View>
              {props.coverageLabel == null ? null : <Text role="label">{props.coverageLabel}</Text>}
              <Text role="body" selectable={true}>
                {props.coverageLine}
              </Text>
            </View>
          )}
          {lead}
          {beside ? (
            <View style={COLUMNS}>
              <View style={COLUMN}>{blocks.filter((_block, at) => at % 3 === 0)}</View>
              <View style={COLUMN}>{blocks.filter((_block, at) => at % 3 !== 0)}</View>
            </View>
          ) : (
            blocks
          )}
        </>
      )}
      {shown.footer === '' ? null : (
        <View testID={FUNDING_TEST_IDS.footer}>
          <Text role="caption" tone="secondary">
            {t('funding:ui.calm.noReason')}
          </Text>
        </View>
      )}
      {shown.hasNewerLines ? (
        <Text role="caption" tone="secondary">
          {t('funding:ui.newerLines')}
        </Text>
      ) : null}
      <MoneySheet
        open={open}
        onClose={close}
        titleOf={(of) => details.find((each) => sameOpen(each.of, of))?.title ?? null}
        groups={groups}
        draw={(of) => {
          switch (of.kind) {
            case 'amounts':
              return glance?.detail == null ? null : (
                <MoneyFacts groups={glance.detail.groups} lines={glance.detail.lines} />
              );
            case 'sources':
              return sources === null ? null : <MoneySources {...sources} headed={false} />;
            case 'spending':
              return (
                <View style={PARTS}>
                  {purposes === null ? null : (
                    <MoneyPurposes purposes={purposes} testID="funding.calm-purposes" />
                  )}
                  {spending === undefined ? null : <FundingGroup group={spending} />}
                </View>
              );
            case 'gifts':
              return props?.gifts == null ? null : <GiftFigures {...props.gifts} />;
            case 'howTo':
              return (
                <View style={LINES}>
                  {howTo.map((line) => (
                    <Text key={line} role="body" selectable={true}>
                      {line}
                    </Text>
                  ))}
                </View>
              );
            case 'campaign': {
              const entry = campaigns.find(({ id }) => id === of.id);
              return entry === undefined ? null : (
                <CampaignFacts
                  entry={entry}
                  onLeave={close}
                  onShow={campaignShown(entry, data, placeOf, close)}
                />
              );
            }
            case 'committee':
              return <CommitteeFacts row={of.row} onLeave={close} />;
            case 'about': {
              const group = groups.find(({ id }) => id === of.id);
              return group === undefined ? null : <Text role="body">{group.heading.text}</Text>;
            }
            case 'group':
              return null;
          }
        }}
        nameOf={groupName}
        campaignName={(id) => campaigns.find((entry) => entry.id === id)?.heading ?? ''}
      />
    </View>
  );
}

function sameOpen(a: Open, b: Open): boolean {
  return a.kind === b.kind && ('id' in a ? 'id' in b && a.id === b.id : true);
}

/** Shows an entry's own period on the page, where the page can: its scope first, then its period. */
function campaignShown(
  entry: MoneyHistoryEntryProps,
  data: FundingSectionData,
  placeOf: (id: string) => { scope: string; cycle: number },
  close: () => void,
): (() => void) | null {
  const { scope, cycle } = placeOf(entry.id);
  if (scope === data.money.scope) {
    return data.money.periods.some((period) => period.cycle === cycle)
      ? () => {
          close();
          data.onSelectCycle(cycle);
        }
      : null;
  }
  return data.scope?.options.some((option) => option.value === scope) === true
    ? () => {
        close();
        data.scope?.onSelect(scope);
      }
    : null;
}

/** One of the other campaigns on its sheet: its amount, all that is known of it, and the way to it. */
function CampaignFacts({
  entry,
  onLeave,
  onShow,
}: {
  entry: MoneyHistoryEntryProps;
  onLeave: () => void;
  onShow: (() => void) | null;
}): JSX.Element {
  const { t } = useFundingWords();
  return (
    <View style={LINES}>
      <View>
        {entry.amount === null ? null : (
          <Text role="numeralTitle" tabular={true} selectable={true}>
            {entry.amount}
          </Text>
        )}
        <MoneyHistoryFacts entry={entry} onLeave={onLeave} />
      </View>
      {onShow === null ? null : (
        <Button
          variant="secondary"
          size="md"
          label={t('funding:ui.calm.showPeriod')}
          onPress={onShow}
          testID={PERSON_MONEY_TEST_IDS.showPeriod}
        />
      )}
    </View>
  );
}

/** The one sheet of the money: what was opened, under its name. */
function MoneySheet({
  open,
  onClose,
  titleOf,
  nameOf,
  campaignName,
  groups,
  draw,
}: {
  open: { of: Open; up: boolean } | null;
  onClose: () => void;
  titleOf: (of: Open) => string | null;
  nameOf: (group: Group) => string;
  campaignName: (id: string) => string;
  groups: readonly Group[];
  draw: (of: Open) => JSX.Element | null;
}): JSX.Element | null {
  if (open === null) {
    return null;
  }
  const { of, up } = open;
  const group =
    of.kind === 'group' || of.kind === 'about' ? groups.find(({ id }) => id === of.id) : undefined;
  const title =
    of.kind === 'committee'
      ? (of.row.name ?? of.about)
      : of.kind === 'campaign'
        ? campaignName(of.id)
        : group === undefined
          ? (titleOf(of) ?? '')
          : nameOf(group);
  return (
    <Sheet
      open={up}
      onClose={onClose}
      // A whole list says its own heading, which may be a sentence.
      {...(of.kind === 'group' ? { label: title } : { title })}
      testID={PERSON_MONEY_TEST_IDS.sheet}
    >
      <DetailScroll>
        {of.kind === 'group' ? (
          group === undefined ? null : (
            <FundingGroup
              group={{
                ...group,
                showAll: null,
                // The sheet closes in one way, and keeps the rows that came.
                more:
                  group.more === null || group.more.status === 'end'
                    ? null
                    : { ...group.more, onFewer: onClose },
              }}
            />
          )
        ) : (
          draw(of)
        )}
      </DetailScroll>
    </Sheet>
  );
}
