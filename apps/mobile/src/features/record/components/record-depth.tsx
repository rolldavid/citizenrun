import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { GroupCard } from '@/ui/components/group-card';
import { ListRow } from '@/ui/components/list-row';
import { Text } from '@/ui/components/text';
import type {
  RecordBodyDepth,
  RecordDocumentsProps,
  RecordExecutiveProps,
} from '@/ui/present/present-record';
import { space } from '@/ui/tokens';

import { CommitteeList } from './committee-list';
import { DocumentRow } from './document-row';
import { ExecActionRow } from './exec-action-row';

const LINES: ViewStyle = { gap: space.x1 };
const PERIODS: ViewStyle = { gap: space.x2 };
const PARTS: ViewStyle = { gap: space.x3 };
const AFTER_TITLE: ViewStyle = { marginTop: space.x2 };
const ROWS: ViewStyle = { marginTop: space.x3, gap: space.x4 };

/** A group on its card under its name, or bare where the sheet that holds it has the name already. */
type GroupForm = { bare?: boolean };

function Titled({
  title,
  bare,
  children,
}: {
  title: string;
  bare: boolean;
  children: ReactNode;
}): JSX.Element {
  return bare ? (
    <>{children}</>
  ) : (
    <GroupCard>
      <Text role="bodyStrong">{title}</Text>
      {children}
    </GroupCard>
  );
}

/**
 * What stands under a body of a person's record: how often they voted, one group of sentences per
 * period, then the committees they sit on. Attendance is its
 * sentences and nothing else: no share, ring, meter or mark is drawn from it.
 */
export function BodyDepth({ attendance, committees }: RecordBodyDepth): JSX.Element {
  return (
    <View style={PARTS}>
      {attendance === null ? null : (
        <View style={PERIODS} testID={attendance.testID}>
          {attendance.periods.map((period, index) => (
            <View key={index} style={LINES}>
              {period.map((line, at) => (
                <Text key={at} role="body" selectable={true}>
                  {line}
                </Text>
              ))}
            </View>
          ))}
        </View>
      )}
      {committees === null ? null : <CommitteeList {...committees} />}
    </View>
  );
}

/**
 * The executive actions of an office that takes them, as one group: its name, a sentence per year
 * as sent, the latest acts, and the row that leads to all of them. Every act is drawn alike.
 */
export function ExecutiveBlock({
  title,
  summary,
  rows,
  all,
  bare = false,
  onLeave,
  testID,
}: RecordExecutiveProps & GroupForm & { onLeave?: () => void }): JSX.Element {
  return (
    <View role="group" aria-label={title} testID={testID}>
      <Titled title={title} bare={bare}>
        {summary.length === 0 ? null : (
          <View style={[LINES, AFTER_TITLE]}>
            {summary.map((line, index) => (
              <Text key={index} role="body" selectable={true}>
                {line}
              </Text>
            ))}
          </View>
        )}
        {rows.length === 0 ? null : (
          <View style={ROWS}>
            {rows.map((row) => (
              <ExecActionRow key={row.testID} {...row} />
            ))}
          </View>
        )}
        {all === null ? null : (
          <View style={AFTER_TITLE}>
            <ListRow
              title={all.label}
              trailing={{ kind: 'chevron' }}
              size="compact"
              href={all.href}
              {...(onLeave === undefined ? {} : { onPress: onLeave })}
              testID={all.testID}
            />
          </View>
        )}
      </Titled>
    </View>
  );
}

/**
 * A person's disclosures and ethics records, as one group: its name, then each document as itself.
 * Nothing counts, ranks or rates them.
 */
export function DocumentsBlock({
  title,
  rows,
  bare = false,
  testID,
}: RecordDocumentsProps & GroupForm): JSX.Element {
  return (
    <View role="group" aria-label={title} testID={testID}>
      <Titled title={title} bare={bare}>
        <View style={ROWS}>
          {rows.map((row) => (
            <DocumentRow key={row.testID} {...row} />
          ))}
        </View>
      </Titled>
    </View>
  );
}
