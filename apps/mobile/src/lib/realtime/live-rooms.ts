// The chats' share of the one live connection. Their code is on no other page, so the socket hands
// what it does not know itself to the reader they register, and while there is none to a small one that
// keeps the count in the menu.

export type RoomsReader = {
  /** The socket is open anew, or the server says that it may have missed something. */
  opened(): void;
  closed(code: number): void;
  /** A parsed message of a kind the connection does not know. */
  frame(raw: unknown): void;
};

let reader: RoomsReader | null = null;
let elsewhere: RoomsReader | null = null;
let beside: RoomsReader | null = null;
let sender: (text: string) => boolean = () => false;

export const liveRooms: {
  carry(send: (text: string) => boolean): void;
  /** False where no socket is open. */
  send(text: string): boolean;
  read(next: RoomsReader | null): void;
  /** Who reads while no page of Chats does. */
  readElsewhere(next: RoomsReader | null): void;
  /** Who hears the same as well: the private chats, wherever the person is. */
  readBeside(next: RoomsReader | null): void;
  reader(): RoomsReader | null;
} = {
  carry: (send) => {
    sender = send;
  },
  send: (text) => sender(text),
  read: (next) => {
    reader = next;
  },
  readElsewhere: (next) => {
    elsewhere = next;
  },
  readBeside: (next) => {
    beside = next;
  },
  reader: () => {
    const [first, second] = [reader ?? elsewhere, beside];
    if (first === null || second === null) return first ?? second;
    return {
      opened: () => {
        first.opened();
        second.opened();
      },
      closed: (code) => {
        first.closed(code);
        second.closed(code);
      },
      frame: (raw) => {
        first.frame(raw);
        second.frame(raw);
      },
    };
  },
};
