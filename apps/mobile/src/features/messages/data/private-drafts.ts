import { onSessionEnd } from '@/lib/session-generation';

// What is typed in a private chat and not sent. It is held in memory alone: nothing of a private chat
// is written where its texts are not encrypted.

const drafts = new Map<string, string>();
onSessionEnd(() => {
  drafts.clear();
});

export function privateDraft(chat: string): string {
  return drafts.get(chat) ?? '';
}
export function keepPrivateDraft(chat: string, text: string): void {
  if (text === '') drafts.delete(chat);
  else drafts.set(chat, text);
}
