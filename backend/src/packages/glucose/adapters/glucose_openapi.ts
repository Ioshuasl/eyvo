import {
  bearerSecurity,
  commonFailures,
  dateTime,
  invalidInput,
  object,
  problemResponse,
  successResponse,
  unauthorized,
  uuid,
} from "../../../infra/http/openapi.js";
import {
  KEY_PATTERN,
  NOTES_MAX,
  VALUE_PATTERN,
} from "../schemas/glucose_create_schema.js";
import { ENTRIES_MAX } from "../schemas/glucose_ingest_schema.js";

const measurement = {
  externalId: {
    ...uuid,
    description: "Client-generated identifier of the measurement.",
  },
  measuredAt: {
    ...dateTime,
    description: "UTC (Z), at most millisecond precision, from year 1900.",
  },
  value: {
    type: "string",
    pattern: VALUE_PATTERN,
    description:
      "Positive decimal. Returned without insignificant zeros; never rounded or converted.",
  },
  unit: { type: "string", enum: ["mg/dL", "mmol/L"] },
  notes: { type: "string", minLength: 1, maxLength: NOTES_MAX, nullable: true },
};
const reading = object({
  id: uuid,
  ...measurement,
  externalId: {
    type: "string",
    description:
      'Manual: client UUID. xDrip: "sgv:" and the measurement instant in epoch milliseconds.',
  },
  source: { type: "string", enum: ["manual", "xdrip"] },
  trend: {
    type: "string",
    nullable: true,
    description: "Sensor trend as reported by the source.",
  },
  createdAt: dateTime,
});

const count = { type: "integer", minimum: 0 };
const secretField = {
  type: "string",
  description: "Shown only in this response. Goes in the xDrip base URL.",
};
const sourceId = {
  name: "id",
  in: "path",
  required: true,
  schema: uuid,
};
const notFound = problemResponse(404, "NOT_FOUND", "Not Found");
const sourceLimit = problemResponse(409, "SOURCE_LIMIT_REACHED", "Conflict");
const tooMany = problemResponse(429, "TOO_MANY_REQUESTS", "Too Many Requests");

const xdripPaths = {
  "/api/v1/glucose/xdrip/v1/entries": {
    post: {
      security: [{ xdripApiSecret: [] }],
      description:
        'Nightscout v1 compatible upload used by xDrip+. Valid "sgv" entries are stored atomically; resends are duplicates; divergent content never overwrites. Special sensor codes (0 to 38) are kept apart from the readings. Invalid entries and other types are counted, not stored, and do not fail the batch. The body may be gzipped.',
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "array",
              maxItems: ENTRIES_MAX,
              items: {
                type: "object",
                properties: {
                  type: { type: "string", example: "sgv" },
                  date: {
                    type: "integer",
                    description: "Measurement instant, epoch milliseconds.",
                  },
                  sgv: { type: "integer", description: "mg/dL." },
                  direction: { type: "string", example: "Flat" },
                },
              },
            },
          },
        },
      },
      responses: {
        200: successResponse(
          object({
            received: count,
            stored: count,
            duplicate: count,
            conflict: count,
            ignored: count,
            sensorError: {
              ...count,
              description:
                "Entries with a special code (0 to 38), not a glucose value.",
            },
            specialStored: count,
            specialDuplicate: count,
            rejected: count,
          }),
        ),
        400: problemResponse(400, "MALFORMED_JSON", "Malformed JSON"),
        401: problemResponse(401, "UNAUTHENTICATED", "Authentication required"),
        413: problemResponse(413, "PAYLOAD_TOO_LARGE", "Payload Too Large"),
        415: problemResponse(
          415,
          "UNSUPPORTED_MEDIA_TYPE",
          "Unsupported Media Type",
        ),
        422: invalidInput,
        429: tooMany,
        ...commonFailures,
      },
    },
  },
  "/api/v1/glucose/sources": {
    post: {
      security: bearerSecurity,
      description: "Creates an xDrip source and its first credential.",
      responses: {
        201: {
          ...successResponse(
            object({
              id: uuid,
              kind: { type: "string", enum: ["xdrip"] },
              createdAt: dateTime,
              secret: secretField,
            }),
          ),
          description: "Created",
        },
        401: unauthorized,
        409: sourceLimit,
        422: invalidInput,
        ...commonFailures,
      },
    },
    get: {
      security: bearerSecurity,
      description: "xDrip sources of the authenticated owner. No secrets.",
      responses: {
        200: successResponse({
          type: "array",
          items: object({
            id: uuid,
            kind: { type: "string", enum: ["xdrip"] },
            createdAt: dateTime,
            credentialCreatedAt: { ...dateTime, nullable: true },
          }),
        }),
        401: unauthorized,
        422: invalidInput,
        ...commonFailures,
      },
    },
  },
  "/api/v1/glucose/sources/{id}/credential": {
    post: {
      security: bearerSecurity,
      parameters: [sourceId],
      description:
        "Rotates: revokes the active credential and issues another. The source and its history are kept.",
      responses: {
        201: {
          ...successResponse(object({ secret: secretField })),
          description: "Created",
        },
        401: unauthorized,
        404: notFound,
        409: sourceLimit,
        422: invalidInput,
        ...commonFailures,
      },
    },
    delete: {
      security: bearerSecurity,
      parameters: [sourceId],
      description: "Revokes the active credential. Idempotent.",
      responses: {
        204: { description: "No Content" },
        401: unauthorized,
        404: notFound,
        422: invalidInput,
        ...commonFailures,
      },
    },
  },
};

const conflict = problemResponse(409, "IDEMPOTENCY_KEY_REUSED", "Conflict");
const conflictSchema = conflict.content["application/problem+json"]
  ?.schema as ReturnType<typeof object>;
conflictSchema.properties.code = {
  type: "string",
  enum: ["IDEMPOTENCY_KEY_REUSED", "EXTERNAL_ID_CONFLICT"],
};

const query = (name: string, schema: object, description: string) => ({
  name,
  in: "query",
  schema,
  description,
});

export const glucosePaths = {
  ...xdripPaths,
  "/api/v1/glucose/readings": {
    post: {
      security: bearerSecurity,
      parameters: [
        {
          name: "Idempotency-Key",
          in: "header",
          required: true,
          schema: { type: "string", pattern: KEY_PATTERN },
          description:
            "Identifies one operation of the authenticated owner for 24 hours. Resending the same content returns the original reading; other content is a 409.",
        },
      ],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              ...object(measurement),
              required: ["externalId", "measuredAt", "value", "unit"],
            },
          },
        },
      },
      responses: {
        201: { ...successResponse(reading), description: "Created" },
        400: problemResponse(400, "MALFORMED_JSON", "Malformed JSON"),
        401: unauthorized,
        409: conflict,
        413: problemResponse(413, "PAYLOAD_TOO_LARGE", "Payload Too Large"),
        415: problemResponse(
          415,
          "UNSUPPORTED_MEDIA_TYPE",
          "Unsupported Media Type",
        ),
        422: invalidInput,
        ...commonFailures,
      },
    },
    get: {
      security: bearerSecurity,
      description:
        "History of the authenticated owner, ordered by measuredAt and then id, both descending.",
      parameters: [
        query(
          "limit",
          { type: "integer", minimum: 1, maximum: 100, default: 25 },
          "Page size.",
        ),
        query(
          "cursor",
          { type: "string", minLength: 1, maxLength: 512 },
          "Opaque, valid for 15 minutes and bound to owner, limit, from and to.",
        ),
        query("from", dateTime, "Inclusive lower bound of measuredAt (UTC)."),
        query("to", dateTime, "Exclusive upper bound of measuredAt (UTC)."),
      ],
      responses: {
        200: successResponse(
          { type: "array", items: reading },
          object({ nextCursor: { type: "string", nullable: true } }),
        ),
        401: unauthorized,
        422: invalidInput,
        ...commonFailures,
      },
    },
  },
};
