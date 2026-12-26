"use client";

// The contact form: one bounded workbench card with an email field for the reply,
// a message textarea, one filled submit, and a status line that says whether the
// message was stored. It posts to this site's own Worker (POST /api/contact),
// which keeps the message in the D1 table the plan names (support_message) and
// answers { stored: true, ticket_id }.

import { useState, type FormEvent } from "react";

type State =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "sent" }
  | { status: "failed"; message: string };

export function ContactForm() {
  const [state, setState] = useState<State>({ status: "idle" });
  const sending = state.status === "sending";

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setState({ status: "sending" });
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-requested-with": "fetch", accept: "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? "").trim(),
          message: String(data.get("message") ?? "").trim(),
          subject: String(data.get("subject") ?? "").trim() || undefined,
          page: typeof window !== "undefined" ? window.location.pathname : "/contact/",
        }),
      });
      const body = (await response.json().catch(() => null)) as { stored?: boolean; error?: string } | null;
      if (response.ok && body?.stored) {
        setState({ status: "sent" });
        form.reset();
      } else {
        setState({ status: "failed", message: body?.error || "We could not store that just now. Please try again." });
      }
    } catch {
      setState({ status: "failed", message: "We could not reach the site just now. Please try again." });
    }
  }

  return (
    <form className="ss-contact-card" data-shipsite-contact onSubmit={onSubmit} noValidate={false}>
      <div className="ss-field">
        <label htmlFor="contact-email">Your email</label>
        <input id="contact-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" />
        <p className="ss-field-hint">We reply to this address. It is never shown on the page.</p>
      </div>

      <div className="ss-field">
        <label htmlFor="contact-subject">Subject <span className="ss-optional">(optional)</span></label>
        <input id="contact-subject" name="subject" type="text" placeholder="Export question, bug report, idea…" />
      </div>

      <div className="ss-field">
        <label htmlFor="contact-message">Message</label>
        <textarea id="contact-message" name="message" required rows={6} placeholder="What happened, what you expected, and which style and export you used." />
      </div>

      <div className="ss-repel">
        <button type="submit" className="ss-btn ss-btn--primary" data-shipsite-submit disabled={sending}>
          {sending ? "Sending…" : "Send message"}
        </button>
        <p className="ss-status" data-shipsite-status role="status" aria-live="polite">
          {state.status === "sent"
            ? "Thanks — your message was stored. We will reply to your email."
            : state.status === "failed"
              ? state.message
              : state.status === "sending"
                ? "Sending your message…"
                : ""}
        </p>
      </div>

      <style>{`/* The form's look: the site's own tokens inside the kit's control sizing. */
        .ss-contact-card { display: grid; gap: var(--space-s-m); background: var(--surface); color: var(--text); border: 1px solid var(--line); border-radius: var(--radius, 12px); padding: var(--space-m-l); }
        .ss-field { display: grid; gap: var(--space-3xs); }
        .ss-field label { font-weight: 600; }
        .ss-optional { font-weight: 400; color: var(--text-muted); }
        .ss-field-hint { margin: 0; color: var(--text-muted); font-size: var(--step--1); }
        .ss-field input, .ss-field textarea { inline-size: 100%; box-sizing: border-box; min-block-size: var(--ss-control, 44px); padding: 0.6rem 0.75rem; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-control, 8px); }
        .ss-field textarea { min-block-size: 8rem; resize: vertical; line-height: 1.5; }
        .ss-field input:focus-visible, .ss-field textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .ss-btn { display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--ss-control, 44px); padding: 0 1.25rem; font: inherit; font-weight: 600; border-radius: var(--radius-control, 8px); border: 1px solid transparent; cursor: pointer; }
        .ss-btn--primary { background: var(--accent); color: var(--on-accent); }
        .ss-btn--primary:disabled { opacity: 0.7; cursor: wait; }
        .ss-status { margin: 0; color: var(--text-muted); min-block-size: 1.5em; }
      `}</style>
    </form>
  );
}
