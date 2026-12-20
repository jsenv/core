/*
 * The `optimistic` of a write named in `writes`: what it says the callback will
 * answer is on the items held from the call on, and the answer or the refusal
 * settles it. The writes here are answered by hand (see createServer), so a test
 * decides which one answers first and reads the store in between.
 */

import { snapshotTests } from "@jsenv/snapshot";
import { setNetworkPolicy } from "../../../action/network_policy.js";
import { resource } from "../resource_graph.js";

const waitForRerun = () => new Promise((resolve) => setTimeout(resolve));

// `receive` is the callback of the writes: each call stays out, in `requests`,
// until the test answers or refuses it.
const createServer = () => {
  const requests = [];
  const server = {
    requests,
    rows: [
      { id: "a", name: "before", starred: false, position: 0 },
      { id: "b", name: "other", starred: false, position: 1 },
      { id: "c", name: "last", starred: false, position: 2 },
    ],
    receive: (params) => {
      return new Promise((resolve, reject) => {
        requests.push({ params, resolve, reject });
      });
    },
    answer: (index, value) => {
      requests[index].resolve(value);
    },
    // What was asked, as it was asked.
    answerAsShown: (index) => {
      const { params, resolve } = requests[index];
      resolve(
        params.ids ? [params.id, params.ids.map((id) => ({ id }))] : params,
      );
    },
    refuse: (index, message) => {
      requests[index].reject(new Error(message));
    },
  };
  return server;
};

const createSearchResource = (server) => {
  return resource("search", {
    GET_MANY: async () => server.rows,
    writes: {
      star: {
        verb: "PATCH",
        callback: server.receive,
        optimistic: ({ id, starred }) => ({ id, starred }),
      },
      rename: {
        verb: "PATCH",
        callback: server.receive,
        optimistic: ({ id, name }) =>
          name === undefined ? undefined : { id, name },
      },
      order: {
        verb: "PUT_MANY",
        callback: server.receive,
        optimistic: ({ ids }) => ids.map((id, position) => ({ id, position })),
      },
    },
  });
};

const createPlaceResources = (server) => {
  const PLACE = resource("place", {
    GET: async ({ id }) => ({
      id,
      photos: ["1", "2", "3"].map((photoId) => ({ id: photoId, legend: "" })),
    }),
  });
  const PLACE_PHOTOS = PLACE.scopedMany("photos", {
    DELETE: async ({ id, photoId }) => [id, photoId],
    writes: {
      order: {
        verb: "PUT_MANY",
        callback: server.receive,
        optimistic: ({ id, ids }) => [id, ids],
      },
      describe: {
        verb: "PATCH",
        callback: server.receive,
        optimistic: ({ id, photoId, legend }) => [id, { id: photoId, legend }],
      },
    },
  });
  return { PLACE, PLACE_PHOTOS };
};

const readPhotoIds = (PLACE) => {
  return PLACE.store
    .select("pool")
    .photos.map(({ id }) => id)
    .join(" ");
};

// The write as an application calls it, its refusal read instead of thrown.
const callWrite = async (write, params) => {
  try {
    await write(params);
    return { outcome: "answered" };
  } catch (e) {
    return { outcome: `failed: ${e.message}` };
  }
};

await snapshotTests(import.meta.url, ({ test }) => {
  test("shown at once, then confirmed by the answer", async () => {
    const server = createServer();
    const SEARCH = createSearchResource(server);
    await SEARCH.GET_MANY.run();

    const readA = () => ({ ...SEARCH.store.select("a") });
    const before = readA();
    const star = callWrite(SEARCH.star, { id: "a", starred: true });
    const atOnce = readA();
    server.answer(0, { id: "a", starred: true, starredAt: "10:00" });
    const { outcome } = await star;
    const afterAnswer = readA();

    return { before, atOnce, outcome, afterAnswer };
  });

  test("given back when the write is refused", async () => {
    const server = createServer();
    const SEARCH = createSearchResource(server);
    await SEARCH.GET_MANY.run();

    const readOrder = () =>
      SEARCH.store.arraySignal.value
        .map(({ id, position }) => `${id}:${position}`)
        .join(" ");
    const before = readOrder();
    const order = callWrite(SEARCH.order, { ids: ["c", "a", "b"] });
    const atOnce = readOrder();
    server.refuse(0, "order refused");
    const { outcome } = await order;
    const afterRefusal = readOrder();

    return { before, atOnce, outcome, afterRefusal };
  });

  test("an answer saying something else is believed", async () => {
    const server = createServer();
    const SEARCH = createSearchResource(server);
    await SEARCH.GET_MANY.run();

    const readA = () => SEARCH.store.select("a").name;
    const rename = callWrite(SEARCH.rename, { id: "a", name: "  Paris " });
    const atOnce = readA();
    server.answer(0, { id: "a", name: "Paris" });
    await rename;

    return { atOnce, afterAnswer: readA() };
  });

  test("two writes out on one field, settled in every order", async () => {
    const settleInEveryOrder = async (read, setup) => {
      const report = {};
      for (const firstToSettle of [0, 1]) {
        for (const firstOutcome of ["answer", "refuse"]) {
          for (const secondOutcome of ["answer", "refuse"]) {
            const { server, resourceTested, writeFirst, writeSecond } =
              await setup();
            const writes = [writeFirst(), writeSecond()];
            const outcomes = [firstOutcome, secondOutcome];
            const steps = [`both out: ${read(resourceTested)}`];
            for (const index of [firstToSettle, 1 - firstToSettle]) {
              const label = index === 0 ? "first" : "second";
              if (outcomes[index] === "answer") {
                server.answerAsShown(index);
                steps.push(`${label} answered`);
              } else {
                server.refuse(index, `${label} refused`);
                steps.push(`${label} refused`);
              }
              await writes[index];
              steps[steps.length - 1] += `: ${read(resourceTested)}`;
            }
            const key = `${firstToSettle === 0 ? "first" : "second"} settles first, ${firstOutcome} + ${secondOutcome}`;
            report[key] = steps;
          }
        }
      }
      return report;
    };

    return {
      field_of_an_item: await settleInEveryOrder(
        (SEARCH) => SEARCH.store.select("a").name,
        async () => {
          const server = createServer();
          const SEARCH = createSearchResource(server);
          await SEARCH.GET_MANY.run();
          return {
            server,
            resourceTested: SEARCH,
            writeFirst: () =>
              callWrite(SEARCH.rename, { id: "a", name: "first" }),
            writeSecond: () =>
              callWrite(SEARCH.rename, { id: "a", name: "second" }),
          };
        },
      ),
      scoped_collection: await settleInEveryOrder(
        (PLACE) => readPhotoIds(PLACE),
        async () => {
          const server = createServer();
          const { PLACE, PLACE_PHOTOS } = createPlaceResources(server);
          await PLACE.GET({ id: "pool" });
          return {
            server,
            resourceTested: PLACE,
            writeFirst: () =>
              callWrite(PLACE_PHOTOS.order, {
                id: "pool",
                ids: ["2", "1", "3"],
              }),
            writeSecond: () =>
              callWrite(PLACE_PHOTOS.order, {
                id: "pool",
                ids: ["2", "3", "1"],
              }),
          };
        },
      ),
    };
  });

  test("an answer carrying the whole item says nothing of another field's write", async () => {
    const server = createServer();
    const SEARCH = createSearchResource(server);
    await SEARCH.GET_MANY.run();

    const readA = () => {
      const { name, starred } = SEARCH.store.select("a");
      return { name, starred };
    };
    const star = callWrite(SEARCH.star, { id: "a", starred: true });
    const rename = callWrite(SEARCH.rename, { id: "a", name: "Paris" });
    const bothOut = readA();
    // Read in the database before the star was written there.
    server.answer(1, { id: "a", name: "Paris", starred: false, position: 0 });
    await rename;
    const afterRenameAnswer = readA();
    server.answer(0, { id: "a", starred: true });
    await star;
    const afterStarAnswer = readA();

    return { bothOut, afterRenameAnswer, afterStarAnswer };
  });

  test("a read answering meanwhile is what a refusal gives back", async () => {
    const readWhileOut = async (settle) => {
      const server = createServer();
      const SEARCH = createSearchResource(server);
      await SEARCH.GET_MANY.run();
      const rename = callWrite(SEARCH.rename, { id: "a", name: "mine" });
      server.rows = server.rows.map((row) =>
        row.id === "a" ? { ...row, name: "theirs", starred: true } : row,
      );
      await SEARCH.GET_MANY.rerun();
      const { name, starred } = SEARCH.store.select("a");
      settle(server);
      await rename;
      return {
        afterRead: { name, starred },
        settled: SEARCH.store.select("a").name,
      };
    };

    return {
      answered: await readWhileOut((server) =>
        server.answer(0, { id: "a", name: "mine" }),
      ),
      refused: await readWhileOut((server) => server.refuse(0, "refused")),
    };
  });

  test("the app writing the field meanwhile is shown over it", async () => {
    const server = createServer();
    const SEARCH = createSearchResource(server);
    await SEARCH.GET_MANY.run();

    const readA = () => SEARCH.store.select("a").name;
    const rename = callWrite(SEARCH.rename, { id: "a", name: "mine" });
    SEARCH.store.upsert({ id: "a", name: "typed since" });
    const afterAppWrite = readA();
    server.refuse(0, "refused");
    await rename;

    return { afterAppWrite, afterRefusal: readA() };
  });

  test("a run called off gives back what it showed", async () => {
    const server = createServer();
    const SEARCH = createSearchResource(server);
    await SEARCH.GET_MANY.run();

    const readA = () => SEARCH.store.select("a").name;
    const before = readA();
    callWrite(SEARCH.rename, { id: "a", name: "mine" });
    const atOnce = readA();
    SEARCH.rename.bindParams({ id: "a", name: "mine" }).reset();
    await waitForRerun();

    return { before, atOnce, afterReset: readA() };
  });

  test("held by a network policy, the write shows nothing", async () => {
    const server = createServer();
    const SEARCH = createSearchResource(server);
    await SEARCH.GET_MANY.run();

    const readA = () => SEARCH.store.select("a").name;
    const before = readA();
    setNetworkPolicy("offline");
    try {
      const { outcome } = await callWrite(SEARCH.rename, {
        id: "a",
        name: "mine",
      });
      return {
        before,
        outcome,
        afterCall: readA(),
        requestCount: server.requests.length,
      };
    } finally {
      setNetworkPolicy(null);
    }
  });

  test("nothing to show: nothing returned, or an item not held", async () => {
    const server = createServer();
    const SEARCH = createSearchResource(server);
    await SEARCH.GET_MANY.run();
    const readNames = () =>
      SEARCH.store.arraySignal.value.map(({ name }) => name);

    const before = readNames();
    const nothingReturned = callWrite(SEARCH.rename, { id: "a" });
    const notHeld = callWrite(SEARCH.rename, { id: "z", name: "unknown" });
    const bothOut = readNames();
    server.answer(0, { id: "a", name: "from the server" });
    server.answer(1, { id: "z", name: "unknown" });
    await Promise.all([nothingReturned, notHeld]);

    return { before, bothOut, afterAnswers: readNames() };
  });

  test("the child of a scopedOne", async () => {
    const readBio = (USER) => USER.store.select(1).profile.bio;
    const writeBio = async (settle) => {
      const server = createServer();
      const USER = resource("user", {
        GET: async ({ id }) => ({
          id,
          profile: { bio: "before", city: "Nice" },
        }),
      });
      const USER_PROFILE = USER.scopedOne("profile", {
        writes: {
          bio: {
            verb: "PATCH",
            callback: server.receive,
            optimistic: ({ id, bio }) => [id, { bio }],
          },
        },
      });
      await USER.GET({ id: 1 });
      const write = callWrite(USER_PROFILE.bio, { id: 1, bio: "after" });
      const atOnce = readBio(USER);
      settle(server);
      await write;
      return { atOnce, settled: { ...USER.store.select(1).profile } };
    };

    return {
      answered: await writeBio((server) =>
        server.answer(0, [1, { bio: "after" }]),
      ),
      refused: await writeBio((server) => server.refuse(0, "refused")),
    };
  });

  test("an item of a scopedMany, and a photo deleted while the order is out", async () => {
    const server = createServer();
    const { PLACE, PLACE_PHOTOS } = createPlaceResources(server);
    await PLACE.GET({ id: "pool" });
    const readPhotos = () =>
      PLACE.store
        .select("pool")
        .photos.map(({ id, legend }) => `${id} "${legend}"`)
        .join(" ");

    const describe = callWrite(PLACE_PHOTOS.describe, {
      id: "pool",
      photoId: "2",
      legend: "the slide",
    });
    const order = callWrite(PLACE_PHOTOS.order, {
      id: "pool",
      ids: ["3", "2", "1"],
    });
    const bothOut = readPhotos();
    await PLACE_PHOTOS.DELETE({ id: "pool", photoId: "1" });
    const afterDelete = readPhotos();
    server.refuse(0, "legend refused");
    await describe;
    const afterLegendRefused = readPhotos();
    server.refuse(1, "order refused");
    await order;
    const afterOrderRefused = readPhotos();

    return { bothOut, afterDelete, afterLegendRefused, afterOrderRefused };
  });

  test("a relation waits for the answer", async () => {
    const server = createServer();
    const TEAM = resource("team");
    const PLAYER = resource("player", {
      GET: async ({ id }) => ({
        id,
        name: "Ana",
        team: { id: "red", label: "Red" },
      }),
      writes: {
        transfer: {
          verb: "PATCH",
          callback: server.receive,
          optimistic: ({ id, name, team }) => ({ id, name, team }),
        },
      },
    });
    PLAYER.one("team", TEAM);
    await PLAYER.GET({ id: 1 });
    const readPlayer = () => {
      const { name, team } = PLAYER.store.select(1);
      return { name, team: team.label };
    };

    const params = { id: 1, name: "Anna", team: { id: "blue", label: "Blue" } };
    const transfer = callWrite(PLAYER.transfer, params);
    const atOnce = readPlayer();
    const teamsHeld = TEAM.store.arraySignal.value.map(({ id }) => id);
    server.answer(0, params);
    await transfer;

    return { atOnce, teamsHeld, afterAnswer: readPlayer() };
  });

  test("an optimistic returning the wrong shape fails before the request leaves", async () => {
    const server = createServer();
    const createWith = (verb, optimistic) =>
      resource("search", {
        GET_MANY: async () => server.rows,
        writes: { change: { verb, callback: server.receive, optimistic } },
      });
    const callWith = async (verb, optimistic) => {
      const SEARCH = createWith(verb, optimistic);
      await SEARCH.GET_MANY.run();
      const { outcome } = await callWrite(SEARCH.change, { id: "a" });
      return outcome;
    };

    return {
      patch_given_an_array: await callWith("PATCH", ({ id }) => [{ id }]),
      patch_many_given_an_object: await callWith("PATCH_MANY", ({ id }) => ({
        id,
      })),
      requestCount: server.requests.length,
    };
  });

  test("declared on a verb that changes no item held, or not as a function", () => {
    const declare = (write) => {
      try {
        resource("search", { writes: { change: write } });
        return "accepted";
      } catch (e) {
        return e.message;
      }
    };
    const callback = async () => {};
    const optimistic = () => {};

    return {
      POST: declare({ verb: "POST", callback, optimistic }),
      DELETE_MANY: declare({ verb: "DELETE_MANY", callback, optimistic }),
      PATCH: declare({ verb: "PATCH", callback, optimistic }),
      not_a_function: declare({ verb: "PATCH", callback, optimistic: true }),
    };
  });
});
