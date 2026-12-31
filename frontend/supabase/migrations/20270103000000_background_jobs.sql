-- =====================================================================
-- ACREDIA-STELLAR — BACKGROUND JOBS AND SAVED ERRORS (IDEMPOTENT)
-- ADR 0014
-- =====================================================================
--   1. Queue: a job whose run died is handed out again instead of staying
--      'processing' forever, and a notice nobody needs any more is 'skipped'.
--   2. A lock per scheduled job, so two runs never overlap.
--   3. app_errors: server errors, grouped, readable by the service role only.
--   4. A purge, because finished jobs hold email addresses.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Queue
-- ---------------------------------------------------------------------
ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_status_check;
ALTER TABLE public.jobs ADD CONSTRAINT jobs_status_check
    CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'skipped'));

CREATE INDEX IF NOT EXISTS idx_jobs_processing_locked_at
    ON public.jobs (locked_at)
    WHERE status = 'processing';

-- The claim counts the attempt, so callers must not count it again.
CREATE OR REPLACE FUNCTION public.next_job(
    queue_name text,
    worker_id  text DEFAULT NULL
)
RETURNS SETOF public.jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_job_id uuid;
BEGIN
    -- Ten minutes is twice the longest a run can last on the host.
    UPDATE public.jobs
    SET status     = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END,
        error_log  = 'The run was interrupted before it finished.',
        locked_at  = NULL,
        locked_by  = NULL,
        updated_at = NOW()
    WHERE name = queue_name
      AND status = 'processing'
      AND (locked_at IS NULL OR locked_at < NOW() - INTERVAL '10 minutes');

    SELECT id INTO v_job_id
    FROM public.jobs
    WHERE status = 'pending'
      AND run_at <= NOW()
      AND name = queue_name
      AND attempts < max_attempts
    ORDER BY run_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF v_job_id IS NOT NULL THEN
        UPDATE public.jobs
        SET status     = 'processing',
            locked_at  = NOW(),
            locked_by  = COALESCE(worker_id, 'worker'),
            attempts   = attempts + 1,
            updated_at = NOW()
        WHERE id = v_job_id;

        RETURN QUERY SELECT * FROM public.jobs WHERE id = v_job_id;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------
-- 2. One lock per scheduled job (the table the TTL keeper already uses)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_job_lock(p_job_name text, p_run_id uuid, p_seconds integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE updated_count integer;
BEGIN
    INSERT INTO public.ttl_keeper_lock(job_name) VALUES (p_job_name)
    ON CONFLICT (job_name) DO NOTHING;
    UPDATE public.ttl_keeper_lock
       SET owner_run_id = p_run_id, locked_until = now() + make_interval(secs => p_seconds)
     WHERE job_name = p_job_name AND locked_until <= now();
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    RETURN updated_count = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_job_lock(p_job_name text, p_run_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    UPDATE public.ttl_keeper_lock SET owner_run_id = NULL, locked_until = now()
    WHERE job_name = p_job_name AND owner_run_id = p_run_id;
$$;

-- ---------------------------------------------------------------------
-- 3. Saved errors
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_errors (
    fingerprint   text PRIMARY KEY,
    message       text NOT NULL,
    stack         text,
    context       jsonb NOT NULL DEFAULT '{}'::jsonb,
    occurrences   integer NOT NULL DEFAULT 1,
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at  timestamptz NOT NULL DEFAULT now(),
    resolved_at   timestamptz
);
CREATE INDEX IF NOT EXISTS idx_app_errors_last_seen ON public.app_errors (last_seen_at DESC);

COMMENT ON TABLE public.app_errors IS
    'Server errors with private details removed, one row per distinct error. Service role only.';

ALTER TABLE public.app_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_errors FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.app_errors TO service_role;

-- Records one occurrence. True when someone should be told: the error is new,
-- or it came back after being marked resolved.
CREATE OR REPLACE FUNCTION public.record_app_error(
    p_fingerprint text, p_message text, p_stack text, p_context jsonb
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
    v_open boolean;
BEGIN
    SELECT resolved_at IS NULL INTO v_open
    FROM public.app_errors WHERE fingerprint = p_fingerprint FOR UPDATE;

    INSERT INTO public.app_errors (fingerprint, message, stack, context)
    VALUES (p_fingerprint, left(p_message, 1000), left(p_stack, 6000), coalesce(p_context, '{}'::jsonb))
    ON CONFLICT (fingerprint) DO UPDATE
    SET message      = EXCLUDED.message,
        stack        = EXCLUDED.stack,
        context      = EXCLUDED.context,
        occurrences  = app_errors.occurrences + 1,
        last_seen_at = now(),
        resolved_at  = NULL;

    RETURN v_open IS NOT TRUE;
END;
$$;

-- ---------------------------------------------------------------------
-- 4. Purge
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_background_history()
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    DELETE FROM public.jobs
    WHERE status IN ('completed', 'failed', 'skipped')
      AND updated_at < now() - interval '30 days';

    -- The newest run of each job stays: the TTL keeper resumes from it.
    DELETE FROM public.cron_run_log old
    WHERE old.completed_at < now() - interval '30 days'
      AND EXISTS (
          SELECT 1 FROM public.cron_run_log newer
          WHERE newer.job_name = old.job_name AND newer.completed_at > old.completed_at
      );

    DELETE FROM public.app_errors WHERE last_seen_at < now() - interval '90 days';
$$;

-- ---------------------------------------------------------------------
-- Server only
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.next_job(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_job_lock(text, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_job_lock(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_app_error(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purge_background_history() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_job(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_job_lock(text, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_job_lock(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_app_error(text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.purge_background_history() TO service_role;

COMMIT;
