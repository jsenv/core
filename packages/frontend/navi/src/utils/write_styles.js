/**
 * Writes inline styles that win over any stylesheet (`!important`), and returns
 * what puts back the ones they replaced.
 *
 * @param {HTMLElement} element
 * @param {{ [property: string]: string }} values css property names, as
 *   `style.setProperty` takes them
 * @returns {() => void}
 */
export const writeStyles = (element, values) => {
  const { style } = element;
  const saved = [];
  for (const name of Object.keys(values)) {
    saved.push([
      name,
      style.getPropertyValue(name),
      style.getPropertyPriority(name),
    ]);
    style.setProperty(name, values[name], "important");
  }
  return () => {
    for (const [name, value, priority] of saved) {
      if (value === "") {
        style.removeProperty(name);
      } else {
        style.setProperty(name, value, priority);
      }
    }
  };
};
