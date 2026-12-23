"use client";

import { useActionState } from "react";
import type { ActionResult } from "@/lib/app/session";

type FormAction = (prev: ActionResult | undefined, formData: FormData) => Promise<ActionResult>;

export function ReportEditor({ body, action }: { body: string; action: FormAction }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="stack">
      <label>
        본문
        <textarea name="body" defaultValue={body} rows={8} />
      </label>
      {state && !state.ok && <p className="error">{state.error}</p>}
      <button type="submit" className="secondary" disabled={pending}>
        수정 저장
      </button>
    </form>
  );
}

export function ApproveButton({ action }: { action: FormAction }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="stack">
      {state && !state.ok && <p className="error">{state.error}</p>}
      <button type="submit" className="approve" disabled={pending}>
        승인
      </button>
    </form>
  );
}
