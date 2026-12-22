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
const reading = object({ id: uuid, ...measurement, createdAt: dateTime });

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
