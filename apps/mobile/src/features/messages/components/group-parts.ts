import { InvitedRoom } from './room-invited';
import { RoomQuestionBar } from './room-question';

// What only a private group draws: its invitation, and the question about who is in it. The screen of such a
// group brings it along, so the other chats load none of it.

export const GROUP_PARTS = { InvitedRoom, RoomQuestionBar } as const;
export type GroupParts = typeof GROUP_PARTS;
