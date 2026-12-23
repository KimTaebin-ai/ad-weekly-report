"use client";

import { useActionState, useState } from "react";
import { uploadCsvs } from "./actions/upload";
import { CHANNEL_LABEL, CHANNELS } from "@/lib/app/pipeline";
import { SAMPLE_SETS, fileName } from "@/lib/app/sample-sets";

type Mode = "file" | "sample";

export function UploadForm() {
  const [state, action, pending] = useActionState(uploadCsvs, undefined);
  const [mode, setMode] = useState<Mode>("file");
  const [setId, setSetId] = useState(SAMPLE_SETS[0].id);
  const selected = SAMPLE_SETS.find((s) => s.id === setId)!;

  return (
    <form action={action} className="stack">
      <div className="mode-switch" role="radiogroup" aria-label="입력 방식">
        <label className="inline">
          <input type="radio" name="mode" value="file" checked={mode === "file"} onChange={() => setMode("file")} />
          파일 첨부
        </label>
        <label className="inline">
          <input type="radio" name="mode" value="sample" checked={mode === "sample"} onChange={() => setMode("sample")} />
          테스트 세트
        </label>
      </div>

      {mode === "file" ? (
        <>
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
        </>
      ) : (
        <>
          <fieldset>
            <legend>내장 테스트 세트 (데모용, 파일 없이 바로 실행)</legend>
            {SAMPLE_SETS.map((s) => (
              <div key={s.id} className="sample-set">
                <label className="inline">
                  <input
                    type="radio"
                    name="sampleSet"
                    value={s.id}
                    checked={setId === s.id}
                    onChange={() => setSetId(s.id)}
                    aria-describedby={`sample-set-desc-${s.id}`}
                  />
                  <strong>{s.title}</strong>
                </label>
                <p id={`sample-set-desc-${s.id}`} className="muted">
                  {s.description}
                </p>
              </div>
            ))}
          </fieldset>
          <div data-testid="sample-set-files">
            <p className="muted">들어갈 파일</p>
            <ul className="rows">
              {CHANNELS.map((ch) => (
                <li key={ch}>
                  {CHANNEL_LABEL[ch]}: {fileName(selected.files[ch])}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}

      {state?.error && <p className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>
        {pending ? "검수 중…" : mode === "file" ? "업로드하고 검수" : "테스트 세트로 검수"}
      </button>
    </form>
  );
}
