"use client";

import { useActionState } from "react";
import { createDraft } from "../../actions/reports";

export interface R3Group {
  label: string;
  options: { rowId: number; label: string; checked: boolean }[];
}

export function DraftForm({ batchId, groups, blocked }: { batchId: string; groups: R3Group[]; blocked: string[] }) {
  const [state, action, pending] = useActionState(createDraft, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="batchId" value={batchId} />
      {groups.length > 0 && (
        <div className="stack">
          <p className="muted">R3 중복: 묶음마다 집계에 쓸 행 하나를 고르세요. 고르지 않은 행은 집계에서 빠집니다 (R1 비용 합계 비교에는 그대로 들어감).</p>
          {groups.map((g, gi) => (
            <fieldset key={gi} data-testid="r3-group">
              <legend>{g.label}</legend>
              {g.options.map((o) => (
                <label key={o.rowId} className="inline">
                  <input type="radio" name={`r3:${gi}`} value={o.rowId} defaultChecked={o.checked} />
                  {o.label}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      )}
      {blocked.length > 0 && (
        <p className="error" data-testid="draft-blocked">
          차단된 검수 결과가 있어 초안을 만들 수 없습니다: {blocked.join(", ")}
        </p>
      )}
      {state?.error && <p className="error">{state.error}</p>}
      <button type="submit" disabled={pending || blocked.length > 0}>
        {pending ? "초안 생성 중…" : "초안 생성"}
      </button>
    </form>
  );
}
