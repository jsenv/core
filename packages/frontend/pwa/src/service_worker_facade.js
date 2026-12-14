/*
 * https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerRegistration
 *
 * Two workers matter to a page: the one it runs on (registration.active, or
 * the first worker being installed) and the update, a worker installing or
 * waiting next to it. A deploy made while an update waits gives one of each:
 * the installing one is the newest, so it is the update, until it fails to
 * install and the waiting one is the update again.
 *
 * The update is tracked by identity: the browser's "updatefound", a
 * registration found with a pending worker and checkForUpdates() finding
 * registration.waiting can all report the same worker, and it must be watched
 * once. Everything that happens to the update (state, claim or hot
 * replacement) is owned by that tracking; activateUpdate() only asks the
 * worker to skip waiting and awaits the tracked outcome.
 *
 * Nothing here reloads a page on its own. An update that activates takes
 * control, and the app says when the restart happens by calling
 * reloadClients(); state.update.reloadRequired tells whether one is still
 * owed. That moment is the only one where an app restarts under someone's
 * fingers, and the document that would acknowledge it is the one being thrown
 * away — so the choice belongs to the app, which is the only side knowing
 * what is on screen.
 *
 * state.meta and state.update.meta describe these two WORKERS; neither
 * describes the document currently executing, which may have been fetched
 * outside any worker's cache. An installed update therefore means "different
 * script bytes", not "different payload" — see docs/usage.md.
 */

import { signal } from "@preact/signals";

import {
  canUseServiceWorkers,
  serviceWorkerAPI,
} from "./internal/service_worker_api.js";
import {
  inspectServiceWorker,
  postMessageToServiceWorker,
  requestClaimOnServiceWorker,
  requestSkipWaitingOnServiceWorker,
} from "./internal/service_worker_communication.js";
import { createServiceWorkerHotReplacer } from "./internal/service_worker_hot_replacement.js";
import { pwaLogger } from "./pwa_logger.js";

/**
 * Creates an object simplifying service worker registration, update detection,
 * update activation and communication with the service worker script.
 *
 * The service worker script is expected to answer `{ action }` messages sent
 * with a MessageChannel port ("inspect", "skipWaiting", "claim",
 * "postReloadAfterUpdateToClients") — `@jsenv/service-worker` implements this
 * protocol. With a plain service worker script everything still works but
 * degrades: "inspect" times out after 1s so `state.meta` stays empty, no
 * resource can be hot-replaced and nobody relays `reloadClients()` to the
 * other tabs — such an app reloads itself with `window.location.reload()`.
 *
 * @param {Object} [options]
 * @param {string} [options.scope] Registration scope used to find the service
 *   worker registration; defaults to the whole origin.
 * @param {boolean} [options.autoclaimOnFirstActivation=false] When the very
 *   first service worker activates, ask it to claim the page immediately
 *   instead of waiting for the next navigation. Updates are only ever
 *   announced on a controlled page: a worker arriving on a registration
 *   controlling no client activates straight away, skipping "waiting".
 * @returns {Object} facade with:
 *   - `stateSignal`: signal holding the state object, see its shape below
 *   - `state`: the state object itself (`stateSignal.value`)
 *   - `subscribe(callback)`: called immediately then on every state change;
 *     returns an unsubscribe function
 *   - `setRegistrationPromise(promise)`: give it the return value of
 *     `navigator.serviceWorker.register(url)`. Async, resolves once the
 *     registration is watched (after "inspect", so up to 1s on a plain
 *     service worker script); a failure is written to `state.error`.
 *   - `checkForUpdates()`: async, resolves to true if an update was found. A
 *     failed check resolves to false, writes the browser's error to
 *     `state.update.error` and what failed to `state.update.errorKind`:
 *     "network" (no answer: offline, server unreachable or failing with a
 *     5xx; a later check may succeed), "http" (the server refuses the script
 *     with a 4xx) or "script" (the browser refused the script it received: it
 *     throws, has a wrong MIME type, redirects). A refusal while the server
 *     answers is made again once before it counts: the browser may never have
 *     received the script (a connection waking up), and a retry that succeeds
 *     leaves no error. "script" therefore means refused twice, the server
 *     answering before and after. A call made while a check runs joins it and
 *     resolves the same way.
 *   - `activateUpdate()`: async, asks the installed update to skip waiting and
 *     resolves once it controls the page. A newer update found meanwhile
 *     replaces it, and the promise goes on with that one. An update that
 *     fails to install while an older one still waits gives way to it, and
 *     the promise goes on with the older one. Rejects when the update refuses
 *     skipWaiting/claim or is discarded otherwise; the error carries the
 *     `meta` of the update it was activating (`error.meta`) and is also
 *     written to `state.update.error`, `state.update.errorKind` being
 *     "activation". The browser activates the update only once the current
 *     worker has finished its in-flight events (a fetch it is still
 *     answering, for instance): the promise can stay pending for as long as
 *     that takes (Chromium gives up waiting after 5 minutes),
 *     `state.update.readyState` reports where it stands ("activation_pending"
 *     while the current worker holds the switch). Calling it again meanwhile
 *     asks the browser nothing new. It stops there: the page keeps running,
 *     reloading is `reloadClients()`.
 *   - `reloadClients()`: async, asks the service worker to tell every client
 *     tab — this page included — to reload. Call it once `activateUpdate()`
 *     resolved and `state.update.reloadRequired` says the update needs a
 *     restart, at the moment that suits the app: called while the update
 *     still waits, every tab reloads on the current worker and finds the
 *     update waiting again. After activation the page runs on the new worker
 *     while the cache it was served from is gone, so anything fetched lazily
 *     comes from the new build or the network.
 *   - `unregister()`: async, unregisters the service worker
 *   - `sendMessage(message)`: async, posts a message to the service worker and
 *     resolves with its response
 *   - `defineResourceUpdateHandler(url, handler)`: register how to hot-replace
 *     a resource during an update instead of reloading the page
 */
export const createServiceWorkerFacade = ({
  scope,
  autoclaimOnFirstActivation = false,
} = {}) => {
  const stateSignal = signal({
    error: null,
    readyState: "", // registering, installing, installed, activating, activated, redundant
    meta: {},
    update: {
      error: null,
      errorKind: null, // network, http, script (a failed check), activation
      readyState: "", // installing, installed, activation_pending, activating, activated, redundant
      meta: {},
      reloadRequired: true,
    },
  });
  // The state object is replaced, never mutated: subscribers are notified by
  // the signal write. "update" is the one branch merged rather than replaced,
  // so a caller can touch one of its properties in a single write.
  const mutate = (partial) => {
    const state = stateSignal.peek();
    const stateWithPartial = { ...state, ...partial };
    if (partial.update) {
      stateWithPartial.update = { ...state.update, ...partial.update };
    }
    stateSignal.value = stateWithPartial;
  };

  const resourceUpdateHandlers = {};

  // the worker the page runs on, and the promise of its "inspect" meta
  let currentServiceWorker = null;
  let currentInspectPromise = null;

  // A worker keeps its tracking for life: it can be the update again after a
  // newer one took its place and failed to install.
  const updateByServiceWorker = new WeakMap();
  let updateTracked = null;
  const trackUpdate = (toServiceWorker, registration) => {
    if (updateTracked && updateTracked.serviceWorker === toServiceWorker) {
      return updateTracked;
    }
    const knownUpdate = updateByServiceWorker.get(toServiceWorker);
    if (knownUpdate) {
      updateTracked = knownUpdate;
      knownUpdate.restoreState();
      return knownUpdate;
    }

    // state.update describes the tracked worker: while a newer one is tracked,
    // this one's events and failures stay out of it. Its listeners remain, the
    // page may still end up running on this worker.
    const mutateWhileTracked = (partial) => {
      if (updateTracked.serviceWorker === toServiceWorker) {
        mutate(partial);
      }
    };

    let controllingPromise = null;
    const ensureControlling = () => {
      if (!controllingPromise) {
        controllingPromise = ensureIsControllingNavigator(toServiceWorker);
      }
      return controllingPromise;
    };

    // Discarded while an older update still waits: that one is what can be
    // activated, so it is the update again.
    const giveWayToWaitingUpdate = () => {
      if (updateTracked.serviceWorker !== toServiceWorker) {
        return false;
      }
      const { waiting } = registration;
      if (
        !waiting ||
        waiting === toServiceWorker ||
        waiting === currentServiceWorker
      ) {
        return false;
      }
      pwaLogger.info("update discarded, back to the one still waiting");
      trackUpdate(waiting, registration);
      return true;
    };

    let fromScriptMeta = {};
    let toScriptMeta = {};
    let serviceWorkerHotReplacer = null;
    let inspected = false;
    let activationPending = false;
    // readyState is written with the meta: what another update left in the
    // state must not be read next to this one's meta
    const writeState = () => {
      const { state } = toServiceWorker;
      mutateWhileTracked({
        meta: fromScriptMeta,
        update: {
          error: null,
          errorKind: null,
          readyState:
            activationPending && state === "installed"
              ? "activation_pending"
              : state,
          meta: toScriptMeta,
          reloadRequired: !serviceWorkerHotReplacer,
        },
      });
    };
    const trackingPromise = (async () => {
      [fromScriptMeta, toScriptMeta] = await Promise.all([
        currentInspectPromise || {},
        inspectServiceWorker(toServiceWorker),
      ]);
      inspected = true;
      pwaLogger.info(`update from`, fromScriptMeta, `to`, toScriptMeta);

      if (toServiceWorker.state === "redundant" && giveWayToWaitingUpdate()) {
        return;
      }
      serviceWorkerHotReplacer = createServiceWorkerHotReplacer({
        resourceUpdateHandlers,
        fromScriptMeta,
        toScriptMeta,
      });
      writeState();

      const onUpdateError = (errorEvent) => {
        mutate({ error: errorEvent });
      };
      toServiceWorker.addEventListener("error", onUpdateError);
      const applyUpdateStateEffects = async () => {
        const effects = {
          installing: () => {
            mutateWhileTracked({
              update: { readyState: "installing" },
            });
          },
          installed: () => {
            mutateWhileTracked({
              update: { readyState: "installed" },
            });
          },
          activating: () => {
            mutateWhileTracked({
              update: { readyState: "activating" },
            });
          },
          activated: async () => {
            mutateWhileTracked({
              update: { readyState: "activated" },
            });
            try {
              await ensureControlling();
            } catch (e) {
              mutateWhileTracked({
                update: { error: e, errorKind: "activation" },
              });
              return;
            }
            pwaLogger.info("update is controlling navigator");
            // the page runs on the update from here: a next update is diffed
            // against it
            currentServiceWorker = toServiceWorker;
            currentInspectPromise = Promise.resolve(toScriptMeta);
            if (serviceWorkerHotReplacer) {
              pwaLogger.info("hot replace service worker");
              serviceWorkerHotReplacer();
            }
          },
          redundant: () => {
            toServiceWorker.removeEventListener("error", onUpdateError);
            toServiceWorker.removeEventListener(
              "statechange",
              applyUpdateStateEffects,
            );
            if (giveWayToWaitingUpdate()) {
              return;
            }
            mutateWhileTracked({
              update: { readyState: "redundant" },
            });
          },
        };
        await effects[toServiceWorker.state]();
      };
      applyUpdateStateEffects();
      toServiceWorker.addEventListener("statechange", applyUpdateStateEffects);
    })();

    const activate = async () => {
      try {
        await trackingPromise;
        await whenServiceWorkerReaches(toServiceWorker, "installed");
        if (toServiceWorker.state === "installed") {
          activationPending = true;
          mutateWhileTracked({
            update: {
              error: null,
              errorKind: null,
              readyState: "activation_pending",
            },
          });
        }
        // Chromium asks the outgoing worker to stop as soon as idle only if it
        // is running when skipWaiting is processed; one still starting (any
        // fetch of the page wakes it) is kept up to 5 minutes. A round-trip
        // makes it run, and waiting costs nothing: activation waits for that
        // start anyway. The bound covers a start that fails and drops it.
        const outgoingServiceWorker = registration.active;
        if (
          outgoingServiceWorker &&
          outgoingServiceWorker !== toServiceWorker
        ) {
          await inspectServiceWorker(outgoingServiceWorker, {
            timeout: 10_000,
          });
        }
        pwaLogger.info("request skipWaiting");
        await requestSkipWaitingOnServiceWorker(toServiceWorker);
        pwaLogger.info("skipWaiting done, wait for update to be activated");
        await whenServiceWorkerReaches(toServiceWorker, "activated");
        pwaLogger.info("update is activated");
        await ensureControlling();
      } catch (e) {
        activationPending = false;
        if (updateTracked.serviceWorker !== toServiceWorker) {
          // a newer update made this one redundant while it activated, or this
          // one failed to install and an older one still waits: the tracked
          // update is the one the person asked for
          pwaLogger.info("another update took its place, activate it instead");
          await updateTracked.activate();
          return;
        }
        e.meta = toScriptMeta;
        mutate({ update: { error: e, errorKind: "activation" } });
        throw e;
      }
    };

    updateTracked = {
      serviceWorker: toServiceWorker,
      activate,
      restoreState: () => {
        // before "inspect" answers there is nothing to write: the tracking
        // does it then
        if (inspected) {
          writeState();
        }
      },
    };
    updateByServiceWorker.set(toServiceWorker, updateTracked);
    return updateTracked;
  };

  // Two callers can legitimately reach the same registration: init() finds it
  // via getRegistration() while setRegistrationPromise() receives it from
  // navigator.serviceWorker.register(). Watching twice would duplicate every
  // listener and state mutation, so the registration is watched only once.
  let watchedRegistration = null;
  const watchRegistration = async (registration) => {
    if (watchedRegistration === registration) {
      return;
    }
    const { installing, waiting, active } = registration;
    // The page runs on the active worker; without one, the registration is
    // installing its first worker. A worker installing or waiting next to the
    // active one is an update the browser found before the facade looked
    // (typically during page load): its "updatefound" is gone.
    currentServiceWorker = active || waiting || installing;
    watchedRegistration = registration;
    registration.addEventListener("updatefound", () => {
      // https://github.com/w3c/ServiceWorker/issues/515
      // and listening onupdatefound after a setTimeout is not enough
      // as firefox will trigger "updatefound" when the worker is activating as well
      const { installing } = registration;
      if (!installing || installing === currentServiceWorker) {
        return;
      }
      trackUpdate(installing, registration);
    });
    serviceWorkerAPI.startMessages(); // is it useful?
    currentInspectPromise = inspectServiceWorker(currentServiceWorker);
    if (active && (installing || waiting)) {
      trackUpdate(installing || waiting, registration);
    }
    const fromServiceWorker = currentServiceWorker;
    const fromScriptMeta = await currentInspectPromise;

    const onError = (errorEvent) => {
      mutate({ error: errorEvent });
    };
    fromServiceWorker.addEventListener("error", onError);
    const applyStateChangeEffect = () => {
      const effects = {
        installing: () => {
          mutate({ readyState: "installing", meta: fromScriptMeta });
        },
        installed: () => {
          mutate({ readyState: "installed", meta: fromScriptMeta });
        },
        activating: () => {
          mutate({ readyState: "activating", meta: fromScriptMeta });
        },
        activated: () => {
          mutate({ readyState: "activated", meta: fromScriptMeta });
          if (autoclaimOnFirstActivation && !serviceWorkerAPI.controller) {
            requestClaimOnServiceWorker(fromServiceWorker);
          }
        },
        redundant: () => {
          fromServiceWorker.removeEventListener(
            "statechange",
            applyStateChangeEffect,
          );
          fromServiceWorker.removeEventListener("error", onError);
          mutate({ readyState: "redundant", meta: fromScriptMeta });
        },
      };
      effects[fromServiceWorker.state]();
    };
    applyStateChangeEffect();
    fromServiceWorker.addEventListener("statechange", applyStateChangeEffect);
  };

  // One check at a time, as the browser joins equivalent update() jobs: two
  // checks side by side would clear and write state.update.error over each
  // other, and a caller would read the outcome of the other one.
  let checkPromise = null;
  const runUpdateCheck = async () => {
    if (!canUseServiceWorkers) {
      pwaLogger.debug("service worker API not available");
      return false;
    }
    const registration = await serviceWorkerAPI.getRegistration(scope);
    if (!registration) {
      pwaLogger.info("nothing to update");
      return false;
    }
    // update.readyState belongs to the tracked update worker and survives a
    // check; only the error of a previous check is cleared here
    mutate({
      update: {
        error: null,
        errorKind: null,
      },
    });
    try {
      // registration.update() resolves with undefined per spec (browsers
      // happen to resolve with the registration itself); the workers are
      // read off the registration already in scope
      await registration.update();
    } catch (e) {
      const checkFailure = await getCheckFailure(registration, e);
      if (checkFailure) {
        mutate({ update: checkFailure });
        return false;
      }
    }
    // Found by this check (update() resolves as soon as the new script starts
    // installing) or by an earlier one. "updatefound" does the tracking. An
    // older update may wait next to it: tracking that one would hide this one.
    if (registration.installing) {
      pwaLogger.info(
        "registration.update() -> found on registration.installing",
      );
      return true;
    }
    // found by an earlier check, installed and still waiting to activate
    if (registration.waiting) {
      pwaLogger.info("registration.update() -> found on registration.waiting");
      trackUpdate(registration.waiting, registration);
      return true;
    }
    pwaLogger.info("registration.update() -> no update found");
    return false;
  };

  const init = async () => {
    serviceWorkerAPI.addEventListener("controllerchange", async () => {
      const controller = serviceWorkerAPI.controller;
      // happens when an other tab register the service worker and
      // make it control the navigator (when autoclaimOnFirstActivation is true)
      if (controller && stateSignal.peek().readyState === "") {
        const registration = await serviceWorkerAPI.getRegistration();
        if (registration) {
          watchRegistration(registration);
        }
      }
    });

    const registration = await serviceWorkerAPI.getRegistration(scope);
    if (registration) {
      watchRegistration(registration);
    }
  };
  if (canUseServiceWorkers) {
    init();
  }

  return {
    stateSignal,
    get state() {
      return stateSignal.value;
    },
    subscribe: (callback) => stateSignal.subscribe(callback),
    setRegistrationPromise: async (registrationPromise) => {
      try {
        // "registering" is written only while no registration is watched: on
        // a returning visit init() may already watch the one register()
        // resolves to, and readyState then describes its worker.
        if (watchedRegistration) {
          mutate({ error: null });
        } else {
          mutate({ error: null, readyState: "registering" });
        }
        const registration = await registrationPromise;
        if (!registration) {
          // A browser's register() resolves to a registration or rejects:
          // only an environment stubbing navigator.serviceWorker (crawlers)
          // resolves without one, and there is nothing to watch there.
          mutate({ readyState: "" });
          return;
        }
        await watchRegistration(registration);
      } catch (e) {
        mutate({ error: e });
      }
    },
    unregister: async () => {
      if (!canUseServiceWorkers) {
        pwaLogger.debug("service worker API not available");
        return false;
      }
      const registration = await serviceWorkerAPI.getRegistration(scope);
      if (!registration) {
        pwaLogger.debug("nothing to unregister");
        return false;
      }
      const unregistered = await registration.unregister();
      if (unregistered) {
        pwaLogger.info("registration.unregister() done");
        return true;
      }
      pwaLogger.info("registration.unregister() failed");
      return false;
    },
    checkForUpdates: () => {
      if (!checkPromise) {
        checkPromise = runUpdateCheck().finally(() => {
          checkPromise = null;
        });
      }
      return checkPromise;
    },
    activateUpdate: async () => {
      if (!canUseServiceWorkers) {
        pwaLogger.debug("service worker API not available");
        return;
      }
      const registration = await serviceWorkerAPI.getRegistration(scope);
      if (!registration) {
        pwaLogger.warn("nothing to activate");
        return;
      }
      const serviceWorker = registration.installing || registration.waiting;
      if (!serviceWorker || serviceWorker === currentServiceWorker) {
        pwaLogger.warn("no update to activate");
        return;
      }
      const update = trackUpdate(serviceWorker, registration);
      await update.activate();
    },
    reloadClients: async () => {
      if (!canUseServiceWorkers) {
        pwaLogger.debug("service worker API not available -> reload this page");
        reloadPage();
        return;
      }
      const registration = await serviceWorkerAPI.getRegistration(scope);
      const serviceWorker = registration
        ? registration.active || registration.waiting || registration.installing
        : null;
      if (!serviceWorker) {
        pwaLogger.debug("no service worker to relay -> reload this page");
        reloadPage();
        return;
      }
      pwaLogger.info("post reload after update to clients");
      // this page is one of those clients: it reloads on the broadcast coming
      // back, like the others, so there is a single path to the reload
      await postMessageToServiceWorker(serviceWorker, {
        action: "postReloadAfterUpdateToClients",
      });
    },
    sendMessage: async (message) => {
      if (!canUseServiceWorkers) {
        pwaLogger.debug("service worker API not available");
        return undefined;
      }
      const registration = await serviceWorkerAPI.getRegistration(scope);
      if (!registration) {
        pwaLogger.warn(`no service worker script to communicate with`);
        return undefined;
      }
      const serviceWorker =
        registration.installing || registration.waiting || registration.active;
      // registration.active || registration.waiting || registration.installing
      pwaLogger.info(
        `postMessage(${JSON.stringify(message)}) on ${serviceWorker.scriptURL}`,
      );
      return postMessageToServiceWorker(serviceWorker, message);
    },
    defineResourceUpdateHandler: (url, handler) => {
      if (typeof handler !== "function" && typeof handler !== "object") {
        throw new TypeError(
          `handler must be a function or an object, got ${handler}`,
        );
      }
      const urlResolved = new URL(url, document.location).href;
      resourceUpdateHandlers[urlResolved] = handler;
    },
  };
};

// in the order a worker goes through them; "redundant" is the end of any of them
const SERVICE_WORKER_STATES = [
  "parsed",
  "installing",
  "installed",
  "activating",
  "activated",
];
const whenServiceWorkerReaches = (serviceWorker, targetState) => {
  return new Promise((resolve, reject) => {
    const check = () => {
      const { state } = serviceWorker;
      if (state === "redundant") {
        serviceWorker.removeEventListener("statechange", check);
        reject(
          new Error(
            `service worker is redundant, it will never be "${targetState}"`,
          ),
        );
        return;
      }
      if (
        SERVICE_WORKER_STATES.indexOf(state) >=
        SERVICE_WORKER_STATES.indexOf(targetState)
      ) {
        serviceWorker.removeEventListener("statechange", check);
        resolve();
      }
    };
    serviceWorker.addEventListener("statechange", check);
    check();
  });
};

const ensureIsControllingNavigator = (serviceWorker) => {
  if (serviceWorkerAPI.controller === serviceWorker) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      serviceWorkerAPI.removeEventListener(
        "controllerchange",
        oncontrollerchange,
      );
      serviceWorker.removeEventListener("statechange", onstatechange);
    };
    const oncontrollerchange = () => {
      if (serviceWorkerAPI.controller === serviceWorker) {
        cleanup();
        resolve();
      }
    };
    const onstatechange = () => {
      if (serviceWorker.state === "redundant") {
        cleanup();
        reject(
          new Error(
            `service worker is redundant, it will never control the navigator`,
          ),
        );
      }
    };
    serviceWorkerAPI.addEventListener("controllerchange", oncontrollerchange);
    serviceWorker.addEventListener("statechange", onstatechange);
    pwaLogger.info("request claim");
    requestClaimOnServiceWorker(serviceWorker).catch((e) => {
      cleanup();
      reject(e);
    });
  });
};

// The browser says why an update check failed in its message only, worded by
// each browser: asking the server for the script again tells it the same way
// everywhere. A script served fine may still never have reached the browser
// (a connection waking up as a phone comes back to the foreground), so a
// refusal counts as "script" only when the server answered right before AND
// right after it. The first check has nothing before it: it is made again.
// Resolves to null when that second check succeeds.
const getCheckFailure = async (registration, error) => {
  // registration.update() fetches the script of its newest worker
  const { scriptURL } =
    registration.installing || registration.waiting || registration.active;
  const answerBefore = await askServerForScript(scriptURL);
  if (answerBefore !== "ok") {
    return { error, errorKind: answerBefore };
  }
  let refusal;
  try {
    await registration.update();
    return null;
  } catch (e) {
    refusal = e;
  }
  const answerAfter = await askServerForScript(scriptURL);
  if (answerAfter !== "ok") {
    return { error: refusal, errorKind: answerAfter };
  }
  return { error: refusal, errorKind: "script" };
};

const askServerForScript = async (scriptURL) => {
  let response;
  try {
    response = await fetch(scriptURL, { cache: "no-store" });
  } catch {
    return "network";
  }
  if (response.status >= 500) {
    return "network";
  }
  if (!response.ok) {
    return "http";
  }
  return "ok";
};

// https://github.com/GoogleChrome/workbox/issues/1120
let reloading = false;
const reloadPage = () => {
  if (reloading) {
    return;
  }
  reloading = true;
  window.location.reload();
};

if (canUseServiceWorkers) {
  serviceWorkerAPI.addEventListener("message", (event) => {
    if (event.data === "reload_after_update") {
      pwaLogger.info(
        '"reload_after_update" received from service worker -> reload page',
      );
      reloadPage();
    }
  });
}
