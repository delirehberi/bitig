import type { PlatformRole } from "@bitig/core";
import { UserPlus } from "lucide-react";
import { useState, type SyntheticEvent } from "react";
import { createAdminUser, type AdminUserItem } from "../../services/multi-user";

interface CreateUserInputsProps {
  readonly email: string;
  readonly username: string;
  readonly displayName: string;
  readonly role: PlatformRole;
  readonly creating: boolean;
  readonly onEmailChange: (v: string) => void;
  readonly onUsernameChange: (v: string) => void;
  readonly onDisplayNameChange: (v: string) => void;
  readonly onRoleChange: (v: PlatformRole) => void;
}

function TextInput(props: {
  readonly type: "email" | "text";
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly mono?: boolean | undefined;
  readonly onChange: (v: string) => void;
}) {
  return (
    <input
      type={props.type}
      required
      aria-label={props.label}
      placeholder={props.placeholder}
      value={props.value}
      onChange={(e) => {
        props.onChange(e.target.value);
      }}
      className={`rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink${props.mono ? " font-mono" : ""}`}
      disabled={props.disabled}
    />
  );
}

function CreateUserInputs(props: CreateUserInputsProps) {
  return (
    <>
      <TextInput
        type="email"
        label="New user email"
        placeholder="email@example.com"
        value={props.email}
        disabled={props.creating}
        onChange={props.onEmailChange}
      />
      <TextInput
        type="text"
        label="New user username"
        placeholder="username"
        value={props.username}
        disabled={props.creating}
        mono
        onChange={props.onUsernameChange}
      />
      <TextInput
        type="text"
        label="New user display name"
        placeholder="Display Name"
        value={props.displayName}
        disabled={props.creating}
        onChange={props.onDisplayNameChange}
      />
      <select
        aria-label="New user platform role"
        value={props.role}
        onChange={(e) => {
          props.onRoleChange(e.target.value as PlatformRole);
        }}
        className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink"
        disabled={props.creating}
      >
        <option value="user">user</option>
        <option value="admin">admin</option>
      </select>
    </>
  );
}

interface AdminCreateUserSectionProps {
  readonly onUserCreated: (user: AdminUserItem) => void;
  readonly onError: (message: string | null) => void;
}

function useCreateAdminUserForm({ onUserCreated, onError }: AdminCreateUserSectionProps) {
  const [newEmail, setNewEmail] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newRole, setNewRole] = useState<PlatformRole>("user");
  const [creating, setCreating] = useState(false);

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newEmail.trim() || !newUsername.trim() || !newDisplayName.trim()) return;
    setCreating(true);
    onError(null);
    try {
      const created = await createAdminUser({
        email: newEmail.trim(),
        username: newUsername.trim(),
        displayName: newDisplayName.trim(),
        platformRole: newRole,
      });
      onUserCreated({ ...created.user, orgCount: 0 });
      setNewEmail("");
      setNewUsername("");
      setNewDisplayName("");
      setNewRole("user");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not create user");
    } finally {
      setCreating(false);
    }
  }

  return {
    newEmail,
    setNewEmail,
    newUsername,
    setNewUsername,
    newDisplayName,
    setNewDisplayName,
    newRole,
    setNewRole,
    creating,
    handleSubmit,
  };
}

export function AdminCreateUserSection(props: AdminCreateUserSectionProps) {
  const form = useCreateAdminUserForm(props);

  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-5 shadow-xs">
      <h2 className="m-0 mb-3 flex items-center gap-2 font-display text-base font-bold text-ink">
        <UserPlus size={16} aria-hidden="true" className="text-accent-ink" />
        Create User
      </h2>
      <form onSubmit={(e) => void form.handleSubmit(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-5">
        <CreateUserInputs
          email={form.newEmail}
          username={form.newUsername}
          displayName={form.newDisplayName}
          role={form.newRole}
          creating={form.creating}
          onEmailChange={form.setNewEmail}
          onUsernameChange={form.setNewUsername}
          onDisplayNameChange={form.setNewDisplayName}
          onRoleChange={form.setNewRole}
        />
        <button
          type="submit"
          disabled={form.creating}
          className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
        >
          {form.creating ? "Creating\u2026" : "Create user"}
        </button>
      </form>
    </section>
  );
}
