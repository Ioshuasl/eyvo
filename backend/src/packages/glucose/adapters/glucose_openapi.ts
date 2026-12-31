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

const revision = { type: "string", pattern: "^(0|[1-9][0-9]*)$" };

const STREAM_DESCRIPTION = `Server-Sent Events announcing that the glucose data of the authenticated owner changed. Events carry no clinical value and no identifier: read the data from GET /api/v1/glucose/readings.

Use a client that sends the Authorization header, such as fetch with a streamed body. The browser EventSource cannot, and tokens are never accepted in the URL. The query and the body must be empty.

**Events.** \`ready\` comes first, without id, once changes are being listened to; its timestamp is the server time. \`glucose.changed\` carries the revision of the stream, also as the event id; its timestamp is when the change was recorded. Unknown events and fields must be ignored. A comment is sent every 20 seconds by default.

**Delivery.** Notifications may be repeated, late, merged or lost, and the revisions of a stream may skip numbers. Within one connection they only increase. There is no replay and Last-Event-ID is ignored.

**Reconciliation.** After \`ready\`, read the snapshot and compare meta.revision with the greatest revision received, as BigInt; read it again while it is behind. Never replace a snapshot with an older one. Repeat after every reconnection and every 60 seconds while the data is on screen, and show the data as outdated when this fails.

**End of the stream.** The server ends it when the access token expires, the session is revoked, the user is no longer active, the authorization or the notifications become unavailable, the client is stuck without accepting data for 10 seconds, or the server stops. No event explains it. Reconnect with exponential backoff and jitter, from 1 to 30 seconds, renewing the access token first when it expired. Stop when access is denied.

**Limits.** By default, 3 simultaneous streams per session, across every instance, and 15 per owner in each instance. A client that vanishes without closing its connection keeps its place until the network reports it or the access token expires. Beyond the limits the answer is 429. After an abrupt end of a server process, its streams stop counting within 30 seconds.

**Reverse proxy.** Response buffering, compression and transformation must be off for this route, and its read timeout must be greater than the heartbeat interval (75 seconds recommended). TLS is required outside local environments.`;

const query = (name: string, schema: object, description: string) => ({
  name,
  in: "query",
  schema,
  description,
});

const SYNC_DESCRIPTION = `Incremental synchronization of the readings of the authenticated owner, manual and xDrip, by ascending revision.

**Rounds.** Without cursor, a round starts from the beginning. Its first page fixes meta.revision as the ceiling of the round; follow meta.pagination.nextCursor until it is null. Only the last page carries meta.checkpoint, also when it is empty: keep it and send it as the cursor of the next round, which returns only later changes. Readings stored during a round are left for the next one; meta.currentRevision greater than meta.revision tells that there are some.

**Client storage.** Save each page and its nextCursor or checkpoint in the same local transaction, and apply readings by id, since a page may be received again. Compare revisions as BigInt; they may skip numbers.

**Cursors.** Opaque, valid for 24 hours, bound to the owner and to limit, and lost when the server restarts. They are not interchangeable with those of GET /api/v1/glucose/readings. On 400 INVALID_CURSOR, start again without cursor, keeping the local readings and the queue of unsent ones.

**Sending offline readings.** Use POST /api/v1/glucose/readings, one reading per call. Generate a UUID once, store it with the reading and send it both as externalId and as Idempotency-Key in every attempt. After a lost response, repeat the same request without changing identifiers or content: the original reading is returned. Divergent content is a 409 and must not be resent automatically.

Readings are neither edited nor deleted, so there are no removals to apply. The stream of GET /api/v1/glucose/stream may anticipate a round but is not required.`;

const syncReading = object({
  ...reading.properties,
  revision: {
    ...revision,
    description: "Revision that stored the reading. Compare it as BigInt.",
  },
});
const syncMeta = {
  pagination: object({
    nextCursor: {
      type: "string",
      nullable: true,
      description: "Next page of this round; null on the last page.",
    },
  }),
  revision: { ...revision, description: "Ceiling of this round." },
  currentRevision: {
    ...revision,
    description: "Revision of the stream observed while reading this page.",
  },
  checkpoint: {
    type: "string",
    nullable: true,
    description: "Cursor of the next round; null before the last page.",
  },
};

export const glucosePaths = {
  ...xdripPaths,
  "/api/v1/glucose/sync": {
    get: {
      security: bearerSecurity,
      description: SYNC_DESCRIPTION,
      parameters: [
        query(
          "limit",
          { type: "integer", minimum: 1, maximum: 100, default: 25 },
          "Page size. Keep it while using cursors obtained with it.",
        ),
        query(
          "cursor",
          { type: "string", minLength: 1, maxLength: 512 },
          "nextCursor or checkpoint of a previous answer.",
        ),
      ],
      responses: {
        200: successResponse({ type: "array", items: syncReading }, syncMeta),
        400: problemResponse(
          400,
          "INVALID_CURSOR",
          "Invalid or expired cursor: start again without it",
        ),
        401: unauthorized,
        422: invalidInput,
        429: problemResponse(
          429,
          "SYNC_LIMIT_REACHED",
          "Too many simultaneous synchronizations",
        ),
        ...commonFailures,
      },
    },
  },
  "/api/v1/glucose/stream": {
    get: {
      security: bearerSecurity,
      description: STREAM_DESCRIPTION,
      parameters: [
        {
          name: "Last-Event-ID",
          in: "header",
          required: false,
          schema: { type: "string" },
          description: "Accepted and ignored: there is no replay.",
        },
      ],
      responses: {
        200: {
          description: "Stream opened. It ends without a final event.",
          headers: {
            "X-Request-Id": { schema: uuid },
            "Cache-Control": {
              schema: {
                type: "string",
                enum: ["no-cache, no-store, no-transform"],
              },
            },
            "X-Accel-Buffering": { schema: { type: "string", enum: ["no"] } },
          },
          content: {
            "text/event-stream": {
              schema: { type: "string" },
              examples: {
                ready: {
                  summary: "First event",
                  value:
                    'event: ready\ndata: {"version":1,"timestamp":"2026-12-27T12:00:00.000Z","payload":{}}\n\n',
                },
                change: {
                  summary: "Glucose data changed",
                  value:
                    'event: glucose.changed\nid: 42\ndata: {"version":1,"timestamp":"2026-12-27T12:00:05.000Z","payload":{"revision":"42"}}\n\n',
                },
                heartbeat: {
                  summary: "Comment, to be ignored",
                  value: ": heartbeat\n\n",
                },
              },
            },
          },
        },
        401: unauthorized,
        406: problemResponse(406, "NOT_ACCEPTABLE", "Not Acceptable"),
        422: invalidInput,
        429: problemResponse(
          429,
          "STREAM_LIMIT_REACHED",
          "Too many streams in this session",
        ),
        ...commonFailures,
      },
    },
  },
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
          {
            pagination: object({
              nextCursor: { type: "string", nullable: true },
            }),
            revision: {
              ...revision,
              description:
                'Revision of the whole stream of the owner, whatever the filters, read in the same snapshot as this page; "0" before the first change. Decimal text that may exceed the safe integers of JavaScript: compare it as BigInt. Pages do not share a snapshot.',
            },
          },
        ),
        401: unauthorized,
        422: invalidInput,
        ...commonFailures,
      },
    },
  },
};
