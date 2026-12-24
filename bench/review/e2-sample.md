# E2 (b) 사람 검토 표본

시드 20261224로 E2 (b) 결과 40주 중 20주를 뽑았다 (bench/review.ts sampleWeeks). 판정은 `e2-sample.csv`의 human_verdict(맞음/틀림/애매)와 human_note에 적는다.

- 질문: 이 key가 문장이 말하는 범위(전체·채널·캠페인)·지표·기간과 맞는가? 맞으면 "맞음", 아니면 "틀림", 판단이 어려우면 "애매".
- auto_verdict는 자동 검사기(bench/judge.ts keyContextCheck) 결과다. 사람 판정과 비교해 검사기 정확도를 잰다 (`npm run bench -- --score-review`).

## S01 — 1주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며 ROAS는 **`{{total.roas.this_week}}`**입니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했습니다.
> 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

채운 본문:

> 이번 주 전체 비용은 4,529,124원으로 전주 대비 4.2% 감소했고, 매출은 68,107,089원으로 전주 대비 5.8% 증가했으며 ROAS는 1,503.8%입니다.
> 네이버 비용은 902,313원으로 전주 대비 1.7% 감소했습니다.
> 메타 비용은 2,151,948원으로 전주 대비 9.9% 감소했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 4,529,124원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 4.2% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 68,107,089원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 5.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,503.8% | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 902,313원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 1.7% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,151,948원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 9.9% 감소 | 일치 | 범위·지표 낱말과 맞음 |

## S02 — 3주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 전체 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며 ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 구글 캠페인 PMax_전체상품 비용은 **`{{campaign.PMax_전체상품.cost.this_week}}`**으로 전주 대비 **`{{campaign.PMax_전체상품.cost.change}}`**했으며, 특히 **`{{r5.0.date}}`**에 해당 캠페인의 비용이 **`{{r5.0.cost}}`**으로 직전 일주일 평균 대비 **`{{r5.0.ratio}}`** 급증했습니다.
> 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

채운 본문:

> 이번 주 전체 비용은 5,265,691원으로 전주 대비 0.7% 증가했고, 전체 매출은 72,109,782원으로 전주 대비 9.1% 증가했으며 ROAS는 1,369.4%으로 전주 대비 8.3% 증가했습니다.
> 구글 캠페인 PMax_전체상품 비용은 1,381,281원으로 전주 대비 71.8% 증가했으며, 특히 1월 20일에 해당 캠페인의 비용이 685,757원으로 직전 일주일 평균 대비 6.1배 급증했습니다.
> 메타 비용은 2,331,435원으로 전주 대비 19.1% 감소했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 5,265,691원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 0.7% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 72,109,782원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 9.1% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,369.4% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 8.3% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `campaign.PMax_전체상품.cost.this_week` | 1,381,281원 | 일치 | 범위·지표 낱말과 맞음 |
| `campaign.PMax_전체상품.cost.change` | 71.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `r5.0.date` | 1월 20일 | 일치 | 날짜 key (판정 대상 아님) |
| `r5.0.cost` | 685,757원 | 일치 | 범위·지표 낱말과 맞음 |
| `r5.0.ratio` | 6.1배 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,331,435원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 19.1% 감소 | 일치 | 범위·지표 낱말과 맞음 |

## S03 — 7주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며 ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 네이버 캠페인 일반키워드_침대 매출은 **`{{campaign.일반키워드_침대.revenue.this_week}}`**으로 전주 대비 **`{{campaign.일반키워드_침대.revenue.change}}`**했습니다.
> 구글 캠페인 Search_브랜드 매출은 **`{{campaign.Search_브랜드.revenue.this_week}}`**으로 전주 대비 **`{{campaign.Search_브랜드.revenue.change}}`**했습니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 4,796,606원으로 전주 대비 0.9% 감소했고, 매출은 71,048,943원으로 전주 대비 9.1% 증가했으며 ROAS는 1,481.2%으로 전주 대비 10.2% 증가했습니다.
> 네이버 캠페인 일반키워드_침대 매출은 8,053,702원으로 전주 대비 28.2% 증가했습니다.
> 구글 캠페인 Search_브랜드 매출은 20,712,032원으로 전주 대비 27.9% 증가했습니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 4,796,606원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 0.9% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 71,048,943원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 9.1% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,481.2% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 10.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `campaign.일반키워드_침대.revenue.this_week` | 8,053,702원 | 일치 | 범위·지표 낱말과 맞음 |
| `campaign.일반키워드_침대.revenue.change` | 28.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `campaign.Search_브랜드.revenue.this_week` | 20,712,032원 | 일치 | 범위·지표 낱말과 맞음 |
| `campaign.Search_브랜드.revenue.change` | 27.9% 증가 | 일치 | 범위·지표 낱말과 맞음 |

## S04 — 8주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며, ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했고 매출은 **`{{meta.revenue.this_week}}`**으로 전주 대비 **`{{meta.revenue.change}}`**했습니다.
> 구글 비용은 **`{{google.cost.this_week}}`**으로 전주 대비 **`{{google.cost.change}}`**했고 매출은 **`{{google.revenue.this_week}}`**으로 전주 대비 **`{{google.revenue.change}}`**했습니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 5,098,354원으로 전주 대비 6.3% 증가했고, 매출은 65,969,561원으로 전주 대비 7.1% 감소했으며, ROAS는 1,293.9%으로 전주 대비 12.6% 감소했습니다.
> 메타 비용은 2,571,441원으로 전주 대비 7.4% 증가했고 매출은 22,620,142원으로 전주 대비 13.4% 증가했습니다.
> 구글 비용은 1,563,170원으로 전주 대비 7.1% 증가했고 매출은 25,668,588원으로 전주 대비 15.3% 감소했습니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 5,098,354원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 6.3% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 65,969,561원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 7.1% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,293.9% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 12.6% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,571,441원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 7.4% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.revenue.this_week` | 22,620,142원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.revenue.change` | 13.4% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.this_week` | 1,563,170원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.change` | 7.1% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.this_week` | 25,668,588원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.change` | 15.3% 감소 | 일치 | 범위·지표 낱말과 맞음 |

## S05 — 11주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 전체 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며, ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 구글 캠페인 Search_브랜드 비용은 전주 대비 **`{{campaign.Search_브랜드.cost.change}}`**했습니다.
> 구글 캠페인 Search_브랜드는 **`{{r5.0.date}}`**에 비용이 **`{{r5.0.cost}}`**로 직전 일주일 평균 대비 **`{{r5.0.ratio}}`** 급증하여 주의가 필요합니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 5,548,587원으로 전주 대비 9.6% 증가했고, 전체 매출은 67,028,006원으로 전주 대비 4.3% 감소했으며, ROAS는 1,208.0%으로 전주 대비 12.7% 감소했습니다.
> 구글 캠페인 Search_브랜드 비용은 전주 대비 40.5% 증가했습니다.
> 구글 캠페인 Search_브랜드는 3월 16일에 비용이 370,655원로 직전 일주일 평균 대비 4.1배 급증하여 주의가 필요합니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 5,548,587원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 9.6% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 67,028,006원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 4.3% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,208.0% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 12.7% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `campaign.Search_브랜드.cost.change` | 40.5% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `r5.0.date` | 3월 16일 | 일치 | 날짜 key (판정 대상 아님) |
| `r5.0.cost` | 370,655원 | 일치 | 범위·지표 낱말과 맞음 |
| `r5.0.ratio` | 4.1배 | 일치 | 범위·지표 낱말과 맞음 |

## S06 — 14주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, ROAS는 **`{{total.roas.this_week}}`**입니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했습니다.
> 구글 비용은 **`{{google.cost.this_week}}`**으로 전주 대비 **`{{google.cost.change}}`**했습니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 6,277,956원으로 전주 대비 8.2% 증가했고, ROAS는 1,055.6%입니다.
> 네이버 비용은 1,066,983원으로 전주 대비 6.7% 증가했습니다.
> 구글 비용은 2,817,354원으로 전주 대비 17.9% 증가했습니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 6,277,956원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 8.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,055.6% | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 1,066,983원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 6.7% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.this_week` | 2,817,354원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.change` | 17.9% 증가 | 일치 | 범위·지표 낱말과 맞음 |

## S07 — 15주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며, ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 구글 매출은 **`{{google.revenue.this_week}}`**으로 전주 대비 **`{{google.revenue.change}}`**하며 큰 폭으로 성장했습니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 6,696,988원으로 전주 대비 6.7% 증가했고, 매출은 73,595,677원으로 전주 대비 11.1% 증가했으며, ROAS는 1,098.9%으로 전주 대비 4.1% 증가했습니다.
> 구글 매출은 33,457,178원으로 전주 대비 41.5% 증가하며 큰 폭으로 성장했습니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 6,696,988원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 6.7% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 73,595,677원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 11.1% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,098.9% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 4.1% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.this_week` | 33,457,178원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.change` | 41.5% 증가 | 일치 | 범위·지표 낱말과 맞음 |

## S08 — 19주차 (ok, 시도 2회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, ROAS는 **`{{total.roas.this_week}}`**입니다.
> 메타 매출은 **`{{meta.revenue.this_week}}`**으로 전주 대비 **`{{meta.revenue.change}}`**했습니다.
> 구글 매출은 **`{{google.revenue.this_week}}`**으로 전주 대비 **`{{google.revenue.change}}`**했습니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 7,243,849원으로 전주 대비 0.8% 증가했고, ROAS는 926.8%입니다.
> 메타 매출은 19,693,816원으로 전주 대비 4.7% 증가했습니다.
> 구글 매출은 28,399,184원으로 전주 대비 18.3% 감소했습니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 7,243,849원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 0.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 926.8% | 일치 | 범위·지표 낱말과 맞음 |
| `meta.revenue.this_week` | 19,693,816원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.revenue.change` | 4.7% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.this_week` | 28,399,184원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.change` | 18.3% 감소 | 일치 | 범위·지표 낱말과 맞음 |

## S09 — 20주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, ROAS는 **`{{total.roas.this_week}}`**입니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했으며, 구글 ROAS는 **`{{google.roas.this_week}}`**으로 **`{{google.roas.change}}`**했습니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 7,548,624원으로 전주 대비 4.2% 증가했고, ROAS는 953.4%입니다.
> 네이버 비용은 1,909,221원으로 전주 대비 2.2% 증가했으며, 구글 ROAS는 1,054.5%으로 11.4% 증가했습니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 7,548,624원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 4.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 953.4% | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 1,909,221원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 2.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.roas.this_week` | 1,054.5% | 일치 | 범위·지표 낱말과 맞음 |
| `google.roas.change` | 11.4% 증가 | 일치 | 범위·지표 낱말과 맞음 |

## S10 — 21주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**, ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**입니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했습니다.
> 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

채운 본문:

> 이번 주 전체 비용은 7,163,466원으로 전주 대비 5.1% 감소했고, 매출은 73,401,636원으로 전주 대비 2.0% 증가, ROAS는 1,024.7%으로 전주 대비 7.5% 증가입니다.
> 네이버 비용은 1,905,534원으로 전주 대비 0.2% 감소했습니다.
> 메타 비용은 2,427,286원으로 전주 대비 2.2% 감소했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 7,163,466원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 5.1% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 73,401,636원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 2.0% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,024.7% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 7.5% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 1,905,534원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 0.2% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,427,286원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 2.2% 감소 | 일치 | 범위·지표 낱말과 맞음 |

## S11 — 23주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했고, 메타 캠페인 Retargeting_Carousel의 **`{{r5.0.date}}`** 비용은 **`{{r5.0.cost}}`**으로 직전 일주일 평균 대비 **`{{r5.0.ratio}}`** 급증했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

채운 본문:

> 이번 주 전체 비용은 7,759,912원으로 전주 대비 18.8% 감소했고, ROAS는 965.3%으로 전주 대비 21.8% 증가했습니다.
> 네이버 비용은 1,870,547원으로 전주 대비 34.2% 감소했고, 메타 캠페인 Retargeting_Carousel의 6월 14일 비용은 429,808원으로 직전 일주일 평균 대비 3.4배 급증했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 7,759,912원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 18.8% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 965.3% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 21.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 1,870,547원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 34.2% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `r5.0.date` | 6월 14일 | 일치 | 날짜 key (판정 대상 아님) |
| `r5.0.cost` | 429,808원 | 일치 | 범위·지표 낱말과 맞음 |
| `r5.0.ratio` | 3.4배 | 일치 | 범위·지표 낱말과 맞음 |

## S12 — 24주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 **`{{total.revenue.change}}`**했으며 ROAS는 **`{{total.roas.this_week}}`**으로 **`{{total.roas.change}}`**했습니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했고, 네이버 매출은 **`{{naver.revenue.this_week}}`**으로 **`{{naver.revenue.change}}`**했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

채운 본문:

> 이번 주 전체 비용은 7,880,573원으로 전주 대비 1.6% 증가했고, 매출은 76,248,532원으로 1.8% 증가했으며 ROAS는 967.6%으로 0.2% 증가했습니다.
> 네이버 비용은 2,048,941원으로 전주 대비 9.5% 증가했고, 네이버 매출은 19,207,968원으로 14.3% 감소했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 7,880,573원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 1.6% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 76,248,532원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 1.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 967.6% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 0.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 2,048,941원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 9.5% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.revenue.this_week` | 19,207,968원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.revenue.change` | 14.3% 감소 | 일치 | 범위·지표 낱말과 맞음 |

## S13 — 25주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**이고 전주 대비 매출은 **`{{total.revenue.change}}`**, ROAS는 **`{{total.roas.change}}`**입니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했고, 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했습니다.
> 발행 전 확인이 필요한 차단 항목이 있다.

채운 본문:

> 이번 주 전체 비용은 7,879,690원이고 전주 대비 매출은 3.4% 증가, ROAS는 3.4% 증가입니다.
> 네이버 비용은 1,930,603원으로 전주 대비 5.8% 감소했고, 메타 비용은 2,658,278원으로 전주 대비 6.2% 증가했습니다.
> 발행 전 확인이 필요한 차단 항목이 있다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 7,879,690원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 3.4% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 3.4% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 1,930,603원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 5.8% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,658,278원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 6.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |

## S14 — 28주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, ROAS는 **`{{total.roas.this_week}}`**로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했으며, 구글 매출은 **`{{google.revenue.this_week}}`**으로 전주 대비 **`{{google.revenue.change}}`**했습니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 7,478,055원으로 전주 대비 6.6% 감소했고, ROAS는 1,038.2%로 전주 대비 7.3% 증가했습니다.
> 네이버 비용은 1,750,162원으로 전주 대비 14.3% 감소했으며, 구글 매출은 36,463,466원으로 전주 대비 4.0% 증가했습니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 7,478,055원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 6.6% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,038.2% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 7.3% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 1,750,162원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 14.3% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.this_week` | 36,463,466원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.change` | 4.0% 증가 | 일치 | 범위·지표 낱말과 맞음 |

## S15 — 30주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며, ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했고, 구글 비용은 **`{{google.cost.this_week}}`**으로 전주 대비 **`{{google.cost.change}}`**했습니다.
> 메타 캠페인 Retargeting_Carousel 비용은 **`{{r5.0.date}}`**에 **`{{r5.0.cost}}`**으로 직전 일주일 평균 대비 **`{{r5.0.ratio}}`** 급증했습니다.

채운 본문:

> 이번 주 전체 비용은 6,320,526원으로 전주 대비 9.0% 감소했고, 매출은 54,211,854원으로 전주 대비 11.9% 감소했으며, ROAS는 857.7%으로 전주 대비 3.3% 감소했습니다.
> 메타 비용은 3,138,858원으로 전주 대비 21.7% 증가했고, 구글 비용은 3,181,668원으로 전주 대비 27.1% 감소했습니다.
> 메타 캠페인 Retargeting_Carousel 비용은 7월 30일에 548,960원으로 직전 일주일 평균 대비 4.5배 급증했습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 6,320,526원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 9.0% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 54,211,854원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 11.9% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 857.7% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 3.3% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 3,138,858원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 21.7% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.this_week` | 3,181,668원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.change` | 27.1% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `r5.0.date` | 7월 30일 | 일치 | 날짜 key (판정 대상 아님) |
| `r5.0.cost` | 548,960원 | 일치 | 범위·지표 낱말과 맞음 |
| `r5.0.ratio` | 4.5배 | 일치 | 범위·지표 낱말과 맞음 |

## S16 — 31주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며, ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했고, 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했습니다.
> 구글 비용은 **`{{google.cost.this_week}}`**으로 전주 대비 **`{{google.cost.change}}`**했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

채운 본문:

> 이번 주 전체 비용은 8,450,255원으로 전주 대비 0.8% 증가했고, 매출은 80,872,012원으로 전주 대비 4.2% 증가했으며, ROAS는 957.0%으로 전주 대비 3.4% 증가했습니다.
> 네이버 비용은 2,125,874원으로 전주 대비 3.1% 증가했고, 메타 비용은 2,540,468원으로 전주 대비 19.1% 감소했습니다.
> 구글 비용은 3,783,913원으로 전주 대비 18.9% 증가했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 8,450,255원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 0.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 80,872,012원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 4.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 957.0% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 3.4% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 2,125,874원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 3.1% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,540,468원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 19.1% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.this_week` | 3,783,913원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.change` | 18.9% 증가 | 일치 | 범위·지표 낱말과 맞음 |

## S17 — 32주차 (ok, 시도 2회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고 전체 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며 ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 구글 비용은 **`{{google.cost.this_week}}`**으로 전주 대비 **`{{google.cost.change}}`**했고 구글 매출은 **`{{google.revenue.this_week}}`**으로 전주 대비 **`{{google.revenue.change}}`**했습니다.
> 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했고 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

채운 본문:

> 이번 주 전체 비용은 7,907,183원으로 전주 대비 6.4% 감소했고 전체 매출은 87,484,336원으로 전주 대비 8.2% 증가했으며 ROAS는 1,106.4%으로 전주 대비 15.6% 증가했습니다.
> 구글 비용은 3,246,657원으로 전주 대비 14.2% 감소했고 구글 매출은 42,928,086원으로 전주 대비 21.5% 증가했습니다.
> 메타 비용은 2,561,156원으로 전주 대비 0.8% 증가했고 네이버 비용은 2,099,370원으로 전주 대비 1.2% 감소했습니다.
> 발행 전 확인이 필요한 차단 항목이 있습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 7,907,183원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 6.4% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 87,484,336원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 8.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,106.4% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 15.6% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.this_week` | 3,246,657원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.change` | 14.2% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.this_week` | 42,928,086원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.revenue.change` | 21.5% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,561,156원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 0.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 2,099,370원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 1.2% 감소 | 일치 | 범위·지표 낱말과 맞음 |

## S18 — 34주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 전체 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며, ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했고, 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했습니다.
> 구글 비용은 **`{{google.cost.this_week}}`**으로 전주 대비 **`{{google.cost.change}}`**했습니다.
> 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 8,369,910원으로 전주 대비 29.4% 감소했고, 전체 매출은 77,197,699원으로 전주 대비 8.0% 감소했으며, ROAS는 922.3%으로 전주 대비 30.4% 증가했습니다.
> 네이버 비용은 2,136,033원으로 전주 대비 1.4% 증가했고, 메타 비용은 2,887,245원으로 전주 대비 30.9% 감소했습니다.
> 구글 비용은 3,346,632원으로 전주 대비 40.0% 감소했습니다.
> 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 8,369,910원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 29.4% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 77,197,699원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 8.0% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 922.3% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 30.4% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 2,136,033원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 1.4% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,887,245원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 30.9% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.this_week` | 3,346,632원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.change` | 40.0% 감소 | 일치 | 범위·지표 낱말과 맞음 |

## S19 — 36주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며 ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했고, 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했습니다.
> 구글 비용은 **`{{google.cost.this_week}}`**으로 전주 대비 **`{{google.cost.change}}`**했고, 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 8,292,112원으로 전주 대비 3.5% 증가했고, 매출은 81,049,570원으로 전주 대비 8.2% 증가했으며 ROAS는 977.4%으로 전주 대비 4.5% 증가했습니다.
> 네이버 비용은 2,121,682원으로 전주 대비 1.8% 증가했고, 메타 비용은 2,692,336원으로 전주 대비 7.0% 증가했습니다.
> 구글 비용은 3,478,094원으로 전주 대비 2.0% 증가했고, 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 8,292,112원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 3.5% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 81,049,570원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 8.2% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 977.4% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 4.5% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 2,121,682원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 1.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,692,336원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 7.0% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.this_week` | 3,478,094원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.change` | 2.0% 증가 | 일치 | 범위·지표 낱말과 맞음 |

## S20 — 40주차 (ok, 시도 1회)

원문:

> 이번 주 전체 비용은 **`{{total.cost.this_week}}`**으로 전주 대비 **`{{total.cost.change}}`**했고, 전체 매출은 **`{{total.revenue.this_week}}`**으로 전주 대비 **`{{total.revenue.change}}`**했으며 ROAS는 **`{{total.roas.this_week}}`**으로 전주 대비 **`{{total.roas.change}}`**했습니다.
> 네이버 비용은 **`{{naver.cost.this_week}}`**으로 전주 대비 **`{{naver.cost.change}}`**했고, 메타 비용은 **`{{meta.cost.this_week}}`**으로 전주 대비 **`{{meta.cost.change}}`**했습니다.
> 구글 비용은 **`{{google.cost.this_week}}`**으로 전주 대비 **`{{google.cost.change}}`**했고, 차단 항목은 없습니다.

채운 본문:

> 이번 주 전체 비용은 8,042,900원으로 전주 대비 6.5% 감소했고, 전체 매출은 82,873,776원으로 전주 대비 1.9% 감소했으며 ROAS는 1,030.4%으로 전주 대비 5.0% 증가했습니다.
> 네이버 비용은 2,366,559원으로 전주 대비 8.8% 증가했고, 메타 비용은 2,416,736원으로 전주 대비 12.3% 감소했습니다.
> 구글 비용은 3,259,605원으로 전주 대비 11.4% 감소했고, 차단 항목은 없습니다.

| key | 채운 값 | 자동 판정 | 근거 |
|---|---|---|---|
| `total.cost.this_week` | 8,042,900원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.cost.change` | 6.5% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.this_week` | 82,873,776원 | 일치 | 범위·지표 낱말과 맞음 |
| `total.revenue.change` | 1.9% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.this_week` | 1,030.4% | 일치 | 범위·지표 낱말과 맞음 |
| `total.roas.change` | 5.0% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.this_week` | 2,366,559원 | 일치 | 범위·지표 낱말과 맞음 |
| `naver.cost.change` | 8.8% 증가 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.this_week` | 2,416,736원 | 일치 | 범위·지표 낱말과 맞음 |
| `meta.cost.change` | 12.3% 감소 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.this_week` | 3,259,605원 | 일치 | 범위·지표 낱말과 맞음 |
| `google.cost.change` | 11.4% 감소 | 일치 | 범위·지표 낱말과 맞음 |

