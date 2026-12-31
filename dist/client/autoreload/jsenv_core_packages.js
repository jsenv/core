// https://html.spec.whatwg.org/multipage/images.html#parsing-a-srcset-attribute
// Splitting on "," is not enough: an url may contain some (data:image/png;base64,…)
const parseSrcSet = (srcset) => {
  const srcCandidates = [];
  let index = 0;
  while (index < srcset.length) {
    const separator = srcset.slice(index).match(/^[\s,]*/)[0];
    index += separator.length;
    if (index === srcset.length) {
      break;
    }
    const url = srcset.slice(index).match(/^\S+/)[0];
    index += url.length;
    if (url.endsWith(",")) {
      srcCandidates.push({
        specifier: url.replace(/,+$/, ""),
        descriptor: undefined,
      });
      continue;
    }
    const descriptor = srcset.slice(index).match(/^[^,]*/)[0];
    index += descriptor.length;
    srcCandidates.push({
      specifier: url,
      descriptor: descriptor.trim() || undefined,
    });
  }
  return srcCandidates;
};

const stringifySrcSet = (srcCandidates) => {
  const srcset = srcCandidates
    .map(({ specifier, descriptor }) =>
      descriptor ? `${specifier} ${descriptor}` : specifier,
    )
    .join(", ");
  return srcset;
};

export { parseSrcSet, stringifySrcSet };
