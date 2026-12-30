import { formatDate } from '@citizenrun/shared';
import type { FamilyClaim, RecordTopic, RecordVoteRow } from '@citizenrun/shared';

import type { BarRowProps } from '@/ui/components/bar-row';

import { joinDots } from './present-over-time';
import { familyBodyName } from './present-record';
import type { RecordSectionT, RecordTopicBind } from './present-record';

// A person's votes in rows to scan: a topic is one row and a vote is one row. Each says only what the
// record itself says; every sentence, count and rule stands on the sheet behind its row.

export type GlanceRow = Pick<BarRowProps, 'title' | 'figure' | 'share'> & {
  lines: NonNullable<BarRowProps['lines']>;
};

const SUMMARY_LEAD = 'record.summary_lead';

/** The side a family's votes fall on, where the record names one. */
type Side = { words: string; share: number };

function sideOf(family: FamilyClaim, t: RecordSectionT): Side | null {
  const { category, kSide, mCounted, outcomeName: outcome } = family;
  if (mCounted === 0 || (category !== 'mostly_for' && category !== 'mostly_against')) {
    return null;
  }
  // The bar is as long as the share of the side the words name.
  return category === 'mostly_for'
    ? { words: t('record:ui.glance.mostlyFor', { outcome }), share: kSide / mCounted }
    : {
        words: t('record:ui.glance.mostlyAgainst', { outcome }),
        share: (mCounted - kSide) / mCounted,
      };
}

/**
 * One topic as one row: its name, the side its votes fall on in the record's own words, and how many
 * they are. With too few votes for a side there is the number alone: no words of a side and no bar. A
 * topic with several measures has a line for each that has a side, and no bar, for their counts are
 * never added.
 */
export function presentTopicRow(
  topic: RecordTopic,
  t: RecordSectionT,
  bodies: RecordTopicBind['bodies'],
): GlanceRow {
  const votes = (count: number): string => t('record:ui.glance.votes', { count });
  const title = topic.topicName;
  const [only, second] = topic.families;
  if (only !== undefined && second === undefined) {
    const side = sideOf(only, t);
    const body = familyBodyName(only, bodies);
    const count = only.mCounted > 0 ? only.mCounted : topic.listedCount;
    return {
      title,
      figure: count === 0 ? null : votes(count),
      lines: [
        ...(side === null ? [] : [{ text: side.words, quiet: false }]),
        ...(body === null ? [] : [{ text: body, quiet: true }]),
      ],
      share: side?.share ?? null,
    };
  }
  const lines = topic.families.flatMap((family) => {
    const side = sideOf(family, t);
    const body = familyBodyName(family, bodies);
    return side === null
      ? []
      : [
          {
            text: joinDots(
              [side.words, votes(family.mCounted), ...(body === null ? [] : [body])],
              t as never,
            ),
            quiet: false,
          },
        ];
  });
  return {
    title,
    figure: lines.length > 0 || topic.listedCount === 0 ? null : votes(topic.listedCount),
    // A topic with no vote at all is there for what the person said of it.
    lines:
      lines.length === 0 && topic.listedCount === 0 && topic.ownWords !== null
        ? [{ text: t('record:ui.glance.statement'), quiet: true }]
        : lines,
    share: null,
  };
}

/** One recorded vote as one row: the measure's title, the day, and the vote in a word; null for a held one. */
export function presentVoteGlance(
  row: RecordVoteRow,
  t: RecordSectionT,
  locale: string,
): GlanceRow | null {
  const { option } = row;
  if (option === null) {
    return null;
  }
  const title = row.measure.title.trim();
  return {
    title: title === '' ? row.measure.identifier : title,
    figure: t(`record:ui.glanceOption.${option}`),
    lines: [
      { text: formatDate(row.date, locale, 'medium'), quiet: true },
      // A vote the record does not name never reads as one it names (D-1138).
      ...(row.voteBasis === 'tally_derived'
        ? [
            {
              text:
                option === 'absent' || option === 'excused'
                  ? t('record:ui.glance.fromAttendance')
                  : t('record:ui.glance.workedOut'),
              quiet: true,
            },
          ]
        : []),
    ],
    share: null,
  };
}

/** "21 of 640 votes since 2023 are sorted by topic", a line for each body that says so of itself. */
export function sortedLines(
  bodies: readonly {
    summary: readonly { template: string; values: Record<string, unknown> }[] | null;
  }[],
  t: RecordSectionT,
): string[] {
  const leads = bodies.flatMap(({ summary }) =>
    (summary ?? []).filter(({ template }) => template === SUMMARY_LEAD),
  );
  return leads.map(({ values }) => {
    const { count, recorded, sinceYear, body } = values as {
      count: number;
      recorded: number;
      sinceYear: number;
      body: string;
    };
    return leads.length > 1
      ? t('record:ui.glance.sortedIn', { count, recorded, sinceYear, body })
      : t('record:ui.glance.sorted', { count, recorded, sinceYear });
  });
}
