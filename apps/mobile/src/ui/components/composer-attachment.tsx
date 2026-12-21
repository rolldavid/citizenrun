import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { AttachmentPreview } from './attachment-preview';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { Text } from './text';

export type ComposerAttachmentProps =
  | {
      kind: 'photo';
      /** The photo a person picked, as the device holds it. */
      uri: string;
      status: 'ready' | 'uploading' | 'failed';
      /** The sentence beside the preview while it uploads or after it failed; null draws none. */
      statusText: string | null;
      /** The name of the close button; without it the design system's own word. */
      removeLabel?: string;
      onRemove: () => void;
      testID: string;
    }
  | {
      kind: 'shared';
      /** The C-SharedItemCard of the item that is sent. */
      card: ReactElement;
      removeLabel?: string;
      onRemove: () => void;
      testID: string;
    };

// The close button stands at the preview's top corner, beside it and never on it.
const PHOTO: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x1 };
const STATUS: ViewStyle = {
  flex: 1,
  minWidth: 0,
  alignSelf: 'center',
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  marginLeft: space.x1,
};
const STATUS_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const SHARED: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const CARD: ViewStyle = { flex: 1, minWidth: 0 };

/**
 * What C-Composer sends with the text, as its `attachment`: the photo a person picked, as a small
 * square with a close button at its corner and one sentence beside it while it uploads or after it
 * failed, or a shared item's card with the same close button at its end. The photo is drawn whole at
 * full strength in every status: nothing is drawn over it and it is never dimmed.
 */
export function ComposerAttachment(props: ComposerAttachmentProps): JSX.Element {
  const { t } = useTranslation('common');
  const close = (
    <IconButton
      icon="close"
      variant="plain"
      size="sm"
      label={props.removeLabel ?? t('ui.composer.removeAttachment')}
      testID={`${props.testID}-remove`}
      onPress={props.onRemove}
    />
  );

  if (props.kind === 'shared') {
    return (
      <View style={SHARED} testID={props.testID}>
        <View style={CARD}>{props.card}</View>
        {close}
      </View>
    );
  }

  const failed = props.status === 'failed';
  return (
    <View style={PHOTO} testID={props.testID}>
      <AttachmentPreview
        media={{ kind: 'photo', uri: props.uri }}
        testID={`${props.testID}-preview`}
      />
      {close}
      {props.statusText === null ? null : (
        <View style={STATUS}>
          {failed ? <Icon name="warning" size="small" tone="danger" /> : null}
          <View style={STATUS_WORDS}>
            <Text
              role="caption"
              tone={failed ? 'danger' : 'secondary'}
              testID={`${props.testID}-status`}
            >
              {props.statusText}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}
