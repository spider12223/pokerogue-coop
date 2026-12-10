/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DurableObject } from "cloudflare:workers";
import { BugBoard, handleBugRequest, type SqlValue } from "./bug-board.ts";
import { ADDRESS_HEADER, type Env, ORIGIN_OK_HEADER } from "./shared.ts";

/** The one object that keeps the bug board (D56, `bug-board.ts`); the Worker passes it every `/coop/bugs` request */
export class Bugs extends DurableObject<Env> {
  private board: BugBoard | undefined;

  override fetch(request: Request): Promise<Response> {
    this.board ??= new BugBoard(
      (query, ...params) => this.ctx.storage.sql.exec(query, ...params).toArray() as Record<string, SqlValue>[],
    );
    return handleBugRequest(request, this.board, {
      ip: request.headers.get(ADDRESS_HEADER) ?? "unknown",
      origin: request.headers.get("origin"),
      originOk: request.headers.get(ORIGIN_OK_HEADER) === "1",
      key: this.env.BUGS_KEY,
      now: Date.now(),
    });
  }
}
