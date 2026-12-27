CREATE TABLE glucose_sources (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    kind varchar(16) NOT NULL,
    source_key varchar(128) NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT glucose_sources_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_sources_kind_check CHECK (kind IN ('manual', 'xdrip'))
);
CREATE UNIQUE INDEX glucose_sources_owner_id_kind_source_key_key ON glucose_sources (owner_id, kind, source_key);
CREATE UNIQUE INDEX glucose_sources_owner_id_id_key ON glucose_sources (owner_id, id);

CREATE TABLE glucose_streams (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    revision bigint NOT NULL DEFAULT 0,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT glucose_streams_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_streams_revision_check CHECK (revision >= 0)
);
CREATE UNIQUE INDEX glucose_streams_owner_id_key ON glucose_streams (owner_id);

CREATE TABLE glucose_readings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    source_id uuid NOT NULL,
    external_id varchar(128) NOT NULL,
    measured_at timestamptz(3) NOT NULL,
    received_at timestamptz(3) NOT NULL,
    value numeric(12,4) NOT NULL,
    unit varchar(8) NOT NULL,
    trend varchar(32),
    notes varchar(500),
    actor_id uuid,
    revision bigint NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT glucose_readings_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_readings_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_readings_owner_id_source_id_fkey FOREIGN KEY (owner_id, source_id) REFERENCES glucose_sources(owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_readings_value_check CHECK (value > 0),
    CONSTRAINT glucose_readings_unit_check CHECK (unit IN ('mg/dL', 'mmol/L')),
    CONSTRAINT glucose_readings_revision_check CHECK (revision > 0)
);
CREATE UNIQUE INDEX glucose_readings_source_id_external_id_key ON glucose_readings (source_id, external_id);
CREATE UNIQUE INDEX glucose_readings_owner_id_revision_key ON glucose_readings (owner_id, revision);
CREATE UNIQUE INDEX glucose_readings_owner_id_id_key ON glucose_readings (owner_id, id);
CREATE INDEX glucose_readings_owner_id_measured_at_id_idx ON glucose_readings (owner_id, measured_at DESC, id DESC);

CREATE TABLE glucose_idempotency_keys (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    operation varchar(40) NOT NULL,
    key varchar(128) NOT NULL,
    body_hash bytea NOT NULL,
    reading_id uuid NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamptz(3) NOT NULL,
    CONSTRAINT glucose_idempotency_keys_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_idempotency_keys_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_idempotency_keys_owner_id_reading_id_fkey FOREIGN KEY (owner_id, reading_id) REFERENCES glucose_readings(owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_idempotency_keys_hash_check CHECK (octet_length(body_hash) = 32),
    CONSTRAINT glucose_idempotency_keys_time_check CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX glucose_idempotency_keys_actor_id_owner_id_operation_key_key ON glucose_idempotency_keys (actor_id, owner_id, operation, key);
