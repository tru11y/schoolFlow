"use client";

import type { ReactNode } from "react";

/** GET form that resubmits as soon as any of its fields changes. */
export function AutoSubmitForm({ action, label, children }: { action: string; label: string; children: ReactNode }) {
  return (
    <form
      method="get"
      action={action}
      aria-label={label}
      onChange={(e) => e.currentTarget.requestSubmit()}
      className="mb-4 flex flex-wrap items-end gap-3"
    >
      {children}
    </form>
  );
}
