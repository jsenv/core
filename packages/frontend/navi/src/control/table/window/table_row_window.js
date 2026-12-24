import { createContext } from "preact";

// What the table and its <Tbody rows> tell each other: `current` is the window
// of rows once there is one (see useRowWindow), null for a table whose rows are
// all in the page.
export const TableRowWindowContext = createContext();
// What a <Tr> in a window of rows is told: its id, its place in the table.
export const WindowRowContext = createContext(null);
