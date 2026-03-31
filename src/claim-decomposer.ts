/**
 * claim-decomposer.ts — 복합 주장 자동 분해기
 *
 * 복합 주장을 원자적 주장으로 자동 분리합니다.
 * - 접속사 기반 분리 (그리고, 또한, 동시에, -며, -고)
 * - 숫자+주어 쌍 추출
 * - 인과관계 분리 ("A 때문에 B" → "A이다" + "B이다" + "A→B 인과")
 * - 비교 구문 분리 ("A는 B보다 크다")
 */

export interface AtomicClaim {
    id: number;
    text: string;
    type: "fact" | "causal" | "comparison" | "quote" | "opinion";
    parentId?: number;
    implicit: boolean;
}

export interface ClaimRelationship {
    from: number;
    to: number;
    type: "and" | "causal" | "contrast" | "condition" | "temporal";
    description: string;
}

export interface DecomposedResult {
    original: string;
    atomicClaims: AtomicClaim[];
    relationships: ClaimRelationship[];
    totalClaims: number;
    hasImplicit: boolean;
}

// ═══════════════════════════════════════
// 접속사/연결어미 패턴
// ═══════════════════════════════════════

/** 병렬 접속 패턴 (A이고 B이다, A이며 B이다) */
const PARALLEL_CONJUNCTIONS = [
    /(.+?)(?:이고|이며|이면서|일 뿐만 아니라|뿐 아니라)\s*(.+)/,
    /(.+?)\s*(?:그리고|또한|아울러|더불어|한편|동시에|게다가)\s*(.+)/,
    /(.+?),\s*(.+?)(?:이다|했다|한다|였다|입니다)/,
];

/** 인과관계 패턴 */
const CAUSAL_PATTERNS = [
    { regex: /(.+?)(?:때문에|으로 인해|탓에|덕분에|영향으로)\s*(.+)/, direction: "forward" as const },
    { regex: /(.+?)(?:따라서|그래서|그러므로|이에 따라|결과적으로|결과로)\s*(.+)/, direction: "forward" as const },
    { regex: /(.+?)(?:의 원인은|의 이유는)\s*(.+)/, direction: "backward" as const },
];

/** 대조/비교 패턴 */
const CONTRAST_PATTERNS = [
    /(.+?)(?:반면|반면에|하지만|그러나|그런데|한편)\s*(.+)/,
    /(.+?)(?:지만|는데)\s*(.+)/,
    /(.+?)(?:보다|에 비해|대비)\s*(.+)/,
];

/** 조건 패턴 */
const CONDITION_PATTERNS = [
    /(.+?)(?:면|다면|라면|할 경우)\s*(.+)/,
];

/** 인용문 패턴 */
const QUOTE_PATTERN = /(?:["']|['"])(.+?)(?:["']|['"'])\s*(?:라고|이라고|하고)\s*(.+?)(?:말했다|밝혔다|전했다|주장했다|설명했다|강조했다|발표했다|언급했다|보도했다)/;

/** 숫자+맥락 쌍 패턴 */
const NUMBER_CONTEXT_PATTERN = /([가-힣A-Za-z\s]+?)\s*(?:은|는|이|가)\s*(\d[\d,.]*\s*(?:%|억|만|조|원|달러|명|위|건|개|배|km|kg|톤|시간|일|개월|년))/g;

// ═══════════════════════════════════════
// 메인 분해 함수
// ═══════════════════════════════════════

/**
 * 복합 주장을 원자적 주장으로 분해합니다.
 */
export function decomposeClaim(text: string): DecomposedResult {
    const atomicClaims: AtomicClaim[] = [];
    const relationships: ClaimRelationship[] = [];
    let nextId = 1;

    // 텍스트 정리
    const cleaned = text.trim().replace(/\s+/g, " ");

    // 1단계: 인용문 분리
    const quoteResult = extractQuotes(cleaned);
    for (const quote of quoteResult.quotes) {
        atomicClaims.push({
            id: nextId++,
            text: quote.fullText,
            type: "quote",
            implicit: false,
        });
    }
    let remaining = quoteResult.remaining;

    // 2단계: 문장 분리 (마침표, 세미콜론 기준)
    const sentences = splitSentences(remaining);

    for (const sentence of sentences) {
        const trimmed = sentence.trim();
        if (!trimmed || trimmed.length < 5) continue;

        // 3단계: 인과관계 분리
        const causalResult = extractCausal(trimmed);
        if (causalResult) {
            const causeId = nextId++;
            const effectId = nextId++;
            atomicClaims.push({
                id: causeId,
                text: causalResult.cause,
                type: "fact",
                implicit: false,
            });
            atomicClaims.push({
                id: effectId,
                text: causalResult.effect,
                type: "fact",
                implicit: false,
            });
            // 인과관계 자체도 검증 대상
            const causalId = nextId++;
            atomicClaims.push({
                id: causalId,
                text: `${causalResult.cause} → ${causalResult.effect} (인과관계)`,
                type: "causal",
                implicit: true,
            });
            relationships.push({
                from: causeId,
                to: effectId,
                type: "causal",
                description: `"${shorten(causalResult.cause)}"이(가) "${shorten(causalResult.effect)}"의 원인`,
            });
            continue;
        }

        // 4단계: 대조/비교 분리
        const contrastResult = extractContrast(trimmed);
        if (contrastResult) {
            const id1 = nextId++;
            const id2 = nextId++;
            atomicClaims.push({
                id: id1,
                text: contrastResult.part1,
                type: contrastResult.isComparison ? "comparison" : "fact",
                implicit: false,
            });
            atomicClaims.push({
                id: id2,
                text: contrastResult.part2,
                type: contrastResult.isComparison ? "comparison" : "fact",
                implicit: false,
            });
            relationships.push({
                from: id1,
                to: id2,
                type: "contrast",
                description: "대조/비교 관계",
            });
            continue;
        }

        // 5단계: 병렬 접속 분리
        const parallelResult = extractParallel(trimmed);
        if (parallelResult) {
            const ids: number[] = [];
            for (const part of parallelResult) {
                const id = nextId++;
                ids.push(id);
                atomicClaims.push({
                    id,
                    text: part,
                    type: "fact",
                    implicit: false,
                });
            }
            // 모든 쌍에 and 관계 추가
            for (let i = 0; i < ids.length - 1; i++) {
                relationships.push({
                    from: ids[i],
                    to: ids[i + 1],
                    type: "and",
                    description: "병렬 관계",
                });
            }
            continue;
        }

        // 6단계: 숫자+맥락 쌍이 여러 개면 분리
        const numberPairs = extractNumberContextPairs(trimmed);
        if (numberPairs.length >= 2) {
            for (const pair of numberPairs) {
                const id = nextId++;
                atomicClaims.push({
                    id,
                    text: pair,
                    type: "fact",
                    implicit: false,
                });
            }
            continue;
        }

        // 분리 불가 → 원자적 주장으로 추가
        atomicClaims.push({
            id: nextId++,
            text: trimmed,
            type: detectClaimType(trimmed),
            implicit: false,
        });
    }

    // 분해 결과가 없으면 원문 그대로
    if (atomicClaims.length === 0) {
        atomicClaims.push({
            id: 1,
            text: cleaned,
            type: detectClaimType(cleaned),
            implicit: false,
        });
    }

    return {
        original: text,
        atomicClaims,
        relationships,
        totalClaims: atomicClaims.length,
        hasImplicit: atomicClaims.some(c => c.implicit),
    };
}

// ═══════════════════════════════════════
// 분해 헬퍼
// ═══════════════════════════════════════

function splitSentences(text: string): string[] {
    // 마침표, 세미콜론으로 분리하되, 숫자 안의 점은 제외
    return text
        .split(/(?<=[다됨임음요함])[\.\s]*(?=[A-Z가-힣])|[;]\s*/)
        .filter(s => s.trim().length > 0);
}

function extractQuotes(text: string): { quotes: Array<{ fullText: string }>; remaining: string } {
    const quotes: Array<{ fullText: string }> = [];
    let remaining = text;

    const match = QUOTE_PATTERN.exec(text);
    if (match) {
        quotes.push({ fullText: match[0] });
        remaining = text.replace(match[0], "").trim();
    }

    return { quotes, remaining };
}

function extractCausal(text: string): { cause: string; effect: string } | null {
    for (const pattern of CAUSAL_PATTERNS) {
        const match = pattern.regex.exec(text);
        if (match && match[1].trim().length >= 5 && match[2].trim().length >= 5) {
            if (pattern.direction === "backward") {
                return { cause: match[2].trim(), effect: match[1].trim() };
            }
            return { cause: match[1].trim(), effect: match[2].trim() };
        }
    }
    return null;
}

function extractContrast(text: string): { part1: string; part2: string; isComparison: boolean } | null {
    for (const pattern of CONTRAST_PATTERNS) {
        const match = pattern.exec(text);
        if (match && match[1].trim().length >= 5 && match[2].trim().length >= 5) {
            const isComparison = /보다|에 비해|대비/.test(text);
            return { part1: match[1].trim(), part2: match[2].trim(), isComparison };
        }
    }
    return null;
}

function extractParallel(text: string): string[] | null {
    for (const pattern of PARALLEL_CONJUNCTIONS) {
        const match = pattern.exec(text);
        if (match && match[1].trim().length >= 5 && match[2].trim().length >= 5) {
            const parts = [match[1].trim(), match[2].trim()];
            // 두 번째 부분에서 추가 분리 시도 (재귀적)
            for (const subPattern of PARALLEL_CONJUNCTIONS) {
                const subMatch = subPattern.exec(parts[1]);
                if (subMatch && subMatch[1].trim().length >= 5 && subMatch[2].trim().length >= 5) {
                    return [parts[0], subMatch[1].trim(), subMatch[2].trim()];
                }
            }
            return parts;
        }
    }
    return null;
}

function extractNumberContextPairs(text: string): string[] {
    const pairs: string[] = [];
    const regex = new RegExp(NUMBER_CONTEXT_PATTERN.source, "g");
    let match;
    while ((match = regex.exec(text)) !== null) {
        const subject = match[1].trim();
        const number = match[2].trim();
        if (subject.length >= 2) {
            pairs.push(`${subject}은(는) ${number}`);
        }
    }
    return pairs;
}

function detectClaimType(text: string): "fact" | "causal" | "comparison" | "quote" | "opinion" {
    if (QUOTE_PATTERN.test(text)) return "quote";
    if (CAUSAL_PATTERNS.some(p => p.regex.test(text))) return "causal";
    if (CONTRAST_PATTERNS.some(p => p.test(text))) return "comparison";
    if (/(?:생각|주장|의견|판단|추측|예상|전망)/.test(text)) return "opinion";
    return "fact";
}

function shorten(text: string, max: number = 30): string {
    return text.length > max ? text.slice(0, max) + "..." : text;
}
