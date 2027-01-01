import { SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import type { MeasureDetail } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { PartyTalliesProps } from '@/ui/components/party-tallies';
import type { VoteTag } from '@/ui/components/vote-tags';

import { presentLine } from './present-line';
import { presentRollCall } from './present-record';
import type { RecordT } from './present-record';

/** One topic of a measure: its name and what the measure would do about it. */
export type MeasureTopicPresentation = {
  id: string;
  topic: string;
  effect: string | null;
  /** Said of a measure that carries other provisions as well; null for every other. */
  mixed: string | null;
};

/** One roll call of a measure: what the roll call says of itself, with no person and no vote. */
export type MeasureRollCallPresentation = {
  id: string;
  meta: string;
  motion: string;
  plainWords: string | null;
  tally: string | null;
  partyTallies: PartyTalliesProps | null;
  /** The kinds of vote it was. */
  tags: readonly VoteTag[];
  markers: readonly string[];
  onVersion: string | null;
  link: { label: string; url: string } | null;
};

/** A measure's page, block by block; the screen adds every testID. */
export type MeasurePresentation = {
  header: {
    identifier: string;
    title: string;
    body: string;
    session: string | null;
    source: { label: string; url: string } | null;
  };
  /** The texts of the measure, each as the link that opens it. */
  versions: readonly { id: string; label: string; url: string }[];
  topics: readonly MeasureTopicPresentation[];
  rollCalls: readonly MeasureRollCallPresentation[];
  /** The lines this build had no words for. */
  dropped: number;
};

/** Whether an address may be opened. */
function opens(url: string): boolean {
  // Never `URL`, which a phone implements only in part (L-links).
  return parseSafeUrl(url, SOURCE_URL_MAX) !== null;
}

/**
 * A measure's page from its detail: the header, the texts, the topics it touches and the roll
 * calls, each in the order sent. A held topic is left out. No member and no vote is read, because
 * none is sent. Nothing is sorted, counted or compared here.
 */
export function presentMeasure(detail: MeasureDetail, t: RecordT): MeasurePresentation {
  let dropped = 0;
  const said = (line: RenderedLine): string | null => {
    const text = presentLine(line, t);
    if (text === null) {
      dropped += 1;
    }
    return text;
  };

  const versions = detail.versions
    .filter((version) => opens(version.sourceUrl))
    .map((version) => ({
      id: version.code,
      label:
        version.date === null
          ? t('record:ui.measure.version', { code: version.code })
          : t('record:ui.measure.versionOf', { code: version.code, date: version.date }),
      url: version.sourceUrl,
    }));

  const topics = detail.labels.flatMap((label, index): MeasureTopicPresentation[] =>
    label.underReview
      ? []
      : [
          {
            id: String(index),
            topic: label.topicName,
            effect: label.effect === null ? null : said(label.effect),
            mixed: label.clean === 'mixed' ? t('record:ui.measure.mixed') : null,
          },
        ],
  );

  const rollCalls = detail.rollCalls.map((roll): MeasureRollCallPresentation => {
    const words = presentRollCall(roll, t);
    dropped += words.dropped;
    return {
      id: roll.key,
      meta: t('record:ui.vote.meta', { date: roll.date, body: detail.bodyName }),
      motion: t('record:ui.vote.motion', { motion: roll.motion }),
      plainWords: words.plainWords,
      tally: words.tally,
      partyTallies: words.partyTallies,
      tags: words.tags,
      markers: words.markers,
      onVersion:
        roll.versionCode === null
          ? null
          : t('record:ui.measure.onVersion', { code: roll.versionCode }),
      link: words.link === null ? null : { label: t('record:ui.vote.official'), url: words.link },
    };
  });

  return {
    header: {
      identifier: detail.identifier,
      title: t('record:ui.measure.quoted', { title: detail.title }),
      body: detail.bodyName,
      session: detail.session,
      source: opens(detail.sourceUrl)
        ? { label: t('record:ui.vote.official'), url: detail.sourceUrl }
        : null,
    },
    versions,
    topics,
    rollCalls,
    dropped,
  };
}
