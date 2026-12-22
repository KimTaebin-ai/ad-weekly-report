이 폴더의 SPEC.md를 먼저 끝까지 읽어. 이 프로젝트는 SPEC.md가 기준이고, SPEC과 다르게 해야 하면 구현하지 말고 멈춰서 "SPEC 변경: A → B, 이유"로 물어봐.

오늘은 1일차 범위만 한다.

1. Next.js(App Router, TypeScript) 프로젝트를 만들고 sample-data/ 폴더는 그대로 둔다.
2. lib/normalize.ts: SPEC의 채널별 열 매핑대로 naver, meta, google CSV를 공통 스키마로 바꾼다. CSV 앞의 BOM을 처리한다.
3. lib/checks.ts: 검수 규칙 R1~R6을 구현한다. 각 규칙은 {id, level: "block"|"warn", rows, message}를 돌려준다.
4. 테스트를 구현보다 먼저 커밋한다. tests/checks.test.ts에서 sample-data 3개 파일을 넣었을 때 SPEC의 "심어 둔 오류" 4개가 각각 해당 규칙으로 잡히는지 확인한다. 처음엔 실패해야 정상이다.
5. supabase/migrations/에 workspaces, members(role: admin|member), uploads, ad_rows, check_results, reports(status: draft|approved|published) 테이블과 RLS 정책을 만든다. reports.status를 approved로 바꾸는 건 admin만 가능해야 한다.
6. 끝나면 실제로 실행한 명령과 출력만 근거로 아래 표를 채워서 보고해.

| 확인할 것 | 확인 방법 | 결과 |
|---|---|---|
| 심어 둔 오류 4개가 모두 잡힘 | | |
| 정규화 후 채널별 비용 합계가 원본과 같음 | | |
| member 역할로 승인 시도 시 거부됨 | | |

API 키, 비밀번호는 코드에 넣지 말고 .env.local에서 읽고, .env.local은 .gitignore에 넣어.
