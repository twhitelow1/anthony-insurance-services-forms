"use client";

import { useEffect, useRef, useState } from "react";
import { getForm } from "@/forms";
import { type FieldErrors, declined, isVisible, pruneValues, validateSection, visibleInputs } from "@/lib/forms/validate";
import { type FormValue, type FormValues, type InputField, type Option, type RepeatControl, isInputField, removeRepeatEntry, repeatCount } from "@/lib/forms/types";
import { Content, FieldInput, TableInput } from "./Fields";
import { APPLICANT_PORTAL_LINKS } from "@/forms/config";
import { BrandContext } from "./RichText";

type Status =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "done"; reference: string; pdfUrl?: string }
  | { kind: "error"; message: string };

/** Staff editing a submitted application: start from its answers, save with PUT, then go back. */
export interface EditMode {
  initial: FormValues;
  saveUrl: string;
  doneHref: string;
}

const draftKey = (slug: string) => `ais-form-draft:${slug}`;

/** Tell a parent page (when embedded in an iframe) about our height and events. */
function postToParent(msg: Record<string, unknown>) {
  if (typeof window !== "undefined" && window.parent !== window) {
    window.parent.postMessage({ source: "ais-forms", ...msg }, "*");
  }
}

/** A decline or compliance popup, placed next to the answer that triggered it. */
interface Popup {
  tone: "decline" | "notice";
  title: string;
  message: string;
  /** Viewport y just below the answer (inside an embed the iframe is page-height, so "centered" could be off-screen). */
  top: number;
  fieldId: string;
  /** Instead of the single OK button: e.g. "Upload now" / "Continue without it". */
  actions?: { label: string; primary?: boolean; run: () => void }[];
}

/**
 * `canTest`: the viewer is signed-in staff, so the testing-mode switch is offered.
 * The server checks the session again before honouring it.
 */
export function FormWizard({ slug, edit, canTest = false, brand }: { slug: string; edit?: EditMode; canTest?: boolean; brand?: string }) {
  const form = getForm(slug)!;
  const [values, setValuesState] = useState<FormValues>(edit?.initial ?? {});
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [hp, setHp] = useState("");
  const [restored, setRestored] = useState(false);
  const [testing, setTesting] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  // File questions the applicant chose to skip after the reminder ("we can quote now").
  const skippedUploads = useRef(new Set<string>());
  // Server-side saved progress: "<id>.<token>" (kept with the local draft).
  const draftRef = useRef<string | null>(null);
  const [later, setLater] = useState<{ state: "idle" | "sending" | "sent" | "error"; message?: string }>({ state: "idle" });
  const topRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Restore a saved draft (everything except the signature). This has to run after
  // hydration — localStorage doesn't exist during server rendering.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (edit) return;
    const resume = new URLSearchParams(window.location.search).get("resume");
    if (resume) {
      // A "finish later" link: load the saved answers from the server.
      fetch(`/api/forms/${slug}/draft?resume=${encodeURIComponent(resume)}`)
        .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
        .then(({ ok, d }) => {
          if (!ok) return setLater({ state: "error", message: d.error ?? "That link didn't work." });
          draftRef.current = resume;
          setValuesState(d.values ?? {});
          setStep(Math.min(Number(d.step) || 0, form.sections.length - 1));
          setRestored(true);
          window.history.replaceState(null, "", window.location.pathname + window.location.search.replace(/[?&]resume=[^&]*/, "").replace(/^&/, "?"));
        })
        .catch(() => setLater({ state: "error", message: "Couldn't load your saved application. Check your connection." }));
      return;
    }
    try {
      const raw = localStorage.getItem(draftKey(slug));
      if (raw) {
        const draft = JSON.parse(raw) as { values: FormValues; step: number; ref?: string };
        setValuesState(draft.values ?? {});
        setStep(Math.min(draft.step ?? 0, form.sections.length - 1));
        draftRef.current = draft.ref ?? null;
        setRestored(true);
      }
    } catch {
      /* storage unavailable */
    }
  }, [slug, form.sections.length, edit]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (status.kind === "done" || edit) return;
    const t = setTimeout(() => {
      try {
        const { signature: _omit, ...rest } = values;
        void _omit;
        localStorage.setItem(draftKey(slug), JSON.stringify({ values: rest, step, ref: draftRef.current }));
      } catch {
        /* storage unavailable */
      }
    }, 400);
    return () => clearTimeout(t);
  }, [values, step, slug, status.kind, edit]);

  // Auto-resize when embedded.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // Measure the page content, not the document: inside an iframe the document is never
    // shorter than the frame, so it could grow but never shrink back.
    const report = () => {
      const main = el.closest("main") ?? el;
      postToParent({ type: "height", height: Math.ceil(main.getBoundingClientRect().bottom + window.scrollY) });
    };
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const section = form.sections[step];
  const isLast = step === form.sections.length - 1;

  const setValues = (patch: FormValues) => {
    setValuesState((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(patch)) delete next[k];
      return next;
    });
  };

  const effectiveOptions = (base: Option[], filter?: (o: Option[], v: FormValues) => Option[]) =>
    filter ? filter(base, values) : base;

  const scrollTop = () => {
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    postToParent({ type: "scrollTop" });
  };

  const focusFirstError = (errs: FieldErrors) => {
    const first = Object.keys(errs)[0];
    requestAnimationFrame(() => {
      const el = document.getElementById(first) ?? document.querySelector<HTMLElement>(`[name="${first}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus({ preventScroll: true });
    });
  };

  const validateCurrent = () => validateSection(section, values, { skipRequired: testing });

  // An auto-decline answer on this step: the applicant can't go on.
  const decline = visibleInputs(section, values)
    .map((f) => declined(f, values))
    .find(Boolean);

  /** Show the decline or compliance popup when an answer triggers one. */
  const answer = (f: InputField, v: FormValue) => {
    setValues({ [f.id]: v });
    const rule = "decline" in f && f.decline?.when === v ? f.decline : "notice" in f && f.notice?.when === v ? f.notice : undefined;
    if (!rule) return;
    const alert = { tone: rule === ("decline" in f && f.decline) ? ("decline" as const) : ("notice" as const), title: rule.title, message: rule.message };
    if (alert.tone === "decline") setErrors((prev) => ({ ...prev, [f.id]: alert.message }));
    const el = document.querySelector<HTMLElement>(`[name="${f.id}"]`)?.closest("fieldset") ?? document.getElementById(f.id);
    // Just below the answer, so the question stays visible.
    const top = el ? el.getBoundingClientRect().bottom + 8 : 80;
    setPopup({ tone: alert.tone, title: alert.title, message: alert.message, top, fieldId: f.id });
  };

  /** Save progress on the server (so it can be resumed anywhere and followed up). Best effort. */
  const saveProgress = async (atStep: number): Promise<string | null> => {
    if (edit) return null;
    try {
      const { signature: _omit, ...rest } = values;
      void _omit;
      const res = await fetch(`/api/forms/${slug}/draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref: draftRef.current, values: pruneValues(form, rest), step: atStep, website_hp: hp }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.ref === "string") draftRef.current = data.ref;
      return draftRef.current;
    } catch {
      return draftRef.current;
    }
  };

  const finishLater = async () => {
    setLater({ state: "sending" });
    const ref = await saveProgress(step);
    if (!ref) return setLater({ state: "error", message: "Couldn't save right now. Your progress is still saved on this device." });
    try {
      const res = await fetch(`/api/forms/${slug}/draft/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref }),
      });
      const data = await res.json().catch(() => ({}));
      setLater(res.ok ? { state: "sent", message: `We emailed a link to ${data.email}. Use it to finish on any device.` } : { state: "error", message: data.error });
    } catch {
      setLater({ state: "error", message: "Network error. Your progress is still saved on this device." });
    }
  };

  /**
   * An upload that's asked for but not given (e.g. the waiver): remind them once with a
   * popup, then let them go on. Returns true while the popup is showing.
   */
  const remindMissingUpload = (then: () => void) => {
    const f = visibleInputs(section, values).find(
      (x) => x.type === "file" && x.missingNotice && !(Array.isArray(values[x.id]) && values[x.id]!.length) && !skippedUploads.current.has(x.id),
    );
    if (!f || f.type !== "file" || !f.missingNotice) return false;
    const el = document.getElementById(f.id)?.closest("label") ?? document.getElementById(f.id);
    setPopup({
      tone: "notice",
      ...f.missingNotice,
      top: el ? el.getBoundingClientRect().bottom + 8 : 80,
      fieldId: f.id,
      actions: [
        {
          label: "Upload now",
          run: () => {
            setPopup(null);
            document.getElementById(f.id)?.closest("label")?.scrollIntoView({ behavior: "smooth", block: "center" });
          },
        },
        {
          label: "Continue without it",
          primary: true,
          run: () => {
            skippedUploads.current.add(f.id);
            setPopup(null);
            then();
          },
        },
      ],
    });
    return true;
  };

  const next = () => {
    if (decline) return;
    const errs = validateCurrent();
    setErrors(errs);
    if (Object.keys(errs).length) return focusFirstError(errs);
    if (remindMissingUpload(next)) return;
    void saveProgress(step + 1);
    setStep((s) => s + 1);
    scrollTop();
  };

  const back = () => {
    setErrors({});
    setStep((s) => Math.max(s - 1, 0));
    scrollTop();
  };

  const submit = async () => {
    if (decline) return;
    const errs = validateCurrent();
    setErrors(errs);
    if (Object.keys(errs).length) return focusFirstError(errs);
    if (remindMissingUpload(() => void submit())) return;

    setStatus({ kind: "submitting" });
    try {
      const res = await fetch(edit?.saveUrl ?? `/api/forms/${slug}/submit`, {
        method: edit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          values: pruneValues(form, values),
          website_hp: hp,
          draft: edit ? undefined : draftRef.current,
          testMode: canTest && testing ? true : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && edit) {
        window.location.assign(edit.doneHref);
        return;
      }
      if (res.ok) {
        setStatus({
          kind: "done",
          reference: String(data.reference ?? ""),
          pdfUrl: typeof data.pdfUrl === "string" && data.pdfUrl.startsWith("/receipt/") ? data.pdfUrl : undefined,
        });
        try {
          localStorage.removeItem(draftKey(slug));
        } catch {}
        postToParent({ type: "submitted", form: slug });
        scrollTop();
        return;
      }
      if (res.status === 422 && data.errors) {
        // Jump to the first section with a server-side error.
        const errs = data.errors as FieldErrors;
        const idx = form.sections.findIndex((s) => s.fields.some((f) => isInputField(f) && errs[f.id]));
        if (idx >= 0) setStep(idx);
        setErrors(errs);
        setStatus({ kind: "error", message: "Please fix the highlighted fields." });
        focusFirstError(errs);
        return;
      }
      setStatus({ kind: "error", message: data.error ?? "Something went wrong. Please try again." });
    } catch {
      setStatus({ kind: "error", message: "Network error. Check your connection and try again." });
    }
  };

  const progress = Math.round(((step + 1) / form.sections.length) * 100);

  if (status.kind === "done") {
    return (
      <div ref={rootRef} className="card text-center" role="status">
        <div ref={topRef} />
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--success-bg)] text-[var(--success)]">
          <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h2 className="mb-2 text-2xl font-semibold">Application submitted</h2>
        <p className="mx-auto max-w-md text-[var(--muted)]">{form.successMessage}</p>
        {status.reference && (
          <p className="mx-auto mt-5 inline-block rounded-lg bg-[var(--accent-soft)] px-4 py-2">
            Reference number: <span className="font-mono font-semibold">{status.reference}</span>
          </p>
        )}
        {status.pdfUrl && (
          <div className="mt-5">
            <a className="btn-secondary" href={status.pdfUrl} target="_blank" rel="noopener">
              View a copy of your application (PDF)
            </a>
            <p className="mt-2 text-xs text-[var(--muted)]">
              This link works for one hour.{APPLICANT_PORTAL_LINKS ? " After that, sign in to check your status." : ""}
            </p>
          </div>
        )}
        {APPLICANT_PORTAL_LINKS ? (
          <p className="mt-5 text-sm text-[var(--muted)]">
            We&apos;ve emailed you a confirmation. You can{" "}
            <a className="btn-link" href="/portal/login" target="_top">
              check your application status
            </a>{" "}
            any time.
          </p>
        ) : (
          <p className="mt-5 text-sm text-[var(--muted)]">We&apos;ve emailed you a confirmation.</p>
        )}
      </div>
    );
  }

  return (
    <BrandContext.Provider value={brand}>
    <div ref={rootRef}>
      <div ref={topRef} className="scroll-mt-4" />

      {/* Progress */}
      <div className="mb-6">
        <div className="mb-2 flex items-baseline justify-between gap-4 text-sm">
          <span className="font-medium text-[var(--brand)]">
            Step {step + 1} of {form.sections.length}
          </span>
          <span className="text-[var(--muted)]">{progress}% complete</span>
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-[var(--track)]"
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Application progress"
        >
          <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500" style={{ width: `${progress}%` }} />
        </div>
        <ol className="step-pills mt-3" aria-label="Sections">
          {form.sections.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                className={`step-pill ${i === step ? "is-current" : i < step ? "is-done" : ""}`}
                aria-current={i === step ? "step" : undefined}
                disabled={!edit && i > step}
                onClick={() => {
                  if (edit || i < step) {
                    setErrors({});
                    setStep(i);
                    scrollTop();
                  }
                }}
              >
                <span className="step-num">{i + 1}</span>
                <span className="step-title">{s.title}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>

      {canTest && !edit && (
        <div className={`callout mb-4 flex flex-wrap items-center justify-between gap-2 text-sm ${testing ? "callout-notice" : ""}`}>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={testing} onChange={(e) => { setTesting(e.target.checked); setErrors({}); }} />
            Testing mode (staff only): skip required fields
          </label>
          <span className="text-[var(--muted)]">
            {testing
              ? "Required fields are still marked * — untick to check them again. An email is still needed, but no confirmation email is sent to it. The submission is labeled TEST."
              : "You're signed in as staff."}
          </span>
        </div>
      )}

      {restored && step > 0 && (
        <div className="callout mb-4 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>We restored your saved progress.</span>
          <button
            type="button"
            className="btn-link"
            onClick={() => {
              setValuesState({});
              setStep(0);
              setRestored(false);
              draftRef.current = null;
              try {
                localStorage.removeItem(draftKey(slug));
              } catch {}
            }}
          >
            Start over
          </button>
        </div>
      )}

      <form
        className="card"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (isLast) submit();
          else next();
        }}
      >
        <header className="mb-6">
          <p className="text-sm font-semibold uppercase tracking-wider text-[var(--accent-strong)]">Section {step + 1}</p>
          <h2 className="text-2xl font-semibold">{section.title}</h2>
          {section.description && <p className="mt-2 text-[var(--muted)]">{section.description}</p>}
        </header>

        {/* Honeypot — hidden from humans and assistive tech */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label>
            Leave this empty
            <input tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} />
          </label>
        </div>

        <div className="grid grid-cols-6 gap-x-4 gap-y-5">
          {section.fields.filter((f) => isVisible(f, values)).map((f) => {
            if (f.type === "content") {
              const r = f.removes;
              const control = r && section.fields.find((x): x is RepeatControl => x.type === "repeat" && x.id === r.repeat);
              const onRemove = r && control && r.entry > 1 ? () => setValues(removeRepeatEntry(values, control, r.entry)) : undefined;
              return <Content key={f.id} block={f} onRemove={onRemove} />;
            }
            if (f.type === "repeat") {
              const count = repeatCount(values, f.id, f.max);
              return count < f.max ? (
                <div key={f.id} className="col-span-6">
                  <button type="button" className="btn-secondary" onClick={() => setValues({ [f.id]: String(count + 1) })}>
                    {f.addLabel}
                  </button>
                </div>
              ) : null;
            }
            if (f.type === "table") return <TableInput key={f.id} table={f} values={values} setValues={setValues} />;
            return (
              <FieldInput
                key={f.id}
                field={f}
                value={f.compute ? f.compute(values) : values[f.id]}
                error={errors[f.id]}
                options={"options" in f ? effectiveOptions(f.options, f.filterOptions) : undefined}
                onChange={(v) => answer(f, v)}
                formSlug={slug}
              />
            );
          })}
        </div>

        {decline && (
          <div className="mt-6 rounded-lg border border-[var(--danger)] bg-[var(--danger-bg)] p-4 text-sm text-[var(--danger)]" role="alert">
            <p className="font-semibold">{decline.title}</p>
            <p className="mt-1">{decline.message}</p>
          </div>
        )}
        {!decline && Object.keys(errors).length > 0 && (
          <p className="mt-6 text-sm font-medium text-[var(--danger)]" role="alert">
            Please complete the {Object.keys(errors).length === 1 ? "highlighted field" : `${Object.keys(errors).length} highlighted fields`} to continue.
          </p>
        )}
        {status.kind === "error" && (
          <p className="mt-4 rounded-lg bg-[var(--danger-bg)] p-3 text-sm text-[var(--danger)]" role="alert">
            {status.message}
          </p>
        )}

        <div className="mt-8 flex flex-col-reverse gap-3 border-t border-[var(--border)] pt-6 sm:flex-row sm:justify-between">
          <button type="button" className="btn-secondary" onClick={back} disabled={step === 0} style={{ visibility: step === 0 ? "hidden" : undefined }}>
            Back
          </button>
          <button type="submit" className="btn-primary" disabled={status.kind === "submitting" || !!decline}>
            {isLast
              ? status.kind === "submitting"
                ? edit
                  ? "Saving…"
                  : "Submitting…"
                : edit
                  ? "Save changes"
                  : "Submit application"
              : "Continue"}
          </button>
        </div>
        {edit ? (
          <p className="mt-4 text-center text-xs text-[var(--muted)]">
            Changes are saved when you press Save changes on the last step. The PDFs are rebuilt afterwards.
          </p>
        ) : (
          <div className="mt-4 text-center text-xs text-[var(--muted)]">
            <p>
              Your progress is saved as you go.{" "}
              <button type="button" className="btn-link text-xs" onClick={finishLater} disabled={later.state === "sending"}>
                {later.state === "sending" ? "Sending…" : "Save & finish later"}
              </button>
            </p>
            {later.message && (
              <p className={`mt-2 ${later.state === "error" ? "text-[var(--danger)]" : "text-[var(--success)]"}`} role="status">
                {later.message}
              </p>
            )}
          </div>
        )}
      </form>
      {popup && <AnswerPopup popup={popup} onClose={() => setPopup(null)} />}
    </div>
    </BrandContext.Provider>
  );
}

function AnswerPopup({ popup, onClose }: { popup: Popup; onClose: () => void }) {
  const btnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    btnRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const danger = popup.tone === "decline";
  // Next to the answer, kept on screen (a normal page) or at the answer (inside an embed's tall iframe).
  const top = Math.max(16, Math.min(popup.top, window.innerHeight - 280));
  return (
    <div className="fixed inset-0 z-50 bg-black/40" onClick={onClose}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="answer-popup-title"
        aria-describedby="answer-popup-body"
        className={`absolute left-1/2 w-[min(28rem,calc(100%-2rem))] -translate-x-1/2 rounded-xl border-2 bg-[var(--surface)] p-5 shadow-xl ${danger ? "border-[var(--danger)]" : "border-[var(--accent)]"}`}
        style={{ top }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="answer-popup-title" className={`text-lg font-semibold ${danger ? "text-[var(--danger)]" : "text-[var(--brand)]"}`}>
          {danger && <span aria-hidden="true">⚠ </span>}
          {popup.title}
        </h2>
        <p id="answer-popup-body" className="mt-2 text-sm">{popup.message}</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {popup.actions ? (
            popup.actions.map((a) => (
              <button key={a.label} ref={a.primary ? btnRef : undefined} type="button" className={a.primary ? "btn-primary" : "btn-secondary"} onClick={a.run}>
                {a.label}
              </button>
            ))
          ) : (
            <button ref={btnRef} type="button" className="btn-primary" onClick={onClose}>
              {danger ? "Change my answer" : "OK, I understand"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
