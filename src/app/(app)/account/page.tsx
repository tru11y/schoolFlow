import { requireAuth } from "@/presentation/auth/guards";
import { PasswordForm } from "./password-form";

export const metadata = { title: "Mon compte · SchoolFlow" };

export default async function AccountPage() {
  await requireAuth();
  return (
    <div className="grid gap-6 py-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Mon mot de passe</h1>
        <p className="mt-1 text-sm text-ink/70">
          Après le changement, vous restez connecté ici ; vos autres appareils sont déconnectés.
        </p>
      </div>
      <PasswordForm />
    </div>
  );
}
