import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { AttachmentPreview } from '@/ui/components/attachment-preview';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { Progress } from '@/ui/components/progress';
import type { SharedItemCardProps } from '@/ui/components/shared-item-card';
import { Text } from '@/ui/components/text';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { AttachKind, BarAttachment } from './bar.types';
import { fileSizeText } from './file-size';
import { useInboxT } from './inbox-t';

const CARD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  borderWidth: rule.hairline,
  borderRadius: radius.control,
  padding: space.x3,
  marginBottom: space.x2,
};
const WORDS: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 2 * size.target, minWidth: 0 };
const SIGN: ViewStyle = {
  width: size.attachmentPreview,
  height: size.attachmentPreview,
  borderRadius: radius.tile,
  alignItems: 'center',
  justifyContent: 'center',
};
// Beside the words where there is room, and under them where there is not.
const NEWS: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};
const PROGRESS: ViewStyle = { marginTop: space.x1 };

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

/** The card over the row a message is written in, with what takes it off at its end. */
function Frame({
  removeLabel,
  onRemove,
  children,
}: {
  removeLabel: string;
  onRemove: () => void;
  children: ReactNode;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[CARD, { backgroundColor: theme.color.surface, borderColor: theme.color.ruleSoft }]}
      testID="messages.attachment"
    >
      {children}
      <IconButton
        icon="close"
        label={removeLabel}
        onPress={onRemove}
        testID="messages.attachment-remove"
      />
    </View>
  );
}

/** An office, a post or an account that goes with the message: what it is, and it opens nothing. */
export function SharedCard({
  item,
  onRemove,
}: {
  item: SharedItemCardProps;
  onRemove: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const { leading, title, lines, unavailableText = null } = item;
  return (
    <Frame removeLabel={t('messages:attachment.removeShared')} onRemove={onRemove}>
      {unavailableText === null ? leading : null}
      <View style={NEWS}>
        <View style={WORDS}>
          {unavailableText === null ? (
            <Text role="label" numberOfLines={2}>
              {title}
            </Text>
          ) : null}
          {(unavailableText === null ? lines : [unavailableText]).map((line) => (
            <Text key={line} role="caption" tone="secondary" numberOfLines={2}>
              {line}
            </Text>
          ))}
        </View>
      </View>
    </Frame>
  );
}

/**
 * What is about to be sent, over the row a message is written in: a photo or a sign of what it is,
 * its name or kind, its size, and a way to take it off. While it goes up the size gives its place to
 * how far it has come, and to a second try if that failed, so the card keeps its height. The arrow
 * of the bar sends it.
 */
export function AttachmentCard({
  attachment,
  onRetry,
  onRemove,
}: {
  attachment: BarAttachment;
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

  let line: ReactElement | null;
  switch (status) {
    case 'uploading':
      line = (
        <>
          <Text role="caption" tone="secondary" tabular={true} testID="messages.attachment-status">
            {attachment.progress === null
              ? uploading
              : t('messages:attachment.uploadingShare', { n: Math.round(share * PER_CENT) })}
          </Text>
          <View style={PROGRESS}>
            <Progress kind="amount" value={share} max={1} label={uploading} />
          </View>
        </>
      );
      break;
    case 'failed':
      line = (
        <Text role="caption" tone="danger" testID="messages.attachment-status">
          {t('messages:attachment.failed')}
        </Text>
      );
      break;
    case 'ready':
      line =
        detail.length === 0 ? null : (
          <Text role="caption" tone="secondary" tabular={true} testID="messages.attachment-size">
            {detail.join(BETWEEN)}
          </Text>
        );
  }

  return (
    <Frame removeLabel={words.remove} onRemove={onRemove}>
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
      <View style={NEWS}>
        <View style={WORDS}>
          <Text role="label" numberOfLines={2} testID="messages.attachment-name">
            {name ?? words.kind}
          </Text>
          {line}
        </View>
        {status === 'failed' ? (
          <Button
            variant="secondary"
            size="sm"
            label={t('common:ui.retry')}
            onPress={onRetry}
            testID="messages.attachment-retry"
          />
        ) : null}
      </View>
    </Frame>
  );
}

/** The message that is being answered, over the row the answer is written in. */
export function QuoteCard({
  title,
  text,
  onRemove,
}: {
  title: string;
  text: string;
  onRemove: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  return (
    <Frame removeLabel={t('messages:room.replyEnd')} onRemove={onRemove}>
      <View style={WORDS} testID="messages.replying">
        <Text role="label" numberOfLines={1}>
          {title}
        </Text>
        <Text role="caption" tone="secondary" numberOfLines={1}>
          {text}
        </Text>
      </View>
    </Frame>
  );
}
