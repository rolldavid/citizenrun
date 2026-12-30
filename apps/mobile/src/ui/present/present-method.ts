import { STATE_CODES, formatNumber } from '@citizenrun/shared';
import type { MoneyMethod, RecordCoverage, Rubric } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';
import { formatList } from '@citizenrun/shared/pages/words';
import type { TFunction } from 'i18next';

import type { MethodTableProps } from '@/ui/components/method-table';
import type { DisplayValue } from '@/ui/display-value';

import type { PresentCtx } from './present-funding';
import { presentLine } from './present-line';

/** The translate function these presenters read the catalogs with; the app's own `t` is one. */
export type MethodPageT = TFunction<readonly ['common', 'method', 'record']>;

/** A label and its value, as a fact row takes them. */
export type MethodFact = {
  label: string;
  value: DisplayValue;
  /** The value is a sentence, a phrase or a list in words: text to read, not a figure. */
  prose?: boolean;
};

type MoneyTopic = NonNullable<MoneyMethod['topics']>[number];
type Cells = MethodTableProps['rows'][number]['cells'];

/** The ids of the tables these presenters build; a table of a numbered kind adds its place from 0. */
const TABLE_IDS = {
  thresholds: 'method.section-counting-table',
  smallest: 'method.section-counting-smallest',
  motions: 'method.section-motions-table',
  coverage: 'method.coverage',
  asymmetry: 'method.asymmetry',
} as const;

/** The scope of the two chambers of Congress. */
const FEDERAL_SCOPE = 'US';

/** A value no catalog holds: what `t` answers for a key it does not have. */
const MISSING = '\u0000missing';

const UNKNOWN: DisplayValue = { text: null, about: false };

function known(text: string): DisplayValue {
  return { text, about: false };
}

/** The words under a key that a sent value completes, or null when this build has none for it. */
function lookup(t: MethodPageT, key: string): string | null {
  const text: unknown = t(key, { defaultValue: MISSING });
  return typeof text === 'string' && text !== MISSING ? text : null;
}

/** An enumerated value as its words; one this build does not know is drawn as it was sent. */
function coded(t: MethodPageT, family: string, value: string): string {
  return lookup(t, `${family}.${value}`) ?? value;
}

/** Words joined into one list, in the catalog's patterns. */
function listOf(items: readonly string[], t: MethodPageT): string {
  return formatList(items, (key, vars) => {
    const text: unknown = t(key, { ...vars, defaultValue: '' });
    return typeof text === 'string' ? text : '';
  });
}

/**
 * One topic of the topic lists as its facts: the subject, the scan terms and the exclusions as they
 * were sent, the three counts of its queue, the number of committees listed, and how many people the
 * list names by party, one line per party in the order sent. `showLabel` words the control that
 * opens the list, and is null for a topic with no listed committee. Nothing is worked out per
 * committee or per party beyond what was sent.
 */
export function presentTopicFacts(
  topic: MoneyTopic,
  t: MethodPageT,
  ctx: PresentCtx,
): {
  rows: readonly MethodFact[];
  people: { label: string; lines: readonly string[] } | null;
  showLabel: string | null;
} {
  const count = (value: number): DisplayValue => known(formatNumber(value, ctx.locale));
  const rows: MethodFact[] = [
    { label: t('method:topics.subject'), value: known(topic.subject), prose: true },
  ];
  // A list with nothing in it has no row: a row with no words would read as a gap.
  if (topic.scanTerms.length > 0) {
    rows.push({
      label: t('method:topics.terms'),
      value: known(listOf(topic.scanTerms, t)),
      prose: true,
    });
  }
  if (topic.exclusions.length > 0) {
    rows.push({
      label: t('method:topics.exclusions'),
      value: known(listOf(topic.exclusions, t)),
      prose: true,
    });
  }
  rows.push(
    { label: t('method:topics.queued'), value: count(topic.queued) },
    { label: t('method:topics.listed'), value: count(topic.listed) },
    { label: t('method:topics.rejected'), value: count(topic.rejected) },
    {
      label: t('method:topics.committees'),
      value: count(topic.equalTreatment.committeesListed),
    },
  );
  const named = topic.equalTreatment.peopleNamedByParty;
  return {
    rows,
    people:
      named.length === 0
        ? null
        : {
            label: t('method:topics.people'),
            lines: named.map((entry) =>
              t('method:topics.party', { party: entry.party, count: entry.count }),
            ),
          },
    showLabel: topic.listed === 0 ? null : t('method:topics.showList', { count: topic.listed }),
  };
}

/**
 * The two tables of the counting rule: its four thresholds, each as its sentence around the number
 * sent, and the smallest count that passes for each number of counted votes, in the order sent.
 * `version` words the rule's version. No figure is the client's own.
 */
export function presentCountingTables(
  rubric: Rubric,
  t: MethodPageT,
  ctx: PresentCtx,
): { thresholds: MethodTableProps; smallest: MethodTableProps; version: string } {
  const { thresholds } = rubric;
  const title = t('method:section.counting');
  // A sentence that words a share takes the number itself, which its format words; a default value
  // opens the call to it. Each key exists, so the default is never drawn.
  const sentences = [
    t('method:counting.directionMin', { count: thresholds.directionLineMin }),
    t('method:counting.categoryMin', { count: thresholds.categoryMin }),
    t('method:counting.contested', { shareBp: thresholds.contestedShareBp, defaultValue: '' }),
    t('method:counting.complete', { shareBp: thresholds.completenessBp, defaultValue: '' }),
  ];
  return {
    thresholds: {
      caption: title,
      columns: [{ id: 'rule', header: title }],
      rows: sentences.map((sentence, index) => ({
        id: String(index),
        cells: { rule: known(sentence) },
      })),
      testID: TABLE_IDS.thresholds,
    },
    smallest: {
      caption: t('method:counting.passingSmallest'),
      columns: [
        { id: 'counted', header: t('method:counting.passingCounted'), numeric: true },
        { id: 'smallest', header: t('method:counting.passingSmallest'), numeric: true },
      ],
      rows: thresholds.smallestPassing.map((row, index) => ({
        id: String(index),
        cells: {
          counted: known(formatNumber(row.of, ctx.locale)),
          smallest: known(formatNumber(row.for, ctx.locale)),
        },
      })),
      testID: TABLE_IDS.smallest,
    },
    version: t('method:counting.ruleVersion', { version: rubric.ruleVersion }),
  };
}

/**
 * The rubric, issue by issue and family by family in the order sent: the outcome's name, what a
 * measure counted as advancing it would do, what one counted as reversing it would do, what is not
 * included, and the country where one is named. The phrases are data and are printed as sent.
 */
export function presentRubricIssues(
  rubric: Rubric,
  t: MethodPageT,
): readonly {
  issueId: string;
  topic: string;
  version: string;
  families: readonly { familyId: string; rows: readonly MethodFact[] }[];
}[] {
  return rubric.issues.map((issue) => ({
    issueId: issue.issueId,
    topic: issue.topicName,
    version: t('method:rubric.version', { version: issue.version }),
    families: issue.families.map((family) => {
      const rows: MethodFact[] = [
        { label: t('method:rubric.outcome'), value: known(family.outcomeName), prose: true },
        { label: t('method:rubric.advancing'), value: known(family.effectPhrase), prose: true },
        { label: t('method:rubric.reversing'), value: known(family.reversePhrase), prose: true },
      ];
      if (family.exclusions.length > 0) {
        rows.push({
          label: t('method:rubric.exclusions'),
          value: known(listOf(family.exclusions, t)),
          prose: true,
        });
      }
      if (family.country !== null) {
        rows.push({ label: t('method:rubric.country'), value: known(family.country) });
      }
      return { familyId: family.familyId, rows };
    }),
  }));
}

/**
 * Each body's motion rules as a table, body by body and kind by kind in the order sent: the kind of
 * motion, its examples as written, what a yes vote on it means for the measure, and how a vote on it
 * is treated. A value this build has no words for is drawn as it was sent.
 */
export function presentMotionRules(
  rubric: Rubric,
  t: MethodPageT,
): readonly { bodyKey: string; title: string; version: string; table: MethodTableProps }[] {
  return rubric.motionRules.map((body, place) => ({
    bodyKey: body.bodyKey,
    title: body.bodyName,
    version: t('method:rubric.version', { version: body.version }),
    table: {
      caption: body.bodyName,
      columns: [
        { id: 'kind', header: t('record:ui.column.kind') },
        { id: 'examples', header: t('record:ui.column.examples'), prose: true },
        { id: 'yes', header: t('record:ui.column.yes'), prose: true },
        { id: 'treated', header: t('record:ui.column.treated'), prose: true },
      ],
      rows: body.kinds.map((kind, index) => ({
        id: String(index),
        cells: {
          kind: known(coded(t, 'record:ui.kind', kind.kind)),
          // A kind with no example was sent none: the cell is the value nobody knows.
          examples: kind.examples.length === 0 ? UNKNOWN : known(listOf(kind.examples, t)),
          yes: known(coded(t, 'record:ui.yesRelation', kind.yesRelation)),
          treated: known(coded(t, 'record:ui.countedAs', kind.counted)),
        },
      })),
      testID: `${TABLE_IDS.motions}-${String(place)}`,
    },
  }));
}

type Body = RecordCoverage['bodies'][number];

/** What one scope's group of the coverage section holds. */
export type CoverageGroup = {
  caption: string;
  table: MethodTableProps;
  reasons: readonly MethodFact[];
  minutes: readonly { label: string; url: string }[];
  directed: readonly {
    name: string;
    lines: readonly string[];
    asOf: MethodFact | null;
    asymmetry: MethodTableProps | null;
  }[];
};

/** A scope as its caption: Congress, a state by its name, or the code as it was sent. */
function scopeCaption(scope: string, t: MethodPageT): string {
  if (scope === FEDERAL_SCOPE) {
    return t('method:coverage.scopeFederal');
  }
  if (STATE_CODES.some((code) => code === scope)) {
    return lookup(t, `common:state.${scope.toLowerCase()}`) ?? scope;
  }
  return scope;
}

/**
 * Coverage by body, one group per scope in the order the scopes first appear, the bodies of a group
 * in the order sent. A group has its table (the body, its coverage, what the app shows of it, and
 * the day its data runs to, "not known yet" where none was sent), the reasons and the minutes pages
 * that were sent, and for each body whose votes are counted its composition sentence, built from the
 * numbers sent, and its table of label checks by the majority that backed a measure. No body is
 * compared with another and nothing is sorted or added up.
 */
export function presentCoverage(
  coverage: RecordCoverage,
  t: MethodPageT,
  ctx: PresentCtx,
): readonly CoverageGroup[] {
  const count = (value: number): DisplayValue => known(formatNumber(value, ctx.locale));
  const date = (day: string | null): DisplayValue =>
    day === null ? UNKNOWN : known(t('common:date', { date: day }));

  const scopes: string[] = [];
  const byScope = new Map<string, Body[]>();
  for (const body of coverage.bodies) {
    const group = byScope.get(body.scope);
    if (group === undefined) {
      scopes.push(body.scope);
      byScope.set(body.scope, [body]);
    } else {
      group.push(body);
    }
  }

  // The asymmetry tables are numbered down the page, across the scopes.
  let asymmetryPlace = 0;
  const directedOf = (body: Body): CoverageGroup['directed'][number] => {
    const lines: string[] = [];
    const { composition, asymmetry } = body;
    if (composition !== null) {
      if (composition.counted >= 1) {
        const sentence: RenderedLine = {
          template: 'record.composition',
          values: {
            count: composition.counted,
            body: body.name,
            sinceYear: composition.sinceYear,
            a: composition.rBackedDOpposed,
            b: composition.dBackedROpposed,
            c: composition.both,
          },
        };
        const text = presentLine(sentence, t);
        if (text !== null) {
          lines.push(text);
        }
      }
      if (composition.proceduralOnly >= 1) {
        lines.push(t('method:coverage.procedural', { count: composition.proceduralOnly }));
      }
    }
    let table: MethodTableProps | null = null;
    if (asymmetry !== null) {
      table = {
        caption: body.name,
        columns: [
          { id: 'majority', header: t('method:coverage.majority') },
          { id: 'labels', header: t('method:coverage.labels'), numeric: true },
          { id: 'errors', header: t('method:coverage.errors'), numeric: true },
          { id: 'upheld', header: t('method:coverage.upheld'), numeric: true },
        ],
        rows: asymmetry.byMajority.map((entry, index) => {
          const cells: Cells = {
            majority: known(coded(t, 'method:coverage', entry.majority)),
            labels: count(entry.labels),
            errors: count(entry.errors),
            upheld: count(entry.upheldDisputes),
          };
          return { id: String(index), cells };
        }),
        testID: `${TABLE_IDS.asymmetry}-${String(asymmetryPlace)}`,
      };
      asymmetryPlace += 1;
    }
    return {
      name: body.name,
      lines,
      asOf:
        asymmetry === null
          ? null
          : { label: t('method:coverage.asOf'), value: date(asymmetry.asOf) },
      asymmetry: table,
    };
  };

  return scopes.map((scope, place) => {
    const bodies = byScope.get(scope) ?? [];
    const caption = scopeCaption(scope, t);
    return {
      caption,
      table: {
        caption,
        columns: [
          { id: 'body', header: t('method:coverage.body') },
          { id: 'coverage', header: t('method:coverage.coverage') },
          { id: 'shows', header: t('method:coverage.shows') },
          { id: 'asOf', header: t('method:coverage.asOf') },
        ],
        rows: bodies.map((body, index) => ({
          id: String(index),
          cells: {
            body: known(body.name),
            coverage: known(coded(t, 'record:ui.bodyCoverage', body.coverage)),
            shows: known(coded(t, 'record:ui.stage', body.stage)),
            asOf: date(body.asOf),
          },
        })),
        testID: `${TABLE_IDS.coverage}-${String(place)}`,
      },
      reasons: bodies.flatMap((body) =>
        body.reason === null ? [] : [{ label: body.name, value: known(body.reason), prose: true }],
      ),
      minutes: bodies.flatMap((body) =>
        body.minutesUrl === null
          ? []
          : [{ label: t('method:coverage.minutes'), url: body.minutesUrl }],
      ),
      directed: bodies.filter((body) => body.stage === 'directed').map(directedOf),
    };
  });
}
