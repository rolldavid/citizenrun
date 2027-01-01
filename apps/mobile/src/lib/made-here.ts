import { onSessionEnd } from './session-generation';

// Whose account was made on this very page, in this session. Nobody can check a server that says an account
// has no private chats yet, and only here it is known to be true.

let made: string | null = null;

export function noteMadeHere(person: string): void {
  made = person;
}

export const isMadeHere = (person: string): boolean => made === person;

onSessionEnd(() => {
  made = null;
});
