import { registerFileLifecycle } from "@jsenv/filesystem";
import cluster from "node:cluster";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

const numCPUs = availableParallelism();

const workerFileUrl = new URL("./cluster_demo_server.mjs", import.meta.url);

cluster.setupPrimary({
  exec: fileURLToPath(workerFileUrl),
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

registerFileLifecycle(workerFileUrl, {
  updated: () => {
    console.log("Server file updated, restarting servers...");

    Object.keys(cluster.workers).forEach((workerId) => {
      const worker = cluster.workers[workerId];

      // force kill if graceful exit fails
      const timeout = setTimeout(() => {
        worker.kill("SIGKILL");
      }, 5000);
      worker.once("exit", () => {
        clearTimeout(timeout);
      });
      // try gracefull exit
      worker.kill();
    });
  },
});
