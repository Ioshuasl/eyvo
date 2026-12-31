-- Shared, curated catalog: no table here has an owner or holds private data.
CREATE TABLE nutrition_sources (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name varchar(200) NOT NULL,
    version varchar(64) NOT NULL,
    reference varchar(500) NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT nutrition_sources_name_check CHECK (name <> '' AND name = btrim(name)),
    CONSTRAINT nutrition_sources_version_check CHECK (version <> '' AND version = btrim(version)),
    CONSTRAINT nutrition_sources_reference_check CHECK (reference <> '' AND reference = btrim(reference))
);
CREATE UNIQUE INDEX nutrition_sources_name_version_key ON nutrition_sources (name, version);

CREATE TABLE nutrition_foods (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id uuid NOT NULL,
    external_code varchar(64) NOT NULL,
    name varchar(200) NOT NULL,
    -- "C" keeps the page order independent of the locale of the server.
    search_name text COLLATE "C" NOT NULL,
    category varchar(40),
    status varchar(16) NOT NULL DEFAULT 'draft',
    published_at timestamptz(3),
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT nutrition_foods_source_id_fkey FOREIGN KEY (source_id) REFERENCES nutrition_sources(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT nutrition_foods_external_code_check CHECK (external_code <> '' AND external_code = btrim(external_code)),
    CONSTRAINT nutrition_foods_name_check CHECK (name <> '' AND name = btrim(name)),
    -- Same normalization as normalizeSearch, in the nutrition package. The spaces
    -- are those of \s in JavaScript: \s in PostgreSQL depends on the locale.
    CONSTRAINT nutrition_foods_search_name_check CHECK (
        search_name <> ''
        AND search_name = btrim(regexp_replace(
            lower(regexp_replace(normalize(name, NFD), '[\u0300-\u036f]', '', 'g')),
            '[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g'
        ))
    ),
    CONSTRAINT nutrition_foods_category_check CHECK (category ~ '^[a-z][a-z0-9_]{0,39}$'),
    CONSTRAINT nutrition_foods_status_check CHECK (status IN ('draft', 'published', 'withdrawn')),
    CONSTRAINT nutrition_foods_publication_check CHECK ((status = 'draft') = (published_at IS NULL))
);
CREATE UNIQUE INDEX nutrition_foods_source_id_external_code_key ON nutrition_foods (source_id, external_code);
CREATE INDEX nutrition_foods_published_search_name_id_idx ON nutrition_foods (search_name, id) WHERE status = 'published';

CREATE TABLE nutrition_nutrients (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code varchar(40) NOT NULL,
    name varchar(120) NOT NULL,
    unit varchar(8) NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT nutrition_nutrients_code_check CHECK (code ~ '^[a-z][a-z0-9_]{0,39}$'),
    CONSTRAINT nutrition_nutrients_name_check CHECK (name <> '' AND name = btrim(name)),
    CONSTRAINT nutrition_nutrients_unit_check CHECK (unit IN ('kcal', 'kJ', 'g', 'mg', 'ug'))
);
CREATE UNIQUE INDEX nutrition_nutrients_code_key ON nutrition_nutrients (code);

CREATE TABLE nutrition_food_nutrients (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    food_id uuid NOT NULL,
    nutrient_id uuid NOT NULL,
    -- NULL means unknown, which is different from a measured zero.
    -- No typmod: numeric(12,4) would silently round excess decimal places.
    amount_per_100g numeric,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT nutrition_food_nutrients_food_id_fkey FOREIGN KEY (food_id) REFERENCES nutrition_foods(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT nutrition_food_nutrients_nutrient_id_fkey FOREIGN KEY (nutrient_id) REFERENCES nutrition_nutrients(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    -- NaN and Infinity sort above every number, so the upper bound excludes them.
    CONSTRAINT nutrition_food_nutrients_amount_per_100g_check CHECK (amount_per_100g >= 0 AND amount_per_100g < 100000000 AND scale(amount_per_100g) <= 4)
);
CREATE UNIQUE INDEX nutrition_food_nutrients_food_id_nutrient_id_key ON nutrition_food_nutrients (food_id, nutrient_id);

CREATE TABLE nutrition_food_measures (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    food_id uuid NOT NULL,
    source_id uuid NOT NULL,
    kind varchar(16) NOT NULL,
    label varchar(120) NOT NULL,
    weight_grams numeric NOT NULL,
    evidence varchar(500) NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT nutrition_food_measures_food_id_fkey FOREIGN KEY (food_id) REFERENCES nutrition_foods(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT nutrition_food_measures_source_id_fkey FOREIGN KEY (source_id) REFERENCES nutrition_sources(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT nutrition_food_measures_kind_check CHECK (kind IN ('portion', 'household')),
    CONSTRAINT nutrition_food_measures_label_check CHECK (label <> '' AND label = btrim(label)),
    CONSTRAINT nutrition_food_measures_weight_grams_check CHECK (weight_grams > 0 AND weight_grams < 100000 AND scale(weight_grams) <= 3),
    CONSTRAINT nutrition_food_measures_evidence_check CHECK (evidence <> '' AND evidence = btrim(evidence))
);
CREATE UNIQUE INDEX nutrition_food_measures_food_id_label_key ON nutrition_food_measures (food_id, label);
