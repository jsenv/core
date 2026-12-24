# Cluster

One server per CPU core, with Node's cluster module: the workers share the port.

_cluster_demo_server.mjs:_

```js
import { startServer, createFileSystemFetch } from "@jsenv/server";

await startServer({
  routes: [
    {
      endpoint: "GET *",
      fetch: createFileSystemFetch(import.meta.resolve("./")),
    },
  ],
});
```

_cluster_demo_primary.mjs_

```js
import cluster from "node:cluster";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

const numCPUs = availableParallelism();

cluster.setupPrimary({
  exec: fileURLToPath(new URL("./cluster_demo_server.mjs", import.meta.url)),
});

console.log(`Primary ${process.pid} is running`);
for (let i = 0; i < numCPUs; i++) {
  cluster.fork();
}

cluster.on("online", (worker) => {
  console.log(`Worker ${worker.process.pid} is online`);
});

cluster.on("exit", (worker, code, signal) => {
  console.log(
    `Worker ${worker.process.pid} died with code: ${code}, and signal: ${signal}`,
  );
  console.log(`Starting a new worker`);
  cluster.fork();
});
```

```console
❯ node ./docs/demos/cluster/cluster_demo_primary.mjs
Primary 42398 is running
Worker 42399 is online
Worker 42400 is online
Worker 42401 is online
Worker 42402 is online
server started at http://localhost:60000 (http://192.168.1.15:60000)
server started at http://localhost:60000 (http://192.168.1.15:60000)
server started at http://localhost:60000 (http://192.168.1.15:60000)
server started at http://localhost:60000 (http://192.168.1.15:60000)
```

A worker is replaced however it exited, a crash included. What a server keeps in memory exists once per worker: a session, a cache, the clients of a `ServerEvents` are not shared, and an event sent by one worker only reaches the clients connected to it.

## Restart on file change

```diff
import cluster from "node:cluster"
import { availableParallelism } from "node:os"
import { fileURLToPath } from "node:url"
+ import { registerFileLifecycle } from "@jsenv/filesystem"

const numCPUs = availableParallelism()

const workerFileUrl = new URL("./cluster_demo_server.mjs", import.meta.url)

cluster.setupPrimary({
  exec: fileURLToPath(workerFileUrl),
})

console.log(`Primary ${process.pid} is running`)
for (let i = 0; i < numCPUs; i++) {
  cluster.fork()
}

cluster.on("online", (worker) => {
  console.log(`Worker ${worker.process.pid} is online`)
})

cluster.on("exit", (worker, code, signal) => {
  console.log(
    `Worker ${worker.process.pid} died with code: ${code}, and signal: ${signal}`,
  )
  console.log(`Starting a new worker`)
  cluster.fork()
})

+ registerFileLifecycle(workerFileUrl, {
+   updated: () => {
+     console.log("Server file updated, restarting servers...")
+
+     Object.keys(cluster.workers).forEach((workerId) => {
+       const worker = cluster.workers[workerId]
+
+       // force kill if graceful exit fails
+       const timeout = setTimeout(() => {
+         worker.kill("SIGKILL")
+       }, 5000)
+       worker.once("exit", () => {
+         clearTimeout(timeout)
+       })
+       // try gracefull exit
+       worker.kill()
+     })
+   },
+ })
```
