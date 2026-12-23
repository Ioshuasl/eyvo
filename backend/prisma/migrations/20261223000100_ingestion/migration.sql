-- F3: xDrip credentials, ingestion conflicts and transactional outbox. Additive only.
-- Readings stored before this migration receive no events (no backfill).
CREATE UNIQUE INDEX glucose_streams_owner_id_id_key ON glucose_streams (owner_id, id);

CREATE TABLE glucose_source_credentials (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    source_id uuid NOT NULL,
    token_hash bytea NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at timestamptz(3),
    CONSTRAINT glucose_source_credentials_owner_id_source_id_fkey FOREIGN KEY (owner_id, source_id) REFERENCES glucose_sources(owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_source_credentials_hash_check CHECK (octet_length(token_hash) = 32),
    CONSTRAINT glucose_source_credentials_time_check CHECK (revoked_at >= created_at)
);
CREATE UNIQUE INDEX glucose_source_credentials_token_hash_key ON glucose_source_credentials (token_hash);
CREATE INDEX glucose_source_credentials_owner_id_source_id_idx ON glucose_source_credentials (owner_id, source_id);
CREATE UNIQUE INDEX glucose_source_credentials_active_key ON glucose_source_credentials (source_id) WHERE revoked_at IS NULL;

CREATE TABLE glucose_ingest_conflicts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    source_id uuid NOT NULL,
    external_id varchar(128) NOT NULL,
    content_hash bytea NOT NULL,
    value numeric(12,4) NOT NULL,
    unit varchar(8) NOT NULL,
    trend varchar(32),
    received_at timestamptz(3) NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT glucose_ingest_conflicts_owner_id_source_id_fkey FOREIGN KEY (owner_id, source_id) REFERENCES glucose_sources(owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_ingest_conflicts_hash_check CHECK (octet_length(content_hash) = 32),
    CONSTRAINT glucose_ingest_conflicts_value_check CHECK (value > 0),
    CONSTRAINT glucose_ingest_conflicts_unit_check CHECK (unit IN ('mg/dL', 'mmol/L'))
);
CREATE UNIQUE INDEX glucose_ingest_conflicts_source_id_external_id_content_hash_key ON glucose_ingest_conflicts (source_id, external_id, content_hash);

CREATE TABLE glucose_outbox_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type varchar(64) NOT NULL,
    schema_version integer NOT NULL,
    owner_id uuid NOT NULL,
    reading_id uuid NOT NULL,
    stream_id uuid NOT NULL,
    stream_version bigint NOT NULL,
    correlation_id uuid NOT NULL,
    occurred_at timestamptz(3) NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT glucose_outbox_events_owner_id_reading_id_fkey FOREIGN KEY (owner_id, reading_id) REFERENCES glucose_readings(owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_outbox_events_owner_id_stream_id_fkey FOREIGN KEY (owner_id, stream_id) REFERENCES glucose_streams(owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_outbox_events_version_check CHECK (schema_version > 0 AND stream_version > 0)
);
CREATE UNIQUE INDEX glucose_outbox_events_reading_id_type_key ON glucose_outbox_events (reading_id, type);

CREATE TABLE glucose_outbox_deliveries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id uuid NOT NULL,
    consumer varchar(64) NOT NULL,
    status varchar(16) NOT NULL DEFAULT 'pending',
    attempts integer NOT NULL DEFAULT 0,
    publish_failures integer NOT NULL DEFAULT 0,
    reprocess_count integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz(3) NOT NULL,
    lease_token uuid,
    lease_until timestamptz(3),
    published_at timestamptz(3),
    processed_at timestamptz(3),
    failed_at timestamptz(3),
    error_code varchar(64),
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT glucose_outbox_deliveries_event_id_fkey FOREIGN KEY (event_id) REFERENCES glucose_outbox_events(id) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT glucose_outbox_deliveries_status_check CHECK (status IN ('pending', 'published', 'processed', 'failed')),
    CONSTRAINT glucose_outbox_deliveries_processed_check CHECK ((status = 'processed') = (processed_at IS NOT NULL)),
    CONSTRAINT glucose_outbox_deliveries_failed_check CHECK ((status = 'failed') = (failed_at IS NOT NULL))
);
CREATE UNIQUE INDEX glucose_outbox_deliveries_event_id_consumer_key ON glucose_outbox_deliveries (event_id, consumer);
CREATE INDEX glucose_outbox_deliveries_status_next_attempt_at_idx ON glucose_outbox_deliveries (status, next_attempt_at);

-- Issuing and revoking integration credentials are audited (document 10).
ALTER TABLE security_events DROP CONSTRAINT security_events_type_check;
ALTER TABLE security_events ADD CONSTRAINT security_events_type_check CHECK (
    event_type IN ('session.created', 'session.logout', 'session.revoked', 'refresh.reused',
                   'glucose_credential.issued', 'glucose_credential.revoked')
);
