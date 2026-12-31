# Observability Runbook

## Signals

- Errors: `captureException` emits scrubbed JSON with `event=exception` and forwards to `OBSERVABILITY_INGEST_URL` or `NEXT_PUBLIC_OBSERVABILITY_INGEST_URL` when configured.
- Saved errors: in production the same scrubbed exceptions are grouped in `app_errors` and listed on the admin **System** page, with the scheduled jobs and failed emails.
- Logs: API routes include `x-request-id`; production JSON logs should be shipped from stdout/stderr to the hosting log drain.
- Metrics: `recordMetric` emits JSON metric events for `issuance.success`, `issuance.failure`, and `verification.attempt`.

## Dashboards

- Issuance volume: count `issuance.success` and `issuance.failure` by hour.
- Verification volume: count `verification.attempt` grouped by `context.resultType`.
- API errors: count `event=exception` grouped by `context.context` and `context.requestId`.

## Alerts

Active today:

- **Email** to `ALERT_EMAIL` or the administrators when a server error is new, or returns after being marked resolved. At most 5 an hour. Needs an email provider ([email configuration](./email-configuration.md#6-credential-notices-and-alerts)).
- **GitHub**: the `Site check` workflow reads `/api/health` from outside twice an hour. When anything is not operational it fails, and GitHub emails the person who last enabled the workflow. It works when the app's own email does not. GitHub turns scheduled workflows off after 60 days without repository activity, so check it is enabled during quiet periods.

`backgroundJobs` in `/api/health` is degraded when the 15-minute run failed or is over an hour late, or when a daily job is over 50 hours late.

To set up with a paging tool:

- Page on-call if `event=exception` is greater than 5 events in 5 minutes.
- Page on-call if any public API uptime check fails 3 times in a row.
- Warn during business hours if `issuance.failure / (issuance.success + issuance.failure)` is above 10% for 15 minutes.
- Page on-call if `message="Data retention is not being enforced"` appears. This means the published privacy policy has stopped being true — see [Data retention](#data-retention).

## Triage

1. Find the alert's `requestId`, route context, and deployment version in the log aggregator.
2. Check whether failures are isolated to Supabase (database or Storage) or Stellar RPC.
3. For verification failures, compare `verification.attempt` result types against `/api/admin/stats`.
4. If RPC is degraded, switch traffic to a known-good provider endpoint and redeploy.
5. After mitigation, leave an incident note with root cause, customer impact, and follow-up tasks.

Severity, escalation, the emergency contract levers (including when to `pause`),
user communication and post-incident reviews are defined in the
[incident-response plan](./incident-response.md).

## Scheduled jobs

`GET /api/cron/jobs` runs every 15 minutes (`schedules` in `frontend/vercel.json`,
[decisions/0014](../decisions/0014-background-jobs-and-alerts.md)).

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| "Emails and blockchain sync" is late on the System page | `CRON_SECRET` unset, or the schedule is disabled or over the plan's monthly runs | Check the project's Schedules page in Vercel |
| Alert: "Emails cannot be sent" | Wrong key, unverified domain, or the provider's daily limit | Fix the provider settings; waiting notices are sent on the next run |
| Alert: "The indexer was stopped for too long" | No run for about 7 days, so the network dropped the events | Compare `total_credentials` with the database; the dropped events need a node with full history |
| Alert: "A blockchain event could not be recorded" | An event does not match the database, such as a revocation of an unknown credential | Read the ledger number in the saved error. Verification is unaffected: it reads the contract |

## Data retention

The nightly purge enforces the retention periods published at `/legal/privacy`
(see [decisions/0002](../decisions/0002-data-retention.md)). It runs at 03:00 UTC
via `GET /api/cron/retention` (scheduled in `frontend/vercel.json`) and, where
the extension exists, via pg_cron — both call `public.run_retention_purge()`.

**How it can break**

| Symptom | Cause | Fix |
| --- | --- | --- |
| Admin panel: "No retention purge has succeeded in over 48 hours" | `CRON_SECRET` unset, so the route returns 503 | Set `CRON_SECRET` in the Vercel project and redeploy |
| Cron invocations return 401 | `CRON_SECRET` changed without a redeploy | Redeploy so the running function picks up the new value |
| Purge runs but rows stay overdue | The migration has not been applied | Run `supabase/schema.sql`, then `SELECT public.run_retention_purge();` |
| `lastFailure` is populated | The DELETE itself failed (lock contention, disk) | Read `error` in `public.maintenance_runs`, then re-run manually |

**Checks**

```sql
-- Current state, as the admin console sees it.
SELECT public.retention_status();

-- Must be 0 on a compliant deployment.
SELECT COUNT(*) FROM public.verification_logs
WHERE created_at < NOW() - INTERVAL '90 days';

SELECT COUNT(*) FROM public.contact_messages
WHERE COALESCE(handled_at, created_at) < NOW() - INTERVAL '24 months';

-- Run history.
SELECT started_at, status, rows_deleted, duration_ms, detail, error
FROM public.maintenance_runs
WHERE job = 'retention'
ORDER BY started_at DESC
LIMIT 20;
```

**Manual run** (service_role, e.g. the Supabase SQL editor):

```sql
SELECT public.run_retention_purge();
```

It is idempotent and records itself like any scheduled run.

## Smoke Test

1. Configure the ingest endpoint in production secrets.
2. Trigger a controlled server error in a non-production deployment.
3. Confirm the exception appears in the tracker within seconds with scrubbed context and a request ID.
4. Run one credential verification and confirm dashboard volume increments.
