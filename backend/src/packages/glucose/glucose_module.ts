import { randomBytes } from "node:crypto";
import type { RequestHandler, Router } from "express";
import type { DatabaseSession } from "../../infra/database/database.js";
import type { StreamPublisher } from "../../shared/contracts/stream.js";
import type { Clock } from "../../shared/types/clock.js";
import type { RecordSecurityEvent } from "../audit/audit_public.js";
import type { AccessVerification } from "../auth/auth_public.js";
import type { UserStatus } from "../user/user_public.js";
import { credentialSecrets } from "./adapters/credential_secrets.js";
import { parseChange } from "./adapters/glucose_change_parser.js";
import { SignedGlucoseCursor } from "./adapters/signed_glucose_cursor.js";
import { SignedSyncCursor } from "./adapters/signed_sync_cursor.js";
import { xdripAuthentication } from "./adapters/xdrip/xdrip_authentication.js";
import { readXdripLimits } from "./adapters/xdrip/xdrip_limits.js";
import {
  GlucoseController,
  type OpenResponseStream,
  type ReportIngest,
} from "./controllers/glucose_controller.js";
import { glucoseEndpoint } from "./endpoints/glucose_endpoint.js";
import { GlucoseChannels } from "./models/glucose_channel.js";
import type {
  ChangeNotifier,
  DeliveryQueue,
} from "./ports/glucose_delivery.js";
import type {
  GlucoseIngestTransaction,
  GlucoseIngestWork,
} from "./ports/glucose_ingest.js";
import type { GlucoseSnapshotWork } from "./ports/glucose_page.js";
import type {
  GlucoseSourceTransaction,
  GlucoseSourceWork,
} from "./ports/glucose_source.js";
import type { GlucoseSyncWork } from "./ports/glucose_sync.js";
import type { GlucoseTransaction, GlucoseWork } from "./ports/glucose_write.js";
import { GlucoseConflictCreateRepository } from "./repositories/glucose_conflict_create_repository.js";
import { GlucoseCredentialCreateRepository } from "./repositories/glucose_credential_create_repository.js";
import { GlucoseCredentialDeleteRepository } from "./repositories/glucose_credential_delete_repository.js";
import { GlucoseCredentialFindRepository } from "./repositories/glucose_credential_find_repository.js";
import { GlucoseCredentialShowRepository } from "./repositories/glucose_credential_show_repository.js";
import { GlucoseDeliveryBeginRepository } from "./repositories/glucose_delivery_begin_repository.js";
import { GlucoseDeliveryCompleteRepository } from "./repositories/glucose_delivery_complete_repository.js";
import { GlucoseDeliveryExhaustRepository } from "./repositories/glucose_delivery_exhaust_repository.js";
import { GlucoseDeliveryFailRepository } from "./repositories/glucose_delivery_fail_repository.js";
import { GlucoseDeliveryRequeueRepository } from "./repositories/glucose_delivery_requeue_repository.js";
import { GlucoseDeliveryRetryRepository } from "./repositories/glucose_delivery_retry_repository.js";
import { GlucoseEventCreateRepository } from "./repositories/glucose_event_create_repository.js";
import { GlucoseIdempotencyFindRepository } from "./repositories/glucose_idempotency_find_repository.js";
import { GlucoseIdempotencySaveRepository } from "./repositories/glucose_idempotency_save_repository.js";
import { GlucoseOutboxClaimRepository } from "./repositories/glucose_outbox_claim_repository.js";
import { GlucoseOutboxDeleteRepository } from "./repositories/glucose_outbox_delete_repository.js";
import { GlucoseOutboxPublishRepository } from "./repositories/glucose_outbox_publish_repository.js";
import { GlucoseOutboxReleaseRepository } from "./repositories/glucose_outbox_release_repository.js";
import { GlucoseOutboxShowRepository } from "./repositories/glucose_outbox_show_repository.js";
import { GlucoseReadingCreateRepository } from "./repositories/glucose_reading_create_repository.js";
import { GlucoseReadingFindRepository } from "./repositories/glucose_reading_find_repository.js";
import { GlucoseReadingImportRepository } from "./repositories/glucose_reading_import_repository.js";
import { GlucoseReadingIndexRepository } from "./repositories/glucose_reading_index_repository.js";
import { GlucoseReadingMatchRepository } from "./repositories/glucose_reading_match_repository.js";
import { GlucoseReadingShowRepository } from "./repositories/glucose_reading_show_repository.js";
import { GlucoseReadingSynchronizeRepository } from "./repositories/glucose_reading_synchronize_repository.js";
import { GlucoseSensorStateCreateRepository } from "./repositories/glucose_sensor_state_create_repository.js";
import { GlucoseSourceCreateRepository } from "./repositories/glucose_source_create_repository.js";
import { GlucoseSourceEnsureRepository } from "./repositories/glucose_source_ensure_repository.js";
import { GlucoseSourceIndexRepository } from "./repositories/glucose_source_index_repository.js";
import { GlucoseSourceShowRepository } from "./repositories/glucose_source_show_repository.js";
import { GlucoseStreamAdvanceRepository } from "./repositories/glucose_stream_advance_repository.js";
import { GlucoseStreamIndexRepository } from "./repositories/glucose_stream_index_repository.js";
import { GlucoseStreamLockRepository } from "./repositories/glucose_stream_lock_repository.js";
import { GlucoseStreamShowRepository } from "./repositories/glucose_stream_show_repository.js";
import { GlucoseChangeForwardService } from "./services/glucose_change_forward_service.js";
import { GlucoseCreateService } from "./services/glucose_create_service.js";
import { GlucoseCredentialAuthenticateService } from "./services/glucose_credential_authenticate_service.js";
import { GlucoseCredentialCreateService } from "./services/glucose_credential_create_service.js";
import { GlucoseCredentialDeleteService } from "./services/glucose_credential_delete_service.js";
import { GlucoseDeliveryProcessService } from "./services/glucose_delivery_process_service.js";
import { GlucoseIndexService } from "./services/glucose_index_service.js";
import {
  GlucoseOutboxDispatchService,
  type DispatchSettings,
} from "./services/glucose_outbox_dispatch_service.js";
import { GlucoseReadingIngestService } from "./services/glucose_reading_ingest_service.js";
import { GlucoseSourceCreateService } from "./services/glucose_source_create_service.js";
import { GlucoseSourceIndexService } from "./services/glucose_source_index_service.js";
import { GlucoseSubscribeService } from "./services/glucose_subscribe_service.js";
import { GlucoseSynchronizeService } from "./services/glucose_synchronize_service.js";

export type { OpenResponseStream, ReportIngest };

/** Below the 4 connections of the pool, so that synchronizing never takes all. */
const SYNC_LIMITS = { total: 3, perOwner: 2 };

type GlucoseReadWork = GlucoseSnapshotWork & GlucoseSyncWork;
/** Serves both read ports; each service only knows its own. */
type GlucoseReadSnapshot = <T>(
  read: (work: GlucoseReadWork) => Promise<T>,
) => Promise<T>;

export function createGlucosePorts(db: DatabaseSession): GlucoseWork {
  const lock = new GlucoseStreamLockRepository(db);
  const findKey = new GlucoseIdempotencyFindRepository(db);
  const show = new GlucoseReadingShowRepository(db);
  const source = new GlucoseSourceEnsureRepository(db);
  const find = new GlucoseReadingFindRepository(db);
  const advance = new GlucoseStreamAdvanceRepository(db);
  const create = new GlucoseReadingCreateRepository(db);
  const events = new GlucoseEventCreateRepository(db);
  const saveKey = new GlucoseIdempotencySaveRepository(db);
  return {
    lockStream: (ownerId, now) => lock.execute(ownerId, now),
    findKey: (scope) => findKey.execute(scope),
    showReading: (ownerId, id) => show.execute(ownerId, id),
    ensureManualSource: (ownerId, now) => source.execute(ownerId, now),
    findReading: (sourceId, externalId) => find.execute(sourceId, externalId),
    advanceStream: (ownerId, count) => advance.execute(ownerId, count),
    createReading: (reading) => create.execute(reading),
    createEvents: (list, now) => events.execute(list, now),
    saveKey: (scope, record, now) => saveKey.execute(scope, record, now),
  };
}

export function createGlucoseIngestPorts(
  db: DatabaseSession,
): GlucoseIngestWork {
  const lock = new GlucoseStreamLockRepository(db);
  const credential = new GlucoseCredentialShowRepository(db);
  const match = new GlucoseReadingMatchRepository(db);
  const advance = new GlucoseStreamAdvanceRepository(db);
  const readings = new GlucoseReadingImportRepository(db);
  const conflicts = new GlucoseConflictCreateRepository(db);
  const states = new GlucoseSensorStateCreateRepository(db);
  const events = new GlucoseEventCreateRepository(db);
  return {
    lockStream: (ownerId, now) => lock.execute(ownerId, now),
    isCredentialActive: (id) => credential.execute(id),
    matchReadings: (sourceId, ids) => match.execute(sourceId, ids),
    advanceStream: (ownerId, count) => advance.execute(ownerId, count),
    importReadings: (list) => readings.execute(list),
    saveConflicts: (list) => conflicts.execute(list),
    saveSensorStates: (list) => states.execute(list),
    createEvents: (list, now) => events.execute(list, now),
  };
}

export function createGlucoseSourcePorts(
  db: DatabaseSession,
  audit: RecordSecurityEvent,
): GlucoseSourceWork {
  const lock = new GlucoseStreamLockRepository(db);
  const index = new GlucoseSourceIndexRepository(db);
  const source = new GlucoseSourceCreateRepository(db);
  const show = new GlucoseSourceShowRepository(db);
  const create = new GlucoseCredentialCreateRepository(db);
  const revoke = new GlucoseCredentialDeleteRepository(db);
  return {
    lockStream: (ownerId, now) => lock.execute(ownerId, now),
    indexSources: (ownerId) => index.execute(ownerId),
    hasSource: (ownerId, sourceId) => show.execute(ownerId, sourceId),
    createSource: (ownerId, now) => source.execute(ownerId, now),
    createCredential: (ownerId, sourceId, hash, now) =>
      create.execute(ownerId, sourceId, hash, now),
    revokeCredential: (ownerId, sourceId, now) =>
      revoke.execute(ownerId, sourceId, now),
    record: (eventType, actor, resource, createdAt) =>
      audit({
        eventType,
        resourceId: resource.sourceId,
        ...(resource.credentialId
          ? { credentialId: resource.credentialId }
          : {}),
        actorId: actor.userId,
        sessionId: actor.sessionId,
        requestId: actor.requestId,
        createdAt,
      }),
  };
}

export function createGlucoseSnapshotPorts(
  db: DatabaseSession,
): GlucoseReadWork {
  const readings = new GlucoseReadingIndexRepository(db);
  const changes = new GlucoseReadingSynchronizeRepository(db);
  const stream = new GlucoseStreamShowRepository(db);
  return {
    synchronizeReadings: (ownerId, range, take) =>
      changes.execute(ownerId, range, take),
    indexReadings: (scope, take, after) => readings.execute(scope, take, after),
    showRevision: (ownerId) => stream.execute(ownerId),
  };
}

/** Announcement of changes to the owners listening in this process. */
export function createGlucoseSubscription(
  db: DatabaseSession,
  options: {
    readonly access: AccessVerification;
    readonly publisher: StreamPublisher;
    readonly clock: Clock;
    readonly onError: (error: unknown) => void;
  },
) {
  const channels = new GlucoseChannels();
  const streams = new GlucoseStreamIndexRepository(db);
  const findStreams = (ownerIds: readonly string[]) =>
    streams.execute(ownerIds);
  const forwarding = new GlucoseChangeForwardService(
    channels,
    findStreams,
    options.publisher,
    options.onError,
  );
  return {
    subscribe: new GlucoseSubscribeService(
      options.access,
      channels,
      findStreams,
      options.clock,
    ),
    /** Returns false when the message is not a valid notification. */
    receive(message: string): boolean {
      const change = parseChange(message);
      if (change) void forwarding.execute(change);
      return change !== null;
    },
  };
}

export interface GlucoseModuleOptions {
  readonly transaction: GlucoseTransaction;
  readonly snapshot: GlucoseReadSnapshot;
  readonly ingestTransaction: GlucoseIngestTransaction;
  readonly sourceTransaction: GlucoseSourceTransaction;
  readonly authenticate: RequestHandler;
  readonly ownerStatus: (ownerId: string) => Promise<UserStatus | null>;
  readonly env: NodeJS.ProcessEnv;
  readonly report: ReportIngest;
  readonly subscribe: GlucoseSubscribeService;
  readonly openStream: OpenResponseStream;
  readonly clock: Clock;
}

export function createGlucoseModule(
  db: DatabaseSession,
  options: GlucoseModuleOptions,
): Router {
  const { clock } = options;
  const sources = new GlucoseSourceIndexRepository(db);
  const credential = new GlucoseCredentialFindRepository(db);
  const devices = new GlucoseCredentialAuthenticateService(
    {
      find: (hash) => credential.execute(hash),
      ownerStatus: options.ownerStatus,
    },
    credentialSecrets,
  );
  const controller = new GlucoseController(
    {
      create: new GlucoseCreateService(options.transaction, clock),
      index: new GlucoseIndexService(
        options.snapshot,
        new SignedGlucoseCursor(randomBytes(32)),
        clock,
      ),
      synchronize: new GlucoseSynchronizeService(
        options.snapshot,
        new SignedSyncCursor(randomBytes(32)),
        SYNC_LIMITS,
        clock,
      ),
      ingest: new GlucoseReadingIngestService(options.ingestTransaction, clock),
      sourceCreate: new GlucoseSourceCreateService(
        options.sourceTransaction,
        credentialSecrets,
        clock,
      ),
      sourceIndex: new GlucoseSourceIndexService((ownerId) =>
        sources.execute(ownerId),
      ),
      credentialCreate: new GlucoseCredentialCreateService(
        options.sourceTransaction,
        credentialSecrets,
        clock,
      ),
      credentialDelete: new GlucoseCredentialDeleteService(
        options.sourceTransaction,
        clock,
      ),
      subscribe: options.subscribe,
    },
    options.report,
    options.openStream,
  );
  return glucoseEndpoint(
    controller,
    options.authenticate,
    xdripAuthentication(
      (header) => devices.execute(header),
      credentialSecrets,
      readXdripLimits(options.env),
      clock,
    ),
  );
}

/** Outbox use cases of the worker process. */
export function createGlucoseDelivery(
  db: DatabaseSession,
  queue: DeliveryQueue,
  notifier: ChangeNotifier,
  settings: DispatchSettings,
  clock: Clock,
) {
  const claim = new GlucoseOutboxClaimRepository(db);
  const publish = new GlucoseOutboxPublishRepository(db);
  const release = new GlucoseOutboxReleaseRepository(db);
  const begin = new GlucoseDeliveryBeginRepository(db);
  const exhaust = new GlucoseDeliveryExhaustRepository(db);
  const complete = new GlucoseDeliveryCompleteRepository(db);
  const retry = new GlucoseDeliveryRetryRepository(db);
  const fail = new GlucoseDeliveryFailRepository(db);
  const stats = new GlucoseOutboxShowRepository(db);
  const purge = new GlucoseOutboxDeleteRepository(db);
  const dispatch = new GlucoseOutboxDispatchService(
    {
      claim: (now, take, token, until) =>
        claim.execute(now, take, token, until),
      markPublished: (ids, token, now, at) =>
        publish.execute(ids, token, now, at),
      release: (ids, token, at) => release.execute(ids, token, at),
    },
    queue,
    settings,
    clock,
  );
  const processing = new GlucoseDeliveryProcessService(
    {
      begin: (id, admission) => begin.execute(id, admission),
      exhaust: (id, now, max) => exhaust.execute(id, now, max),
      complete: (id, token, now) => complete.execute(id, token, now),
      retry: (id, token, at, code) => retry.execute(id, token, at, code),
      fail: (id, token, now, code) => fail.execute(id, token, now, code),
    },
    notifier,
    settings.reconcileMs,
    settings.leaseMs,
    clock,
  );
  return {
    dispatch: () => dispatch.execute(),
    process: (id: string) => processing.execute(id),
    stats: () => stats.execute(clock()),
    purge: (before: Date, take: number) => purge.execute(before, take),
  };
}

export function requeueGlucoseDeliveries(
  db: DatabaseSession,
  now: Date,
): Promise<string[]> {
  return new GlucoseDeliveryRequeueRepository(db).execute(now);
}
