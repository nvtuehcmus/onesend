/*
 * What the app and the chat's page (chat.ts) say to each other. The page runs
 * on an origin of its own, in a frame of the app, and shows the chat as soon
 * as it can. The app's pay page (features/pay), in a frame of the chat's page,
 * tells that how tall it is, as a number of pixels.
 */

/** To the page: the visitor wants the chat again. */
export const CHAT_OPEN = "onesend-chat-open";

/** From the page: the chat is showing. */
export const CHAT_OPENED = "onesend-chat-opened";

/** From the page: the visitor closed the chat there. */
export const CHAT_CLOSED = "onesend-chat-closed";
