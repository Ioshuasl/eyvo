import { once } from "node:events";
import type { Server } from "node:http";
import { pathToFileURL } from "node:url";
import { pino } from "pino";
import { createApp } from "./app.js";
import { composeApi } from "./bootstrap/api.js";
import { apiDocument } from "./bootstrap/openapi.js";
import { readEnvironment } from "./infra/config/environment.js";
import { createDatabase } from "./infra/database/database.js";

export async function start(env: NodeJS.ProcessEnv) {
  const config = readEnvironment(env);
  const db = createDatabase(config.DATABASE_URL);
  const logger = pino({ base: null });
  const local = config.NODE_ENV === "development";
  let server: Server;
  try {
    const mount = await composeApi(db, env, undefined, (report) =>
      logger.info(report, "ingest"),
    );
    server = createApp(db.probe, logger, local, {
      mount,
      document: apiDocument,
    }).listen(
      config.PORT,
      config.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1",
    );
    await once(server, "listening");
  } catch (error) {
    await db.close();
    throw error;
  }
  logger.info({ port: config.PORT }, "listening");
  let closing: Promise<void> | undefined;
  function shutdown() {
    return (closing ??= new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => server.closeAllConnections(), 5000);
      server.close((error) => {
        clearTimeout(timer);
        db.close().then(() => (error ? reject(error) : resolve()), reject);
      });
    }));
  }
  return { server, shutdown };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { shutdown } = await start(process.env);
  const stop = () => {
    shutdown().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
