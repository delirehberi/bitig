import {
  FEEDBACK_EMAIL_MODES,
  FEEDBACK_FORM_INTRO_MAX,
  FEEDBACK_FORM_NAME_MAX,
  FEEDBACK_FORM_TITLE_MAX,
  FEEDBACK_THANK_YOU_TEXT_MAX,
  TASK_PRIORITIES,
  type FeedbackEmailMode,
  type TaskPriority,
} from "@bitig/core";
import type { FeedbackFormDraft } from "./feedback-form-draft";

const FIELD_CLASS =
  "w-full rounded-md border border-rule bg-paper px-2 py-1.5 text-xs text-ink disabled:opacity-50";
const LABEL_CLASS = "flex flex-col gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3";
const CHECK_CLASS = "flex items-center gap-2 text-xs font-medium normal-case tracking-normal text-ink";

const EMAIL_LABELS: Readonly<Record<FeedbackEmailMode, string>> = {
  off: "Off",
  optional: "Optional",
  required: "Required",
};

type UpdateDraft = <K extends keyof FeedbackFormDraft>(key: K, value: FeedbackFormDraft[K]) => void;

interface SectionProps {
  readonly draft: FeedbackFormDraft;
  readonly fieldId: (name: string) => string;
  readonly onUpdate: UpdateDraft;
}

function BasicFeedbackFields({ draft, fieldId, onUpdate }: SectionProps) {
  return (
    <>
      <label htmlFor={fieldId("name")} className={LABEL_CLASS}>
        Name
        <input
          id={fieldId("name")}
          className={FIELD_CLASS}
          value={draft.name}
          maxLength={FEEDBACK_FORM_NAME_MAX}
          onChange={(e) => {
            onUpdate("name", e.target.value);
          }}
          required
        />
      </label>
      <label htmlFor={fieldId("title")} className={LABEL_CLASS}>
        Title shown on the form
        <input
          id={fieldId("title")}
          className={FIELD_CLASS}
          value={draft.title}
          maxLength={FEEDBACK_FORM_TITLE_MAX}
          onChange={(e) => {
            onUpdate("title", e.target.value);
          }}
        />
      </label>
      <label htmlFor={fieldId("intro")} className={LABEL_CLASS}>
        Intro
        <textarea
          id={fieldId("intro")}
          className={`${FIELD_CLASS} min-h-16`}
          value={draft.intro}
          maxLength={FEEDBACK_FORM_INTRO_MAX}
          onChange={(e) => {
            onUpdate("intro", e.target.value);
          }}
        />
      </label>
    </>
  );
}

function SubmissionToggleFields({ draft, onUpdate }: Omit<SectionProps, "fieldId">) {
  return (
    <div className="flex flex-wrap gap-4">
      <label className={CHECK_CLASS}>
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(e) => {
            onUpdate("enabled", e.target.checked);
          }}
        />
        Accepting submissions
      </label>
      <label className={CHECK_CLASS}>
        <input
          type="checkbox"
          checked={draft.turnstile}
          onChange={(e) => {
            onUpdate("turnstile", e.target.checked);
          }}
        />
        Require Turnstile check
      </label>
    </div>
  );
}

function SubmitterFieldset({ draft, fieldId, onUpdate }: SectionProps) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-rule p-3">
      <legend className="px-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">Fields</legend>
      <label htmlFor={fieldId("email")} className={LABEL_CLASS}>
        Email
        <select
          id={fieldId("email")}
          className={FIELD_CLASS}
          value={draft.emailMode}
          onChange={(e) => {
            onUpdate("emailMode", e.target.value as FeedbackEmailMode);
          }}
        >
          {FEEDBACK_EMAIL_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {EMAIL_LABELS[mode]}
            </option>
          ))}
        </select>
      </label>
      <label className={CHECK_CLASS}>
        <input
          type="checkbox"
          checked={draft.nameField}
          onChange={(e) => {
            onUpdate("nameField", e.target.checked);
          }}
        />
        Ask for a name
      </label>
      <label htmlFor={fieldId("categories")} className={LABEL_CLASS}>
        Category options (one per line)
        <textarea
          id={fieldId("categories")}
          className={`${FIELD_CLASS} min-h-16 font-mono`}
          value={draft.categoriesText}
          onChange={(e) => {
            onUpdate("categoriesText", e.target.value);
          }}
        />
      </label>
    </fieldset>
  );
}

function TaskDefaultsFieldset({ draft, fieldId, onUpdate }: SectionProps) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-rule p-3">
      <legend className="px-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
        Tasks created from submissions
      </legend>
      <label htmlFor={fieldId("labels")} className={LABEL_CLASS}>
        Default labels (comma separated)
        <input
          id={fieldId("labels")}
          className={FIELD_CLASS}
          value={draft.labelsText}
          onChange={(e) => {
            onUpdate("labelsText", e.target.value);
          }}
        />
      </label>
      <label htmlFor={fieldId("priority")} className={LABEL_CLASS}>
        Default priority
        <select
          id={fieldId("priority")}
          className={FIELD_CLASS}
          value={draft.defaultPriority}
          onChange={(e) => {
            onUpdate("defaultPriority", e.target.value as TaskPriority | "");
          }}
        >
          <option value="">None</option>
          {TASK_PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {priority}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}

function EmbedAndAppearanceFields({ draft, fieldId, onUpdate }: SectionProps) {
  return (
    <>
      <label htmlFor={fieldId("origins")} className={LABEL_CLASS}>
        Allowed origins for embeds (one per line)
        <textarea
          id={fieldId("origins")}
          className={`${FIELD_CLASS} min-h-16 font-mono`}
          placeholder="https://example.com"
          value={draft.allowedOriginsText}
          onChange={(e) => {
            onUpdate("allowedOriginsText", e.target.value);
          }}
        />
      </label>
      <TaskDefaultsFieldset draft={draft} fieldId={fieldId} onUpdate={onUpdate} />
      <label htmlFor={fieldId("thanks")} className={LABEL_CLASS}>
        Thank-you text
        <textarea
          id={fieldId("thanks")}
          className={`${FIELD_CLASS} min-h-12`}
          value={draft.thankYouText}
          maxLength={FEEDBACK_THANK_YOU_TEXT_MAX}
          onChange={(e) => {
            onUpdate("thankYouText", e.target.value);
          }}
        />
      </label>
      <label htmlFor={fieldId("accent")} className={LABEL_CLASS}>
        Accent colour (hex, optional)
        <input
          id={fieldId("accent")}
          className={`${FIELD_CLASS} font-mono`}
          placeholder="#2563eb"
          value={draft.accentColor}
          onChange={(e) => {
            onUpdate("accentColor", e.target.value);
          }}
        />
      </label>
    </>
  );
}

export function FeedbackFormFields({ draft, fieldId, onUpdate }: SectionProps) {
  return (
    <>
      <BasicFeedbackFields draft={draft} fieldId={fieldId} onUpdate={onUpdate} />
      <SubmissionToggleFields draft={draft} onUpdate={onUpdate} />
      <SubmitterFieldset draft={draft} fieldId={fieldId} onUpdate={onUpdate} />
      <EmbedAndAppearanceFields draft={draft} fieldId={fieldId} onUpdate={onUpdate} />
    </>
  );
}
