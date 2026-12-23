import { pathToFileURL } from "node:url";
import { pino } from "pino";
import { requeueFailed, startWorker } from "./bootstrap/worker.js";

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const logger = pino({ base: null });
  if (process.argv.includes("--requeue-failed")) {
    await requeueFailed(process.env, logger);
  } else {
    const { shutdown } = await startWorker(process.env, logger);
    const stop = () => {
      shutdown().catch(() => {
        process.exitCode = 1;
      });
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
}
