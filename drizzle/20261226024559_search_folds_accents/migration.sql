-- Written by hand (ADR-0012). The one rule for taking the accents off a name,
-- for searching: decompose, drop the combining marks (U+0300–U+036F), đ is d,
-- then lowercase. Lowercasing last leaves only ASCII letters to lowercase, so
-- the database's locale does not matter. IMMUTABLE, so an index could use it.
CREATE FUNCTION "app"."fold"(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN lower(translate(regexp_replace(normalize(value, NFD), '[\u0300-\u036f]', '', 'g'), 'đĐ', 'dd'));
--> statement-breakpoint
-- Names are kept in NFC from now on, so a word searched as written matches
-- whatever keyboard typed the name. Encoding is not content: these updates
-- leave no revision, and updated_at is not touched.
UPDATE "app"."people" SET "surname" = normalize("surname", NFC) WHERE "surname" IS NOT NFC NORMALIZED;
--> statement-breakpoint
UPDATE "app"."person_names" SET "value" = normalize("value", NFC) WHERE "value" IS NOT NFC NORMALIZED;
--> statement-breakpoint
UPDATE "app"."person_names" SET "han_value" = normalize("han_value", NFC) WHERE "han_value" IS NOT NFC NORMALIZED;
