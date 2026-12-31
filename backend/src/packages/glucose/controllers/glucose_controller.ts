import type { Response } from "express";
import {
  accessExpiry,
  authenticatedSubject,
  unauthenticated,
} from "../../../infra/http/middlewares/authenticated_request.js";
import { invalidField } from "../../../infra/http/middlewares/identity_input.js";
import { HttpProblem } from "../../../infra/http/responses/http_problem.js";
import { success } from "../../../infra/http/responses/success.js";
import type {
  StreamOutcome,
  StreamSubscription,
} from "../../../shared/contracts/stream.js";
import { DependencyUnavailable } from "../../../shared/errors/dependency_unavailable.js";
import { adaptEntries } from "../adapters/xdrip/xdrip_entry_adapter.js";
import type { DeviceIdentity } from "../ports/glucose_credential.js";
import type { SourceActor } from "../ports/glucose_source.js";
import type { GlucoseMeasurement } from "../models/glucose_reading.js";
import type { GlucoseCredentialCreateService } from "../services/glucose_credential_create_service.js";
import type { GlucoseCredentialDeleteService } from "../services/glucose_credential_delete_service.js";
import type { GlucoseReadingIngestService } from "../services/glucose_reading_ingest_service.js";
import type { GlucoseSourceCreateService } from "../services/glucose_source_create_service.js";
import type { GlucoseSourceIndexService } from "../services/glucose_source_index_service.js";
import type { GlucoseCreateService } from "../services/glucose_create_service.js";
import type { GlucoseIndexService } from "../services/glucose_index_service.js";
import type { GlucoseSubscribeService } from "../services/glucose_subscribe_service.js";
import type { GlucoseSynchronizeService } from "../services/glucose_synchronize_service.js";

interface GlucoseServices {
  readonly synchronize: GlucoseSynchronizeService;
  readonly create: GlucoseCreateService;
  readonly index: GlucoseIndexService;
  readonly ingest: GlucoseReadingIngestService;
  readonly sourceCreate: GlucoseSourceCreateService;
  readonly sourceIndex: GlucoseSourceIndexService;
  readonly credentialCreate: GlucoseCredentialCreateService;
  readonly credentialDelete: GlucoseCredentialDeleteService;
  readonly subscribe: GlucoseSubscribeService;
}

/** Counts of one batch, for operational indicators. No clinical values. */
export interface IngestReport {
  readonly received: number;
  readonly stored: number;
  readonly duplicate: number;
  readonly conflict: number;
  readonly ignored: number;
  /** Entries with a special code (0 to 38); the name is kept from F3. */
  readonly sensorError: number;
  readonly specialStored: number;
  readonly specialDuplicate: number;
  readonly rejected: number;
}

export type ReportIngest = (
  report: IngestReport & { requestId: string; durationMs: number },
) => void;

function actor(res: Response): SourceActor {
  return {
    ...authenticatedSubject(res),
    requestId: String(res.locals.requestId),
  };
}

const sourceNotFound = () => new HttpProblem(404, "NOT_FOUND", "Not Found");
const sourceLimit = () =>
  new HttpProblem(409, "SOURCE_LIMIT_REACHED", "Active source limit reached");

const STREAM_RETRY_SECONDS = 30;
const streamLimit = () =>
  new HttpProblem(429, "STREAM_LIMIT_REACHED", "Stream limit reached", {
    "Retry-After": String(STREAM_RETRY_SECONDS),
  });

const SYNC_RETRY_SECONDS = 1;
const syncLimit = () =>
  new HttpProblem(429, "SYNC_LIMIT_REACHED", "Synchronization limit reached", {
    "Retry-After": String(SYNC_RETRY_SECONDS),
  });

/** Turns the response into a stream once the subscription is admitted. */
export type OpenResponseStream = (
  res: Response,
  subscription: StreamSubscription,
) => Promise<StreamOutcome>;

interface IndexInput {
  readonly limit: number;
  readonly cursor?: string;
  readonly from?: Date;
  readonly to?: Date;
}

interface SynchronizeInput {
  readonly limit: number;
  readonly cursor?: string;
}

export class GlucoseController {
  constructor(
    private readonly services: GlucoseServices,
    private readonly report: ReportIngest,
    private readonly openStream: OpenResponseStream,
  ) {}

  async ingest(res: Response, entries: readonly unknown[]): Promise<void> {
    const startedAt = performance.now();
    const device: DeviceIdentity = res.locals.device;
    const requestId = String(res.locals.requestId);
    const { measurements, states, ignored, rejected } = adaptEntries(entries);
    const result = await this.services.ingest.execute(
      device,
      measurements,
      states,
      requestId,
    );
    if (result.status === "revoked") {
      throw new HttpProblem(401, "UNAUTHENTICATED", "Authentication required");
    }
    const report = {
      received: entries.length,
      stored: result.stored,
      duplicate: result.duplicate,
      conflict: result.conflict,
      ignored,
      sensorError: states.length,
      specialStored: result.specialStored,
      specialDuplicate: result.specialDuplicate,
      rejected,
    };
    this.report({
      ...report,
      requestId,
      durationMs: Math.round(performance.now() - startedAt),
    });
    success(res, report);
  }

  async createSource(res: Response): Promise<void> {
    const result = await this.services.sourceCreate.execute(actor(res));
    if (result.status === "limit_reached") throw sourceLimit();
    res.status(201);
    success(res, {
      id: result.id,
      kind: "xdrip",
      createdAt: result.createdAt.toISOString(),
      secret: result.secret,
    });
  }

  async indexSources(res: Response): Promise<void> {
    const { userId } = authenticatedSubject(res);
    success(res, await this.services.sourceIndex.execute(userId));
  }

  async createCredential(res: Response, sourceId: string): Promise<void> {
    const result = await this.services.credentialCreate.execute(
      actor(res),
      sourceId,
    );
    if (result.status === "not_found") throw sourceNotFound();
    if (result.status === "limit_reached") throw sourceLimit();
    res.status(201);
    success(res, { secret: result.secret });
  }

  async deleteCredential(res: Response, sourceId: string): Promise<void> {
    if (!(await this.services.credentialDelete.execute(actor(res), sourceId))) {
      throw sourceNotFound();
    }
    res.status(204).end();
  }

  async create(
    res: Response,
    key: string,
    measurement: GlucoseMeasurement,
  ): Promise<void> {
    const result = await this.services.create.execute(
      authenticatedSubject(res).userId,
      key,
      measurement,
      String(res.locals.requestId),
    );
    if (result.status === "key_reused") {
      throw new HttpProblem(
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "Idempotency key reused",
      );
    }
    if (result.status === "external_id_conflict") {
      throw new HttpProblem(
        409,
        "EXTERNAL_ID_CONFLICT",
        "External identifier conflict",
      );
    }
    res.status(201);
    success(res, result.reading);
  }

  async index(res: Response, input: IndexInput): Promise<void> {
    const result = await this.services.index.execute(
      {
        ownerId: authenticatedSubject(res).userId,
        limit: input.limit,
        from: input.from ?? null,
        to: input.to ?? null,
      },
      input.cursor,
    );
    if (!result) throw invalidField("cursor", "invalid_cursor");
    success(res, result.items, {
      pagination: { nextCursor: result.nextCursor },
      revision: result.revision,
    });
  }

  async synchronize(res: Response, input: SynchronizeInput): Promise<void> {
    const result = await this.services.synchronize.execute(
      { ownerId: authenticatedSubject(res).userId, limit: input.limit },
      input.cursor,
    );
    if (result.status === "invalid_cursor") {
      throw new HttpProblem(400, "INVALID_CURSOR", "Invalid cursor");
    }
    if (result.status === "limit_reached") throw syncLimit();
    const meta = {
      pagination: { nextCursor: result.nextCursor },
      revision: result.revision,
      currentRevision: result.currentRevision,
      checkpoint: result.checkpoint,
    };
    success(res, result.items, meta);
  }

  async subscribe(res: Response): Promise<void> {
    const outcome = await this.services.subscribe.execute(
      { subject: authenticatedSubject(res), expiresAt: accessExpiry(res) },
      (subscription) => this.openStream(res, subscription),
    );
    switch (outcome) {
      case "opened":
      case "abandoned":
        return;
      case "unauthorized":
        throw unauthenticated();
      case "limit_reached":
        throw streamLimit();
      case "unavailable":
        throw new DependencyUnavailable();
    }
  }
}
