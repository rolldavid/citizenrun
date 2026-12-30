/** The browser's database of one account's private chats. Signing out deletes it by this name. */
export const privateStoreName = (account: string): string => `private-chats/${account}`;
