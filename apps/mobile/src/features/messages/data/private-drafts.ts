import { heldPrivately } from '@/lib/protected-chats';

// What is typed in a private chat and not sent, by the person it is for. It is held in memory alone: nothing of a private chat
// is written where its texts are not encrypted.

export function privateDraft(person: string): string {
  return heldPrivately().drafts.get(person) ?? '';
}
export function keepPrivateDraft(person: string, text: string): void {
  const { drafts } = heldPrivately();
  if (text === '') drafts.delete(person);
  else drafts.set(person, text);
}
