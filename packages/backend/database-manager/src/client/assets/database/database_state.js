import { stateSignal } from "@jsenv/navi";

export const databaseOpenSignal = stateSignal(false, {
  type: "boolean",
  id: "jsenv_db_database_open",
  persists: true,
});
export const databaseHeightSignal = stateSignal(undefined, {
  type: "float",
  id: "jsenv_db_database_height",
  persists: true,
});
