/**
 * Proves the jobs table's Row-Level Security against a real Postgres
 * (issue #28, ADR-0001): one Account can never read, insert as, update or
 * delete another Account's Jobs. The suite is in db/rls-harness.ts.
 */
import { describeOwnerOnlyTable } from './rls-harness.ts';

describeOwnerOnlyTable({ table: 'jobs', noun: 'Job', dateColumn: 'job_date' });
