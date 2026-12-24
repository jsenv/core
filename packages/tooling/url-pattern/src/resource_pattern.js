import { resourceToParts } from "@jsenv/urls";
import { PATTERN } from "./pattern.js";

/**
 * Split and decode a resource once, to match it against many patterns: a
 * router tries every route, and decoding for each of them is what matching
 * mostly costs.
 *
 * @param {string} resource
 * @returns {{ pathname: string|null, search: string, hash: string }}
 *   `pathname` is null when it cannot be decoded (/%c0): the resource comes
 *   from the client, such a path names nothing and matches no pattern
 */
export const parseResource = (resource) => {
  const [pathname, search, hash] = resourceToParts(resource);
  if (!pathname.includes("%")) {
    return { pathname, search, hash };
  }
  try {
    return { pathname: decodeURIComponent(pathname), search, hash };
  } catch {
    return { pathname: null, search, hash };
  }
};

export const createResourcePattern = (pattern) => {
  const [pathnamePatternString, searchPatternString, hashPatternString] =
    resourceToParts(pattern);

  const pathnamePattern = PATTERN.create(pathnamePatternString, {
    namedGroupDelimiter: "/",
  });
  let searchPattern;
  if (searchPatternString) {
    const searchParams = Object.fromEntries(
      new URLSearchParams(searchPatternString),
    );
    searchPattern = PATTERN.createKeyValue(searchParams);
  }
  let hashPattern;
  if (hashPatternString) {
    hashPattern = PATTERN.create(hashPatternString, {
      namedGroupDelimiter: "&",
    });
  }

  // "/docs/*" also answers the directory itself ("/docs/" and "/docs") with an
  // empty star, so one route serves a directory and its index. Only a star
  // widens a pattern: "/docs/" is that one path and "/" the home page.
  const directoryPattern = pathnamePatternString.endsWith("/*")
    ? PATTERN.create(pathnamePatternString.slice(0, -1), {
        namedGroupDelimiter: "/",
      })
    : null;
  // a pattern constraining nothing: every resource matches it, so whoever uses
  // it cannot name the resource that matched
  const matchesEveryResource =
    !searchPattern &&
    !hashPattern &&
    (pathnamePatternString === "*" || pathnamePatternString === "/*");

  return {
    matchesEveryResource,
    // accepts what parseResource returns too
    match: (resource) => {
      const {
        pathname: decodedPathname,
        search,
        hash,
      } = typeof resource === "string" ? parseResource(resource) : resource;
      if (decodedPathname === null) {
        return null;
      }
      let result = pathnamePattern.match(decodedPathname);
      if (!result && directoryPattern) {
        result = directoryPattern.match(
          decodedPathname.endsWith("/")
            ? decodedPathname
            : `${decodedPathname}/`,
        );
        if (result) {
          result.stars = [...(result.stars || []), ""];
        }
      }
      if (!result) {
        return null;
      }

      let searchResult;
      let hashResult;
      if (searchPattern) {
        const searchParams = Object.fromEntries(new URLSearchParams(search));
        searchResult = searchPattern.match(searchParams);
        if (!searchResult) {
          return null;
        }
        if (result.named) {
          Object.assign(result.named, searchResult);
        } else {
          result.named = searchResult;
        }
      }
      if (hashPattern) {
        hashResult = hashPattern.match(hash);
        if (!hashResult) {
          return null;
        }
        result = PATTERN.composeTwoMatchResults(result, hashResult);
      }
      return result;
    },
    generate: (...args) => {
      let resource = "";
      resource += pathnamePattern.generate(...args);
      if (searchPatternString) {
        const generatedSearchParams = searchPattern.generate(args[0]);
        const searchParams = new URLSearchParams();
        for (const key of Object.keys(generatedSearchParams)) {
          searchParams.set(key, generatedSearchParams[key]);
        }
        const search = searchParams.toString();
        resource += `?${search}`;
      }
      if (hashPatternString) {
        resource += `#${hashPattern.generate(args[0])}`;
      }
      return resource;
    },
    generateExample: () => {
      let resourceExample = "";
      resourceExample += pathnamePattern.generateExample();
      if (searchPatternString) {
        resourceExample += `?${searchPattern.generateExample()}`;
      }
      if (hashPatternString) {
        resourceExample += `#${hashPattern.generateExample()}`;
      }
      return resourceExample;
    },
  };
};

// const resourceFromUrl = (url, baseUrl = "http://example.com") => {
//   url = String(url);
//   if (url[0] === "/") {
//     url = url.slice(1);
//   }
//   // if (url[0] !== "/") url = `/${url}`;
//   const urlObject = new URL(url, baseUrl);
//   const resource = urlObject.href.slice(urlObject.origin.length);
//   return resource;
// };
