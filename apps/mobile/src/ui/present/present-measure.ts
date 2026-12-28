import { SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import type { MeasureDetail } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { LabelChangeRowProps } from '@/ui/components/label-change-row';
import type { PartyTalliesProps } from '@/ui/components/party-tallies';
import type { DisplayValue } from '@/ui/display-value';

import { presentCorrection } from './present-corrections';
import type { PresentCtx } from './present-funding';
import { presentLine } from './present-line';
import { presentRollCall } from './present-record';
import type { RecordT } from './present-record';

/** One label of a measure, as its block draws it; a held label shows its topic and the notice only. */
export type MeasureLabelPresentation = {
  id: string;
  topic: string;
  fromVersion: string | null;
  effect: string | null;
  clean: string | null;
  cleanQuote: string | null;
  quote: string | null;
  quoteSource: string | null;
  confidenceLine: string | null;
  status: string | null;
  made: string | null;
  underReview: string | null;
};

/** One roll call of a measure: what the roll call says of itself, with no person and no vote. */
export type MeasureRollCallPresentation = {
  id: string;
  meta: string;
  motion: string;
  plainWords: string | null;
  tally: string | null;
  resultUnknown: string | null;
  partyTallies: PartyTalliesProps | null;
  markers: readonly string[];
  onVersion: string | null;
  counted: string | null;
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
  versions: {
    caption: string;
    columns: readonly { id: 'version' | 'date' | 'basis' | 'text'; header: string }[];
    rows: readonly {
      id: string;
      code: string;
      date: DisplayValue;
      basis: string;
      text: { label: string; url: string } | null;
    }[];
  };
  labels: readonly MeasureLabelPresentation[];
  rollCalls: readonly MeasureRollCallPresentation[];
  changes: readonly Omit<LabelChangeRowProps, 'testID'>[];
  /** The lines this build had no words for. */
  dropped: number;
};

const UNDER_REVIEW: RenderedLine = { template: 'record.under_review', values: {} };
const TAGGED_BY_MODEL: RenderedLine = { template: 'record.tagged_by_model', values: {} };

/** The length of a calendar date at the start of an instant. */
const DATE_LENGTH = 'YYYY-MM-DD'.length;

/** A link to an official page under its domain, or null for an address that is not acceptable. */
function officialLink(url: string): { label: string; url: string } | null {
  // Never `URL`, which a phone implements only in part (L-links).
  const safe = parseSafeUrl(url, SOURCE_URL_MAX);
  return safe === null ? null : { label: safe.domain, url };
}

/**
 * A measure's page from its detail: the header, the text versions, the labels with what each
 * rests on, the roll calls and the change log, each in the order sent. No member and no vote is
 * read, because none is sent. Nothing is sorted, counted or compared here.
 */
export function presentMeasure(
  detail: MeasureDetail,
  t: RecordT,
  ctx: PresentCtx,
): MeasurePresentation {
  let dropped = 0;
  const said = (line: RenderedLine): string | null => {
    const text = presentLine(line, t);
    if (text === null) {
      dropped += 1;
    }
    return text;
  };

  const versions = detail.versions.map((version) => ({
    id: version.code,
    code: version.code,
    // A version with no date says "not known yet" in the date's place.
    date: {
      text: version.date === null ? null : t('common:date', { date: version.date }),
      about: false,
    },
    basis: t(`record:ui.textBasis.${version.textBasis}`),
    text: officialLink(version.sourceUrl),
  }));

  const labels = detail.labels.map((label, index): MeasureLabelPresentation => {
    const id = String(index);
    if (label.underReview) {
      return {
        id,
        topic: label.topicName,
        fromVersion: null,
        effect: null,
        clean: null,
        cleanQuote: null,
        quote: null,
        quoteSource: null,
        confidenceLine: null,
        status: null,
        made: null,
        underReview: said(UNDER_REVIEW),
      };
    }
    let clean: string | null = null;
    if (label.clean === 'clean') {
      clean = t('record:ui.measure.clean');
    } else if (label.clean === 'mixed') {
      clean = t('record:ui.measure.mixed');
    }
    return {
      id,
      topic: label.topicName,
      fromVersion: t('record:ui.measure.fromVersion', { code: label.versionCode }),
      effect: label.effect === null ? null : said(label.effect),
      clean,
      cleanQuote:
        label.cleanQuote === null
          ? null
          : t('record:ui.measure.quoted', { title: label.cleanQuote }),
      quote: label.quote === null ? null : t('record:ui.measure.quoted', { title: label.quote }),
      quoteSource: label.quoteSource,
      confidenceLine: said(TAGGED_BY_MODEL),
      status: t(`record:ui.label.${label.status}`),
      made:
        label.rubricVersion === null || label.model === null
          ? null
          : t('record:ui.measure.made', {
              rubric: label.rubricVersion,
              model: label.model,
              date: label.checkedAt.slice(0, DATE_LENGTH),
            }),
      underReview: null,
    };
  });

  const rollCalls = detail.rollCalls.map((roll): MeasureRollCallPresentation => {
    const words = presentRollCall(roll, t);
    dropped += words.dropped;
    return {
      id: roll.key,
      meta: t('record:ui.vote.meta', { date: roll.date, body: detail.bodyName }),
      motion: t('record:ui.vote.motion', { motion: roll.motion }),
      plainWords: words.plainWords,
      tally: words.tally,
      resultUnknown: words.resultUnknown,
      partyTallies: words.partyTallies,
      markers: words.markers,
      onVersion:
        roll.versionCode === null
          ? null
          : t('record:ui.measure.onVersion', { code: roll.versionCode }),
      counted: words.counted,
      link:
        words.link === null
          ? null
          : {
              label: t('record:ui.vote.receipt', { host: words.link.host }),
              url: words.link.url,
            },
    };
  });

  const changes = detail.changes.flatMap((item) => {
    const row = presentCorrection(item, t, ctx, `/measures/${detail.slug}`);
    if (row === null) {
      dropped += 1;
      return [];
    }
    return [row];
  });

  return {
    header: {
      identifier: detail.identifier,
      title: t('record:ui.measure.quoted', { title: detail.title }),
      body: detail.bodyName,
      session: detail.session,
      source: officialLink(detail.sourceUrl),
    },
    versions: {
      caption: t('record:ui.measure.versions'),
      columns: [
        { id: 'version', header: t('record:ui.column.version') },
        { id: 'date', header: t('record:ui.column.date') },
        { id: 'basis', header: t('record:ui.column.basis') },
        { id: 'text', header: t('record:ui.column.text') },
      ],
      rows: versions,
    },
    labels,
    rollCalls,
    changes,
    dropped,
  };
}
