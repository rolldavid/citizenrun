import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Text as NativeText, TextInput, View } from 'react-native';
import type { TextStyle, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { useFieldTextStyle } from './field-frame';
import { Text } from './text';

export type NoteFieldProps = {
  value: string;
  onChange: (text: string) => void;
  /** The accessible name, which stands in the empty field too. */
  label: string;
  maxLength: number;
  testID: string;
};

/** The most lines the field is tall; its words scroll in it from there on. */
const MOST_LINES = 4;
/** The count of the words shows for the last ones that fit. */
const COUNT_WITHIN = 40;
/** Ends the copy of the words, so a last line that is still empty has its height. */
const ZERO_WIDTH_SPACE = '\u200B';

const PLACE: ViewStyle = { minHeight: size.input, justifyContent: 'center' };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'stretch',
  overflow: 'hidden',
  marginVertical: space.x2,
};
// The copy is as wide as the row and takes none of its width, so the input lies over it.
const COPY: TextStyle = { width: '100%', marginRight: '-100%', flexShrink: 0, opacity: 0 };
const FIELD: TextStyle = {
  borderWidth: 0,
  margin: 0,
  backgroundColor: 'transparent',
  textAlignVertical: 'top',
};
// The browser's own handle for a field's size; React Native's types leave the property out.
const NO_HANDLE = { resize: 'none' } as TextStyle;
const COUNT: ViewStyle = { alignSelf: 'flex-end' };

/**
 * C-NoteField: a short note beside what it is about. A field with no box, one line tall and as tall
 * as its words up to four, which then scroll in it. It never takes the focus by itself. C-TextField
 * is the field of a form.
 */
export function NoteField({
  value,
  onChange,
  label,
  maxLength,
  testID,
}: NoteFieldProps): JSX.Element {
  const { t } = useTranslation('common');
  const theme = useTheme();
  const { fontScale } = useBreakpoint();
  const text = useFieldTextStyle(false);
  const line = typeRoles.body.lineHeight * theme.textScale * fontScale;
  return (
    <View>
      <View style={PLACE}>
        <View style={[ROW, { minHeight: line, maxHeight: MOST_LINES * line }]}>
          <NativeText
            style={[text, COPY]}
            selectable={false}
            pointerEvents="none"
            aria-hidden={true}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
          >
            {value}
            {ZERO_WIDTH_SPACE}
          </NativeText>
          <TextInput
            multiline={true}
            value={value}
            onChangeText={onChange}
            placeholder={label}
            placeholderTextColor={theme.color.textSecondary}
            selectionColor={theme.color.text}
            maxLength={maxLength}
            aria-label={label}
            autoCapitalize="sentences"
            style={[text, FIELD, NO_HANDLE]}
            testID={testID}
          />
        </View>
      </View>
      {maxLength - value.length <= COUNT_WITHIN ? (
        <View style={COUNT}>
          <Text role="meta" tone="secondary" tabular={true}>
            {t('ui.field.count', { count: value.length, max: maxLength })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
