export const uuid = { type: "string", format: "uuid" };
export const dateTime = { type: "string", format: "date-time" };
const text = { type: "string" };

export const responseHeaders = {
  "X-Request-Id": { schema: uuid },
  "Cache-Control": { schema: { type: "string", enum: ["no-store"] } },
};

export function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

export function response(
  description: string,
  schema: unknown,
  media = "application/json",
) {
  return {
    description,
    headers: responseHeaders,
    content: { [media]: { schema } },
  };
}

export function successResponse(
  data: unknown,
  meta: {
    pagination?: object;
    revision?: object;
    currentRevision?: object;
    checkpoint?: object;
  } = {},
) {
  return response(
    "OK",
    object({
      data,
      meta: object({ requestId: uuid, ...meta }),
    }),
  );
}

export function problemResponse(
  status: number,
  code: string,
  description: string,
) {
  const schema = object({
    type: text,
    title: text,
    status: { type: "integer", enum: [status] },
    code: { type: "string", enum: [code] },
    requestId: uuid,
    ...(status === 422 && {
      errors: { type: "array", items: object({ field: text, code: text }) },
    }),
  });
  return {
    ...response(description, schema, "application/problem+json"),
    headers: {
      ...responseHeaders,
      ...(code === "UNAUTHENTICATED" && {
        "WWW-Authenticate": { schema: text },
      }),
      ...(status === 429 && {
        "Retry-After": { schema: { type: "integer", minimum: 1 } },
      }),
    },
  };
}

export const commonFailures = {
  500: problemResponse(500, "INTERNAL_ERROR", "Internal Server Error"),
  503: problemResponse(503, "DEPENDENCY_UNAVAILABLE", "Dependency unavailable"),
};
export const invalidInput = problemResponse(
  422,
  "VALIDATION_ERROR",
  "Invalid request",
);
export const unauthorized = problemResponse(
  401,
  "UNAUTHENTICATED",
  "Authentication required",
);
export const bearerSecurity = [{ bearerAuth: [] }];
