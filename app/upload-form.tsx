"use client";

import { useActionState } from "react";
import { uploadCsvs } from "./actions/upload";

export function UploadForm() {
  const [state, action, pending] = useActionState(uploadCsvs, undefined);
  return (
    <form action={action} className="stack">
      <label>
        네이버 CSV
        <input type="file" name="naver" accept=".csv,text/csv" required />
      </label>
      <label>
        메타 CSV
        <input type="file" name="meta" accept=".csv,text/csv" required />
      </label>
      <label>
        구글 CSV
        <input type="file" name="google" accept=".csv,text/csv" required />
      </label>
      {state?.error && <p className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>
        {pending ? "검수 중…" : "업로드하고 검수"}
      </button>
    </form>
  );
}
