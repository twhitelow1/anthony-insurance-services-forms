import {
  type Field,
  type FormDefinition,
  type FormValues,
  type InputField,
  type Section,
  isInputField,
  parseUploadRef,
  tableCellId,
  tableRowCountId,
  repeatCount,
} from "./types";

export type FieldErrors = Record<string, string>;

export const isVisible = (field: Field, values: FormValues) =>
  !field.showIf || field.showIf(values);

export const visibleInputs = (section: Section, values: FormValues): InputField[] =>
  section.fields.filter(isInputField).filter((f) => isVisible(f, values));

const isEmpty = (v: FormValues[string]) =>
  v === undefined || (Array.isArray(v) ? v.length === 0 : v.trim() === "");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const REQUIRED_MESSAGE = "This field is required.";

/** The decline popup for this field's current answer, if any. */
export function declined(field: InputField, values: FormValues) {
  return "decline" in field && field.decline && values[field.id] === field.decline.when ? field.decline : null;
}

export function validateField(field: InputField, values: FormValues): string | null {
  const value = values[field.id];
  if (isEmpty(value)) return field.required ? REQUIRED_MESSAGE : null;
  const decline = declined(field, values);
  if (decline) return decline.message;
  if (Array.isArray(value)) {
    if (field.type === "checkboxes") {
      const allowed = new Set(field.options.map((o) => o.value));
      if (value.some((v) => !allowed.has(v))) return "Invalid selection.";
    }
    if (field.type === "file") {
      if (value.some((v) => !parseUploadRef(v))) return "One of the files didn't upload. Remove it and try again.";
      if (value.length > (field.maxFiles ?? 5)) return `Attach at most ${field.maxFiles ?? 5} files.`;
    }
    return null;
  }

  const v = value!.trim();
  switch (field.type) {
    case "email":
      return EMAIL_RE.test(v) ? null : "Enter a valid email address.";
    case "tel":
      return v.replace(/\D/g, "").length >= 10 ? null : "Enter a valid phone number.";
    case "url":
      return /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(v) ? null : "Enter a valid website.";
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(v) ? null : "Enter a valid date.";
    case "number":
    case "currency": {
      const n = Number(v.replace(/[$,]/g, ""));
      if (Number.isNaN(n)) return "Enter a number.";
      if (field.min !== undefined && n < field.min) return `Must be at least ${field.min}.`;
      if (field.max !== undefined && n > field.max) return field.maxMessage ?? `Must be at most ${field.max}.`;
      return null;
    }
    case "select":
    case "radio": {
      const opts = field.filterOptions ? field.filterOptions(field.options, values) : field.options;
      return opts.some((o) => o.value === v) ? null : "Choose one of the options.";
    }
    case "signature":
      return /^data:image\/(png|jpeg);base64,/.test(v) ? null : "Please sign the application.";
    default:
      return null;
  }
}

export interface ValidateOptions {
  /**
   * Staff testing mode: empty required fields pass, except these (an application
   * can't be saved without an email). Wrong formats and declines still fail.
   */
  skipRequired?: boolean;
}

/** Still required in testing mode. */
const ALWAYS_REQUIRED = new Set(["email"]);

export function validateSection(section: Section, values: FormValues, opts: ValidateOptions = {}): FieldErrors {
  const errors: FieldErrors = {};
  for (const field of visibleInputs(section, values)) {
    const err = validateField(field, values);
    if (!err) continue;
    if (opts.skipRequired && err === REQUIRED_MESSAGE && !ALWAYS_REQUIRED.has(field.id)) continue;
    errors[field.id] = err;
  }
  return errors;
}

export function validateForm(form: FormDefinition, values: FormValues, opts: ValidateOptions = {}): FieldErrors {
  return Object.assign({}, ...form.sections.map((s) => validateSection(s, values, opts)));
}

/**
 * Remove anything the form doesn't define or that's currently hidden, so a
 * hidden branch the user filled in and then toggled off is never submitted.
 */
/** The highest entry number with an answer (`${prefix}${n}_…`), at least 1. */
function filledEntries(values: FormValues, prefix: string, max: number) {
  let n = 1;
  for (const [k, v] of Object.entries(values)) {
    const m = k.startsWith(prefix) ? k.slice(prefix.length).match(/^(\d+)_/) : null;
    if (m && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)) n = Math.max(n, Number(m[1]));
  }
  return Math.min(n, max);
}

export function pruneValues(form: FormDefinition, values: FormValues): FormValues {
  const out: FormValues = {};
  for (const section of form.sections) {
    for (const field of section.fields) {
      if (!isVisible(field, values)) continue;
      if (field.type === "repeat") {
        // Applications from before the "+ Add another" button have no count: count their filled entries.
        out[field.id] = String(values[field.id] === undefined ? filledEntries(values, field.prefix, field.max) : repeatCount(values, field.id, field.max));
      } else if (field.type === "table") {
        const rows = clampRows(values[tableRowCountId(field.id)], field.maxRows);
        out[tableRowCountId(field.id)] = String(rows);
        for (let r = 1; r <= rows; r++) {
          for (const col of field.columns) {
            const id = tableCellId(field.id, r, col.id);
            if (typeof values[id] === "string") out[id] = values[id];
          }
        }
      } else if (isInputField(field) && field.compute) {
        // Worked out from other answers; whatever the browser sent is ignored.
        const v = field.compute(values);
        if (v !== undefined) out[field.id] = v;
      } else if (isInputField(field) && values[field.id] !== undefined) {
        out[field.id] = values[field.id];
      }
    }
  }
  return out;
}

export const clampRows = (raw: FormValues[string], max: number) => {
  const n = Number(raw ?? 1);
  return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 1), max) : 1;
};

/** Compliance popups the submitted answers triggered (visible questions only), in form order. */
export function triggeredNotices(form: FormDefinition, values: FormValues) {
  return form.sections
    .flatMap((s) => visibleInputs(s, values))
    .flatMap((f) => ("notice" in f && f.notice && values[f.id] === f.notice.when ? [{ fieldId: f.id, ...f.notice }] : []));
}

/** File questions left empty that ask for a reminder (e.g. "a waiver is required before coverage starts"). */
export function missingUploads(form: FormDefinition, values: FormValues) {
  return form.sections
    .flatMap((s) => visibleInputs(s, values))
    .flatMap((f) => {
      const v = values[f.id];
      const empty = !(Array.isArray(v) && v.length);
      return f.type === "file" && f.missingNotice && empty ? [{ fieldId: f.id, ...f.missingNotice }] : [];
    });
}
