-- A revision is history: once written it is never changed or removed. The
-- application only inserts; this makes a stray UPDATE or DELETE (a script, a
-- console) fail instead of quietly rewriting the record. TRUNCATE is left
-- alone, for tests and a deliberate reset.
CREATE FUNCTION "app"."revisions_refuse_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'app.revisions is append-only: % refused', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "revisions_append_only"
  BEFORE UPDATE OR DELETE ON "app"."revisions"
  FOR EACH ROW EXECUTE FUNCTION "app"."revisions_refuse_change"();
