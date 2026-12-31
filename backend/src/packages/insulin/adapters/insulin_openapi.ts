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
  INSULIN_METHODS,
  INSULIN_ROUTES,
  INSULIN_TYPES,
  INSULIN_UNITS,
} from "../models/insulin_administration.js";
import {
  DOSE_PATTERN,
  KEY_PATTERN,
  NOTES_MAX,
} from "../schemas/insulin_create_schema.js";

const entry = {
  externalId: {
    ...uuid,
    description:
      "Client-generated identifier of the administration, permanent and unique per owner.",
  },
  administeredAt: {
    ...dateTime,
    description:
      "When the insulin was administered. UTC (Z), at most millisecond precision, from year 1900. An instant after the server clock is a 422, without tolerance.",
  },
  insulinType: { type: "string", enum: INSULIN_TYPES },
  dose: {
    type: "string",
    pattern: DOSE_PATTERN,
    description:
      "Amount effectively administered, as a positive decimal. Returned without insignificant zeros; never rounded or converted. The bounds are technical, not clinical.",
  },
  unit: {
    type: "string",
    enum: INSULIN_UNITS,
    description: "International units of insulin.",
  },
  method: { type: "string", enum: INSULIN_METHODS },
  route: {
    type: "string",
    enum: [...INSULIN_ROUTES, null],
    nullable: true,
    description: "Null when it was not informed.",
  },
  notes: { type: "string", minLength: 1, maxLength: NOTES_MAX, nullable: true },
};
const administration = object({
  id: uuid,
  ...entry,
  createdAt: {
    ...dateTime,
    description: "When the server recorded the administration.",
  },
});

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

const CREATE_DESCRIPTION = `Records insulin that the authenticated owner has already administered. It is a historical record: nothing is calculated, recommended or administered, and suggestions or intentions must not be sent.

**Late records.** An administration may be sent long after it happened; administeredAt is kept as sent and createdAt tells when it was recorded.

**Retries.** Generate a UUID once, store it with the record and send it both as externalId and as Idempotency-Key in every attempt. After a lost response or a 503, repeat the same request without changing identifiers or content: the original administration is returned and the dose is not counted twice. Divergent content is a 409 and must not be resent automatically.

**Limits of this version.** Administrations are neither edited nor deleted.`;

export const insulinPaths = {
  "/api/v1/insulin/administrations": {
    post: {
      security: bearerSecurity,
      description: CREATE_DESCRIPTION,
      parameters: [
        {
          name: "Idempotency-Key",
          in: "header",
          required: true,
          schema: { type: "string", pattern: KEY_PATTERN },
          description:
            "Identifies one operation of the authenticated owner for 24 hours. Resending the same content returns the original administration; other content is a 409.",
        },
      ],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              ...object(entry),
              required: [
                "externalId",
                "administeredAt",
                "insulinType",
                "dose",
                "unit",
                "method",
              ],
            },
            example: {
              externalId: "00000000-0000-4000-8000-000000000001",
              administeredAt: "2026-01-01T12:00:00.000Z",
              insulinType: "rapid_acting",
              dose: "1.25",
              unit: "U",
              method: "pen",
              route: "subcutaneous",
              notes: "Synthetic example",
            },
          },
        },
      },
      responses: {
        201: {
          ...successResponse(administration),
          description: "Created, or already recorded with the same content",
        },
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
        "History of the authenticated owner, ordered by administeredAt and then id, both descending. Pages do not share a snapshot: a late record may belong to a page already read.",
      parameters: [
        query(
          "limit",
          { type: "integer", minimum: 1, maximum: 100, default: 25 },
          "Page size.",
        ),
        query(
          "cursor",
          { type: "string", minLength: 1, maxLength: 512 },
          "Opaque, valid for 15 minutes, bound to owner, limit, from and to, and lost when the server restarts. An invalid cursor is a 422: start again without it.",
        ),
        query(
          "from",
          dateTime,
          "Inclusive lower bound of administeredAt (UTC).",
        ),
        query("to", dateTime, "Exclusive upper bound of administeredAt (UTC)."),
      ],
      responses: {
        200: successResponse(
          { type: "array", items: administration },
          {
            pagination: object({
              nextCursor: { type: "string", nullable: true },
            }),
          },
        ),
        401: unauthorized,
        422: invalidInput,
        ...commonFailures,
      },
    },
  },
};
