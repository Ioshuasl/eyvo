CREATE TABLE insulin_administrations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    external_id uuid NOT NULL,
    administered_at timestamptz(3) NOT NULL,
    insulin_type varchar(32) NOT NULL,
    dose numeric(12,4) NOT NULL,
    unit varchar(8) NOT NULL,
    method varchar(16) NOT NULL,
    route varchar(16),
    notes varchar(500),
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT insulin_administrations_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT insulin_administrations_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    -- PostgreSQL orders NaN above every number, so it must be excluded by name.
    CONSTRAINT insulin_administrations_dose_check CHECK (dose > 0 AND dose <> 'NaN'::numeric),
    CONSTRAINT insulin_administrations_unit_check CHECK (unit IN ('U')),
    CONSTRAINT insulin_administrations_insulin_type_check CHECK (insulin_type IN ('rapid_acting', 'short_acting', 'intermediate_acting', 'long_acting', 'premixed', 'other')),
    CONSTRAINT insulin_administrations_method_check CHECK (method IN ('pump', 'pen', 'syringe', 'other')),
    CONSTRAINT insulin_administrations_route_check CHECK (route IN ('subcutaneous', 'intramuscular', 'intravenous', 'other'))
);
CREATE UNIQUE INDEX insulin_administrations_owner_id_external_id_key ON insulin_administrations (owner_id, external_id);
CREATE UNIQUE INDEX insulin_administrations_owner_id_id_key ON insulin_administrations (owner_id, id);
CREATE INDEX insulin_administrations_owner_id_administered_at_id_idx ON insulin_administrations (owner_id, administered_at DESC, id DESC);

CREATE TABLE insulin_idempotency_keys (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    operation varchar(40) NOT NULL,
    key varchar(128) NOT NULL,
    body_hash bytea NOT NULL,
    administration_id uuid NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamptz(3) NOT NULL,
    CONSTRAINT insulin_idempotency_keys_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT insulin_idempotency_keys_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT insulin_idempotency_keys_owner_id_administration_id_fkey FOREIGN KEY (owner_id, administration_id) REFERENCES insulin_administrations(owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT insulin_idempotency_keys_hash_check CHECK (octet_length(body_hash) = 32),
    CONSTRAINT insulin_idempotency_keys_time_check CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX insulin_idempotency_keys_actor_id_owner_id_operation_key_key ON insulin_idempotency_keys (actor_id, owner_id, operation, key);
