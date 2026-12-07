import type { Dispatch, ReactNode, SetStateAction, SyntheticEvent } from "react";
import { Link } from "../routing/Link";
import { hrefFor } from "../routing/router";

interface RegisterFieldProps {
  readonly id: string;
  readonly name: string;
  readonly label: ReactNode;
  readonly type: "email" | "text";
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: Dispatch<SetStateAction<string>>;
  readonly disabled: boolean;
  readonly autoComplete?: string | undefined;
  readonly required?: boolean | undefined;
  readonly autoFocus?: boolean | undefined;
}

function RegisterField({
  id,
  name,
  label,
  type,
  placeholder,
  value,
  onChange,
  disabled,
  autoComplete,
  required,
  autoFocus,
}: RegisterFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-ink-2">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        required={required}
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        disabled={disabled}
      />
    </div>
  );
}

interface RegisterDetailsFormProps {
  readonly email: string;
  readonly setEmail: Dispatch<SetStateAction<string>>;
  readonly username: string;
  readonly setUsername: Dispatch<SetStateAction<string>>;
  readonly displayName: string;
  readonly setDisplayName: Dispatch<SetStateAction<string>>;
  readonly organisationName: string;
  readonly setOrganisationName: Dispatch<SetStateAction<string>>;
  readonly submitting: boolean;
  readonly next: string | undefined;
  readonly invite: string | undefined;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

function RegisterAccountFields(
  props: Pick<
    RegisterDetailsFormProps,
    "email" | "setEmail" | "username" | "setUsername" | "displayName" | "setDisplayName" | "submitting"
  >,
) {
  return (
    <>
      <RegisterField
        id="register-email"
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        autoFocus
        placeholder="you@example.com"
        value={props.email}
        onChange={props.setEmail}
        disabled={props.submitting}
      />
      <RegisterField
        id="register-username"
        name="username"
        label="Username"
        type="text"
        autoComplete="username"
        required
        placeholder="alice"
        value={props.username}
        onChange={props.setUsername}
        disabled={props.submitting}
      />
      <RegisterField
        id="register-display-name"
        name="displayName"
        label="Display name"
        type="text"
        autoComplete="name"
        required
        placeholder="Alice Example"
        value={props.displayName}
        onChange={props.setDisplayName}
        disabled={props.submitting}
      />
    </>
  );
}

export function RegisterDetailsForm(props: RegisterDetailsFormProps) {
  const loginHref = hrefFor({
    name: "login",
    ...(props.next ? { next: props.next } : {}),
    ...(props.invite ? { invite: props.invite } : {}),
  });
  return (
    <form onSubmit={props.onSubmit} className="flex flex-col gap-4">
      <RegisterAccountFields {...props} />
      {!props.invite && (
        <RegisterField
          id="register-org-name"
          name="organisationName"
          label={
            <>
              Organisation name{" "}
              <span className="font-normal text-ink-3">(optional — can create in onboarding)</span>
            </>
          }
          type="text"
          placeholder="Acme Labs"
          value={props.organisationName}
          onChange={props.setOrganisationName}
          disabled={props.submitting}
        />
      )}
      <button
        type="submit"
        disabled={props.submitting}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {props.submitting ? "Sending verification code\u2026" : "Send verification code"}
      </button>
      <p className="m-0 text-center text-xs text-ink-3">
        Already have an account?{" "}
        <Link href={loginHref} className="font-semibold text-accent-ink hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}

interface RegisterCodeFormProps {
  readonly code: string;
  readonly setCode: Dispatch<SetStateAction<string>>;
  readonly submitting: boolean;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
  readonly onBack: () => void;
}

export function RegisterCodeForm({ code, setCode, submitting, onSubmit, onBack }: RegisterCodeFormProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <div>
        <label htmlFor="register-code" className="block text-xs font-semibold text-ink-2">
          Verification code
        </label>
        <input
          id="register-code"
          name="code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          autoFocus
          placeholder="123456"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-sm tracking-widest text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          disabled={submitting}
        />
      </div>
      <button
        type="submit"
        disabled={submitting}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submitting ? "Verifying\u2026" : "Complete registration"}
      </button>
      <button
        type="button"
        onClick={onBack}
        disabled={submitting}
        className="rounded-md border border-rule bg-paper-2 px-4 py-2 text-xs font-semibold text-ink-2 transition-colors hover:bg-paper-3"
      >
        Back to details
      </button>
    </form>
  );
}
