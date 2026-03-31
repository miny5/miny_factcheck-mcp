/**
 * relevance-scorer.ts — 증거-주장 관련성 채점기
 *
 * 검색 결과가 주장과 실제로 관련 있는지 판단합니다.
 * - TF-IDF 기반 키워드 유사도
 * - 핵심 엔티티 일치 (주어, 숫자, 날짜)
 * - 맥락 일관성 검증
 * - 관련성 임계값 미달 시 출처 제외 권고
 */

export interface RelevanceInput {
    claim: string;
    evidenceTitle: string;
    evidenceSnippet: string;
    evidenceDomain: string;
}

export interface RelevanceResult {
    score: number;
    entityMatch: {
        matched: string[];
        missing: string[];
        matchRate: number;
    };
    keywordOverlap: number;
    numberMatch: boolean;
    dateMatch: boolean;
    topicRelevance: number;
    recommendation: "strong" | "moderate" | "weak" | "exclude";
    explanation: string;
}

// ═══════════════════════════════════════
// 메인 채점 함수
// ═══════════════════════════════════════

/**
 * 증거가 주장과 얼마나 관련 있는지 채점합니다 (0-100).
 */
export function scoreRelevance(input: RelevanceInput): RelevanceResult {
    const { claim, evidenceTitle, evidenceSnippet } = input;
    const evidenceText = `${evidenceTitle} ${evidenceSnippet}`;

    // 1. 핵심 엔티티 매칭 (40점)
    const entityResult = matchEntities(claim, evidenceText);

    // 2. 키워드 유사도 (30점)
    const keywordScore = calculateKeywordSimilarity(claim, evidenceText);

    // 3. 숫자 일치 (15점)
    const numberResult = matchNumbers(claim, evidenceText);

    // 4. 날짜/시간 일치 (15점)
    const dateResult = matchDates(claim, evidenceText);

    // 종합 점수 계산
    const rawScore =
        entityResult.matchRate * 40 +
        keywordScore * 30 +
        (numberResult ? 15 : 0) +
        (dateResult ? 15 : 0);

    const score = Math.min(100, Math.round(rawScore));

    // 관련성 등급 판정
    const recommendation = score >= 70 ? "strong"
        : score >= 45 ? "moderate"
        : score >= 25 ? "weak"
        : "exclude";

    const explanation = buildExplanation(entityResult, keywordScore, numberResult, dateResult, score, recommendation);

    return {
        score,
        entityMatch: entityResult,
        keywordOverlap: Math.round(keywordScore * 100),
        numberMatch: numberResult,
        dateMatch: dateResult,
        topicRelevance: Math.round(keywordScore * 100),
        recommendation,
        explanation,
    };
}

/**
 * 여러 증거의 관련성을 한번에 채점합니다.
 */
export function scoreMultipleRelevance(
    claim: string,
    evidences: Array<{ title: string; snippet: string; domain: string }>,
): Array<RelevanceResult & { index: number }> {
    return evidences.map((evidence, index) => ({
        ...scoreRelevance({
            claim,
            evidenceTitle: evidence.title,
            evidenceSnippet: evidence.snippet,
            evidenceDomain: evidence.domain,
        }),
        index,
    }));
}

// ═══════════════════════════════════════
// 엔티티 매칭
// ═══════════════════════════════════════

/**
 * 주장에서 핵심 엔티티를 추출하고 증거에서 매칭합니다.
 */
function matchEntities(claim: string, evidence: string): RelevanceResult["entityMatch"] {
    const claimEntities = extractEntities(claim);
    const evidenceLower = evidence.toLowerCase();

    const matched: string[] = [];
    const missing: string[] = [];

    for (const entity of claimEntities) {
        if (evidenceLower.includes(entity.toLowerCase())) {
            matched.push(entity);
        } else {
            // 부분 매칭 시도 (2글자 이상 겹침)
            const partialMatch = claimEntities.length > 0 &&
                entity.length >= 3 &&
                findPartialMatch(entity, evidenceLower);
            if (partialMatch) {
                matched.push(entity);
            } else {
                missing.push(entity);
            }
        }
    }

    const total = claimEntities.length || 1;
    const matchRate = matched.length / total;

    return { matched, missing, matchRate: Math.min(1, matchRate) };
}

/**
 * 텍스트에서 핵심 엔티티를 추출합니다.
 */
function extractEntities(text: string): string[] {
    const entities: string[] = [];
    const seen = new Set<string>();

    // 고유명사 (영문 대문자로 시작하는 단어)
    const properNouns = text.match(/[A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)*/g) || [];
    for (const noun of properNouns) {
        if (!seen.has(noun.toLowerCase())) {
            entities.push(noun);
            seen.add(noun.toLowerCase());
        }
    }

    // 한국어 고유명사/핵심어 (2글자 이상, 조사 제거)
    const koreanWords = text
        .replace(/[A-Za-z\d,.%$\-=()[\]{}!?~…/\\:;'"]/g, " ")
        .replace(/(?:은|는|이|가|을|를|의|에|서|로|도|만|과|와|한|된|될|할|했|하|고|며|으로|에서|까지|부터|처럼|보다)(?=\s|$)/g, " ")
        .split(/\s+/)
        .filter(w => w.length >= 2);

    for (const word of koreanWords) {
        if (!seen.has(word)) {
            entities.push(word);
            seen.add(word);
        }
    }

    // 숫자+단위도 엔티티로
    const numbers = text.match(/\d[\d,.]*\s*(?:%|억|만|조|원|달러|명|위|건)/g) || [];
    for (const num of numbers) {
        const clean = num.replace(/\s+/g, "");
        if (!seen.has(clean)) {
            entities.push(clean);
            seen.add(clean);
        }
    }

    return entities;
}

/**
 * 부분 매칭을 시도합니다.
 */
function findPartialMatch(entity: string, text: string): boolean {
    // 2글자 이상 겹치면 부분 매칭
    for (let len = entity.length; len >= 2; len--) {
        for (let start = 0; start <= entity.length - len; start++) {
            const sub = entity.slice(start, start + len).toLowerCase();
            if (sub.length >= 2 && text.includes(sub)) {
                return true;
            }
        }
    }
    return false;
}

// ═══════════════════════════════════════
// 키워드 유사도 (TF-IDF 간소화)
// ═══════════════════════════════════════

/**
 * 키워드 유사도를 계산합니다 (0-1).
 */
function calculateKeywordSimilarity(claim: string, evidence: string): number {
    const claimTokens = tokenize(claim);
    const evidenceTokens = tokenize(evidence);

    if (claimTokens.length === 0) return 0;

    // 불용어 필터링
    const stopwords = new Set([
        "이", "가", "은", "는", "을", "를", "의", "에", "서", "로", "도", "만",
        "the", "a", "an", "is", "are", "was", "were", "and", "or", "but", "in", "on", "at",
        "것", "수", "등", "및", "또", "약", "더", "해", "그", "이런", "저런",
    ]);

    const filteredClaim = claimTokens.filter(t => !stopwords.has(t) && t.length >= 2);
    const filteredEvidence = new Set(evidenceTokens.filter(t => !stopwords.has(t) && t.length >= 2));

    if (filteredClaim.length === 0) return 0;

    // 매칭 비율 계산
    let matchCount = 0;
    for (const token of filteredClaim) {
        if (filteredEvidence.has(token)) {
            matchCount++;
        }
    }

    return matchCount / filteredClaim.length;
}

/**
 * 텍스트를 토큰으로 분리합니다.
 */
function tokenize(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/[^\w가-힣\s]/g, " ")
        .split(/\s+/)
        .filter(t => t.length > 0);
}

// ═══════════════════════════════════════
// 숫자/날짜 매칭
// ═══════════════════════════════════════

/**
 * 주장과 증거의 숫자가 일치하는지 확인합니다.
 */
function matchNumbers(claim: string, evidence: string): boolean {
    const claimNumbers = claim.match(/\d[\d,.]*(?:\s*(?:%|억|만|조))?/g) || [];
    if (claimNumbers.length === 0) return true; // 숫자 없으면 패스

    for (const num of claimNumbers) {
        const cleaned = num.replace(/[,\s]/g, "");
        if (evidence.includes(cleaned)) return true;

        // 근사 매칭: 소수점 1자리까지만 비교
        const numericValue = parseFloat(cleaned);
        if (!isNaN(numericValue)) {
            const pattern = numericValue.toFixed(1);
            if (evidence.includes(pattern)) return true;
        }
    }

    return false;
}

/**
 * 주장과 증거의 날짜가 일치하는지 확인합니다.
 */
function matchDates(claim: string, evidence: string): boolean {
    // 한국어 날짜
    const koDateMatch = claim.match(/(\d{4})년/);
    if (koDateMatch) {
        return evidence.includes(koDateMatch[1]);
    }

    // ISO 날짜
    const isoDateMatch = claim.match(/(\d{4})-(\d{2})/);
    if (isoDateMatch) {
        return evidence.includes(isoDateMatch[1]);
    }

    // 날짜가 없으면 패스
    return true;
}

// ═══════════════════════════════════════
// 결과 설명
// ═══════════════════════════════════════

function buildExplanation(
    entityResult: RelevanceResult["entityMatch"],
    keywordScore: number,
    numberMatch: boolean,
    dateMatch: boolean,
    score: number,
    recommendation: string,
): string {
    const parts: string[] = [];

    // 엔티티 매칭 상태
    if (entityResult.matched.length > 0) {
        parts.push(`핵심 엔티티 ${entityResult.matched.length}개 일치 (${entityResult.matched.slice(0, 3).join(", ")})`);
    }
    if (entityResult.missing.length > 0) {
        parts.push(`미발견 엔티티: ${entityResult.missing.slice(0, 3).join(", ")}`);
    }

    // 키워드 유사도
    parts.push(`키워드 유사도 ${Math.round(keywordScore * 100)}%`);

    // 숫자/날짜
    if (!numberMatch) parts.push("숫자 불일치");
    if (!dateMatch) parts.push("날짜 불일치");

    // 관련성 등급
    const gradeLabels: Record<string, string> = {
        strong: "강한 관련성 — 출처로 사용 적합",
        moderate: "보통 관련성 — 보조 증거로 활용 가능",
        weak: "약한 관련성 — 추가 검증 필요",
        exclude: "관련성 부족 — 출처에서 제외 권고",
    };
    parts.push(`판정: ${gradeLabels[recommendation]}`);

    return parts.join(" | ");
}
