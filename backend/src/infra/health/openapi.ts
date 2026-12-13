function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    required: Object.keys(properties),
    properties,
    additionalProperties: false,
  };
}
const requestId = { type: "string", format: "uuid" };
function response(
  description: string,
  schema: unknown,
  type = "application/json",
) {
  return {
    description,
    headers: { "X-Request-Id": { schema: requestId } },
    content: { [type]: { schema } },
  };
}
function ok(state: string) {
  return response(
    state,
    object({
      data: object({ status: { type: "string", enum: [state] } }),
      meta: object({ requestId }),
    }),
  );
}
const unavailable = response(
  "Service Unavailable",
  object({
    type: { type: "string" },
    title: { type: "string" },
    status: { type: "integer", enum: [503] },
    code: { type: "string", enum: ["DEPENDENCY_UNAVAILABLE"] },
    requestId,
  }),
  "application/problem+json",
);
export const openapi = {
  openapi: "3.0.3",
  info: { title: "Eyvo API", version: "1.0.0" },
  paths: {
    "/api/v1/health/live": { get: { responses: { 200: ok("live") } } },
    "/api/v1/health/ready": {
      get: { responses: { 200: ok("ready"), 503: unavailable } },
    },
  },
};
