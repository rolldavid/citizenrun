import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { SignUpSubject } from '@/lib/view-models/sign-up.types';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Avatar } from './avatar';
import { OfficeTile } from './office-tile';
import { Text } from './text';

export type { SignUpSubject } from '@/lib/view-models/sign-up.types';

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  padding: space.rowPadding,
  borderRadius: radius.row,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
/** The office's tile or the person's avatar. It stands beside its name, so it says nothing itself. */
export function SubjectMark({
  subject,
  size: step,
}: {
  subject: SignUpSubject;
  size: 'md' | 'lg';
}): JSX.Element {
  return subject.kind === 'office' ? (
    <OfficeTile illustration={subject.illustration} size={step} />
  ) : (
    <Avatar
      size={step === 'lg' ? 'md' : 'sm'}
      image={subject.image}
      name={subject.title}
      handle={null}
      decorative={true}
    />
  );
}

/** A row on its own ground: a mark, one or two lines, and what stands at its end. */
export function SubjectRow({
  mark,
  ground,
  end,
  children,
}: {
  mark: ReactNode;
  ground: 'bg' | 'surface';
  end?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[ROW, { backgroundColor: theme.color[ground] }]}>
      {mark}
      <View style={WORDS}>{children}</View>
      {end}
    </View>
  );
}

/** The office or the person as the first thing in the sign-up prompt. */
export function SubjectCard({ subject }: { subject: SignUpSubject }): JSX.Element {
  return (
    <SubjectRow mark={<SubjectMark subject={subject} size="lg" />} ground="bg">
      <Text role="label" numberOfLines={2}>
        {subject.title}
      </Text>
      {subject.detail === null ? null : (
        <Text role="caption" tone="secondary" numberOfLines={2}>
          {subject.detail}
        </Text>
      )}
    </SubjectRow>
  );
}
