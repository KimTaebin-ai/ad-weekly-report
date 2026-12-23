"use client";

import { useActionState } from "react";
import type { PublishActionResult } from "../../actions/publish";

type FormAction = (prev: PublishActionResult | undefined, formData: FormData) => Promise<PublishActionResult>;

export function PublishButton({ action, label }: { action: FormAction; label: string }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="stack">
      {state && !state.ok && (
        <p className="error" data-testid="publish-action-error">
          {state.error}
        </p>
      )}
      <button type="submit" className="approve" disabled={pending}>
        {pending ? "발행 중…" : label}
      </button>
    </form>
  );
}
