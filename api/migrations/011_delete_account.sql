-- When somebody's account is deleted, their email leaves the audit log. That is the only change
-- it allows: who did what, and when, stays, under a number instead of an address.
CREATE OR REPLACE FUNCTION audit_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE gone CONSTANT text := '^deleted account [0-9]+$';
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.id, NEW.at, NEW.user_id, NEW.business_id, NEW.action, NEW.detail)
         IS NOT DISTINCT FROM (OLD.id, OLD.at, OLD.user_id, OLD.business_id, OLD.action, OLD.detail)
     AND (NEW.email = OLD.email OR NEW.email ~ gone)
     AND (NEW.target IS NOT DISTINCT FROM OLD.target OR NEW.target ~ gone)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'the audit log cannot be changed';
END $$;
