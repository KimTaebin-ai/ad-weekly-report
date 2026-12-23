// 내장 테스트 세트 파일을 서버에서 읽는다. 결과는 파일 업로드와 같은 {이름, 내용}이라 같은 파이프라인을 탄다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Channel } from "../normalize";
import { SAMPLE_SETS, fileName } from "./sample-sets";

export function loadSampleSet(id: string): Record<Channel, { name: string; text: string }> {
  const set = SAMPLE_SETS.find((s) => s.id === id);
  if (!set) throw new Error(`없는 테스트 세트입니다: ${id}`);
  const out = {} as Record<Channel, { name: string; text: string }>;
  for (const [ch, path] of Object.entries(set.files) as [Channel, string][]) {
    out[ch] = { name: fileName(path), text: readFileSync(join(process.cwd(), path), "utf8") };
  }
  return out;
}
