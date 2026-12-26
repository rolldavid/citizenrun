import type { RecordCoverage, Rubric } from '@citizenrun/shared';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { SectionState } from '@/features/record';
import { Link } from '@/ui/components/link';
import { MethodSection } from '@/ui/components/method-section';
import { MethodTable } from '@/ui/components/method-table';
import { Notice } from '@/ui/components/notice';
import { Rule } from '@/ui/components/rule';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import {
  presentCountingTables,
  presentCoverage,
  presentMotionRules,
  presentRubricIssues,
} from '@/ui/present/present-method';
import { space } from '@/ui/tokens';

import type { MethodSectionAnchor } from '../view-models/how-we-count.build';

import { FactList } from './fact-list';
import { errorSentence } from './method-words';
import type { MethodWords } from './method-words';
import { sectionTestID } from './money-sections';
import { LINK_ROW, QUIET } from './page-states';
import { NumberedList, Paragraphs } from './prose-parts';

/** The sections the rubric's answer fills, in the page's order. */
export const RUBRIC_ANCHORS = [
  'record',
  'counting',
  'rubric',
  'motions',
] as const satisfies readonly MethodSectionAnchor[];

/** The groups of lines that stand for a section's tables while its part loads. */
const LOADING_GROUPS = 2;

const GROUP: ViewStyle = { paddingVertical: space.x2 };
const UNDER_HEADING: ViewStyle = { marginTop: space.x1 };
const BLOCK: ViewStyle = { marginTop: space.x3 };
const FAMILY: ViewStyle = { paddingVertical: space.x2 };
const SCOPE: ViewStyle = { gap: space.x2 };
const DIRECTED: ViewStyle = { marginTop: space.x4, gap: space.x2 };

type Titles = Readonly<Record<MethodSectionAnchor, string>>;

type Landing = {
  /** The anchor the page lands on, and where its heading is handed over; null for none. */
  landing: string | null;
  landingRef: RefObject<ViewInstance | null>;
};

/** A section's frame: its anchor, its title, its id, and the landing ref when the address names it. */
function frameOf(
  anchor: MethodSectionAnchor,
  titles: Titles,
  { landing, landingRef }: Landing,
): { anchor: string; title: string; ref?: RefObject<ViewInstance | null>; testID: string } {
  return {
    anchor,
    title: titles[anchor],
    ...(landing === anchor ? { ref: landingRef } : {}),
    testID: sectionTestID(anchor),
  };
}

/** Lines in the place of a section's tables while its part loads. */
function PartLoading(): JSX.Element {
  return (
    <View>
      {Array.from({ length: LOADING_GROUPS }, (_each, index) => (
        <View key={index} style={GROUP} {...(index === 0 ? {} : QUIET)}>
          <Skeleton shape="line" lines={3} />
        </View>
      ))}
    </View>
  );
}

type PartFailedProps = {
  part: Extract<SectionState<unknown>, { status: 'error' }>;
  /** The base of the notice's id and of its retry control's. */
  testID: string;
  words: MethodWords;
};

/** What failed in a part of the page, and another try. */
function PartFailed({ part, testID, words }: PartFailedProps): JSX.Element {
  return (
    <Notice
      kind="error"
      text={errorSentence(part.code, words.plain)}
      action={{
        label: words.t('common:ui.retry'),
        onPress: part.onRetry,
        testID: `${testID}-retry`,
      }}
      testID={`${testID}-error`}
    />
  );
}

/** A name over its version, the name a level 3 heading. */
function NamedVersion({ name, version }: { name: string; version: string }): JSX.Element {
  return (
    <View>
      <Text role="heading" heading={3}>
        {name}
      </Text>
      <View style={UNDER_HEADING}>
        <Text role="meta" tone="secondary">
          {version}
        </Text>
      </View>
    </View>
  );
}

export type RubricSectionsProps = Landing & {
  part: SectionState<Rubric>;
  titles: Titles;
  words: MethodWords;
};

/**
 * The four sections the rubric fills: what the Record shows, what counts as one vote with the
 * rule's thresholds and smallest passing counts, the rubric issue by issue, and each body's motion
 * rules. Every figure is the one that was sent, in the order sent. While the answer loads each
 * section keeps its heading over lines; when it failed, the first section says so once.
 */
export function RubricSections({
  part,
  titles,
  landing,
  landingRef,
  words,
}: RubricSectionsProps): JSX.Element {
  const { t, method, ctx } = words;
  const at: Landing = { landing, landingRef };
  const rubric = part.status === 'ready' ? part.data : null;
  /** A section's content: its own when the rubric is here, lines while it loads, nothing when it failed. */
  const filled = (content: (data: Rubric) => ReactNode): ReactNode =>
    rubric !== null ? content(rubric) : part.status === 'loading' ? <PartLoading /> : null;

  return (
    <>
      <MethodSection {...frameOf('record', titles, at)}>
        {part.status === 'error' ? (
          <PartFailed part={part} testID="method.rubric" words={words} />
        ) : null}
        <Paragraphs
          texts={[
            t('method:record.intro'),
            t('method:statements.directions'),
            t('method:statements.model'),
            t('method:statements.congressParty'),
          ]}
        />
      </MethodSection>

      <MethodSection {...frameOf('counting', titles, at)}>
        {filled((data) => {
          const tables = presentCountingTables(data, method, ctx);
          return (
            <>
              <NumberedList
                items={[
                  t('method:counting.rule1'),
                  t('method:counting.rule2'),
                  t('method:counting.rule3'),
                  t('method:counting.rule4'),
                  t('method:counting.rule5'),
                ]}
              />
              <Paragraphs texts={[t('method:counting.never')]} />
              <MethodTable {...tables.thresholds} />
              <MethodTable {...tables.smallest} />
              <Paragraphs texts={[t('method:statements.wilson')]} />
              <Text role="meta" tone="secondary">
                {tables.version}
              </Text>
            </>
          );
        })}
      </MethodSection>

      <MethodSection {...frameOf('rubric', titles, at)}>
        {filled((data) => {
          const issues = presentRubricIssues(data, method);
          if (issues.length === 0) {
            return (
              <Text role="body" selectable={true}>
                {t('method:rubric.none')}
              </Text>
            );
          }
          return issues.map((issue, place) => (
            <View key={issue.issueId} style={place === 0 ? null : BLOCK}>
              <NamedVersion name={issue.topic} version={issue.version} />
              {issue.families.map((family, index) => (
                <View key={family.familyId}>
                  {index === 0 ? null : <Rule variant="soft" />}
                  <View style={FAMILY}>
                    {/* The list is named by its family's outcome, the first fact of the family. */}
                    <FactList
                      label={family.rows[0]?.value.text ?? issue.topic}
                      rows={family.rows}
                    />
                  </View>
                </View>
              ))}
            </View>
          ));
        })}
      </MethodSection>

      <MethodSection {...frameOf('motions', titles, at)}>
        {filled((data) => {
          const bodies = presentMotionRules(data, method);
          if (bodies.length === 0) {
            return (
              <Text role="body" selectable={true}>
                {t('method:motions.none')}
              </Text>
            );
          }
          return bodies.map((body, place) => (
            <View key={body.bodyKey} style={place === 0 ? SCOPE : [SCOPE, BLOCK]}>
              <NamedVersion name={body.title} version={body.version} />
              <MethodTable {...body.table} />
            </View>
          ));
        })}
      </MethodSection>
    </>
  );
}

export type CoverageSectionProps = Landing & {
  part: SectionState<RecordCoverage>;
  titles: Titles;
  words: MethodWords;
};

/**
 * Coverage by body: a table for each scope in the order the scopes were sent, then under it what
 * was sent about its bodies: a reason, a minutes page, and for a body whose votes are counted its
 * composition in a sentence and its table of label checks. The four majorities stand in one table
 * in one type, in the order sent, and a day nobody sent reads "not known yet".
 */
export function CoverageSection({
  part,
  titles,
  landing,
  landingRef,
  words,
}: CoverageSectionProps): JSX.Element {
  const { t, method, ctx } = words;
  const frame = frameOf('coverage', titles, { landing, landingRef });
  if (part.status === 'loading') {
    return (
      <MethodSection {...frame}>
        <PartLoading />
      </MethodSection>
    );
  }
  if (part.status === 'error') {
    return (
      <MethodSection {...frame}>
        <PartFailed part={part} testID="method.coverage" words={words} />
      </MethodSection>
    );
  }
  const groups = presentCoverage(part.data, method, ctx);
  if (groups.length === 0) {
    return (
      <MethodSection {...frame}>
        <Text role="body" selectable={true}>
          {t('method:coverage.none')}
        </Text>
      </MethodSection>
    );
  }
  return (
    <MethodSection {...frame}>
      {groups.map((group, place) => (
        <View key={group.table.testID} style={place === 0 ? SCOPE : [SCOPE, BLOCK]}>
          <Text role="label">{group.caption}</Text>
          <MethodTable {...group.table} />
          {group.reasons.length === 0 ? null : (
            <FactList label={group.caption} rows={group.reasons} />
          )}
          {group.minutes.map((link, index) => (
            <View key={index}>
              <Link
                href={link.url}
                external={true}
                row={LINK_ROW}
                testID={`${group.table.testID}-minutes-${String(index)}`}
              >
                {link.label}
              </Link>
            </View>
          ))}
          {group.directed.map((body, index) => (
            // The bodies stand in the order sent and never reorder, so a body's place is its key.
            <View key={index} style={DIRECTED}>
              <Text role="bodyStrong" heading={3}>
                {body.name}
              </Text>
              {body.lines.map((line) => (
                <Text key={line} role="body" selectable={true}>
                  {line}
                </Text>
              ))}
              {body.asOf === null ? null : <FactList label={body.name} rows={[body.asOf]} />}
              {body.asymmetry === null ? null : <MethodTable {...body.asymmetry} />}
            </View>
          ))}
        </View>
      ))}
    </MethodSection>
  );
}
