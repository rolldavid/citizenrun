import type { UserEntry } from '@/lib/view-models/common.types';

export type PickerRow = {
  userId: string;
  image: { key: string; url: string } | null;
  name: string | null;
  handle: string;
  testID: 'messages.picker-row';
};

/** One account of the recipient picker: who it is, as its row draws it. */
export function presentPickerRow(entry: UserEntry): PickerRow {
  const { user } = entry;
  return {
    userId: user.id,
    image: user.avatar === null ? null : { key: user.avatar.key, url: user.avatar.url },
    name: user.name,
    handle: user.handle,
    testID: 'messages.picker-row',
  };
}
