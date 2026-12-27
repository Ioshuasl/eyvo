import { commonFailures, object, successResponse } from "../http/openapi.js";

function ok(state: string) {
  return successResponse(object({ status: { type: "string", enum: [state] } }));
}
export const openapi = {
  openapi: "3.0.3",
  info: { title: "Eyvo API", version: "1.0.0" },
  paths: {
    "/api/v1/health/live": { get: { responses: { 200: ok("live") } } },
    "/api/v1/health/ready": {
      get: { responses: { 200: ok("ready"), 503: commonFailures[503] } },
    },
  },
};
