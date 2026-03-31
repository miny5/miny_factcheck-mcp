/**
 * number-verifier.ts — 숫자 교차검증 엔진
 *
 * 주장에 포함된 숫자를 증거 텍스트의 숫자와 교차 비교합니다.
 * - 정확 일치 / 근사 일치(±5%) / 불일치 / 규모 오류(만↔억) 판별
 * - 단위 변환 지원 (억원↔만원, %↔배 등)
 * - 맥락 기반 매칭 (동일 주어/주제의 숫자만 비교)
 */

export interface ExtractedNumber {
    raw: string;
    value: number;
    unit: string;
    context: string;
    subject: string;
}

export interface NumberComparison {
    claimNumber: ExtractedNumber;
    evidenceNumber: ExtractedNumber;
    match: "exact" | "approximate" | "mismatch" | "scale_error";
    deviation: number;
    deviationPercent: number;
    explanation: string;
}

export interface NumberVerificationResult {
    claimNumbers: ExtractedNumber[];
    evidenceNumbers: ExtractedNumber[];
    comparisons: NumberComparison[];
    overallMatch: "all_match" | "partial_match" | "no_match" | "no_numbers";
    summary: string;
}

// ═══════════════════════════════════════
// 숫자 추출
// ═══════════════════════════════════════

/** 숫자+단위 패턴 (한국어/영어) */
const NUMBER_PATTERNS = [
    // 한국어: 3.1%, 100억원, 2,500만명
    /(?<subject>[가-힣A-Za-z\s]{2,15}?)(?:은|는|이|가|의)?\s*(?:약\s*)?(?<raw>\d[\d,.]*)\s*(?<unit>%|억\s*원|만\s*원|조\s*원|원|억\s*달러|만\s*달러|달러|억|만|조|명|위|건|개|배|km|kg|톤|시간|일|개월|년|세)/g,
    // 숫자만 (주어 없이): 3.1%, 100억
    /(?<raw>\d[\d,.]*)\s*(?<unit>%|억\s*원|만\s*원|조\s*원|원|억\s*달러|만\s*달러|달러|억|만|조|명|위|건|개|배|km|kg|톤|시간|일|개월|년|세)/g,
    // 영어: $3.5 billion, 15%, 100 million
    /(?<raw>\$?\d[\d,.]*)\s*(?<unit>billion|million|trillion|percent|%|people|units)/gi,
];

/**
 * 텍스트에서 숫자+단위+맥락을 추출합니다.
 */
export function extractNumbers(text: string): ExtractedNumber[] {
    const results: ExtractedNumber[] = [];
    const seen = new Set<string>();
    const contextLength = 40;

    for (const pattern of NUMBER_PATTERNS) {
        const regex = new RegExp(pattern.source, pattern.flags);
        let match;
        while ((match = regex.exec(text)) !== null) {
            const raw = (match.groups?.raw || match[1] || "").trim();
            const unit = (match.groups?.unit || match[2] || "").trim().replace(/\s+/g, "");
            const subject = (match.groups?.subject || "").trim();

            if (!raw) continue;

            // 중복 방지
            const key = `${raw}${unit}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const value = parseNumber(raw, unit);
            if (value === null) continue;

            // 주변 맥락 추출
            const start = Math.max(0, match.index - contextLength);
            const end = Math.min(text.length, match.index + match[0].length + contextLength);
            const context = text.slice(start, end).trim();

            results.push({
                raw: `${raw}${unit}`,
                value,
                unit: normalizeUnit(unit),
                context,
                subject: subject || extractSubjectFromContext(context),
            });
        }
    }

    return results;
}

/**
 * 숫자 문자열을 실수로 변환합니다.
 */
function parseNumber(raw: string, unit: string): number | null {
    // 통화 기호 제거
    const cleaned = raw.replace(/[$,]/g, "");
    const num = parseFloat(cleaned);

    if (isNaN(num)) return null;

    // 단위에 따른 스케일 적용
    const normalizedUnit = unit.replace(/\s+/g, "");
    switch (normalizedUnit) {
        case "조":
        case "조원":
        case "trillion":
            return num * 1_000_000_000_000;
        case "억":
        case "억원":
        case "억달러":
            return num * 100_000_000;
        case "만":
        case "만원":
        case "만달러":
        case "만명":
            return num * 10_000;
        case "billion":
            return num * 1_000_000_000;
        case "million":
            return num * 1_000_000;
        default:
            return num;
    }
}

/**
 * 단위를 정규화합니다.
 */
function normalizeUnit(unit: string): string {
    const normalized = unit.replace(/\s+/g, "");
    const mapping: Record<string, string> = {
        "억원": "원", "만원": "원", "조원": "원",
        "억달러": "달러", "만달러": "달러",
        "억": "개수", "만": "개수", "조": "개수",
        "billion": "USD", "million": "USD", "trillion": "USD",
        "percent": "%",
        "people": "명",
    };
    return mapping[normalized] || normalized;
}

/**
 * 맥락에서 주어를 추출합니다.
 */
function extractSubjectFromContext(context: string): string {
    // "한국의 GDP 성장률은 3.1%" → "GDP 성장률"
    const match = context.match(/([가-힣A-Za-z\s]{2,20}?)(?:은|는|이|가|의)\s*(?:약\s*)?\d/);
    return match ? match[1].trim() : "";
}

// ═══════════════════════════════════════
// 숫자 비교
// ═══════════════════════════════════════

/**
 * 주장의 숫자와 증거의 숫자를 교차검증합니다.
 */
export function verifyNumbers(
    claimText: string,
    evidenceTexts: Array<{ text: string; source: string }>,
): NumberVerificationResult {
    const claimNumbers = extractNumbers(claimText);

    if (claimNumbers.length === 0) {
        return {
            claimNumbers: [],
            evidenceNumbers: [],
            comparisons: [],
            overallMatch: "no_numbers",
            summary: "주장에 검증 가능한 숫자가 없습니다.",
        };
    }

    // 모든 증거에서 숫자 추출
    const allEvidenceNumbers: ExtractedNumber[] = [];
    for (const evidence of evidenceTexts) {
        const nums = extractNumbers(evidence.text);
        for (const num of nums) {
            allEvidenceNumbers.push({ ...num, subject: num.subject || evidence.source });
        }
    }

    // 각 주장 숫자에 대해 가장 적합한 증거 숫자 찾기
    const comparisons: NumberComparison[] = [];

    for (const claimNum of claimNumbers) {
        const bestMatch = findBestMatch(claimNum, allEvidenceNumbers);
        if (bestMatch) {
            comparisons.push(bestMatch);
        }
    }

    // 전체 매칭 결과 판정
    const overallMatch = determineOverallMatch(comparisons, claimNumbers.length);
    const summary = buildSummary(comparisons, claimNumbers.length);

    return {
        claimNumbers,
        evidenceNumbers: allEvidenceNumbers,
        comparisons,
        overallMatch,
        summary,
    };
}

/**
 * 주장 숫자에 가장 적합한 증거 숫자를 찾습니다.
 */
function findBestMatch(
    claimNum: ExtractedNumber,
    evidenceNumbers: ExtractedNumber[],
): NumberComparison | null {
    if (evidenceNumbers.length === 0) return null;

    let bestComparison: NumberComparison | null = null;
    let bestRelevance = -1;

    for (const evidenceNum of evidenceNumbers) {
        // 같은 단위 계열인지 확인
        if (!isCompatibleUnit(claimNum.unit, evidenceNum.unit)) continue;

        // 주어/맥락 관련성 점수
        const relevance = calculateSubjectRelevance(claimNum, evidenceNum);
        if (relevance < 0.1) continue; // 관련 없는 숫자 무시

        const comparison = compareNumbers(claimNum, evidenceNum);

        if (relevance > bestRelevance || (relevance === bestRelevance && comparison.match === "exact")) {
            bestComparison = comparison;
            bestRelevance = relevance;
        }
    }

    return bestComparison;
}

/**
 * 두 숫자를 비교합니다.
 */
function compareNumbers(claim: ExtractedNumber, evidence: ExtractedNumber): NumberComparison {
    const deviation = Math.abs(claim.value - evidence.value);
    const maxVal = Math.max(Math.abs(claim.value), Math.abs(evidence.value), 1);
    const deviationPercent = (deviation / maxVal) * 100;

    let match: NumberComparison["match"];
    let explanation: string;

    if (claim.value === evidence.value || deviationPercent < 0.1) {
        match = "exact";
        explanation = `정확 일치: ${claim.raw} = ${evidence.raw}`;
    } else if (deviationPercent <= 5) {
        match = "approximate";
        explanation = `근사 일치 (±${deviationPercent.toFixed(1)}%): 주장 ${claim.raw} vs 증거 ${evidence.raw}`;
    } else if (isScaleError(claim.value, evidence.value)) {
        match = "scale_error";
        const ratio = claim.value > evidence.value
            ? claim.value / evidence.value
            : evidence.value / claim.value;
        explanation = `규모 오류 (${ratio.toFixed(0)}배 차이): 주장 ${claim.raw} vs 증거 ${evidence.raw} — 단위 혼동 가능성`;
    } else {
        match = "mismatch";
        explanation = `불일치 (${deviationPercent.toFixed(1)}% 차이): 주장 ${claim.raw} vs 증거 ${evidence.raw}`;
    }

    return { claimNumber: claim, evidenceNumber: evidence, match, deviation, deviationPercent, explanation };
}

/**
 * 두 단위가 비교 가능한지 확인합니다.
 */
function isCompatibleUnit(unit1: string, unit2: string): boolean {
    if (unit1 === unit2) return true;

    const groups: string[][] = [
        ["원", "달러", "USD"],
        ["%", "percent"],
        ["명", "people"],
        ["개수", "건", "개"],
    ];

    for (const group of groups) {
        if (group.includes(unit1) && group.includes(unit2)) return true;
    }

    return false;
}

/**
 * 규모 오류인지 확인합니다 (만↔억, million↔billion 등).
 */
function isScaleError(val1: number, val2: number): boolean {
    if (val1 === 0 || val2 === 0) return false;
    const ratio = Math.max(val1, val2) / Math.min(val1, val2);
    // 10배, 100배, 1000배, 10000배 차이 = 단위 혼동 가능성
    const scaleFactors = [10, 100, 1000, 10000, 100000];
    return scaleFactors.some(f => Math.abs(ratio - f) / f < 0.1);
}

/**
 * 두 숫자의 주어/맥락 관련성을 계산합니다.
 */
function calculateSubjectRelevance(claim: ExtractedNumber, evidence: ExtractedNumber): number {
    // 주어가 같으면 높은 관련성
    if (claim.subject && evidence.subject) {
        if (claim.subject === evidence.subject) return 1.0;

        // 부분 매칭
        const claimWords = claim.subject.split(/\s+/);
        const evidenceWords = evidence.subject.split(/\s+/);
        const overlap = claimWords.filter(w => evidenceWords.some(ew => ew.includes(w) || w.includes(ew)));
        if (overlap.length > 0) return 0.7;
    }

    // 맥락에서 공통 키워드 확인
    if (claim.context && evidence.context) {
        const claimKeywords = extractKeywords(claim.context);
        const evidenceKeywords = extractKeywords(evidence.context);
        const overlap = claimKeywords.filter(k => evidenceKeywords.includes(k));
        if (overlap.length >= 2) return 0.5;
        if (overlap.length >= 1) return 0.3;
    }

    // 같은 단위면 최소 관련성
    if (claim.unit === evidence.unit) return 0.2;

    return 0;
}

function extractKeywords(text: string): string[] {
    return text
        .replace(/[^가-힣A-Za-z\s]/g, " ")
        .split(/\s+/)
        .filter(w => w.length >= 2);
}

// ═══════════════════════════════════════
// 결과 요약
// ═══════════════════════════════════════

function determineOverallMatch(
    comparisons: NumberComparison[],
    totalClaimNumbers: number,
): NumberVerificationResult["overallMatch"] {
    if (totalClaimNumbers === 0) return "no_numbers";
    if (comparisons.length === 0) return "no_match";

    const matches = comparisons.filter(c => c.match === "exact" || c.match === "approximate");
    if (matches.length === comparisons.length) return "all_match";
    if (matches.length > 0) return "partial_match";
    return "no_match";
}

function buildSummary(comparisons: NumberComparison[], totalClaimNumbers: number): string {
    if (comparisons.length === 0) {
        return `주장에 ${totalClaimNumbers}개의 숫자가 있으나, 증거에서 대응하는 숫자를 찾지 못했습니다.`;
    }

    const exact = comparisons.filter(c => c.match === "exact").length;
    const approx = comparisons.filter(c => c.match === "approximate").length;
    const mismatch = comparisons.filter(c => c.match === "mismatch").length;
    const scaleErr = comparisons.filter(c => c.match === "scale_error").length;

    const parts: string[] = [];
    parts.push(`총 ${comparisons.length}개 숫자 비교:`);
    if (exact > 0) parts.push(`정확 일치 ${exact}건`);
    if (approx > 0) parts.push(`근사 일치 ${approx}건`);
    if (mismatch > 0) parts.push(`불일치 ${mismatch}건`);
    if (scaleErr > 0) parts.push(`규모 오류 ${scaleErr}건`);

    return parts.join(" | ");
}
