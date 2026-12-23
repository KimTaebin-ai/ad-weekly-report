"use server";

// CSV 3개 업로드(또는 내장 테스트 세트 선택) → normalize → runChecks → uploads, ad_rows, check_results 저장 → 검수 결과 화면으로.
// 모든 저장은 로그인한 사용자 세션으로 하므로 RLS(같은 workspace 멤버만)가 걸린다.

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { CHANNELS, CHANNEL_LABEL, checkUploads } from "@/lib/app/pipeline";
import { loadSampleSet } from "@/lib/app/sample-sets-load";
import { getMembership } from "@/lib/app/session";
import type { Channel } from "@/lib/normalize";
import { createClient } from "@/lib/supabase/server";

const MAX_FILE_BYTES = 2 * 1024 * 1024;

export async function uploadCsvs(_prev: { error?: string } | undefined, formData: FormData) {
  const supabase = await createClient();
  const me = await getMembership(supabase);
  if (!me) return { error: "로그인이 필요하거나 workspace 멤버가 아닙니다" };

  // 입력만 다르고(첨부 파일 또는 내장 테스트 세트) 이후 정규화·검수·저장은 같은 경로를 탄다
  const files = {} as Record<Channel, { name: string }>;
  const texts = {} as Record<Channel, string>;
  const sampleSet = formData.get("sampleSet");
  if (typeof sampleSet === "string" && sampleSet !== "") {
    let loaded;
    try {
      loaded = loadSampleSet(sampleSet);
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
    for (const ch of CHANNELS) {
      files[ch] = { name: loaded[ch].name };
      texts[ch] = loaded[ch].text;
    }
  } else {
    for (const ch of CHANNELS) {
      const f = formData.get(ch);
      if (!(f instanceof File) || f.size === 0) return { error: `${CHANNEL_LABEL[ch]} CSV를 선택하세요` };
      if (f.size > MAX_FILE_BYTES) return { error: `${CHANNEL_LABEL[ch]} CSV가 2MB를 넘습니다` };
      files[ch] = f;
      texts[ch] = await f.text();
    }
  }

  let result;
  try {
    result = checkUploads(texts);
  } catch (e) {
    return { error: `파일을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}` };
  }

  const batchId = randomUUID();
  const uploadIds = {} as Record<Channel, string>;
  for (const ch of CHANNELS) uploadIds[ch] = randomUUID();

  const { error: upErr } = await supabase.from("uploads").insert(
    CHANNELS.map((ch) => ({
      id: uploadIds[ch],
      workspace_id: me.workspaceId,
      batch_id: batchId,
      channel: ch,
      filename: files[ch].name,
      source_cost_total: result.sourceCostTotals[ch],
      uploaded_by: me.user.id,
    })),
  );
  if (upErr) return { error: `업로드 저장 실패: ${upErr.message}` };

  // 한 번의 insert로 넣어 id(identity)가 rows 배열 순서대로 매겨지게 한다. 읽을 때 id 순으로 읽는다.
  const { data: inserted, error: rowErr } = await supabase
    .from("ad_rows")
    .insert(result.rows.map((r) => ({ ...r, workspace_id: me.workspaceId, upload_id: uploadIds[r.channel] })))
    .select("id");
  if (rowErr || !inserted) return { error: `행 저장 실패: ${rowErr?.message}` };
  const rowIds = inserted.map((r) => r.id as number).sort((a, b) => a - b);

  // check_results는 업로드 단위 테이블이라 결과를 해당 채널 업로드에 붙인다. 채널이 없는 규칙(R4 등 묶음 전체)도 지적 행의 채널로 나눈다.
  const checkRows = result.checks.flatMap((c) => {
    const byChannel = new Map<Channel, typeof c.rows>();
    for (const ref of c.rows) byChannel.set(ref.channel, [...(byChannel.get(ref.channel) ?? []), ref]);
    // 통과한 규칙도 기록이 남도록 naver 업로드에 빈 결과를 둔다
    if (byChannel.size === 0) byChannel.set("naver", []);
    return [...byChannel].map(([ch, refs]) => ({
      workspace_id: me.workspaceId,
      upload_id: uploadIds[ch],
      rule_id: c.id,
      level: c.level,
      message: c.message,
      rows: refs.map((ref) => ({ ...ref, ad_row_ids: ref.indices.map((i) => rowIds[i]) })),
    }));
  });
  const { error: ckErr } = await supabase.from("check_results").insert(checkRows);
  if (ckErr) return { error: `검수 결과 저장 실패: ${ckErr.message}` };

  redirect(`/batches/${batchId}`);
}
