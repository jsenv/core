// css: parseAndTransformCssUrls,

export const jsenvPluginWebmanifestReferenceAnalysis = () => {
  return {
    name: "jsenv:webmanifest_reference_analysis",
    appliesDuring: "*",
    transformUrlContent: {
      webmanifest: parseAndTransformWebmanifestUrls,
    },
  };
};

const parseAndTransformWebmanifestUrls = async (urlInfo) => {
  const content = urlInfo.content;
  const manifest = JSON.parse(content);
  const actions = [];
  const visitImages = (images = [], type) => {
    for (const image of images) {
      if (!image.src) {
        continue;
      }
      const imageReference = urlInfo.dependencies.found({
        type,
        specifier: image.src,
      });
      actions.push(async () => {
        await imageReference.readGeneratedSpecifier();
        image.src = imageReference.generatedSpecifier;
      });
    }
  };
  const { icons, shortcuts = [], screenshots } = manifest;
  visitImages(icons, "webmanifest_icon_src");
  for (const shortcut of shortcuts) {
    visitImages(shortcut.icons, "webmanifest_icon_src");
  }
  visitImages(screenshots, "webmanifest_screenshot_src");

  if (actions.length === 0) {
    return null;
  }
  await Promise.all(actions.map((action) => action()));
  return JSON.stringify(manifest, null, "  ");
};
