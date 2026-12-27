-- F3.1: special sensor codes, ownership of delivery attempts and audited resource. Additive only.

-- xDrip "sgv" codes below 39. The upload carries no state field, so the meaning
-- is not determined here: the code is kept as received, never as a reading.
CREATE TABLE glucose_sensor_states (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    source_id uuid NOT NULL,
    external_id varchar(128) NOT NULL,
    measured_at timestamptz(3) NOT NULL,
    code integer NOT NULL,
    classification varchar(16) NOT NULL,
    device varchar(128),
    trend varchar(32),
    received_at timestamptz(3) NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT glucose_sensor_states_owner_id_source_id_fkey FOREIGN KEY (owner_id, source_id) REFERENCES glucose_sources(owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT glucose_sensor_states_code_check CHECK (code >= 0 AND code <= 38),
    CONSTRAINT glucose_sensor_states_classification_check CHECK (classification IN ('ambiguous', 'undetermined'))
);
CREATE UNIQUE INDEX glucose_sensor_states_source_id_external_id_code_key ON glucose_sensor_states (source_id, external_id, code);

-- Fencing of the consumer attempt. Existing deliveries stay unowned (NULL).
ALTER TABLE glucose_outbox_deliveries ADD COLUMN attempt_token uuid;
ALTER TABLE glucose_outbox_deliveries ADD COLUMN attempt_expires_at timestamptz(3);

-- Opaque references of what a security event affected. Older rows stay NULL.
ALTER TABLE security_events ADD COLUMN resource_id uuid;
ALTER TABLE security_events ADD COLUMN credential_id uuid;
ALTER TABLE security_events DROP CONSTRAINT security_events_type_check;
ALTER TABLE security_events ADD CONSTRAINT security_events_type_check CHECK (
    event_type IN ('session.created', 'session.logout', 'session.revoked', 'refresh.reused',
                   'glucose_source.created', 'glucose_credential.issued', 'glucose_credential.revoked')
);
