This template is a web project using web components pre-configured with jsenv.

You could just copy paste the files on your machine to start using it. There is also a command to do that:

```console
npx @jsenv/cli --web-components
```

This template have scripts declared in [package.json#scripts](./package.json#L6):

- `npm run dev`: starts a server for source files; Documented in [Dev](../../../../docs/users/dev/dev.md).
- `npm run build`: generate build files; Documented in [Build](../../../../docs/users/build/build.md).
- `npm run build:serve`: start a server for build files; Documented in [Build#how-to-serve-build-files](../../../../docs/users/build/build.md#how-to-serve-build-files).
- `npm run test`: execute test files; Documented in [Test](../../../../docs/users/test/test.md).
