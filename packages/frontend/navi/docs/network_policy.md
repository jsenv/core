# What may go out — the network policy

One declaration says whether a request may leave, and the action layer reads it
everywhere it matters:

- **writes are held.** A control holding a `POST`, `PUT`, `PATCH` or `DELETE`
  action, or sitting in a form holding one, is read-only and says why, before the
  press.
- **reads are answered from the store.** A resource `GET` completes with the row
  it already holds and asks nothing.

An app with no network wants both, the default. An app holding writes for another
reason — a tab viewing every screen as somebody else — wants only the first, and
says [`reads: "network"`](#holding-writes-while-reads-go-out).

## What navi keeps without being asked

Leaving a page erases nothing: a resource action's data is the store row, live,
and a failed rerun keeps the previous value. An app that caches responses in a
`Map` beside navi keeps a second copy, going stale on its own. The app only has
to say _when_ to stop asking.

## The one thing the app decides: the reason

A device without network, a mode chosen in the settings and an outage are not
said the same way to the user. navi asks for a single value, the **reason**:

```js
import { setNetworkPolicy } from "@jsenv/navi";

// null → go to the network; any truthy value → do not, and carry it
setNetworkPolicy(offlineReasonSignal, {
  readOnlyMessage: (reason) =>
    reason === "device"
      ? "No network: this cannot be sent."
      : "Offline mode: this cannot be sent.",
});
```

The source may be a signal (followed live), a function, or a plain value. Set it
once, at startup.

## What the policy changes

Under a truthy reason, no write callback is called, and no read callback either
while reads are answered from the store:

- **A `GET` answers from the store** with the row its params name, by the
  resource's `idKey` or any of its `uniqueKeys` (declare them if a route opens a
  user by id **or** by slug). A `GET` without params, like `/me`, answers with
  the row it last completed with.
- **What was kept for a reload answers too**: a
  [`persist`](./resource.md#persist-the-last-answer-drawn-again-after-a-reload)
  row, the reads of
  [`keepPageOnScreen`](./resource.md#keeppageonscreen-the-page-on-screen-drawn-again-by-the-next-document).
- **A completed read stays completed**: a rerun of it answers with the data it
  has.
- **A list keeps its rows**; only a window never loaded shows a failure.
- **Everything else settles with a `NetworkPolicyError`**: a read with nothing in
  the store, a relationship `GET`, a write that got through anyway.
  `isNetworkPolicyError(error)` tells it from a request that left and never came
  back, and `error.reason` is the policy's value. navi never reports it as a bug.
  (In dev, `preact/debug` still logs the one a boundary displays.)

**Writes are seen by their verb.** Every action a `resource()` makes declares
one. A plain function, or a plain `createAction`, does not: the control is not
held, and the write fails after the press. Say what it does to the server:

| The write is                    | Declare                                                                                                                 |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| a function on a control or form | `actionVerb="PATCH"`, beside `action`                                                                                   |
| a `createAction`                | `createAction(callback, { meta: { verb: "POST" } })`                                                                    |
| a gesture's answer              | `interactions={{ reorder: { answer: saveOrder, verb: "PUT" } }}` ([interactions.md](./interactions.md#the-four-values)) |

`meta.verb` on a `createAction` holds the controls bound to it and the reruns of
a completed `"GET"`; its callback is still called when something runs it, since
only a `resource()` answers from the store.

A held form holds its fields and whatever sends or updates it. What asks nothing
of the write stays pressable: a travel between slides, a `Link`, a "Cancel", a
way out (`--navi-close`).

## Holding writes while reads go out

```js
setNetworkPolicy(viewAsReasonSignal, {
  reads: "network",
  readOnlyMessage: () => "We are only looking.",
});
```

An admin views the site as another account: every read must go out, and every
write must be held. What this buys over a guard in the app's request layer is
**when** the refusal happens. A guard sees a request already built: the sheet was
opened, the form submitted, and only then does it fail. navi knows which controls
hold a write before any of that.

## Two reasons at once

There is one policy. An app with two reasons at the same time composes them, and
the order of the `??` is its decision:

```js
const networkPolicyReasonSignal = computed(
  () => offlineReasonSignal.value ?? (viewAsSignal.value ? "view-as" : null),
);
setNetworkPolicy(networkPolicyReasonSignal, {
  // Offline is the stricter of the two: nothing leaves, so the reads are
  // answered from the store even in a tab that is viewing as someone.
  reads: (reason) => (reason === "view-as" ? "network" : "store"),
  readOnlyMessage: (reason) =>
    reason === "view-as" ? "We are only looking." : offlineMessage(reason),
});
```

## What stays the app's

- **A button that only leads to a write**, one opening a dialog whose form will
  send, is bound to no write, so navi cannot know. Mark it:

  ```jsx
  const reason = useNetworkPolicyReason();
  <Button
    command="--navi-open"
    readOnly={reason !== null}
    readOnlyMessage="…"
  />;
  ```

  A read-only `<Picker>` still opens, so that what it holds can be read. When its
  popup is only a form to fill, add `openWhileReadOnly={false}`.

- **What a screen says on a `NetworkPolicyError`**, from `error.reason`.
- **What is worth keeping across a reload** (`persist`, `keepPageOnScreen`).
- **A queue of writes to replay** once the network is back: what a replayed write
  means (a score entered twice? a seat taken since?) is the app's business.

## See also

- [resource.md](./resource.md) — the store, the callbacks and their contracts
- [actions.md](./actions.md) — `run` vs `rerun`, what a failing action does
- [error_handling.md](./error_handling.md) — where an error appears depending
  on where it came from
