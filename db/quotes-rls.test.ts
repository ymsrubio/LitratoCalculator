/**
 * Proves the quotes table's Row-Level Security against a real Postgres
 * (issue #17, ADR-0001). The suite and the Neon stand-ins are in
 * db/rls-harness.ts, shared with every table holding user data.
 */
import { describeOwnerOnlyTable } from './rls-harness.ts';

describeOwnerOnlyTable({ table: 'quotes', noun: 'Quote', dateColumn: 'event_date' });
