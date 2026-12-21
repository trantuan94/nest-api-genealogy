import { pgSchema } from 'drizzle-orm/pg-core';

/**
 * The PostgreSQL schema every table of this service lives in, never `public`:
 * on older clusters any role can create objects there, and extensions crowd
 * it. Declare a table with `appSchema.table(...)` in a `*.table.ts` file;
 * `drizzle.config.ts` reads those files and limits drizzle-kit to this schema.
 */
export const APP_SCHEMA = 'app';
export const appSchema = pgSchema(APP_SCHEMA);
