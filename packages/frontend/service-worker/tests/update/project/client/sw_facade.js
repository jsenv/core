import {
  createServiceWorkerFacade,
  navigatorControllerSignal,
  pwaLogger,
} from "@jsenv/pwa";

pwaLogger.setOptions({
  logLevel: "debug",
});

export const swFacade = createServiceWorkerFacade({
  autoclaimOnFirstActivation: true,
});

// A block renders the current state alone. The facade publishes a state once
// the worker answers "inspect", so a short one (an install without
// instrumentation) can go unseen: a block written only while its state lasts
// would keep a trace of the states this page happened to see.
const stateBlock = (selector) => {
  const element = document.querySelector(selector);
  const span = element.querySelector("span");
  const idleText = span.textContent;
  return (text) => {
    element.hidden = text === null;
    span.textContent = text === null ? idleText : text;
  };
};

const controllerSpan = document.querySelector("#controller");
navigatorControllerSignal.subscribe((controller) => {
  if (controller) {
    controllerSpan.innerHTML = `${controller.meta.name}`;
  } else {
    controllerSpan.innerHTML = "no";
  }
});

build: {
  const buildDogButton = document.querySelector("#build_dog");
  buildDogButton.onclick = async () => {
    buildDogButton.disabled = true;
    await fetch("/update_animal_to_dog");
    buildDogButton.disabled = false;
  };
  const buildHorseButton = document.querySelector("#build_horse");
  buildHorseButton.onclick = async () => {
    buildHorseButton.disabled = true;
    await fetch("/update_animal_to_horse");
    buildHorseButton.disabled = false;
  };
  const buildCatButton = document.querySelector("#build_cat");
  buildCatButton.onclick = async () => {
    buildCatButton.disabled = true;
    await fetch("/update_animal_to_cat");
    buildCatButton.disabled = false;
  };
  const buildBearButton = document.querySelector("#build_bear");
  buildBearButton.onclick = async () => {
    buildBearButton.disabled = true;
    await fetch("/update_animal_to_bear");
    buildBearButton.disabled = false;
  };
}

registration: {
  const registerButton = document.querySelector("#register");
  registerButton.disabled = false;
  registerButton.onclick = async () => {
    registerButton.disabled = true;
    try {
      const registrationPromise =
        window.navigator.serviceWorker.register("./sw.js");
      swFacade.setRegistrationPromise(registrationPromise);
      await registrationPromise;
    } finally {
      registerButton.disabled = false;
    }
  };

  // in practice there will be no such UI, it's only for dev 99% of the time
  const unregisterButton = document.querySelector("#unregister");
  unregisterButton.disabled = false;
  unregisterButton.onclick = async () => {
    unregisterButton.disabled = true;
    try {
      await swFacade.unregister();
    } finally {
      unregisterButton.disabled = false;
    }
  };

  // toggle ui based on readyState
  const errorUI = document.querySelector("#error");
  swFacade.subscribe(({ error }) => {
    errorUI.hidden = !error;
    errorUI.innerHTML = error ? error.stack : "";
  });
  const renderInstalling = stateBlock("#installing");
  swFacade.subscribe(({ readyState, meta }) => {
    renderInstalling(
      readyState === "installing" ? `installing ${meta.name}...` : null,
    );
  });
  const renderInstalled = stateBlock("#installed");
  swFacade.subscribe(({ readyState, meta }) => {
    renderInstalled(
      readyState === "installed" ? `${meta.name} installed` : null,
    );
  });
  const renderActivating = stateBlock("#activating");
  swFacade.subscribe(({ readyState, meta }) => {
    renderActivating(
      readyState === "activating" ? `activating ${meta.name}...` : null,
    );
  });
  const renderActivated = stateBlock("#activated");
  swFacade.subscribe(({ readyState, meta }) => {
    renderActivated(
      readyState === "activated" ? `${meta.name} activated` : null,
    );
  });
  const renderRedundant = stateBlock("#redundant");
  swFacade.subscribe(({ readyState, meta }) => {
    renderRedundant(
      readyState === "redundant" ? `${meta.name} redundant` : null,
    );
  });

  // install instrumentation
  const installResolveButton = document.querySelector("#resolve_install");
  installResolveButton.onclick = () => {
    swFacade.sendMessage({ action: "resolve_install" });
  };
  const installRejectButton = document.querySelector("#reject_install");
  installRejectButton.onclick = () => {
    swFacade.sendMessage({ action: "reject_install" });
  };
  swFacade.subscribe(({ meta }) => {
    const { installInstrumentation } = meta;
    installResolveButton.disabled = !installInstrumentation;
    installRejectButton.disabled = !installInstrumentation;
  });

  // activate instrumentation
  const activateResolveButton = document.querySelector("#resolve_activate");
  activateResolveButton.onclick = () => {
    swFacade.sendMessage({ action: "resolve_activate" });
  };
  const activateRejectButton = document.querySelector("#reject_activate");
  activateRejectButton.onclick = () => {
    swFacade.sendMessage({ action: "reject_activate" });
  };
  swFacade.subscribe(({ meta }) => {
    const { activateInstrumentation } = meta;
    activateResolveButton.disabled = !activateInstrumentation;
    activateRejectButton.disabled = !activateInstrumentation;
  });
}

update: {
  const updateCheckButton = document.querySelector("#update_check_button");
  updateCheckButton.disabled = false;
  updateCheckButton.onclick = async () => {
    updateCheckButton.disabled = true;
    try {
      const update = await swFacade.checkForUpdates();
      if (!update) {
        // eslint-disable-next-line no-alert
        window.alert("there is no update available");
      }
    } finally {
      updateCheckButton.disabled = false;
    }
  };

  const renderUpdateInstalling = stateBlock("#update_installing");
  const updateResolveInstallButton = document.querySelector(
    "#update_resolve_install",
  );
  const updateRejectInstallButton = document.querySelector(
    "#update_reject_install",
  );
  updateResolveInstallButton.onclick = () => {
    swFacade.sendMessage({ action: "resolve_install" });
  };
  updateRejectInstallButton.onclick = () => {
    swFacade.sendMessage({ action: "reject_install" });
  };
  swFacade.subscribe(({ update }) => {
    const installing = update.readyState === "installing";
    renderUpdateInstalling(
      installing ? `${update.meta.name} is installing...` : null,
    );
    const canResolveInstall = installing && update.meta.installInstrumentation;
    updateResolveInstallButton.disabled = !canResolveInstall;
    updateRejectInstallButton.disabled = !canResolveInstall;
  });

  const renderUpdateInstalled = stateBlock("#update_installed");
  const updateByRestartButton = document.querySelector(
    "#update_by_restart_button",
  );
  updateByRestartButton.onclick = async () => {
    updateByRestartButton.disabled = true;
    await swFacade.activateUpdate();
    await swFacade.reloadClients();
  };
  const updateNowButton = document.querySelector("#update_now_button");
  updateNowButton.onclick = async () => {
    await swFacade.activateUpdate();
  };
  swFacade.subscribe(({ update }) => {
    const installed = update.readyState === "installed";
    renderUpdateInstalled(installed ? `${update.meta.name} installed` : null);
    updateByRestartButton.disabled = !installed || !update.reloadRequired;
    updateNowButton.disabled = !installed || update.reloadRequired;
  });

  const renderUpdateActivating = stateBlock("#update_activating");
  const updateResolveActivateButton = document.querySelector(
    "#update_resolve_activate",
  );
  const updateRejectActivateButton = document.querySelector(
    "#update_reject_activate",
  );
  updateResolveActivateButton.onclick = () => {
    swFacade.sendMessage({ action: "resolve_activate" });
  };
  updateRejectActivateButton.onclick = () => {
    swFacade.sendMessage({ action: "reject_activate" });
  };
  swFacade.subscribe(({ update }) => {
    const activating = update.readyState === "activating";
    renderUpdateActivating(
      activating ? `activating ${update.meta.name}...` : null,
    );
    const canResolveActivate =
      activating && update.meta.activateInstrumentation;
    updateResolveActivateButton.disabled = !canResolveActivate;
    updateRejectActivateButton.disabled = !canResolveActivate;
  });

  const renderUpdateActivated = stateBlock("#update_activated");
  swFacade.subscribe(({ update }) => {
    renderUpdateActivated(
      update.readyState === "activated"
        ? `${update.meta.name} activated`
        : null,
    );
  });

  const renderUpdateRedundant = stateBlock("#update_redundant");
  swFacade.subscribe(({ update }) => {
    renderUpdateRedundant(
      update.readyState === "redundant"
        ? `${update.meta.name} redundant`
        : null,
    );
  });
}
