/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The parts of Node used by the bug board's tests (Node's SQLite as the D1 database); this package's types are the Workers'
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(query: string): {
      all(...params: unknown[]): unknown[];
      get(...params: unknown[]): unknown;
      run(...params: unknown[]): unknown;
    };
  }
}

interface ImportMeta {
  readonly url: string;
}

declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
}
