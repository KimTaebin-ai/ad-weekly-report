// 업로드 화면의 내장 테스트 세트(데모용). 검토자가 CSV 파일 없이 같은 파이프라인을 돌려 보게 한다.
// 이 모듈은 목록(메타데이터)만 가진다. 파일 읽기는 서버 전용 sample-sets-load.ts.
// 파일은 저장소의 원본(sample-data/, tests/fixtures/)을 그대로 읽는다. next.config.ts의
// outputFileTracingIncludes로 배포 번들에 들어간다.

import type { Channel } from "../normalize";

export interface SampleSet {
  id: string;
  title: string;
  /** 무엇이 들어 있고 어떤 검수 결과가 나와야 하는지 */
  description: string;
  /** 저장소 루트 기준 경로 */
  files: Record<Channel, string>;
}

export const SAMPLE_SETS: SampleSet[] = [
  {
    id: "planted-errors",
    title: "심어 둔 오류 4개",
    description:
      "원본 샘플(가상 브랜드 2주치). 메타 음수 비용(R2 차단), 구글 중복 행(R3 경고), 빠진 캠페인 일자(R4 경고), 네이버 비용 급증(R5 경고)이 잡혀야 하고, R2 차단 때문에 초안을 만들 수 없다.",
    files: {
      naver: "sample-data/naver_searchad_2026-12-07_2026-12-20.csv",
      meta: "sample-data/meta_ads_2026-12-07_2026-12-20.csv",
      google: "sample-data/google_ads_2026-12-07_2026-12-20.csv",
    },
  },
  {
    id: "r2-fixed",
    title: "R2 수정본",
    description:
      "위 샘플에서 메타 음수 비용만 고친 파일. 차단 없이 R3·R4·R5 경고만 나오므로 초안 생성 → 수정 → 승인(admin) → 발행까지 바로 해 볼 수 있다.",
    files: {
      naver: "tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv",
      meta: "tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv",
      google: "tests/fixtures/google_ads_2026-12-07_2026-12-20.csv",
    },
  },
];

export const fileName = (path: string) => path.split("/").pop()!;
