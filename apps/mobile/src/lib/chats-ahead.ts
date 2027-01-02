// Opening the private chats from a page that is none of theirs. Who runs them says how, with the code of
// the first page, so that no other page carries any of it.

type OpenAhead = (account: string, isPaused: boolean) => void;

let opener: OpenAhead | null = null;

export function openAheadWith(next: OpenAhead): void {
  opener = next;
}

/** Opens them unless they are open already, or on their way. */
export function openChatsAhead(account: string, isPaused: boolean): void {
  opener?.(account, isPaused);
}
