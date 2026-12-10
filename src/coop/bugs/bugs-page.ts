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
import { COOP_LOG_KEY } from "#coop/diagnostics/coop-log";
import { bugsUrlFor, relayUrlFor } from "#coop/transport/relay-url";
import "./bugs-page.css";

/**
 * The bug board's page (DECISIONS D56), `bugs/index.html`: the reports, a report with its replies, the form that sends
 * one (with the game's log if the player wants), and the developer's side (their key opens the logs and the deletes).
 * Everything is put on the page as text, never as markup, so nothing a player writes can run here.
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
  hasLog: boolean;
}

interface Thread {
  report: Omit<Summary, "excerpt"> & { body: string };
  replies: { id: number; at: number; name: string; body: string; dev: boolean }[];
}

interface LogFile {
  entries: { at?: string; n?: number; level?: string; kind?: string; msg?: string; data?: unknown }[];
  [key: string]: unknown;
}

const API = bugsUrlFor(relayUrlFor(import.meta.env.VITE_COOP_RELAY_URL, window.location));
/** The developer's key, for this tab only */
const KEY_STORE = "coopBugsKey";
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

function devKey(): string | null {
  try {
    return sessionStorage.getItem(KEY_STORE);
  } catch {
    return null;
  }
}

/** Ask the board; its error message, when it gives one, is what the error says */
async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const key = devKey();
  if (key !== null) {
    headers.set("authorization", `Bearer ${key}`);
  }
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
  return (response.status === 204 ? undefined : await response.json()) as T;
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

/** Who wrote it; the developer's badge comes from the board, not from the name */
function author(name: string, dev: boolean): HTMLElement {
  return el("span", { className: "author" }, name, dev && el("span", { className: "badge", textContent: "DEV" }));
}

function errorLine(message: string): HTMLElement {
  return el("p", { className: "error", role: "alert", textContent: message });
}

function show(...children: Child[]): void {
  main.replaceChildren(...children.filter((child): child is Node | string => !!child));
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

/** The top of every view: the title, the way back to the game, and the developer's sign */
function header(): HTMLElement {
  const signedIn = devKey() !== null;
  return el(
    "header",
    { className: "window top" },
    el(
      "a",
      { href: "#/", className: "brand" },
      el("img", { src: "../images/logo.png", alt: "PokéRogue", width: 150 }),
      el("span", { textContent: "Co-op Bug Reports" }),
    ),
    el(
      "nav",
      {},
      signedIn && el("span", { className: "badge", textContent: "DEV MODE" }),
      el("a", { href: "../", className: "option", textContent: "Back to the game" }),
    ),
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
              el("span", { className: "title", textContent: report.title }),
              el("span", { className: "excerpt", textContent: report.excerpt }),
              el(
                "span",
                { className: "meta" },
                author(report.name, report.dev),
                " · ",
                when(report.at),
                " · ",
                report.replies === 1 ? "1 reply" : `${report.replies} replies`,
                devKey() !== null && report.hasLog && el("span", { className: "has-log", textContent: " · log" }),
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
    const entries = kept === null ? null : (JSON.parse(kept) as Partial<LogFile>).entries;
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
            "Only the developer can read it. It holds what the game did (battles, menus, errors), your co-op name, "
            + "room codes and your browser. No passwords, no emails.",
        }),
      ),
    ),
    el("p", {
      className: "quiet",
      textContent: `Everything else you write here is public: please don't share personal details. You can send one report every ${BUG_REPORT_HOURS} hours, and add to it with replies.`,
    }),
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
      body: JSON.stringify({ name: name.value, title: title.value, body: body.value, log: withLog ? log.text : null }),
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
  const dev = devKey() !== null;
  const { report } = thread;
  const logView = el("div", { className: "log-view" });
  const devTools =
    dev
    && el(
      "div",
      { className: "actions dev" },
      report.hasLog
        && el("button", {
          type: "button",
          className: "option",
          textContent: "View log",
          onclick: () => void openLog(id, logView),
        }),
      el("button", {
        type: "button",
        className: "option danger",
        textContent: "Delete report",
        onclick: () => {
          if (window.confirm(`Delete report #${id} and its replies? This cannot be undone.`)) {
            void api(`/${id}`, { method: "DELETE" })
              .then(() => {
                location.hash = "#/";
              })
              .catch((error: Error) => window.alert(error.message));
          }
        },
      }),
      banButton(`/${id}/ban`, "option danger", "Ban poster", () => {
        location.hash = "#/";
      }),
    );
  const replies = el(
    "ol",
    { className: "replies" },
    ...thread.replies.map(reply =>
      el(
        "li",
        { className: reply.dev ? "window reply dev" : "window reply" },
        el(
          "p",
          { className: "meta" },
          author(reply.name, reply.dev),
          " · ",
          when(reply.at),
          dev
            && el("button", {
              type: "button",
              className: "link danger",
              textContent: "Delete",
              onclick: () => {
                if (window.confirm("Delete this reply?")) {
                  void api(`/${id}/replies/${reply.id}`, { method: "DELETE" })
                    .then(() => showThread(id))
                    .catch((error: Error) => window.alert(error.message));
                }
              },
            }),
          dev && banButton(`/${id}/replies/${reply.id}/ban`, "link danger", "Ban", () => void showThread(id)),
        ),
        el("p", { className: "text", textContent: reply.body }),
      ),
    ),
  );
  show(
    header(),
    backLink(),
    el(
      "article",
      { className: "window" },
      el("h1", { textContent: report.title }),
      el("p", { className: "meta" }, author(report.name, report.dev), " · ", when(report.at), ` · #${report.id}`),
      el("p", { className: "text", textContent: report.body }),
      devTools,
      logView,
    ),
    el("h2", {
      className: "replies-title",
      textContent: report.replies === 1 ? "1 reply" : `${report.replies} replies`,
    }),
    replies,
    replyForm(id),
    footer(),
  );
}

/** The developer bans whoever wrote a post: everything they posted goes, and they post nothing more */
function banButton(path: string, className: string, label: string, then: () => void): HTMLButtonElement {
  return el("button", {
    type: "button",
    className,
    textContent: label,
    onclick: () => {
      if (window.confirm("Ban whoever wrote this? Everything they posted is deleted, and they can't post again.")) {
        void api<{ removed: number }>(path, { method: "POST" })
          .then(({ removed }) => {
            window.alert(removed === 1 ? "Banned: 1 post deleted." : `Banned: ${removed} posts deleted.`);
            then();
          })
          .catch((error: Error) => window.alert(error.message));
      }
    },
  });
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

/** The developer reads a report's log: one line per entry, problems in colour, and the file to download */
async function openLog(id: number, into: HTMLElement): Promise<void> {
  into.replaceChildren(el("p", { className: "quiet", textContent: "Loading the log…" }));
  let file: LogFile;
  try {
    file = await api<LogFile>(`/${id}/log`);
  } catch (error) {
    into.replaceChildren(errorLine((error as Error).message));
    return;
  }
  const download = el("a", {
    className: "option",
    textContent: "Download the log",
    download: `bug-${id}-log.json`,
    href: URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" })),
  });
  const lines = (Array.isArray(file.entries) ? file.entries : []).map(entry =>
    el(
      "li",
      { className: `level-${String(entry.level ?? "info")}` },
      `${String(entry.at ?? "").slice(11, 19)} ${String(entry.kind ?? "")}: ${String(entry.msg ?? "")}`,
      entry.data !== undefined && el("code", { textContent: ` ${JSON.stringify(entry.data)}` }),
    ),
  );
  const about = Object.entries(file)
    .filter(([key]) => key !== "entries")
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n");
  into.replaceChildren(
    el("div", { className: "actions" }, download),
    el("pre", { className: "about", textContent: about }),
    el("ol", { className: "log" }, ...lines),
  );
}

function showDev(): void {
  const signedIn = devKey() !== null;
  const key = el("input", { type: "password", name: "key", autocomplete: "current-password", required: true });
  const result = el("div", { ariaLive: "polite" });
  const send = el("button", { type: "submit", className: "option primary", textContent: "Sign in" });
  const form = el(
    "form",
    { className: "window form" },
    el("h1", { textContent: "Developer" }),
    signedIn
      ? el(
          "div",
          {},
          el("p", { textContent: "You are signed in on this tab: logs and deletes are open to you." }),
          el("button", {
            type: "button",
            className: "option",
            textContent: "Sign out",
            onclick: () => {
              sessionStorage.removeItem(KEY_STORE);
              location.hash = "#/";
            },
          }),
        )
      : el(
          "div",
          {},
          field("Developer key", key, "The board's key (BUGS_KEY). It stays in this tab until you close it."),
          result,
          el("div", { className: "actions" }, send),
        ),
  );
  form.addEventListener("submit", event => {
    event.preventDefault();
    send.disabled = true;
    sessionStorage.setItem(KEY_STORE, key.value.trim());
    void api("/admin")
      .then(() => {
        location.hash = "#/";
      })
      .catch((error: Error) => {
        sessionStorage.removeItem(KEY_STORE);
        result.replaceChildren(errorLine(error.message));
        send.disabled = false;
      });
  });
  show(header(), form, footer());
  key.focus();
}

function backLink(): HTMLElement {
  return el("a", { href: "#/", className: "option back", textContent: "All reports" });
}

function footer(): HTMLElement {
  return el(
    "footer",
    {},
    el("span", { textContent: "Be kind. Swear words, links and contact details are hidden automatically." }),
    el("a", { href: "#/dev", textContent: "Developer" }),
  );
}

function route(): void {
  const path = location.hash.replace(/^#\/?/, "");
  if (path === "new") {
    showNew();
  } else if (path === "dev") {
    showDev();
  } else if (/^\d{1,10}$/.test(path)) {
    void showThread(Number(path));
  } else {
    void showList();
  }
}

window.addEventListener("hashchange", route);
route();
