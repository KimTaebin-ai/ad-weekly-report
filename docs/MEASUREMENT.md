# 측정 (도입 전후 비교)

SPEC.md "측정" 표 형식. 각 숫자 옆에 근거(명령, 출력, 파일)를 적는다.

| 항목 | 도입 전 (손으로) | 도입 후 | 도입 후 근거 |
|---|---|---|---|
| 업로드부터 보고 완성까지 걸린 시간 | 【오너 측정값】 | 【배포 스모크 측정값】 | 아래 "1. 걸린 시간" |
| 놓친 오류 수 (심어 둔 4개 중) | 【오너 측정값】 | 0개 (4개 모두 잡음) | 아래 "2. 놓친 오류 수" |
| 승인 전 담당자가 고친 횟수 | 해당 없음 | 【배포 스모크 측정값】 | 아래 "3. 승인 전 수정 횟수" |

주석: 도입 전 측정은 측정자가 오류 목록(SPEC "샘플 데이터" 표)을 미리 앎. 그래서 도입 전 "놓친 오류 수"는 실제 업무보다 유리하게 나올 수 있다.

## 1. 걸린 시간 (도입 후)

【배포 스모크 측정값】

## 2. 놓친 오류 수 (도입 후): 0개

sample-data의 원본 CSV 3개를 앱의 업로드 처리와 같은 함수(`lib/app/pipeline.ts`의 `checkUploads` → 정규화 + R1~R6)에 넣은 결과.

명령 (임시 스크립트, 커밋하지 않음):

```ts
// checkUploads({ naver, meta, google: sample-data/*.csv }) 결과를 규칙별로 출력
for (const c of u.checks) console.log(c.id, c.level, c.rows.length, JSON.stringify(c.rows));
```

출력 (2026-12-23):

```
R1 block 0 []
R2 block 1 [{"channel":"meta","date":"2026-12-09","campaign":"Prospecting_Reels","indices":[46]}]
R3 warn 1 [{"channel":"google","date":"2026-12-08","campaign":"Search_브랜드","indices":[72,97]}]
R4 warn 1 [{"channel":"naver","date":"2026-12-18","campaign":"일반키워드_침대","indices":[]}]
R5 warn 1 [{"channel":"naver","date":"2026-12-16","campaign":"일반키워드_소파","indices":[28]}]
R6 block 0 []
```

| 심어 둔 오류 (SPEC) | 잡은 규칙 | 결과 |
|---|---|---|
| naver 12-16 일반키워드_소파 비용 4배 | R5 | 잡음 (직전 7일 평균의 3.2배) |
| naver 12-18 일반키워드_침대 행 누락 | R4 | 잡음 |
| meta 1주차 행 하나의 비용 음수 | R2 | 잡음 (12-09 Prospecting_Reels, 차단) |
| google 12-08 행 하나 중복 | R3 | 잡음 (Search_브랜드, 경고) |

같은 결과를 앱 화면에서도 확인한다: `npx playwright test` 중 `e2e/approve.spec.ts` "원본 sample-data는 R2(meta 음수) 차단으로 초안을 만들 수 없다" (sample-data를 실제로 업로드, 통과). 규칙별 단위 테스트는 `tests/checks.test.ts`.

## 3. 승인 전 수정 횟수 (도입 후)

【배포 스모크 측정값】
