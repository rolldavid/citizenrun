import type { JSX } from 'react';

import { TextField } from '@/ui/components/text-field';

import type { GroupNameError } from '../view-models/new-chat.types';

import { useInboxT } from './inbox-t';

/** The name of a group. It is refused in words under the field, never by a dead button. */
export function GroupNameField({
  value,
  error,
  onChange,
  onSubmit,
}: {
  value: string;
  error: GroupNameError | null;
  onChange: (name: string) => void;
  onSubmit: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const words: Record<GroupNameError, string> = {
    required: t('messages:groupName.required'),
    too_long: t('messages:groupName.tooLong'),
    invalid_format: t('messages:groupName.unreadable'),
    links_not_allowed: t('messages:groupName.link'),
  };
  return (
    <TextField
      label={t('messages:groupName.label')}
      value={value}
      onChangeText={onChange}
      helper={t('messages:groupName.helper')}
      {...(error === null ? {} : { status: 'error' as const, statusText: words[error] })}
      autoFocus={true}
      submitLabel="done"
      onSubmit={onSubmit}
      staysOnSubmit={true}
      testID="messages.group-name"
    />
  );
}
