import { formatMoney, formatNumber, sentOrNull } from '@citizenrun/shared';
import type { CommitteeDetail, TopicMoneyList } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS, cycleLabel } from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';

import type { BasisSheetProps } from '@/ui/components/basis-sheet';
import type { CommitteeFactsProps } from '@/ui/components/committee-facts';
import type { CommitteeHeaderProps } from '@/ui/components/committee-header';
import type { CommitteeTotalsProps } from '@/ui/components/committee-totals';
import type { MethodTableProps } from '@/ui/components/method-table';
import type { ReceiptLinksProps } from '@/ui/components/receipt-links';
import type { DisplayValue } from '@/ui/display-value';

import { formatList } from './list';
import { presentPeriodSources, stateNamed } from './present-funding';
import type { FundingT, PeriodSourcesView, PresentCtx } from './present-funding';
import { presentLine } from './present-line';

/** A committee's page, block by block, as its components take it. */
export type CommitteePresentation = {
  header: Omit<CommitteeHeaderProps, 'testID'>;
  /** The registration: one fact row each, of what is known. */
  kind: { title: string; rows: readonly { label: string; value: DisplayValue }[] };
  /** Null when the committee has no fact to show. */
  facts: Omit<CommitteeFactsProps, 'itemTestID' | 'testID'> | null;
  totals: Omit<CommitteeTotalsProps, 'partTestIDs' | 'testID'>;
  /** Whose campaign committee it is, where that is why no source of its money is shown. */
  campaign: { title: string; line: string; link: { text: string; href: string } } | null;
  /** Where its money comes from, a block for each period, newest first; null when none is sent. */
  sources: {
    /** The accessible name of the period control. */
    label: string;
    periods: readonly { value: string; label: string; view: PeriodSourcesView }[];
  } | null;
  /** What its organization reported to states about its lobbying; null when nothing is sent. */
  lobbying: {
    title: string;
    columns: { year: string; pay: string; expenses: string };
    /** One organization in one state each, with its years, newest first. */
    employers: readonly {
      caption: string;
      rows: readonly {
        id: string;
        cells: { year: DisplayValue; pay: DisplayValue; expenses: DisplayValue };
      }[];
    }[];
  } | null;
  /** Null when the committee reported no transfer. */
  transfers: {
    title: string;
    caption: string;
    columns: readonly { id: string; header: string; numeric?: boolean }[];
    rows: readonly {
      id: string;
      period: string;
      /** `href` is the other committee's page, where it has one. */
      to: { label: string; href: string | null };
      amount: string;
    }[];
    /** The control for more rows, and its name for a screen reader. */
    more: { label: string; said: string };
  } | null;
  registrant: {
    title: string;
    rows: readonly { label: string; value: DisplayValue; testID: string }[];
    testID: string;
  } | null;
  links: Omit<ReceiptLinksProps, 'testID'>;
  /** How many lines and rows were left out because this build has no words for them. */
  dropped: number;
};

type Cells = MethodTableProps['rows'][number]['cells'];

/** The ids of the two tables of totals. */
const TOTALS_IDS = {
  reported: 'committee.totals-reported',
  reach: 'committee.reach',
} as const;

/** The id of the block that says where the money comes from. */
const SOURCES_ID = 'committee.sources';

/** A value no catalog holds: what `t` answers for a key it does not have. */
const MISSING = '\u0000missing';

const UNKNOWN: DisplayValue = { text: null, about: false };

function known(text: string): DisplayValue {
  return { text, about: false };
}

/** The words under a key that a code completes, or null when this build has none for it. */
function lookup(t: FundingT, key: string): string | null {
  const text: unknown = t(key, { defaultValue: MISSING });
  return typeof text === 'string' && text !== MISSING ? text : null;
}

type LobbyingYear = CommitteeDetail['stateLobbying'][number];

/**
 * The years an organization reported to a state about its lobbying, one table for each organization
 * and state, in the order sent. Pay and expenses keep columns of their own and are never added.
 */
function presentCommitteeLobbying(
  sent: CommitteeDetail['stateLobbying'],
  t: FundingT,
  ctx: PresentCtx,
): CommitteePresentation['lobbying'] {
  const money = (cents: number | null): DisplayValue =>
    // In words of its own: the outlined tag has no room in a column this narrow at large text.
    known(
      cents === null ? t('funding:ui.committee.lobbyingNotKnown') : formatMoney(cents, ctx.locale),
    );
  const byEmployer = new Map<string, { first: LobbyingYear; rows: LobbyingYear[] }>();
  for (const row of sent) {
    const key = `${row.scope}|${row.employerName}`;
    const group = byEmployer.get(key);
    if (group === undefined) byEmployer.set(key, { first: row, rows: [row] });
    else group.rows.push(row);
  }
  const employers = [...byEmployer.values()].map(({ first, rows }) => {
    return {
      caption: t('funding:ui.committee.lobbyingBy', {
        employer: first.employerName,
        state: stateNamed(first.scope, t),
      }),
      rows: rows.map((row, place) => ({
        id: String(place),
        cells: {
          year: known(String(row.year)),
          pay: money(row.compensationCents),
          expenses: money(row.expensesCents),
        },
      })),
    };
  });
  return employers.length === 0
    ? null
    : {
        title: t('funding:ui.committee.lobbying'),
        columns: {
          year: t('funding:ui.committee.lobbyingYear'),
          pay: t('funding:ui.committee.lobbyingPay'),
          expenses: t('funding:ui.committee.lobbyingExpenses'),
        },
        employers,
      };
}

/**
 * A committee's page from the API's shape: what it is in the FEC's terms, its reported facts, its
 * totals, its transfers and its links. Everything stands in the
 * order sent. Nothing is sorted, added up or compared, and no row is made that was not sent. The only
 * person named is the one whose own campaign committee it is.
 */
export function presentCommittee(
  detail: CommitteeDetail,
  t: FundingT,
  ctx: PresentCtx,
  bind: {
    onOpenLink: (url: string) => void;
    /** Where the page says how donors are grouped. */
    sourcesMethodHref: string;
  },
): CommitteePresentation {
  let dropped = 0;
  const money = (cents: number | null): DisplayValue =>
    cents === null ? UNKNOWN : known(formatMoney(cents, ctx.locale));
  const date = (day: string | null): DisplayValue =>
    day === null ? UNKNOWN : known(t('common:date', { date: day }));
  const count = (value: number): DisplayValue => known(formatNumber(value, ctx.locale));
  const yesNo = (value: boolean | null): DisplayValue =>
    value === null ? UNKNOWN : known(value ? t('common:yes') : t('common:no'));
  /** A code of the FEC's as its words; one this build does not know reads as its family's `other`. */
  const coded = (code: string | null, family: string, other: string): DisplayValue =>
    code === null ? UNKNOWN : known(lookup(t, `${family}.${code}`) ?? other);
  /** The label of a kind of row; null when this build has no words for the kind. */
  const channel = (name: string): string | null => lookup(t, `funding:ui.channel.${name}`);

  const { fecKind, connectedOrganisation } = detail;
  const kindRows = [
    {
      label: t('funding:ui.field.type'),
      value: coded(fecKind.committeeType, 'funding:fecKind', t('funding:fecKind.other')),
    },
    {
      label: t('funding:ui.field.designation'),
      value: coded(
        fecKind.designation,
        'funding:ui.designation',
        t('funding:ui.designation.other'),
      ),
    },
    {
      label: t('funding:ui.field.orgType'),
      value: coded(fecKind.organisationType, 'funding:ui.orgType', t('funding:ui.orgType.other')),
    },
    {
      label: t('funding:ui.field.multicandidate'),
      value: yesNo(fecKind.isMulticandidate),
    },
    {
      label: t('funding:ui.field.registrantCommittee'),
      value: yesNo(fecKind.isLobbyistRegistrant),
    },
    {
      label: t('funding:ui.field.connected'),
      value: connectedOrganisation === null ? UNKNOWN : known(connectedOrganisation.name),
    },
  ].filter((row) => row.value.text !== null);

  const facts: string[] = [];
  for (const fact of detail.facts) {
    const text = presentLine(fact.line, t);
    if (text === null) {
      dropped += 1;
    } else {
      facts.push(text);
    }
  }

  const period = t('funding:ui.column.period');
  const kind = t('funding:ui.column.kind');
  const through = t('funding:ui.column.through');

  // A period in which nothing is known has no row, and spending nobody knows has no column.
  const periods = detail.reported.filter(
    (entry) => entry.line23Cents !== null || entry.ieCents !== null,
  );
  const spends = periods.some((entry) => entry.ieCents !== null);
  const reported: MethodTableProps = {
    caption: t('funding:ui.committee.reportedCaption'),
    columns: [
      { id: 'period', header: period },
      { id: 'line23', header: t('funding:ui.column.line23'), numeric: true },
      { id: 'line23Through', header: through },
      ...(spends
        ? [
            { id: 'independent', header: t('funding:ui.column.independent'), numeric: true },
            { id: 'independentThrough', header: through },
          ]
        : []),
    ],
    rows: periods.map((entry) => ({
      id: String(entry.cycle),
      cells: {
        period: known(cycleLabel(entry.cycle)),
        line23: money(entry.line23Cents),
        line23Through: date(entry.line23Through),
        independent: money(entry.ieCents),
        independentThrough: date(entry.ieThrough),
      },
    })),
    testID: TOTALS_IDS.reported,
  };

  /** The rows of a table that has one row per period and kind; a kind with no words is left out. */
  const byKind = <Entry extends { cycle: number; channel: string }>(
    entries: readonly Entry[],
    cellsOf: (entry: Entry) => Cells,
  ): MethodTableProps['rows'] => {
    const rows: { id: string; cells: Cells }[] = [];
    for (const entry of entries) {
      const label = channel(entry.channel);
      if (label === null) {
        dropped += 1;
        continue;
      }
      rows.push({
        id: `${String(entry.cycle)}-${entry.channel}`,
        cells: { period: known(cycleLabel(entry.cycle)), kind: known(label), ...cellsOf(entry) },
      });
    }
    return rows;
  };

  const reach: MethodTableProps & { note: string } = {
    // The catalog's types read a value the money formatter takes as text; a default value opens
    // the call to the cents it needs. The key exists, so the default is never drawn.
    caption: t('funding:ui.committee.reachCaption', {
      floorCents: ROW_FLOOR_CENTS,
      defaultValue: '',
    }),
    columns: [
      { id: 'period', header: period },
      { id: 'kind', header: kind },
      { id: 'house', header: t('funding:ui.column.house'), numeric: true },
      { id: 'senate', header: t('funding:ui.column.senate'), numeric: true },
    ],
    rows: byKind(detail.reach, (entry) => ({
      house: count(entry.house),
      senate: count(entry.senate),
    })),
    note: t('funding:ui.committee.reachNote'),
    testID: TOTALS_IDS.reach,
  };

  const sources = (sentOrNull(detail.sourceLines) ?? []).flatMap((entry) => {
    const view = presentPeriodSources(entry, t, ctx, {
      methodHref: bind.sourcesMethodHref,
      receipt: detail.sources.find((each) => each.cycle === entry.cycle) ?? null,
      testID: SOURCES_ID,
    });
    dropped += view.dropped;
    return view.props === null
      ? []
      : [
          {
            value: String(entry.cycle),
            label: cycleLabel(entry.cycle),
            // A section of this page, with a heading as short as the others.
            view: { ...view.props, title: t('funding:ui.committee.sources') },
          },
        ];
  });

  // Said in the place of the periods that are left out: the campaign's money is given together on its
  // candidate's page.
  const campaign = sources.length === 0 ? sentOrNull(detail.campaignOf) : null;

  const transfersTitle = t('funding:ui.committee.transfers');
  const transfers: CommitteePresentation['transfers'] =
    detail.transfers.length === 0
      ? null
      : {
          title: transfersTitle,
          caption: transfersTitle,
          columns: [
            { id: 'to', header: t('funding:ui.column.to') },
            { id: 'amount', header: t('funding:ui.column.amount'), numeric: true },
          ],
          rows: detail.transfers.map((transfer, index) => ({
            id: String(index),
            period: cycleLabel(transfer.cycle),
            to: {
              label: transfer.to.name,
              href:
                transfer.to.hasPage && transfer.to.fecId !== null
                  ? `/committees/${transfer.to.fecId}`
                  : null,
            },
            amount: formatMoney(transfer.amountCents, ctx.locale),
          })),
          more: {
            label: t('funding:ui.showMore'),
            said: t('funding:ui.showMoreOf', { list: transfersTitle }),
          },
        };

  let registrant: CommitteePresentation['registrant'] = null;
  if (detail.registrant !== null) {
    const { name, issueCodes } = detail.registrant;
    const codes =
      issueCodes === null || issueCodes.length === 0
        ? null
        : known(
            formatList(issueCodes, (key, vars) => {
              const text: unknown = t(key, { ...vars, defaultValue: '' });
              return typeof text === 'string' ? text : '';
            }),
          );
    registrant = {
      title: t('funding:ui.committee.registrant'),
      testID: 'committee.registrant',
      rows: [
        {
          label: t('funding:ui.field.registrantName'),
          value: known(name),
          testID: 'committee.registrant-name',
        },
        ...(codes === null
          ? []
          : [
              {
                label: t('funding:ui.field.issueCodes'),
                value: codes,
                testID: 'committee.registrant-codes',
              },
            ]),
      ],
    };
  }

  const links: ReceiptLinksProps['links'][number][] = [];
  detail.links.forEach((link, index) => {
    const label = presentLine(link.label, t);
    if (label === null) {
      dropped += 1;
    } else {
      links.push({ id: String(index), label, url: link.url });
    }
  });

  return {
    header: {
      name: detail.name,
      asFiled:
        detail.nameAsFiled === detail.name
          ? null
          : t('funding:ui.committee.asFiled', { name: detail.nameAsFiled }),
      fecId: detail.fecId,
    },
    kind: { title: t('funding:ui.committee.kind'), rows: kindRows },
    facts: facts.length === 0 ? null : { title: t('funding:ui.committee.facts'), facts },
    totals: { title: t('funding:ui.committee.totals'), reported, reach },
    sources: sources.length === 0 ? null : { label: period, periods: sources },
    campaign:
      campaign === null
        ? null
        : {
            title: t('funding:ui.committee.sources'),
            line: t('funding:ui.committee.campaignOf', { name: campaign.name }),
            link: {
              text: t('funding:ui.committee.campaignLink', { name: campaign.name }),
              href: `/c/${campaign.slug}/funding`,
            },
          },
    lobbying: presentCommitteeLobbying(detail.stateLobbying, t, ctx),
    transfers,
    registrant,
    links: { form: 'list', links, onOpen: bind.onOpenLink },
    dropped,
  };
}

/** The ids of the topic entries; each adds its place in the list, from 0. */
const TOPIC_ID = 'committee.topic';

/**
 * The topics whose list a committee is on, by their neutral names, in the order sent. A held
 * placement is left out. Null for a committee on no list, which then says nothing about topics. No
 * entry names a person, because the shape holds none.
 */
export function presentCommitteeTopics(
  topics: CommitteeDetail['topics'],
  t: FundingT,
): { title: string; entries: readonly { issueId: string; name: string; testID: string }[] } | null {
  const entries = topics.flatMap((topic, index) =>
    topic.underReview
      ? []
      : [
          {
            issueId: topic.issueId,
            name: topic.topicName,
            testID: `${TOPIC_ID}-${String(index)}`,
          },
        ],
  );
  return entries.length === 0 ? null : { title: t('funding:ui.committee.topics'), entries };
}

/** The one line of a held placement on the methodology page. */
const UNDER_REVIEW = line('record.under_review', {});

/**
 * The basis sheet of one committee of a topic's list: the committee's name over the topic's, the
 * basis as the sentence sent, the day it was reviewed and the committee's page.
 * A held placement carries its "Under review" line and nothing of its basis or its review.
 */
export function presentBasisSheet(
  item: TopicMoneyList['items'][number],
  topicName: string,
  t: FundingT,
  bind: {
    committeeHref: (fecId: string) => string;
    onClose: () => void;
    testID: string;
  },
): BasisSheetProps {
  const held = item.underReview;
  return {
    open: true,
    onClose: bind.onClose,
    title: item.name,
    topic: topicName,
    basis: held ? null : presentLine(item.line, t),
    underReview: held ? presentLine(UNDER_REVIEW, t) : null,
    reviewedOn: held ? null : t('funding:ui.basis.reviewed', { date: item.reviewedOn }),
    committee: { label: item.name, href: bind.committeeHref(item.fecId) },
    testID: bind.testID,
  };
}
