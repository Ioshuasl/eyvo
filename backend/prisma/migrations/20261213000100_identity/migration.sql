CREATE TYPE user_status AS ENUM ('active', 'disabled');

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email_normalized varchar(254) NOT NULL,
    status user_status NOT NULL DEFAULT 'active',
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT users_email_normalized_key UNIQUE (email_normalized),
    CONSTRAINT users_time_check CHECK (updated_at >= created_at)
);

CREATE TABLE credentials (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    password_hash text NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    changed_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT credentials_user_id_key UNIQUE (user_id),
    CONSTRAINT credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT credentials_time_check CHECK (changed_at >= created_at)
);

CREATE TABLE sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamptz(3) NOT NULL,
    revoked_at timestamptz(3),
    CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT sessions_time_check CHECK (expires_at > created_at AND revoked_at >= created_at)
);
CREATE INDEX sessions_user_id_expires_at_idx ON sessions (user_id, expires_at);
CREATE INDEX sessions_user_id_created_at_id_idx ON sessions (user_id, created_at DESC, id DESC);

CREATE TABLE refresh_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL,
    token_hash bytea NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamptz(3) NOT NULL,
    used_at timestamptz(3),
    revoked_at timestamptz(3),
    CONSTRAINT refresh_tokens_token_hash_key UNIQUE (token_hash),
    CONSTRAINT refresh_tokens_session_id_fkey FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT refresh_tokens_digest_check CHECK (octet_length(token_hash) = 32),
    CONSTRAINT refresh_tokens_time_check CHECK (
        expires_at > created_at
        AND (used_at IS NULL OR (used_at >= created_at AND used_at < expires_at))
        AND (revoked_at IS NULL OR revoked_at >= created_at)
        AND (used_at IS NULL OR revoked_at IS NULL OR revoked_at >= used_at)
    )
);
CREATE INDEX refresh_tokens_session_id_expires_at_idx ON refresh_tokens (session_id, expires_at);
CREATE UNIQUE INDEX refresh_tokens_one_unspent_per_session
    ON refresh_tokens (session_id) WHERE used_at IS NULL AND revoked_at IS NULL;

CREATE TABLE security_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type varchar(40) NOT NULL,
    actor_id uuid,
    session_id uuid,
    request_id uuid NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT security_events_type_check CHECK (
        event_type IN ('session.created', 'session.logout', 'session.revoked', 'refresh.reused')
    )
);
CREATE INDEX security_events_session_id_created_at_idx ON security_events (session_id, created_at);
