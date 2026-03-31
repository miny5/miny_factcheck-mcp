# Miny Factcheck MCP

> AI 팩트체크를 위한 MCP 서버 — **12개 전문 도구**로 주장을 체계적으로 검증합니다.
> API 키 없이도 DuckDuckGo 자동 폴백으로 즉시 사용 가능합니다.

## 주요 기능

### 검색 & 수집

| 도구 | 설명 |
|------|------|
| `generate_search_queries` | 5가지 전략 검색 쿼리 자동 생성 (Precision/Recall/Primary/Contradiction/Local) |
| `search_evidence` | 네이버 + 구글 실시간 검색. API 키 없으면 DuckDuckGo 자동 폴백 |
| `extract_page_content` | URL에서 본문, 날짜, 저자, 핵심 팩트(숫자/날짜/비율) 추출 |
| `check_korean_stats` | 한국 공식 통계 직접 조회 (KOSIS/한국은행 ECOS) |

### 분석 & 검증

| 도구 | 설명 |
|------|------|
| `decompose_claim` | 복합 주장을 원자적 주장으로 자동 분해 (접속사/인과/대조/비교) |
| `verify_numbers` | 주장 vs 증거 숫자 교차검증 (정확/근사/불일치/규모오류 판별) |
| `score_relevance` | 증거-주장 관련성 채점 (TF-IDF + 엔티티 매칭, 무관한 출처 제외) |
| `score_source_quality` | 출처 신뢰도 3차원 채점 — Authority/Independence/Recency (200+ 도메인 DB) |
| `detect_duplicates` | Wire-copy 중복 출처 감지 (n-gram Jaccard 유사도) |
| `calculate_confidence` | 수학적 신뢰도 계산(0-100) + 9단계 판정 + 5가지 보정 규칙 |

### 보고서

| 도구 | 설명 |
|------|------|
| `format_report` | 구조화된 마크다운 팩트체크 보고서 (검색기록/증거테이블/심층분석/수정제안) |
| `create_visual_report` | 인터랙티브 HTML 보고서 — 원문 하이라이트 + 색상 강조 + 출처 배지 |

---

## 팩트체크 워크플로우

```
1. decompose_claim      → 복합 주장을 원자적 주장으로 분해
2. generate_search_queries → 각 주장에 5전략 검색 쿼리 생성
3. search_evidence       → 웹 검색 (API 키 없으면 DDG 자동 폴백)
4. score_relevance       → 무관한 검색 결과 필터링
5. extract_page_content  → 관련 출처에서 증거 텍스트 추출
6. verify_numbers        → 숫자 정확성 교차검증
7. score_source_quality  → 출처 품질 채점
8. detect_duplicates     → Wire-copy 중복 제거
9. calculate_confidence  → 신뢰도 계산 + 판정
10. create_visual_report → 하이라이트된 시각적 보고서 생성
```

---

## 설치 방법

### 사전 준비

- **Node.js 18+** 필요 → [nodejs.org](https://nodejs.org)

### Step 1. 저장소 다운로드

```bash
git clone https://github.com/miny5/miny_factcheck-mcp.git
cd miny_factcheck-mcp
```

### Step 2. 자동 설치

```bash
node setup.js
```

자동으로 `npm install` → `npm run build` → MCP 설정 등록까지 완료됩니다.

### Step 3. 재시작

MCP 클라이언트(Claude Code, Antigravity 등)를 재시작하면 팩트체크 기능이 활성화됩니다.

```
사용 예시:
> "테슬라가 시가총액 1위라는 주장을 팩트체크해줘"
> "한국 GDP가 세계 10위라는 게 맞아?"
> "이 기사의 숫자가 맞는지 확인해줘: [URL]"
```

---

## API 키 설정 (선택사항)

**API 키 없이도 DuckDuckGo 자동 폴백으로 기본 검색이 동작합니다.**
키를 등록하면 네이버/구글 실시간 검색으로 더 정확한 결과를 얻을 수 있습니다.

| API | 용도 | 발급처 | 비용 |
|-----|------|--------|------|
| 네이버 검색 API | 뉴스/웹 검색 | [developers.naver.com](https://developers.naver.com) | 무료 (일 25,000건) |
| Google Custom Search | 글로벌 웹 검색 | [console.cloud.google.com](https://console.cloud.google.com) | 무료 (일 100건) |
| KOSIS 통계 API | 국가통계포털 조회 | [kosis.kr/openapi](https://kosis.kr/openapi) | 무료 |
| 한국은행 ECOS API | 경제통계 조회 | [ecos.bok.or.kr](https://ecos.bok.or.kr) | 무료 |

### API 키 설정 방법

MCP 설정 파일에서 `env` 부분을 수정하세요:

```json
"miny_factcheck-mcp": {
  "command": "node",
  "args": ["경로/miny_factcheck-mcp/dist/index.js"],
  "env": {
    "NAVER_CLIENT_ID": "여기에_입력",
    "NAVER_CLIENT_SECRET": "여기에_입력",
    "GOOGLE_API_KEY": "여기에_입력",
    "GOOGLE_CSE_ID": "여기에_입력",
    "KOSIS_API_KEY": "여기에_입력",
    "BOK_API_KEY": "여기에_입력"
  }
}
```

---

## 수동 설치

```bash
npm install
npm run build
# MCP 설정 파일에 위 설정을 직접 추가
```

---

## 판정 기준

| 판정 | 신뢰도 | 의미 |
|------|--------|------|
| TRUE | 90+ | 복수 독립 출처가 강하게 수렴 |
| LIKELY_TRUE | 70-89 | 대체로 사실이나 일부 불확실 |
| MIXED | 50-69 | 출처 간 의견 갈림 |
| MISLEADING | 50+ | 기술적 사실이나 맥락 왜곡 |
| LIKELY_FALSE | 30-49 | 거짓 가능성 높음 |
| FALSE | 0-29 | 강력한 반증 존재 |
| OUTDATED | - | 시점 변경으로 현재 부정확 |
| UNVERIFIABLE | 0 | 공개 증거 부족 |

---

## 라이선스

MIT License
