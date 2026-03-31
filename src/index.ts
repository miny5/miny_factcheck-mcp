#!/usr/bin/env node

/**
 * miny_factcheck-mcp v1.3.0
 *
 * Genspark 수준 고퀄리티 팩트체크 MCP 서버
 *
 * v1.3 개선사항:
 * - 주장 자동 분해기 (복합 주장 → 원자적 주장 분리)
 * - 숫자 교차검증 엔진 (주장 vs 증거 수치 비교)
 * - 증거-주장 관련성 채점기 (TF-IDF + 엔티티 매칭)
 * - decompose_claim, verify_numbers, score_relevance 도구 추가
 *
 * v1.2 개선사항:
 * - DuckDuckGo HTML 스크래핑 (API 키 없이 검색 가능)
 * - 시각적 증거 보고서 HTML 생성 (하이라이트 + 색상 강조)
 * - create_visual_report 도구 추가
 *
 * v1.1 개선사항:
 * - 에러 핸들링 개선 (사일런트 실패 → warnings)
 * - 검색 병렬 실행 + 캐싱 + Rate Limiting/재시도
 * - JS 렌더링 미지원 경고 + Readability 스타일 추출
 * - 한국어 복합 조사 패턴 대폭 확대
 * - Google 도메인 필터 버그 수정
 * - MISLEADING 판정 로직 추가
 * - 단일 출처 캡 AUTH:HIGH 상향
 * - 나무위키 AUTH:LOW 하향
 * - sort() 원본 변경 버그 수정
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { generateSearchQueries, classifyClaim } from "./query-generator.js";
import { searchEvidence } from "./search.js";
import { extractPageContent } from "./extractor.js";
import { scoreSourceQuality } from "./source-scorer.js";
import { checkKoreanStats } from "./korean-stats.js";
import { detectDuplicates } from "./duplicate-detector.js";
import { calculateConfidence } from "./confidence.js";
import { formatReport, type ClaimVerification, type SearchLogEntry, type FullReport } from "./report-formatter.js";
import { getDomainAuthority } from "./domains.js";
import { generateVisualReport, type VisualClaimEvidence, type VisualSource, type EvidenceHighlight } from "./visual-evidence.js";
import { decomposeClaim } from "./claim-decomposer.js";
import { verifyNumbers } from "./number-verifier.js";
import { scoreRelevance, scoreMultipleRelevance } from "./relevance-scorer.js";

const server = new McpServer({
    name: "miny_factcheck-mcp",
    version: "1.3.0",
});

// ═══════════════════════════════════════
// Tool 1: generate_search_queries
// ═══════════════════════════════════════

server.tool(
    "generate_search_queries",
    "주장에 대한 5전략(Precision/Recall/Primary-source/Contradiction/Local-language) 검색 쿼리를 자동 생성합니다. 각 전략별로 최적화된 검색어, 날짜 필터, 도메인 필터를 포함합니다.",
    {
        claim: z.string().describe("검증할 주장 텍스트"),
        category: z.enum(["NUMBER", "DATE", "RANKING", "CAUSATION", "ENTITY", "GENERAL"]).optional()
            .describe("주장 카테고리. 미입력 시 자동 분류"),
        temporalClass: z.enum(["STATIC", "SLOW_CHANGE", "FAST_CHANGE"]).optional()
            .describe("시간 분류. 미입력 시 자동 분류"),
        topic: z.string().optional().describe("주제 힌트 (1차 출처 도메인 선택에 사용)"),
    },
    async ({ claim, category, temporalClass, topic }) => {
        // 자동 분류
        const autoClassified = classifyClaim(claim);
        const finalCategory = category ?? autoClassified.category;
        const finalTemporal = temporalClass ?? autoClassified.temporal;

        const queries = generateSearchQueries(claim, finalCategory, finalTemporal, topic);

        const result = {
            claim,
            classification: {
                category: finalCategory,
                temporalClass: finalTemporal,
                autoDetected: !category || !temporalClass,
            },
            queries,
            totalQueries: queries.length,
            searchInstructions: "각 쿼리를 search_evidence 도구로 실행하세요. Contradiction 전략은 Devil's Advocate로, 반증을 찾기 위한 것입니다.",
        };

        return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 2: search_evidence
// ═══════════════════════════════════════

server.tool(
    "search_evidence",
    "실제 웹 검색을 수행합니다. Naver Search API + Google Custom Search API를 사용하여 뉴스/웹 검색 결과를 반환합니다. API 키가 없으면 검색 URL을 제공합니다.",
    {
        query: z.string().describe("검색 쿼리"),
        strategy: z.string().optional().describe("검색 전략명 (precision, recall, contradiction 등)"),
        maxResults: z.number().optional().describe("최대 결과 수 (기본 10)"),
        dateFilterDays: z.number().optional().describe("날짜 필터 — 최근 N일 이내"),
        domainFilter: z.array(z.string()).optional().describe("도메인 필터 (예: ['kostat.go.kr', 'imf.org'])"),
        language: z.enum(["ko", "en", "both"]).optional().describe("검색 언어 (기본 both)"),
    },
    async ({ query, strategy, maxResults, dateFilterDays, domainFilter, language }) => {
        const response = await searchEvidence(query, strategy || "manual", {
            maxResults,
            dateFilter: dateFilterDays ? { days: dateFilterDays } : undefined,
            domainFilter,
            language,
        });

        return {
            content: [{ type: "text" as const, text: JSON.stringify(response, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 3: extract_page_content
// ═══════════════════════════════════════

server.tool(
    "extract_page_content",
    "URL에서 본문 텍스트, 발행일, 저자, 핵심 팩트(숫자/날짜/비율)를 추출합니다. cheerio로 HTML을 파싱하여 기사 본문을 깔끔하게 추출합니다.",
    {
        url: z.string().describe("콘텐츠를 추출할 URL"),
        maxLength: z.number().optional().describe("본문 최대 글자수 (기본 5000자)"),
    },
    async ({ url, maxLength }) => {
        const content = await extractPageContent(url, maxLength ?? 5000);
        return {
            content: [{ type: "text" as const, text: JSON.stringify(content, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 4: score_source_quality
// ═══════════════════════════════════════

server.tool(
    "score_source_quality",
    "출처의 품질을 3차원(Authority/Independence/Recency)으로 자동 채점합니다. 200+ 도메인 권위 DB에서 매칭하고, Wire-copy 패턴을 감지합니다.",
    {
        domain: z.string().describe("출처 도메인 (예: kostat.go.kr)"),
        publishDate: z.string().optional().describe("발행일 (YYYY-MM-DD)"),
        temporalClass: z.enum(["STATIC", "SLOW_CHANGE", "FAST_CHANGE"]).optional()
            .describe("주장의 시간 분류 (최신성 평가 기준) — 기본 SLOW_CHANGE"),
        contentSnippet: z.string().optional().describe("콘텐츠 일부 (Wire-copy 감지용)"),
    },
    async ({ domain, publishDate, temporalClass, contentSnippet }) => {
        const score = scoreSourceQuality(
            domain,
            publishDate ?? null,
            temporalClass || "SLOW_CHANGE",
            contentSnippet,
        );

        return {
            content: [{ type: "text" as const, text: JSON.stringify(score, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 5: check_korean_stats
// ═══════════════════════════════════════

server.tool(
    "check_korean_stats",
    "한국 공식 통계를 직접 조회합니다. KOSIS(국가통계포털), 한국은행 ECOS API를 호출합니다. API 키가 없으면 검색 URL을 제공합니다.",
    {
        keyword: z.string().describe("검색 키워드 (예: 'GDP', '인구', '소비자물가')"),
        category: z.string().optional().describe("카테고리 (예: '경제', '인구', '산업')"),
    },
    async ({ keyword, category }) => {
        const response = await checkKoreanStats(keyword, category);
        return {
            content: [{ type: "text" as const, text: JSON.stringify(response, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 6: detect_duplicates
// ═══════════════════════════════════════

server.tool(
    "detect_duplicates",
    "여러 출처가 실은 같은 원본(Wire-copy)인지 감지합니다. n-gram Jaccard 유사도 + 통신사 패턴 분석으로 독립 출처 수를 재계산합니다.",
    {
        sources: z.array(z.object({
            id: z.string().describe("출처 식별자"),
            title: z.string().describe("기사 제목"),
            snippet: z.string().describe("본문 일부 (200자+)"),
            domain: z.string().describe("도메인"),
            url: z.string().describe("URL"),
        })).describe("판별할 출처 목록"),
        threshold: z.number().optional().describe("유사도 임계값 (기본 0.7 = 70%+이면 중복)"),
    },
    async ({ sources, threshold }) => {
        const result = detectDuplicates(sources, threshold);
        return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 7: calculate_confidence
// ═══════════════════════════════════════

server.tool(
    "calculate_confidence",
    "증거를 기반으로 수학 공식으로 신뢰도(0-100)를 계산하고 판정(TRUE/FALSE/MIXED 등)을 내립니다. 독립성/오래됨/Devil's Advocate 보정을 자동 적용합니다.",
    {
        agreeingSources: z.array(z.object({
            domain: z.string(),
            qualityScore: z.number().describe("소스 품질 점수 (0-100)"),
            authority: z.string(),
            independence: z.string(),
            recency: z.string(),
        })).describe("주장에 동의하는 출처 목록"),
        contradictingSources: z.array(z.object({
            domain: z.string(),
            qualityScore: z.number(),
            authority: z.string(),
            independence: z.string(),
            recency: z.string(),
        })).optional().describe("주장에 반대하는 출처 목록"),
        temporalClass: z.enum(["STATIC", "SLOW_CHANGE", "FAST_CHANGE"])
            .describe("주장의 시간 분류"),
        newestSourceAgeDays: z.number().describe("가장 최신 출처의 경과 일수"),
        uniqueSourceRatio: z.number().describe("독립 출처 비율 (0~1, 예: 0.75)"),
        devilsAdvocateFound: z.boolean().describe("Devil's Advocate 검색에서 반증을 발견했는가"),
        devilsAdvocateStrength: z.enum(["none", "weak", "moderate", "strong"]).optional()
            .describe("반증의 강도"),
    },
    async ({
        agreeingSources,
        contradictingSources,
        temporalClass,
        newestSourceAgeDays,
        uniqueSourceRatio,
        devilsAdvocateFound,
        devilsAdvocateStrength
    }) => {
        const result = calculateConfidence({
            agreeingSources: agreeingSources.map(s => ({
                domain: s.domain,
                domainName: getDomainAuthority(s.domain).name,
                authority: s.authority as any,
                independence: s.independence as any,
                recency: s.recency as any,
                qualityScore: s.qualityScore,
                tags: `${s.authority}/${s.independence}/${s.recency}`,
                isWireService: false,
                warnings: [],
            })),
            contradictingSources: (contradictingSources || []).map(s => ({
                domain: s.domain,
                domainName: getDomainAuthority(s.domain).name,
                authority: s.authority as any,
                independence: s.independence as any,
                recency: s.recency as any,
                qualityScore: s.qualityScore,
                tags: `${s.authority}/${s.independence}/${s.recency}`,
                isWireService: false,
                warnings: [],
            })),
            temporalClass,
            newestSourceAgeDays,
            uniqueSourceRatio,
            devilsAdvocateFound,
            devilsAdvocateStrength: devilsAdvocateStrength || "none",
            hasAnySource: agreeingSources.length > 0 || (contradictingSources || []).length > 0,
        });

        return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 8: format_report
// ═══════════════════════════════════════

server.tool(
    "format_report",
    "전체 팩트체크 결과를 Genspark Sparkpage 스타일의 구조화된 마크다운 보고서로 생성합니다. 검색기록/종합판정/증거테이블/심층분석/인용출처/수정제안 포함.",
    {
        claims: z.array(z.object({
            id: z.number(),
            originalText: z.string(),
            atomicClaim: z.string(),
            category: z.string(),
            temporalClass: z.string(),
            implicit: z.boolean().optional(),
            verdict: z.string(),
            verdictEmoji: z.string(),
            confidence: z.number(),
            formula: z.string().optional(),
            sources: z.array(z.object({
                domain: z.string(),
                domainName: z.string(),
                authority: z.string(),
                independence: z.string(),
                recency: z.string(),
                qualityScore: z.number(),
                tags: z.string(),
            })).optional(),
            searchLog: z.array(z.object({
                query: z.string(),
                strategy: z.string(),
                resultCount: z.number(),
                targetClaim: z.string(),
            })).optional(),
            devilsAdvocateNotes: z.string().optional(),
            correctionSuggestion: z.string().optional(),
        })).describe("검증된 주장 배열"),
        inputText: z.string().optional().describe("원본 입력 텍스트"),
    },
    async ({ claims, inputText }) => {
        const fullReport: FullReport = {
            claims: claims.map(c => ({
                id: c.id,
                originalText: c.originalText,
                atomicClaim: c.atomicClaim,
                category: c.category,
                temporalClass: c.temporalClass,
                implicit: c.implicit ?? false,
                confidence: {
                    confidence: c.confidence,
                    verdict: c.verdict as any,
                    verdictEmoji: c.verdictEmoji,
                    formula: c.formula || "",
                    baseScore: c.confidence,
                    adjustments: [],
                    totalAdjustment: 0,
                    explanation: "",
                },
                sources: (c.sources || []).map(s => ({
                    domain: s.domain,
                    domainName: s.domainName,
                    authority: s.authority as any,
                    independence: s.independence as any,
                    recency: s.recency as any,
                    qualityScore: s.qualityScore,
                    tags: s.tags,
                    isWireService: false,
                    warnings: [] as string[],
                })),
                searchLog: c.searchLog || [],
                devilsAdvocateNotes: c.devilsAdvocateNotes || "",
                duplicateGroups: [],
                correctionSuggestion: c.correctionSuggestion,
            })) as ClaimVerification[],
            totalSearches: claims.reduce((sum, c) => sum + (c.searchLog?.length || 0), 0),
            executedAt: new Date().toISOString(),
            inputText: inputText || "",
        };

        const report = formatReport(fullReport);

        return {
            content: [{ type: "text" as const, text: report }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 9: create_visual_report
// ═══════════════════════════════════════

server.tool(
    "create_visual_report",
    "팩트체크 결과를 시각적 HTML 보고서로 생성합니다. 실제 수집한 출처 페이지의 콘텐츠를 브라우저 캡처처럼 보여주고, 그 안에서 핵심 증거 부분을 색상으로 강조합니다. 녹색=지지 증거, 빨간색=반박 증거, 파란색=핵심 수치. 출처 품질 배지와 증거 해석 주석을 포함합니다.",
    {
        title: z.string().describe("보고서 제목"),
        inputText: z.string().describe("원본 입력 텍스트 (참고용)"),
        claims: z.array(z.object({
            id: z.number(),
            originalText: z.string().describe("원문에서 추출한 주장 텍스트"),
            atomicClaim: z.string().describe("원자적 주장"),
            verdict: z.string().describe("판정 (TRUE/FALSE/MIXED 등)"),
            verdictEmoji: z.string(),
            confidence: z.number().describe("신뢰도 (0-100)"),
            category: z.string(),
            temporalClass: z.string(),
            explanation: z.string().describe("판정 근거 설명"),
            correctionSuggestion: z.string().optional().describe("수정 제안 (거짓/혼합인 경우)"),
            sources: z.array(z.object({
                domain: z.string(),
                domainName: z.string(),
                url: z.string(),
                title: z.string(),
                snippet: z.string().describe("출처에서 추출한 실제 본문 텍스트 (extract_page_content 결과). 이 텍스트가 브라우저 프레임 안에 표시되고 하이라이트됩니다."),
                authority: z.string(),
                qualityScore: z.number(),
                stance: z.enum(["supporting", "contradicting", "neutral"]).describe("이 출처가 주장을 지지/반박/중립"),
                publishDate: z.string().optional().describe("출처 발행일 (YYYY-MM-DD)"),
            })).optional().describe("출처 목록 — snippet에 실제 출처 본문을 넣어야 브라우저 프레임에 표시됩니다"),
            highlights: z.array(z.object({
                text: z.string().describe("출처 본문(snippet)에서 하이라이트할 텍스트 조각"),
                type: z.enum(["claim", "supporting", "contradicting", "key-fact"]).describe("하이라이트 유형"),
                source: z.string().optional().describe("어느 출처의 텍스트인지 (domainName 또는 domain)"),
                context: z.string().optional().describe("이 하이라이트가 왜 중요한지 설명 (증거 해석 주석으로 표시됨)"),
            })).optional().describe("출처 본문 내 핵심 증거 하이라이트 — text는 반드시 해당 출처 snippet 안에 존재하는 텍스트여야 합니다"),
        })).describe("검증된 주장 배열"),
    },
    async ({ title, inputText, claims }) => {
        const visualClaims: VisualClaimEvidence[] = claims.map(c => ({
            id: c.id,
            originalText: c.originalText,
            atomicClaim: c.atomicClaim,
            verdict: c.verdict as any,
            verdictEmoji: c.verdictEmoji,
            confidence: c.confidence,
            category: c.category,
            temporalClass: c.temporalClass,
            explanation: c.explanation,
            correctionSuggestion: c.correctionSuggestion,
            sources: (c.sources || []).map(s => ({
                domain: s.domain,
                domainName: s.domainName,
                url: s.url,
                title: s.title,
                snippet: s.snippet,
                authority: s.authority,
                qualityScore: s.qualityScore,
                stance: s.stance,
                publishDate: s.publishDate,
            })),
            highlights: (c.highlights || []).map(h => ({
                text: h.text,
                type: h.type,
                source: h.source,
                context: h.context,
            })),
        }));

        // API 키 상태 확인
        const hasNaverKey = !!(process.env.NAVER_CLIENT_ID && process.env.NAVER_CLIENT_SECRET);
        const hasGoogleKey = !!(process.env.GOOGLE_API_KEY && process.env.GOOGLE_CSE_ID);
        const searchMode = hasNaverKey || hasGoogleKey
            ? "API 검색"
            : "DuckDuckGo 무료 검색";

        const html = generateVisualReport({
            title,
            inputText,
            claims: visualClaims,
            executedAt: new Date().toISOString(),
            searchMode,
        });

        return {
            content: [{
                type: "text" as const,
                text: JSON.stringify({
                    html,
                    summary: {
                        totalClaims: claims.length,
                        trueCount: claims.filter(c => c.verdict === "TRUE" || c.verdict === "LIKELY_TRUE").length,
                        falseCount: claims.filter(c => c.verdict === "FALSE" || c.verdict === "LIKELY_FALSE").length,
                        mixedCount: claims.filter(c => c.verdict === "MIXED" || c.verdict === "MISLEADING").length,
                        avgConfidence: claims.length > 0
                            ? Math.round(claims.reduce((s, c) => s + c.confidence, 0) / claims.length)
                            : 0,
                        searchMode,
                    },
                    instructions: "HTML을 파일로 저장하여 브라우저에서 열면 증거 중심 시각적 보고서를 확인할 수 있습니다. 각 출처가 브라우저 캡처처럼 표시되며, 핵심 증거 부분이 하이라이트됩니다.",
                }, null, 2),
            }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 10: decompose_claim
// ═══════════════════════════════════════

server.tool(
    "decompose_claim",
    "복합 주장을 원자적 주장으로 자동 분해합니다. 접속사 기반 분리(-고, -며, 그리고), 인과관계 분리(때문에, 따라서), 비교 구문 분리(보다, 반면), 숫자+주어 쌍 추출을 수행합니다. 각 주장 간 관계(병렬/인과/대조)도 식별합니다.",
    {
        claim: z.string().describe("분해할 복합 주장 텍스트"),
    },
    async ({ claim }) => {
        const result = decomposeClaim(claim);
        return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 11: verify_numbers
// ═══════════════════════════════════════

server.tool(
    "verify_numbers",
    "주장에 포함된 숫자를 증거 텍스트의 숫자와 교차 비교합니다. 정확 일치 / 근사 일치(±5%) / 불일치 / 규모 오류(만↔억) 를 판별합니다. 맥락 기반 매칭으로 동일 주제의 숫자만 비교합니다.",
    {
        claimText: z.string().describe("숫자가 포함된 주장 텍스트"),
        evidenceTexts: z.array(z.object({
            text: z.string().describe("증거 텍스트 (본문 또는 스니펫)"),
            source: z.string().describe("출처명 (도메인 또는 제목)"),
        })).describe("비교할 증거 텍스트 목록"),
    },
    async ({ claimText, evidenceTexts }) => {
        const result = verifyNumbers(claimText, evidenceTexts);
        return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// Tool 12: score_relevance
// ═══════════════════════════════════════

server.tool(
    "score_relevance",
    "검색 결과가 주장과 실제로 관련 있는지 채점합니다 (0-100). 핵심 엔티티 일치, TF-IDF 키워드 유사도, 숫자/날짜 일치를 종합 평가합니다. 관련성이 낮은 출처는 제외를 권고합니다. strong(70+) / moderate(45-69) / weak(25-44) / exclude(0-24).",
    {
        claim: z.string().describe("검증 대상 주장"),
        evidences: z.array(z.object({
            title: z.string().describe("검색 결과 제목"),
            snippet: z.string().describe("검색 결과 스니펫"),
            domain: z.string().describe("출처 도메인"),
        })).describe("관련성을 평가할 검색 결과 목록"),
    },
    async ({ claim, evidences }) => {
        const results = scoreMultipleRelevance(claim, evidences);
        const summary = {
            totalEvidences: evidences.length,
            strong: results.filter(r => r.recommendation === "strong").length,
            moderate: results.filter(r => r.recommendation === "moderate").length,
            weak: results.filter(r => r.recommendation === "weak").length,
            excluded: results.filter(r => r.recommendation === "exclude").length,
            results: results.map(r => ({
                index: r.index,
                domain: evidences[r.index].domain,
                score: r.score,
                recommendation: r.recommendation,
                explanation: r.explanation,
            })),
        };
        return {
            content: [{ type: "text" as const, text: JSON.stringify(summary, null, 2) }],
        };
    }
);

// ═══════════════════════════════════════
// 서버 시작
// ═══════════════════════════════════════

async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("miny_factcheck-mcp v1.3.0 — 12 tools ready (accuracy P0: decompose + numbers + relevance)");
}

main().catch(console.error);
