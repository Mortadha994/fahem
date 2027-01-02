import { createContext } from "react";

/**
 * What the thread needs from the workspace: whether a quoted line of code
 * belongs to the solution on show (`has`), a way to light it up there
 * (`show`), and the card that opens a solution (`open`, `openId`).
 * null outside the chat, where code is just code.
 */
export const SolutionContext = createContext(null);
