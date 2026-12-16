/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
  BUG_BODY_MAX,
  BUG_LOG_MAX,
  BUG_NAME_MAX,
  BUG_REPLY_MAX,
  BUG_REPORT_HOURS,
  BUG_TITLE_MAX,
} from "#coop/bugs/bug-limits";
import { bugTicket } from "#coop/bugs/bug-ticket";
import { COOP_LOG_KEY } from "#coop/diagnostics/coop-log";
import { bugsUrlFor, relayUrlFor } from "#coop/transport/relay-url";
import "./bugs-page.css";

/**
 * The bug board's page (DECISIONS D56), `bugs/index.html`: the reports, a report with its replies, and the forms that send
 * a report (with the game's log if the player wants) and a reply. That is all of it: reading logs and moderating are done in
 * the board's database by its owner, never here. Everything is put on the page as text, never as markup, so nothing a
 * player writes can run here.
 * @module
 */

interface Summary {
  id: number;
  at: number;
  name: string;
  title: string;
  excerpt: string;
  dev: boolean;
  replies: number;
  /** When the developer marked it fixed, or `null` */
  fixed?: number | null;
}

interface Thread {
  report: Omit<Summary, "excerpt"> & { body: string };
  replies: { id: number; at: number; name: string; body: string; dev: boolean }[];
}

const API = bugsUrlFor(relayUrlFor(import.meta.env.VITE_COOP_RELAY_URL, window.location));
/** The player's co-op name (`display-name.ts`), to fill the name in */
const NAME_STORE = "coopDisplayName";

const main = document.getElementById("board") as HTMLElement;

type Child = Node | string | null | false | undefined;

/** An element with its properties and children; strings become text, never markup */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) {
    if (child !== null && child !== false && child !== undefined) {
      node.append(child);
    }
  }
  return node;
}

/** Ask the board; its error message, when it gives one, is what the error says */
async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, { ...init, headers });
  } catch {
    throw new Error("The board could not be reached. Check your connection and try again.");
  }
  if (!response.ok) {
    const answer = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new Error(typeof answer?.error === "string" ? answer.error : `The board said no (${response.status}).`);
  }
  return (await response.json()) as T;
}

/** "5 min ago", with the full date when pointed at */
function when(at: number): HTMLTimeElement {
  const minutes = Math.round((Date.now() - at) / 60_000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const text =
    minutes < 60
      ? format.format(-Math.max(minutes, 0), "minute")
      : minutes < 60 * 24
        ? format.format(-Math.round(minutes / 60), "hour")
        : format.format(-Math.round(minutes / (60 * 24)), "day");
  const date = new Date(at);
  return el("time", { dateTime: date.toISOString(), title: date.toLocaleString(), textContent: text });
}

/** The developer marked the report fixed (only their private tool can) */
function fixedMark(fixed: number | null | undefined): HTMLElement | false {
  return typeof fixed === "number" && el("span", { className: "fixed", textContent: "✓ Fixed" });
}

/** Who wrote it; the developer's badge comes from the board, not from the name */
function author(name: string, dev: boolean): HTMLElement {
  return el("span", { className: "author" }, name, dev && el("span", { className: "badge", textContent: "DEV" }));
}

/** Reports can earn a reward (D58): said on the list and on the form */
function rewardNote(): HTMLElement {
  return el("p", {
    className: "reward",
    textContent:
      "Reports that lead to a fix can earn a reward in the game: an Egg Voucher Premium, or for a big bug an Egg Voucher "
      + "Gold and a shiny egg. It comes to the game in this browser.",
  });
}

function errorLine(message: string): HTMLElement {
  return el("p", { className: "error", role: "alert", textContent: message });
}

function show(...children: Child[]): void {
  main.replaceChildren(...children.filter((child): child is Node | string => !!child));
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

/** The top of every view: the title and the way back to the game */
function header(): HTMLElement {
  return el(
    "header",
    { className: "window top" },
    el(
      "a",
      { href: "#/", className: "brand" },
      el("img", { src: "../images/logo.png", alt: "PokéRogue", width: 150 }),
      el("span", { textContent: "Co-op Bug Reports" }),
    ),
    el("a", { href: "../", className: "option", textContent: "Back to the game" }),
  );
}

function footer(): HTMLElement {
  return el(
    "footer",
    {},
    el("span", { textContent: "Be kind. Swear words, links and contact details are hidden automatically." }),
  );
}

async function showList(): Promise<void> {
  const list = el("ol", { className: "reports" });
  const more = el("button", { type: "button", className: "option", textContent: "Older reports", hidden: true });
  const status = el("p", { className: "quiet", textContent: "Loading…" });
  show(
    header(),
    el(
      "section",
      { className: "window intro" },
      el("h1", { textContent: "Found a bug?" }),
      el("p", {
        textContent:
          "Tell us what went wrong. Others can say if it happened to them too, and the developer reads every report.",
      }),
      rewardNote(),
      el("a", { href: "#/new", className: "option primary", textContent: "Report a bug" }),
    ),
    el("section", { className: "window" }, el("h2", { textContent: "Reports" }), status, list, more),
    footer(),
  );
  let before: number | null = null;
  const load = async (): Promise<void> => {
    more.disabled = true;
    try {
      const page = await api<{ reports: Summary[]; more: boolean }>(before === null ? "" : `?before=${before}`);
      status.textContent = page.reports.length === 0 && before === null ? "No reports yet. Lucky!" : "";
      for (const report of page.reports) {
        list.append(
          el(
            "li",
            {},
            el(
              "a",
              { href: `#/${report.id}`, className: "report" },
              el("span", { className: "title" }, report.title, fixedMark(report.fixed)),
              el("span", { className: "excerpt", textContent: report.excerpt }),
              el(
                "span",
                { className: "meta" },
                author(report.name, report.dev),
                " · ",
                when(report.at),
                " · ",
                report.replies === 1 ? "1 reply" : `${report.replies} replies`,
              ),
            ),
          ),
        );
        before = report.id;
      }
      more.hidden = !page.more;
    } catch (error) {
      status.replaceWith(errorLine((error as Error).message));
    } finally {
      more.disabled = false;
    }
  };
  more.addEventListener("click", () => void load());
  await load();
}

/** The game's log, as it goes with a report: the one the game keeps in this browser ("Report a problem" adds a snapshot) */
function gameLog(): { text: string; entries: number } | null {
  try {
    const kept = localStorage.getItem(COOP_LOG_KEY);
    const entries = kept === null ? null : (JSON.parse(kept) as { entries?: unknown }).entries;
    if (!Array.isArray(entries) || entries.length === 0) {
      return null;
    }
    // (the game keeps at most 600 000 characters of it, well under the board's limit)
    const text = JSON.stringify({ v: 1, sentAt: new Date().toISOString(), ua: navigator.userAgent, entries });
    return text.length > BUG_LOG_MAX ? null : { text, entries: entries.length };
  } catch {
    return null;
  }
}

function storedName(): string {
  try {
    return (localStorage.getItem(NAME_STORE) ?? "").slice(0, BUG_NAME_MAX);
  } catch {
    return "";
  }
}

/** A labelled field */
function field(label: string, input: HTMLInputElement | HTMLTextAreaElement, hint?: string): HTMLElement {
  return el(
    "label",
    { className: "field" },
    el("span", { textContent: label }),
    input,
    hint && el("small", { textContent: hint }),
  );
}

function showNew(): void {
  const log = gameLog();
  const name = el("input", { name: "name", maxLength: BUG_NAME_MAX, value: storedName() });
  const title = el("input", { name: "title", maxLength: BUG_TITLE_MAX, required: true, minLength: 3 });
  const body = el("textarea", { name: "body", maxLength: BUG_BODY_MAX, required: true, minLength: 10, rows: 7 });
  const attach = el("input", { type: "checkbox", name: "log", checked: log !== null, disabled: log === null });
  const send = el("button", { type: "submit", className: "option primary", textContent: "Send report" });
  const result = el("div", { ariaLive: "polite" });
  const form = el(
    "form",
    { className: "window form" },
    el("h1", { textContent: "Report a bug" }),
    field("Your name", name, "Leave it empty to stay anonymous."),
    field("Title", title, "A few words, like “Black screen after a catch”."),
    field("What happened?", body, "What you did, what you saw, and what you expected. Which wave, which mode."),
    el(
      "label",
      { className: "check" },
      attach,
      el(
        "span",
        {},
        log === null ? "No game log on this browser yet." : `Attach my game log (${log.entries} entries, recommended)`,
        el("small", {
          textContent:
            "Only the developer can read it: it never shows on this page. It holds what the game did (battles, menus, "
            + "errors), your co-op name, room codes and your browser. No passwords, no emails.",
        }),
      ),
    ),
    el("p", {
      className: "quiet",
      textContent: `Everything else you write here is public: please don't share personal details. You can send one report every ${BUG_REPORT_HOURS} hours, and add to it with replies.`,
    }),
    rewardNote(),
    result,
    el("div", { className: "actions" }, send, el("a", { href: "#/", className: "option", textContent: "Cancel" })),
  );
  form.addEventListener("submit", event => {
    event.preventDefault();
    send.disabled = true;
    result.replaceChildren();
    const withLog = attach.checked && log !== null;
    void api<{ id: number }>("", {
      method: "POST",
      body: JSON.stringify({
        name: name.value,
        title: title.value,
        body: body.value,
        log: withLog ? log.text : null,
        // (this browser's ticket: the game claims the report's reward with it, D58)
        ticket: bugTicket(localStorage, true),
      }),
    })
      .then(({ id }) => {
        location.hash = `#/${id}`;
      })
      .catch((error: Error) => {
        result.replaceChildren(errorLine(error.message));
        send.disabled = false;
      });
  });
  show(header(), form, footer());
  title.focus();
}

async function showThread(id: number): Promise<void> {
  show(header(), el("p", { className: "window quiet", textContent: "Loading…" }));
  let thread: Thread;
  try {
    thread = await api<Thread>(`/${id}`);
  } catch (error) {
    show(header(), el("section", { className: "window" }, errorLine((error as Error).message), backLink()), footer());
    return;
  }
  const { report } = thread;
  show(
    header(),
    backLink(),
    el(
      "article",
      { className: "window" },
      el("h1", {}, report.title, fixedMark(report.fixed)),
      el("p", { className: "meta" }, author(report.name, report.dev), " · ", when(report.at), ` · #${report.id}`),
      el("p", { className: "text", textContent: report.body }),
    ),
    el("h2", {
      className: "replies-title",
      textContent: report.replies === 1 ? "1 reply" : `${report.replies} replies`,
    }),
    el(
      "ol",
      { className: "replies" },
      ...thread.replies.map(reply =>
        el(
          "li",
          { className: reply.dev ? "window reply dev" : "window reply" },
          el("p", { className: "meta" }, author(reply.name, reply.dev), " · ", when(reply.at)),
          el("p", { className: "text", textContent: reply.body }),
        ),
      ),
    ),
    replyForm(id),
    footer(),
  );
}

function replyForm(id: number): HTMLElement {
  const name = el("input", { name: "name", maxLength: BUG_NAME_MAX, value: storedName() });
  const body = el("textarea", { name: "body", maxLength: BUG_REPLY_MAX, required: true, minLength: 2, rows: 3 });
  const send = el("button", { type: "submit", className: "option primary", textContent: "Reply" });
  const result = el("div", { ariaLive: "polite" });
  const form = el(
    "form",
    { className: "window form" },
    el("h2", { textContent: "Add a reply" }),
    field("Your name", name),
    field("Reply", body, "Did it happen to you too? Anything that helps find it."),
    result,
    el("div", { className: "actions" }, send),
  );
  form.addEventListener("submit", event => {
    event.preventDefault();
    send.disabled = true;
    void api(`/${id}/replies`, { method: "POST", body: JSON.stringify({ name: name.value, body: body.value }) })
      .then(() => showThread(id))
      .catch((error: Error) => {
        result.replaceChildren(errorLine(error.message));
        send.disabled = false;
      });
  });
  return form;
}

function backLink(): HTMLElement {
  return el("a", { href: "#/", className: "option back", textContent: "All reports" });
}

function route(): void {
  const path = location.hash.replace(/^#\/?/, "");
  if (path === "new") {
    showNew();
  } else if (/^\d{1,10}$/.test(path)) {
    void showThread(Number(path));
  } else {
    void showList();
  }
}

window.addEventListener("hashchange", route);
route();
