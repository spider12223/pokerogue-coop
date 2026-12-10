/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The part of Node's SQLite the bug board's tests use as the Durable Object's (this package's types are the Workers' only)
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string);
    prepare(query: string): { all(...params: unknown[]): unknown[] };
  }
}
