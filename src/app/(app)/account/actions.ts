"use server";

import { headers } from "next/headers";
import { z } from "zod";
import {
  PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, WeakPasswordError,
} from "@/core/application/auth/change-password";
import { InvalidCredentialsError, RateLimitedError } from "@/core/domain/errors";
import { prisma } from "@/infrastructure/db/prisma";
import { container } from "@/presentation/auth/container";
import { getPrincipal } from "@/presentation/auth/guards";

const schema = z
  .object({
    currentPassword: z.string().min(1, "Saisissez votre mot de passe actuel.").max(256),
    newPassword: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `${PASSWORD_MIN_LENGTH} caractères minimum.`)
      .max(PASSWORD_MAX_LENGTH, `${PASSWORD_MAX_LENGTH} caractères maximum.`),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Les deux mots de passe ne correspondent pas.",
  });

export interface ChangePasswordState {
  ok: boolean;
  error: string | null;
}

/** Not wrapped in `secureAction`: its audit entry would record the raw input, passwords included. */
export async function changePasswordAction(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const principal = await getPrincipal();
  if (!principal) return { ok: false, error: "Session expirée. Reconnectez-vous." };

  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Saisie invalide." };

  const h = await headers();
  const account = await prisma.user.findUnique({ where: { id: principal.userId }, select: { email: true } });
  try {
    await container().changePassword.execute({
      userId: principal.userId,
      sessionId: principal.sessionId,
      schoolId: principal.schoolId,
      role: principal.role,
      email: account?.email ?? null,
      currentPassword: parsed.data.currentPassword,
      newPassword: parsed.data.newPassword,
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip"),
      userAgent: h.get("user-agent"),
    });
  } catch (err) {
    if (err instanceof RateLimitedError) {
      return { ok: false, error: `Trop de tentatives. Réessayez dans ${Math.max(1, Math.ceil(err.retryAfterSec / 60))} min.` };
    }
    if (err instanceof InvalidCredentialsError) return { ok: false, error: "Mot de passe actuel incorrect." };
    if (err instanceof WeakPasswordError) {
      return {
        ok: false,
        error:
          err.reason === "same_as_current"
            ? "Le nouveau mot de passe doit être différent de l'actuel."
            : "Le mot de passe ne doit pas contenir votre adresse e-mail.",
      };
    }
    throw err;
  }
  return { ok: true, error: null };
}
