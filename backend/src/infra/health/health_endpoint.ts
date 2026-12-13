import type { Express } from "express";
import type { HealthController } from "./health_controller.js";
export function registerHealth(app: Express, controller: HealthController) {
  app.get("/api/v1/health/live", (_, res) => controller.live(res));
  app.get("/api/v1/health/ready", (_, res) => controller.ready(res));
}
