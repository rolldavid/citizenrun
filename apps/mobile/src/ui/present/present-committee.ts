import { formatMoney, formatNumber, sentOrNull } from '@citizenrun/shared';
import type { CommitteeDetail, TopicMoneyList } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS, cycleLabel } from '@citizenrun/shared/funding';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { BasisSheetProps } from '@/ui/components/basis-sheet';
import type { CommitteeFactsProps } from '@/ui/components/committee-facts';
import type { CommitteeHeaderProps } from '@/ui/components/committee-header';
import type { CommitteeTotalsProps } from '@/ui/components/committee-totals';
import type { LabelChangeRowProps } from '@/ui/components/label-change-row';
import type { MethodTableProps } from '@/ui/components/method-table';
import type { ReceiptLinksProps } from '@/ui/components/receipt-links';
import type { SourceLineProps } from '@/ui/components/source-line';
import type { DisplayValue } from '@/ui/display-value';

import { formatList } from './list';
import { presentCorrection } from './present-corrections';
import { checkedLine, presentPeriodSources, stateNamed } from './present-funding';
import type { FundingT, PeriodSourcesView, PresentCtx, ReportControl } from './present-funding';
import { presentLine } from './present-line';

/** A committee's page, block by block, as its components take it. */
export type CommitteePresentation = {
  header: Omit<CommitteeHeaderProps, 'testID'>;
  /** The registration: one fact row each, `caption` the line under the row that has one. */
  kind: {
    title: string;
    rows: readonly { label: string; value: DisplayValue; caption: string | null }[];
  };
  /** Null when the committee has no fact to show. */
  facts: Omit<CommitteeFactsProps, 'itemTestID' | 'testID'> | null;
  totals: Omit<CommitteeTotalsProps, 'partTestIDs' | 'testID'>;
  /** Where its money comes from, a block for each period, newest first; null when none is sent. */
  /** Whose campaign committee it is, where that is why no source of its money is shown. */
  campaign: { title: string; line: string; link: { text: string; href: string } } | null;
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
      notes: readonly string[];
      sources: readonly SourceLineProps[];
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
  status: {
    title: string;
    entries: readonly {
      period: string;
      lines: readonly string[];
      filerAsOf: string | null;
      notShown: string | null;
    }[];
  };
  registrant: {
    title: string;
    rows: readonly { label: string; value: DisplayValue; testID: string }[];
    testID: string;
  } | null;
  links: Omit<ReceiptLinksProps, 'testID'>;
  changes: {
    title: string;
    rows: readonly Omit<LabelChangeRowProps, 'testID'>[];
    /** The sentence that stands for no change. */
    empty: string | null;
  };
  /** How many lines and rows were left out because this build has no words for them. */
  dropped: number;
};

type Cells = MethodTableProps['rows'][number]['cells'];

/** The ids of the three tables of totals. */
const TOTALS_IDS = {
  reported: 'committee.totals-reported',
  shown: 'committee.totals-shown',
  reach: 'committee.reach',
} as const;

/** The ids of the block that says where the money comes from, and of the state reports. */
const SOURCES_ID = 'committee.sources';
const LOBBYING_ID = 'committee.lobbying';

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
 * and state, in the order sent. Pay and expenses keep columns of their own and are never added:
 * where another list of the state gives a different sum of the two, a line says so.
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
  const employers = [...byEmployer.values()].map(({ first, rows }, at) => {
    const links = new Map(rows.map((row) => [row.sourceUrl, row]));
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
      notes: rows.flatMap((row) =>
        row.crossCheck === 'conflict' && row.crossCheckCents !== null
          ? [
              t('funding:ui.committee.lobbyingConflict', {
                year: row.year,
                amount: formatMoney(row.crossCheckCents, ctx.locale),
              }),
            ]
          : [],
      ),
      sources: [...links.values()].flatMap((row, place): SourceLineProps[] => {
        const receipt = checkedLine(row.sourceUrl, row.checkedAt, t, ctx);
        return receipt === null
          ? []
          : [
              {
                text: receipt.text,
                url: row.sourceUrl,
                testID: `${LOBBYING_ID}-${String(at)}-source-${String(place)}`,
              },
            ];
      }),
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
 * totals, its transfers, its filing status, its links and its change log. Everything stands in the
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
    factReport: (fact: CommitteeDetail['facts'][number]) => ReportControl;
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
  const kindRows: CommitteePresentation['kind']['rows'] = [
    {
      label: t('funding:ui.field.type'),
      value: coded(fecKind.committeeType, 'funding:fecKind', t('funding:fecKind.other')),
      caption: null,
    },
    {
      label: t('funding:ui.field.designation'),
      value: coded(
        fecKind.designation,
        'funding:ui.designation',
        t('funding:ui.designation.other'),
      ),
      caption: null,
    },
    {
      label: t('funding:ui.field.orgType'),
      value: coded(fecKind.organisationType, 'funding:ui.orgType', t('funding:ui.orgType.other')),
      caption: null,
    },
    {
      label: t('funding:ui.field.multicandidate'),
      value: yesNo(fecKind.isMulticandidate),
      caption: null,
    },
    {
      label: t('funding:ui.field.registrantCommittee'),
      value: yesNo(fecKind.isLobbyistRegistrant),
      caption: null,
    },
    {
      label: t('funding:ui.field.connected'),
      value: connectedOrganisation === null ? UNKNOWN : known(connectedOrganisation.name),
      caption:
        connectedOrganisation === null
          ? null
          : t(`funding:ui.connectedSource.${connectedOrganisation.source}`),
    },
  ];

  const facts: { text: string; report: ReportControl }[] = [];
  for (const fact of detail.facts) {
    const text = presentLine(fact.line, t);
    if (text === null) {
      dropped += 1;
    } else {
      facts.push({ text, report: bind.factReport(fact) });
    }
  }

  const period = t('funding:ui.column.period');
  const kind = t('funding:ui.column.kind');
  const through = t('funding:ui.column.through');

  const reported: MethodTableProps = {
    caption: t('funding:ui.committee.reportedCaption'),
    columns: [
      { id: 'period', header: period },
      { id: 'line23', header: t('funding:ui.column.line23'), numeric: true },
      { id: 'line23Through', header: through },
      { id: 'independent', header: t('funding:ui.column.independent'), numeric: true },
      // Spending nobody knows has no day it runs to.
      ...(detail.reported.some((entry) => entry.ieThrough !== null || entry.ieCents !== null)
        ? [{ id: 'independentThrough', header: through }]
        : []),
    ],
    rows: detail.reported.map((entry) => ({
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

  const shown: MethodTableProps = {
    caption: t('funding:ui.committee.shownCaption'),
    columns: [
      { id: 'period', header: period },
      { id: 'kind', header: kind },
      { id: 'amount', header: t('funding:ui.column.amount'), numeric: true },
      { id: 'rows', header: t('funding:ui.column.rows'), numeric: true },
    ],
    rows: byKind(detail.shownTotals, (entry) => ({
      amount: money(entry.amountCents),
      rows: count(entry.rows),
    })),
    testID: TOTALS_IDS.shown,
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

  const entries = detail.filers.map((filer) => {
    const lines: string[] = [];
    const line23 = lookup(t, `funding:ui.status.${filer.line23Status}`);
    if (line23 === null) {
      dropped += 1;
    } else {
      lines.push(line23);
    }
    if (filer.spendStatus !== null) {
      lines.push(t(`funding:ui.spendStatus.${filer.spendStatus}`));
    }
    const filerAsOf = filer.filerAsOf === null ? null : presentLine(filer.filerAsOf, t);
    if (filer.filerAsOf !== null && filerAsOf === null) {
      dropped += 1;
    }
    return {
      period: cycleLabel(filer.cycle),
      lines,
      filerAsOf,
      notShown: filer.notShown ? t('funding:ui.committee.notShown') : null,
    };
  });

  let registrant: CommitteePresentation['registrant'] = null;
  if (detail.registrant !== null) {
    const { name, issueCodes } = detail.registrant;
    const codes =
      issueCodes === null || issueCodes.length === 0
        ? UNKNOWN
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
        {
          label: t('funding:ui.field.issueCodes'),
          value: codes,
          testID: 'committee.registrant-codes',
        },
      ],
    };
  }

  const links: ReceiptLinksProps['links'][number][] = [];
  detail.links.forEach((link, index) => {
    const label = presentLine(link.label, t);
    if (label === null) {
      dropped += 1;
    } else {
      links.push({ id: String(index), label, host: link.host, url: link.url });
    }
  });

  const changes: Omit<LabelChangeRowProps, 'testID'>[] = [];
  for (const item of detail.changes) {
    const row = presentCorrection(item, t, ctx, `/committees/${detail.fecId}`);
    if (row === null) {
      dropped += 1;
    } else {
      changes.push(row);
    }
  }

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
    totals: { title: t('funding:ui.committee.totals'), reported, shown, reach },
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
    status: { title: t('funding:ui.committee.status'), entries },
    registrant,
    links: { form: 'list', links, onOpen: bind.onOpenLink },
    changes: {
      title: t('funding:ui.committee.changes'),
      rows: changes,
      // Said only of a committee that was sent no change, never of one whose changes have no words here.
      empty: detail.changes.length === 0 ? t('funding:ui.committee.noChanges') : null,
    },
    dropped,
  };
}

/** One topic list a committee is on, as its entry on the committee's page. */
export type CommitteeTopicEntry = {
  /** The topic's neutral name. */
  topic: string;
  /** The topic's list on the page that says how things are counted. */
  href: string;
  /** Why the committee is on the list, as the sentence sent; null for a held placement, and for a line this build has no words for. */
  basis: string | null;
  /** The line of a held placement, which stands in the entry's place. */
  underReview: string | null;
  report: ReportControl;
  testIDs: { row: string; link: string; report: string };
};

type CommitteeTopic = CommitteeDetail['topics'][number];

/** The ids of the topic entries; each adds its place in the list, from 0. */
const TOPIC_IDS = {
  row: 'committee.topic',
  link: 'committee.topic-link',
  report: 'committee.topic-report',
} as const;

/** The one line of a held placement: its field is sent, and this is its sentence. */
const UNDER_REVIEW: RenderedLine = { template: 'money.under_review', values: {} };

/**
 * The topic lists a committee is on, in the order sent: each topic's neutral name with the way to
 * its list, the basis as the sentence sent, and the report control. A held placement carries only
 * its "Under review" line: no basis and no control of it is passed on. Null for a committee on no
 * list, which then says nothing about topics. No entry names a person, because the shape holds none.
 */
export function presentCommitteeTopics(
  topics: CommitteeDetail['topics'],
  t: FundingT,
  bind: {
    topicListHref: (issueId: string) => string;
    topicReport: (topic: CommitteeTopic) => ReportControl;
  },
): { title: string; entries: CommitteeTopicEntry[]; dropped: number } | null {
  if (topics.length === 0) {
    return null;
  }
  let dropped = 0;
  const entries = topics.map((topic, index): CommitteeTopicEntry => {
    const place = String(index);
    const testIDs = {
      row: `${TOPIC_IDS.row}-${place}`,
      link: `${TOPIC_IDS.link}-${place}`,
      report: `${TOPIC_IDS.report}-${place}`,
    };
    const href = bind.topicListHref(topic.issueId);
    if (topic.underReview) {
      return {
        topic: topic.topicName,
        href,
        basis: null,
        underReview: presentLine(UNDER_REVIEW, t),
        report: null,
        testIDs,
      };
    }
    const basis = presentLine(topic.line, t);
    if (basis === null) {
      dropped += 1;
    }
    return {
      topic: topic.topicName,
      href,
      basis,
      underReview: null,
      report: bind.topicReport(topic),
      testIDs,
    };
  });
  return { title: t('funding:ui.committee.topics'), entries, dropped };
}

/**
 * The basis sheet of one committee of a topic's list: the committee's name over the topic's, the
 * basis as the sentence sent, the day it was reviewed, the committee's page and the report control.
 * A held placement carries its "Under review" line and nothing of its basis or its review.
 */
export function presentBasisSheet(
  item: TopicMoneyList['items'][number],
  topicName: string,
  t: FundingT,
  ctx: PresentCtx,
  bind: {
    committeeHref: (fecId: string) => string;
    report: ReportControl;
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
    report: bind.report,
    testID: bind.testID,
  };
}
