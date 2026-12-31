import { heldPrivately } from '@/lib/protected-chats';

// What is typed in a private chat and not sent. It is held in memory alone: nothing of a private chat
// is written where its texts are not encrypted.

export function privateDraft(chat: string): string {
  return heldPrivately().drafts.get(chat) ?? '';
}
export function keepPrivateDraft(chat: string, text: string): void {
  const { drafts } = heldPrivately();
  if (text === '') drafts.delete(chat);
  else drafts.set(chat, text);
}
