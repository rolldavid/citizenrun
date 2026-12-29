import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { AttachmentPreview } from '@/ui/components/attachment-preview';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { Progress } from '@/ui/components/progress';
import { Text } from '@/ui/components/text';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { AttachKind, BarAttachment } from './bar.types';
import { fileSizeText } from './file-size';
import { useInboxT } from './inbox-t';

const CARD: ViewStyle = {
  borderWidth: rule.hairline,
  borderRadius: radius.control,
  padding: space.x3,
  gap: space.x2,
  marginBottom: space.x2,
};
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const SIGN: ViewStyle = {
  width: size.attachmentPreview,
  height: size.attachmentPreview,
  borderRadius: radius.tile,
  alignItems: 'center',
  justifyContent: 'center',
};
// One height in every state, so the thread over it stands still while a photo goes up.
const FOOT: ViewStyle = {
  minHeight: size.buttonSmall,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
};
const GROW: ViewStyle = { flex: 1, minWidth: 0 };

const SIGNS: Readonly<Record<AttachKind, IconName>> = {
  file: 'doc',
  photo: 'image',
  video: 'play',
};
const PER_CENT = 100;
const BETWEEN = ' · ';

/** What an attachment is, and the name of the button that takes it off. */
function wordsOf(kind: AttachKind, t: TFunction): { kind: string; remove: string } {
  switch (kind) {
    case 'file':
      return { kind: t('messages:attachment.file'), remove: t('messages:attachment.removeFile') };
    case 'photo':
      return { kind: t('messages:attachment.photo'), remove: t('messages:attachment.remove') };
    case 'video':
      return { kind: t('messages:attachment.video'), remove: t('messages:attachment.removeVideo') };
  }
}

/**
 * What is about to be sent, over the row a message is written in: a photo or a sign of what it is,
 * its name or kind and its size, and a way to take it off. Under them stands the one thing to know
 * or to do now: how far it has gone up, a second try, or the button that sends it by itself. With
 * words beside it the arrow sends both, and the card says so.
 */
export function AttachmentCard({
  attachment,
  withWords,
  onSend,
  onRetry,
  onRemove,
}: {
  attachment: BarAttachment;
  /** Words stand in the field: the arrow is there, and the card holds no second one. */
  withWords: boolean;
  onSend: () => void;
  onRetry: () => void;
  onRemove: () => void;
}): JSX.Element {
  const theme = useTheme();
  const { t, locale } = useInboxT();
  const { kind, previewUri, name, status } = attachment;
  const words = wordsOf(kind, t);
  const detail = [
    name === null ? null : words.kind,
    attachment.size === null ? null : fileSizeText(attachment.size, locale, t),
  ].filter((part) => part !== null);
  const share = Math.min(Math.max(attachment.progress ?? 0, 0), 1);
  const uploading = t('messages:attachment.uploading');

  let foot: ReactElement;
  if (status === 'uploading') {
    foot = (
      <>
        <View style={GROW}>
          <Progress kind="amount" value={share} max={1} label={uploading} />
        </View>
        <Text role="caption" tone="secondary" tabular={true} testID="messages.attachment-status">
          {attachment.progress === null
            ? uploading
            : t('messages:attachment.uploadingShare', { n: Math.round(share * PER_CENT) })}
        </Text>
      </>
    );
  } else if (status === 'failed') {
    foot = (
      <>
        <Icon name="warning" size="small" tone="danger" />
        <View style={GROW}>
          <Text role="caption" tone="danger" testID="messages.attachment-status">
            {t('messages:attachment.failed')}
          </Text>
        </View>
        <Button
          variant="secondary"
          size="sm"
          label={t('common:ui.retry')}
          onPress={onRetry}
          testID="messages.attachment-retry"
        />
      </>
    );
  } else if (withWords) {
    foot = (
      <Text role="caption" tone="secondary" testID="messages.attachment-status">
        {t('messages:attachment.withMessage')}
      </Text>
    );
  } else {
    foot = (
      <Button
        variant="primary"
        size="sm"
        label={t('messages:attachment.send')}
        haptic="light"
        onPress={onSend}
        testID="messages.attachment-send"
      />
    );
  }

  return (
    <View
      style={[CARD, { backgroundColor: theme.color.surface, borderColor: theme.color.ruleSoft }]}
      testID="messages.attachment"
    >
      <View style={HEAD}>
        {previewUri === null ? (
          <View style={[SIGN, { backgroundColor: theme.color.tintBlue }]}>
            <Icon name={SIGNS[kind]} tone="onTintBlue" />
          </View>
        ) : (
          <AttachmentPreview
            media={{ kind: 'photo', uri: previewUri }}
            testID="messages.attachment-preview"
          />
        )}
        <View style={WORDS}>
          <Text role="label" numberOfLines={2} testID="messages.attachment-name">
            {name ?? words.kind}
          </Text>
          {detail.length === 0 ? null : (
            <Text role="caption" tone="secondary" tabular={true} testID="messages.attachment-size">
              {detail.join(BETWEEN)}
            </Text>
          )}
        </View>
        <IconButton
          icon="close"
          label={words.remove}
          onPress={onRemove}
          testID="messages.attachment-remove"
        />
      </View>
      <View style={FOOT}>{foot}</View>
    </View>
  );
}
