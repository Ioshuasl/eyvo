import {
  bearerSecurity,
  commonFailures,
  dateTime,
  invalidInput,
  object,
  problemResponse,
  responseHeaders,
  successResponse,
  unauthorized,
  uuid,
} from "../../../infra/http/openapi.js";

const email = {
  type: "string",
  format: "email",
  maxLength: 254,
  example: "person@example.invalid",
};
const password = {
  type: "string",
  format: "password",
  writeOnly: true,
  minLength: 1,
};
const refreshToken = {
  type: "string",
  minLength: 43,
  maxLength: 43,
  pattern: "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$",
};
const tokenPair = successResponse(
  object({
    accessToken: { type: "string" },
    tokenType: { type: "string", enum: ["Bearer"] },
    expiresIn: { type: "integer", minimum: 1, maximum: 600 },
    refreshToken,
    refreshExpiresAt: dateTime,
  }),
);
const jsonFailures = {
  400: problemResponse(400, "MALFORMED_JSON", "Malformed JSON"),
  413: problemResponse(413, "PAYLOAD_TOO_LARGE", "Payload Too Large"),
  415: problemResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Unsupported Media Type"),
  422: invalidInput,
  429: problemResponse(429, "RATE_LIMITED", "Too Many Requests"),
  ...commonFailures,
};
const protectedFailures = {
  401: unauthorized,
  422: invalidInput,
  ...commonFailures,
};
const noContent = { description: "No Content", headers: responseHeaders };
const body = (properties: Record<string, unknown>) => ({
  required: true,
  content: { "application/json": { schema: object(properties) } },
});

export const authPaths = {
  "/api/v1/auth/register": {
    post: {
      requestBody: body({
        email,
        password: { ...password, minLength: 15, maxLength: 128 },
      }),
      responses: {
        200: successResponse(
          object({ received: { type: "boolean", enum: [true] } }),
        ),
        ...jsonFailures,
      },
    },
  },
  "/api/v1/auth/login": {
    post: {
      requestBody: body({ email, password }),
      responses: {
        200: tokenPair,
        401: problemResponse(401, "INVALID_CREDENTIALS", "Invalid credentials"),
        ...jsonFailures,
      },
    },
  },
  "/api/v1/auth/refresh": {
    post: {
      requestBody: body({
        refreshToken: {
          type: "string",
          minLength: 1,
          writeOnly: true,
          description:
            "A non-canonical token is rejected with INVALID_REFRESH_TOKEN.",
        },
      }),
      responses: {
        200: tokenPair,
        401: problemResponse(
          401,
          "INVALID_REFRESH_TOKEN",
          "Invalid refresh token",
        ),
        ...jsonFailures,
      },
    },
  },
  "/api/v1/auth/logout": {
    post: {
      security: bearerSecurity,
      responses: { 204: noContent, ...protectedFailures },
    },
  },
  "/api/v1/auth/sessions": {
    get: {
      security: bearerSecurity,
      parameters: [
        {
          name: "limit",
          in: "query",
          schema: { type: "integer", minimum: 1, maximum: 100, default: 25 },
        },
        {
          name: "cursor",
          in: "query",
          schema: { type: "string", minLength: 1, maxLength: 512 },
        },
      ],
      responses: {
        200: successResponse(
          {
            type: "array",
            items: object({
              id: uuid,
              createdAt: dateTime,
              expiresAt: dateTime,
              current: { type: "boolean" },
            }),
          },
          {
            pagination: object({
              nextCursor: { type: "string", nullable: true },
            }),
          },
        ),
        ...protectedFailures,
      },
    },
  },
  "/api/v1/auth/sessions/{sessionId}": {
    delete: {
      security: bearerSecurity,
      parameters: [
        { name: "sessionId", in: "path", required: true, schema: uuid },
      ],
      responses: {
        204: noContent,
        404: problemResponse(404, "NOT_FOUND", "Not Found"),
        ...protectedFailures,
      },
    },
  },
};
