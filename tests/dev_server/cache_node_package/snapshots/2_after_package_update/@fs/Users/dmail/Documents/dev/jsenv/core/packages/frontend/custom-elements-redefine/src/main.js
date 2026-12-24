/*
 * https://github.com/lit/lit/issues/1844
 * https://github.com/vegarringdal/custom-elements-hmr-polyfill/tree/master
 */

export const allowCustomElementsRedefine = ({
  updateWholeDOMOnRedefine = false,
} = {}) => {
  const patchedSymbol = Symbol.for("allowCustomElementsRedefine");
  if (customElements.define[patchedSymbol]) {
    customElements.define[patchedSymbol].updateWholeDOMOnRedefine =
      updateWholeDOMOnRedefine;
    return;
  }
  const elementsChanged = [];
  let timeoutId;
  const onCustomElementChange = (
    customElementName,
    // customElementClass,
    // options,
  ) => {
    if (!customElements.define[patchedSymbol].updateWholeDOMOnRedefine) {
      return;
    }
    elementsChanged.push(customElementName);
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      if (document.body) {
        requestAnimationFrame(() => {
          // re-render the whole DOM
          // this will make less calls to connectedCallback/disconnectedCallback on replaced child node when created.
          const oldBodyHtml = document.body.innerHTML;
          document.body.innerHTML = "";
          document.body.innerHTML = oldBodyHtml;
        });
      }
      elementsChanged.length = 0;
    }, 250);
  };

  const customElementClassMap = new Map();
  const facadeMap = new Map();
  const facadeByClassMap = new WeakMap();
  const classWithPatchedParentSet = new WeakSet();
  // The browser constructs only the classes it knows, and it knows the facade:
  // "new MyElement()" would throw "Illegal constructor". The native constructor
  // reached by "super()" is given the facade in place of the class.
  const allowDirectConstruction = (customElementClass, CustomElementFacade) => {
    facadeByClassMap.set(customElementClass, CustomElementFacade);
    let ClassCandidate = customElementClass;
    while (!classWithPatchedParentSet.has(ClassCandidate)) {
      const ParentClass = Object.getPrototypeOf(ClassCandidate);
      if (typeof ParentClass !== "function" || !ParentClass.prototype) {
        return;
      }
      if (window[ParentClass.name] === ParentClass) {
        if (ParentClass.prototype instanceof Element) {
          classWithPatchedParentSet.add(ClassCandidate);
          Object.setPrototypeOf(
            ClassCandidate,
            new Proxy(ParentClass, {
              construct: (target, args, newTarget) => {
                return Reflect.construct(
                  target,
                  args,
                  facadeByClassMap.get(newTarget) || newTarget,
                );
              },
            }),
          );
          return;
        }
      }
      ClassCandidate = ParentClass;
    }
  };
  const defineOriginal = customElements.define;
  const definePatched = (customElementName, customElementClass, options) => {
    const registeredCustomElement = customElements.get(customElementName);
    customElementClassMap.set(customElementName, customElementClass);
    if (registeredCustomElement) {
      const existingFacade = facadeMap.get(customElementName);
      if (existingFacade) {
        allowDirectConstruction(customElementClass, existingFacade);
        updateFacadePrototype(existingFacade, customElementClass);
      }
      onCustomElementChange(customElementName, customElementClass, options);
      return;
    }
    const CustomElementFacade = createCustomElementFacade(
      customElementName,
      customElementClass,
    );
    facadeMap.set(customElementName, CustomElementFacade);
    allowDirectConstruction(customElementClass, CustomElementFacade);
    defineOriginal.call(
      customElements,
      customElementName,
      CustomElementFacade,
      options,
    );
  };
  definePatched[patchedSymbol] = { updateWholeDOMOnRedefine };
  customElements.define = definePatched;

  const observerSymbol = Symbol.for("observedAttributesObserver");
  const createCustomElementFacade = (
    customElementName,
    customElementFirstClass,
  ) => {
    class CustomElementFacade extends customElementFirstClass {
      static get observedAttributes() {
        return [];
      }

      constructor(...args) {
        const CustomElementClass = customElementClassMap.get(customElementName);
        const customElementInstance = Reflect.construct(
          CustomElementClass,
          args,
          CustomElementFacade,
        );
        // eslint-disable-next-line no-constructor-return
        return customElementInstance;
      }

      connectedCallback(...args) {
        const CustomElementClass = customElementClassMap.get(customElementName);
        const CustomElementPrototype = CustomElementClass.prototype;
        const observedAttributes = CustomElementClass.observedAttributes;

        // call initial callback when class is created
        if (observedAttributes) {
          if (Array.isArray(observedAttributes)) {
            observedAttributes.forEach((observedAttributeName) => {
              const haveAtt = this.getAttributeNode(observedAttributeName);
              if (haveAtt) {
                CustomElementPrototype.attributeChangedCallback.call(
                  this,
                  observedAttributeName,
                  null,
                  this.getAttribute(observedAttributeName),
                  null,
                );
              }
            });
          } else {
            console.warn(
              `observedAttributes in ${customElementName} is not array, please fix`,
            );
          }
        }
        const mutationObserver = new MutationObserver((mutationList) => {
          mutationList.forEach((mutation) => {
            if (
              CustomElementPrototype.attributeChangedCallback &&
              observedAttributes &&
              observedAttributes.includes(mutation.attributeName)
            ) {
              CustomElementPrototype.attributeChangedCallback.call(
                this,
                mutation.attributeName,
                mutation.oldValue,
                this.getAttribute(mutation.attributeName),
                null,
              );
            }
          });
        });
        this[observerSymbol] = mutationObserver;
        mutationObserver.observe(this, {
          childList: false,
          attributes: true,
          attributeOldValue: true,
          subtree: false,
        });

        if (CustomElementPrototype.connectedCallback) {
          CustomElementPrototype.connectedCallback.call(this, ...args);
        }
      }

      disconnectedCallback(...args) {
        this[observerSymbol].disconnect();
        this[observerSymbol] = null;

        const CustomElementClass = customElementClassMap.get(customElementName);
        const CustomElementPrototype = CustomElementClass.prototype;
        if (CustomElementPrototype.disconnectedCallback) {
          CustomElementPrototype.disconnectedCallback.call(this, ...args);
        }
      }

      adoptedCallback(...args) {
        const CustomElementClass = customElementClassMap.get(customElementName);
        const CustomElementPrototype = CustomElementClass.prototype;
        if (CustomElementPrototype.adoptedCallback) {
          CustomElementPrototype.adoptedCallback.call(this, ...args);
        }
      }
    }
    return CustomElementFacade;
  };
  const updateFacadePrototype = (CustomElementFacade, customElementClass) => {
    let ClassCandidate = customElementClass;
    while (ClassCandidate) {
      const nextClassCandidate = Object.getPrototypeOf(ClassCandidate);
      if (!nextClassCandidate) {
        break;
      }
      const name = nextClassCandidate.name;
      if (name) {
        const constructor = window[name];
        if (constructor && constructor.prototype instanceof Element) {
          patchProperties(
            CustomElementFacade.prototype,
            ClassCandidate.prototype,
          );
          break;
        }
      }
      ClassCandidate = nextClassCandidate;
    }
    patchProperties(
      CustomElementFacade.prototype,
      customElementClass.prototype,
    );
  };
  const patchProperties = (into, from) => {
    const ownPropertyNames = Object.getOwnPropertyNames(from);
    ownPropertyNames.forEach((ownPropertyName) => {
      if (PROPERTY_NAMES_TO_SKIP.includes(ownPropertyName)) {
        return;
      }
      const propertyDescriptor = Object.getOwnPropertyDescriptor(
        from,
        ownPropertyName,
      );
      if (!propertyDescriptor) {
        return;
      }
      if (!propertyDescriptor.configurable) {
        console.warn(
          "[custom-elements-redefined]",
          `${ownPropertyName} is not configurable, skipping`,
        );
        return;
      }
      Object.defineProperty(into, ownPropertyName, propertyDescriptor);
    });
  };
  const PROPERTY_NAMES_TO_SKIP = ["name", "prototype", "length"];
};
