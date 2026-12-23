// 업로드 화면의 내장 테스트 세트: 목록, 로딩, 원본 파일과 같은 내용, 기대한 검수 결과.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHANNELS, checkUploads } from "@/lib/app/pipeline";
import { SAMPLE_SETS } from "@/lib/app/sample-sets";
import { loadSampleSet } from "@/lib/app/sample-sets-load";

const ROOT = join(__dirname, "..");

describe("SAMPLE_SETS", () => {
  it("세트가 2개 이상이고 각 세트는 채널 3개 파일과 설명을 가진다", () => {
    expect(SAMPLE_SETS.length).toBeGreaterThanOrEqual(2);
    expect(new Set(SAMPLE_SETS.map((s) => s.id)).size).toBe(SAMPLE_SETS.length);
    for (const s of SAMPLE_SETS) {
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.description.length).toBeGreaterThan(0);
      expect(Object.keys(s.files).sort()).toEqual([...CHANNELS].sort());
    }
  });

  it("'심어 둔 오류 4개'는 sample-data, 'R2 수정본'은 tests/fixtures 파일을 쓴다", () => {
    const planted = SAMPLE_SETS.find((s) => s.id === "planted-errors")!;
    const fixed = SAMPLE_SETS.find((s) => s.id === "r2-fixed")!;
    expect(planted.title).toBe("심어 둔 오류 4개");
    expect(fixed.title).toBe("R2 수정본");
    expect(Object.values(planted.files).every((p) => p.startsWith("sample-data/"))).toBe(true);
    expect(Object.values(fixed.files).every((p) => p.startsWith("tests/fixtures/"))).toBe(true);
  });
});

describe("loadSampleSet", () => {
  it("원본 파일 내용과 파일 이름을 그대로 돌려준다", () => {
    for (const s of SAMPLE_SETS) {
      const loaded = loadSampleSet(s.id);
      for (const ch of CHANNELS) {
        expect(loaded[ch].text).toBe(readFileSync(join(ROOT, s.files[ch]), "utf8"));
        expect(loaded[ch].name).toBe(s.files[ch].split("/").pop());
      }
    }
  });

  it("없는 세트 id는 에러", () => {
    expect(() => loadSampleSet("nope")).toThrow(/테스트 세트/);
  });

  const texts = (id: string) => {
    const l = loadSampleSet(id);
    return { naver: l.naver.text, meta: l.meta.text, google: l.google.text };
  };
  const flagged = (id: string) =>
    checkUploads(texts(id))
      .checks.filter((c) => c.rows.length > 0)
      .map((c) => c.id);

  it("'심어 둔 오류 4개': R2 차단, R3·R4·R5 경고", () => {
    expect(flagged("planted-errors")).toEqual(["R2", "R3", "R4", "R5"]);
    expect(checkUploads(texts("planted-errors")).blocking.map((c) => c.id)).toEqual(["R2"]);
  });

  it("'R2 수정본': 차단 없음", () => {
    expect(checkUploads(texts("r2-fixed")).blocking).toEqual([]);
    expect(flagged("r2-fixed")).toEqual(["R3", "R4", "R5"]);
  });
});
