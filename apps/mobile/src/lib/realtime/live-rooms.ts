// The chats' share of the one live connection. Their code is on no other page, so the socket hands
// what it does not know itself to the reader they register, and to nobody while there is none.

export type RoomsReader = {
  /** The socket is open anew, or the server says that it may have missed something. */
  opened(): void;
  closed(code: number): void;
  /** A parsed message of a kind the connection does not know. */
  frame(raw: unknown): void;
};

let reader: RoomsReader | null = null;
let sender: (text: string) => boolean = () => false;

export const liveRooms: {
  carry(send: (text: string) => boolean): void;
  /** False where no socket is open. */
  send(text: string): boolean;
  read(next: RoomsReader | null): void;
  reader(): RoomsReader | null;
} = {
  carry: (send) => {
    sender = send;
  },
  send: (text) => sender(text),
  read: (next) => {
    reader = next;
  },
  reader: () => reader,
};
