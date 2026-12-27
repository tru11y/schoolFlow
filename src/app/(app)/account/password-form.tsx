"use client";

import { useActionState } from "react";
import { changePasswordAction, type ChangePasswordState } from "./actions";

const initial: ChangePasswordState = { ok: false, error: null };
const field =
  "h-11 w-full rounded-xl bg-canvas px-3 text-base outline-none ring-1 ring-ink/15 focus-visible:ring-2 focus-visible:ring-accent";

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, initial);
  return (
    <form action={action} className="grid max-w-md gap-4 rounded-2xl bg-surface p-6 ring-1 ring-ink/10">
      <label className="grid gap-1.5 text-sm font-medium">
        Mot de passe actuel
        <input className={field} name="currentPassword" type="password" autoComplete="current-password" required />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Nouveau mot de passe
        <input className={field} name="newPassword" type="password" autoComplete="new-password" minLength={10} maxLength={128} required />
        <span className="text-xs font-normal text-ink/60">10 caractères minimum, différent de l&apos;actuel.</span>
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Confirmer le nouveau mot de passe
        <input className={field} name="confirmPassword" type="password" autoComplete="new-password" required />
      </label>
      <div aria-live="polite" className="min-h-5 text-sm">
        {state.error ? <p className="text-danger">{state.error}</p> : null}
        {state.ok ? <p className="font-medium text-ink">Mot de passe modifié. Les autres appareils ont été déconnectés.</p> : null}
      </div>
      <button
        disabled={pending}
        className="min-h-11 rounded-xl bg-accent px-4 text-sm font-medium text-white outline-none transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent active:scale-95 disabled:opacity-60"
      >
        {pending ? "Enregistrement…" : "Changer le mot de passe"}
      </button>
    </form>
  );
}
