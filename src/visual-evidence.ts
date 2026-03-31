/**
 * visual-evidence.ts — 시각적 증거 보고서 HTML 생성기
 *
 * 팩트체크 결과를 인터랙티브 HTML 보고서로 생성합니다.
 * - 원문에서 핵심 주장 하이라이트
 * - 증거 텍스트에서 관련 부분 색상 강조 (녹색=지지, 빨간색=반박)
 * - 출처 품질 배지
 * - 신뢰도 게이지 차트
 * - 판정별 상세 설명
 */

import type { Verdict } from "./confidence.js";

// ═══════════════════════════════════════
// 타입 정의
// ═══════════════════════════════════════

export interface VisualClaimEvidence {
    id: number;
    originalText: string;
    atomicClaim: string;
    verdict: Verdict;
    verdictEmoji: string;
    confidence: number;
    category: string;
    temporalClass: string;
    explanation: string;
    sources: VisualSource[];
    highlights: EvidenceHighlight[];
    correctionSuggestion?: string;
}

export interface VisualSource {
    domain: string;
    domainName: string;
    url: string;
    title: string;
    snippet: string;
    authority: string;
    qualityScore: number;
    stance: "supporting" | "contradicting" | "neutral";
}

export interface EvidenceHighlight {
    text: string;
    type: "claim" | "supporting" | "contradicting" | "key-fact";
    source?: string;
    context?: string;
}

export interface VisualReportInput {
    title: string;
    inputText: string;
    claims: VisualClaimEvidence[];
    executedAt: string;
    searchMode: string;
}

// ═══════════════════════════════════════
// HTML 생성
// ═══════════════════════════════════════

/**
 * 팩트체크 결과를 시각적 HTML 보고서로 생성합니다.
 */
export function generateVisualReport(input: VisualReportInput): string {
    const { title, inputText, claims, executedAt, searchMode } = input;

    const trueCount = claims.filter(c => c.verdict === "TRUE" || c.verdict === "LIKELY_TRUE").length;
    const falseCount = claims.filter(c => c.verdict === "FALSE" || c.verdict === "LIKELY_FALSE").length;
    const mixedCount = claims.filter(c => c.verdict === "MIXED" || c.verdict === "MISLEADING").length;
    const otherCount = claims.length - trueCount - falseCount - mixedCount;
    const avgConfidence = claims.length > 0
        ? Math.round(claims.reduce((sum, c) => sum + c.confidence, 0) / claims.length)
        : 0;

    // 원문에서 주장 부분 하이라이트
    const highlightedInput = highlightClaimsInText(inputText, claims);

    const claimCards = claims.map(c => renderClaimCard(c)).join("\n");

    return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<style>
${getStyles()}
</style>
</head>
<body>
<div class="container">
    <!-- 헤더 -->
    <header class="report-header">
        <div class="header-badge">${searchMode}</div>
        <h1>${escapeHtml(title)}</h1>
        <p class="meta">${executedAt} | ${claims.length}건 검증 완료</p>
    </header>

    <!-- 종합 요약 -->
    <section class="summary-section">
        <h2>종합 판정</h2>
        <div class="summary-grid">
            <div class="summary-card summary-true">
                <div class="summary-number">${trueCount}</div>
                <div class="summary-label">사실</div>
            </div>
            <div class="summary-card summary-false">
                <div class="summary-number">${falseCount}</div>
                <div class="summary-label">거짓</div>
            </div>
            <div class="summary-card summary-mixed">
                <div class="summary-number">${mixedCount}</div>
                <div class="summary-label">혼합/오해</div>
            </div>
            ${otherCount > 0 ? `<div class="summary-card summary-other">
                <div class="summary-number">${otherCount}</div>
                <div class="summary-label">기타</div>
            </div>` : ""}
        </div>
        <div class="confidence-gauge">
            <div class="gauge-label">평균 신뢰도</div>
            <div class="gauge-bar">
                <div class="gauge-fill" style="width: ${avgConfidence}%; background: ${getConfidenceColor(avgConfidence)};">
                    ${avgConfidence}%
                </div>
            </div>
        </div>
    </section>

    <!-- 원문 + 하이라이트 -->
    <section class="original-text-section">
        <h2>원문 분석</h2>
        <div class="highlight-legend">
            <span class="legend-item"><span class="legend-dot claim-highlight"></span> 검증 대상 주장</span>
            <span class="legend-item"><span class="legend-dot supporting-highlight"></span> 사실 확인됨</span>
            <span class="legend-item"><span class="legend-dot contradicting-highlight"></span> 거짓/오류</span>
            <span class="legend-item"><span class="legend-dot mixed-highlight"></span> 혼합/불확실</span>
        </div>
        <div class="original-text">
            ${highlightedInput}
        </div>
    </section>

    <!-- 개별 주장 카드 -->
    <section class="claims-section">
        <h2>상세 검증 결과</h2>
        ${claimCards}
    </section>

    <!-- 푸터 -->
    <footer class="report-footer">
        <p>miny_factcheck-mcp v1.2.0 | ${searchMode} | ${new Date().toISOString().split("T")[0]}</p>
        <p class="disclaimer">이 보고서는 AI 기반 자동 팩트체크 결과입니다. 중요한 의사결정에는 전문가 검증을 권장합니다.</p>
    </footer>
</div>

<script>
${getScript()}
</script>
</body>
</html>`;
}

// ═══════════════════════════════════════
// 개별 주장 카드 렌더링
// ═══════════════════════════════════════

function renderClaimCard(claim: VisualClaimEvidence): string {
    const verdictClass = getVerdictClass(claim.verdict);
    const confidenceColor = getConfidenceColor(claim.confidence);

    const sourcesHtml = claim.sources.map(s => renderSourceCard(s)).join("\n");
    const highlightsHtml = claim.highlights.map(h => renderHighlight(h)).join("\n");

    return `
    <div class="claim-card ${verdictClass}" id="claim-${claim.id}">
        <div class="claim-header">
            <span class="verdict-badge ${verdictClass}">
                ${claim.verdictEmoji} ${getVerdictLabel(claim.verdict)}
            </span>
            <span class="claim-id">#${claim.id}</span>
            <span class="claim-meta">${claim.category} | ${claim.temporalClass}</span>
        </div>

        <div class="claim-body">
            <div class="claim-text">
                <h3>검증 주장</h3>
                <p class="atomic-claim">"${escapeHtml(claim.atomicClaim)}"</p>
                ${claim.originalText !== claim.atomicClaim ? `<p class="original-claim">원문: ${escapeHtml(claim.originalText)}</p>` : ""}
            </div>

            <div class="confidence-section">
                <div class="confidence-meter">
                    <div class="meter-bar">
                        <div class="meter-fill" style="width: ${claim.confidence}%; background: ${confidenceColor};"></div>
                    </div>
                    <span class="confidence-value">${claim.confidence}/100</span>
                </div>
            </div>
        </div>

        <!-- 판정 설명 -->
        <div class="verdict-explanation">
            <h4>판정 근거</h4>
            <p>${escapeHtml(claim.explanation)}</p>
            ${claim.correctionSuggestion ? `
            <div class="correction-box">
                <strong>수정 제안:</strong> ${escapeHtml(claim.correctionSuggestion)}
            </div>` : ""}
        </div>

        <!-- 증거 하이라이트 -->
        ${highlightsHtml.length > 0 ? `
        <div class="evidence-highlights">
            <h4>핵심 증거 <span class="toggle-btn" onclick="toggleSection(this)">펼치기</span></h4>
            <div class="highlights-content collapsed">
                ${highlightsHtml}
            </div>
        </div>` : ""}

        <!-- 출처 목록 -->
        ${sourcesHtml.length > 0 ? `
        <div class="sources-section">
            <h4>출처 (${claim.sources.length}건)</h4>
            <div class="sources-grid">
                ${sourcesHtml}
            </div>
        </div>` : ""}
    </div>`;
}

function renderSourceCard(source: VisualSource): string {
    const stanceClass = source.stance === "supporting" ? "source-supporting"
        : source.stance === "contradicting" ? "source-contradicting"
        : "source-neutral";
    const authorityBadge = getAuthorityBadge(source.authority);

    // 스니펫에서 핵심 부분 볼드 처리
    const highlightedSnippet = highlightKeyFacts(escapeHtml(source.snippet));

    return `
    <div class="source-card ${stanceClass}">
        <div class="source-header">
            <span class="authority-badge">${authorityBadge}</span>
            <a href="${escapeHtml(source.url)}" target="_blank" rel="noopener" class="source-domain">${escapeHtml(source.domainName)}</a>
            <span class="quality-score">${source.qualityScore}점</span>
        </div>
        <p class="source-title">${escapeHtml(source.title)}</p>
        <p class="source-snippet">${highlightedSnippet}</p>
        <div class="source-stance">
            ${source.stance === "supporting" ? '<span class="stance-tag supporting">지지</span>'
            : source.stance === "contradicting" ? '<span class="stance-tag contradicting">반박</span>'
            : '<span class="stance-tag neutral">중립</span>'}
        </div>
    </div>`;
}

function renderHighlight(highlight: EvidenceHighlight): string {
    const typeClass = highlight.type === "supporting" ? "hl-supporting"
        : highlight.type === "contradicting" ? "hl-contradicting"
        : highlight.type === "key-fact" ? "hl-keyfact"
        : "hl-claim";

    return `
    <div class="highlight-item ${typeClass}">
        <span class="hl-type-badge">${getHighlightLabel(highlight.type)}</span>
        <span class="hl-text">"${escapeHtml(highlight.text)}"</span>
        ${highlight.source ? `<span class="hl-source">— ${escapeHtml(highlight.source)}</span>` : ""}
        ${highlight.context ? `<p class="hl-context">${escapeHtml(highlight.context)}</p>` : ""}
    </div>`;
}

// ═══════════════════════════════════════
// 원문 하이라이트
// ═══════════════════════════════════════

function highlightClaimsInText(text: string, claims: VisualClaimEvidence[]): string {
    if (!text) return "<em>(원문 없음)</em>";

    let result = escapeHtml(text);

    // 각 주장의 원문을 찾아서 하이라이트
    for (const claim of claims) {
        const escapedClaim = escapeHtml(claim.originalText);
        const highlightClass = claim.verdict === "TRUE" || claim.verdict === "LIKELY_TRUE"
            ? "supporting-highlight"
            : claim.verdict === "FALSE" || claim.verdict === "LIKELY_FALSE"
            ? "contradicting-highlight"
            : "mixed-highlight";

        // 원문에서 주장 텍스트를 찾아 하이라이트
        const idx = result.indexOf(escapedClaim);
        if (idx >= 0) {
            result = result.slice(0, idx)
                + `<mark class="${highlightClass}" data-claim-id="${claim.id}" title="${claim.verdictEmoji} ${getVerdictLabel(claim.verdict)} (${claim.confidence}/100)">`
                + escapedClaim
                + `</mark>`
                + result.slice(idx + escapedClaim.length);
        }
    }

    return result;
}

/**
 * 텍스트에서 숫자, 날짜, 비율 등 핵심 팩트를 볼드 처리합니다.
 */
function highlightKeyFacts(text: string): string {
    return text
        // 숫자 + 단위
        .replace(/(\d[\d,.]*\s*(?:억|만|조|원|달러|%|위|명|건|개|배|km|kg|톤))/g, '<strong class="key-fact">$1</strong>')
        // 날짜
        .replace(/(\d{4}년\s*\d{1,2}월(?:\s*\d{1,2}일)?)/g, '<strong class="key-fact">$1</strong>')
        .replace(/(\d{4}-\d{2}-\d{2})/g, '<strong class="key-fact">$1</strong>');
}

// ═══════════════════════════════════════
// 유틸리티
// ═══════════════════════════════════════

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function getVerdictClass(verdict: Verdict): string {
    switch (verdict) {
        case "TRUE": case "LIKELY_TRUE": return "verdict-true";
        case "FALSE": case "LIKELY_FALSE": return "verdict-false";
        case "MIXED": case "MISLEADING": return "verdict-mixed";
        case "OUTDATED": return "verdict-outdated";
        case "UNVERIFIABLE": return "verdict-unverifiable";
        default: return "verdict-unknown";
    }
}

function getVerdictLabel(verdict: Verdict): string {
    const labels: Record<string, string> = {
        TRUE: "사실", LIKELY_TRUE: "대체로 사실", MIXED: "혼합",
        MISLEADING: "오해 소지", LIKELY_FALSE: "대체로 거짓",
        FALSE: "거짓", OUTDATED: "정보 변경됨", UNVERIFIABLE: "확인 불가",
    };
    return labels[verdict] || verdict;
}

function getConfidenceColor(confidence: number): string {
    if (confidence >= 80) return "#22c55e";
    if (confidence >= 60) return "#eab308";
    if (confidence >= 40) return "#f97316";
    return "#ef4444";
}

function getAuthorityBadge(authority: string): string {
    if (authority.includes("HIGH")) return "&#9733;&#9733;&#9733;";
    if (authority.includes("MED")) return "&#9733;&#9733;";
    return "&#9733;";
}

function getHighlightLabel(type: string): string {
    switch (type) {
        case "supporting": return "지지";
        case "contradicting": return "반박";
        case "key-fact": return "핵심";
        case "claim": return "주장";
        default: return type;
    }
}

// ═══════════════════════════════════════
// CSS 스타일
// ═══════════════════════════════════════

function getStyles(): string {
    return `
* { margin: 0; padding: 0; box-sizing: border-box; }
body {
    font-family: 'Pretendard', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: #f8fafc; color: #1e293b; line-height: 1.6;
}
.container { max-width: 900px; margin: 0 auto; padding: 24px; }

/* 헤더 */
.report-header { text-align: center; padding: 32px 0 24px; border-bottom: 2px solid #e2e8f0; margin-bottom: 24px; }
.header-badge { display: inline-block; background: #6366f1; color: #fff; padding: 4px 12px; border-radius: 16px; font-size: 12px; font-weight: 600; margin-bottom: 8px; }
.report-header h1 { font-size: 24px; font-weight: 700; margin: 8px 0; }
.meta { color: #64748b; font-size: 14px; }

/* 종합 요약 */
.summary-section { margin-bottom: 32px; }
.summary-section h2 { font-size: 18px; font-weight: 700; margin-bottom: 16px; }
.summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 12px; margin-bottom: 20px; }
.summary-card { text-align: center; padding: 16px; border-radius: 12px; }
.summary-number { font-size: 32px; font-weight: 800; }
.summary-label { font-size: 13px; font-weight: 500; margin-top: 4px; }
.summary-true { background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0; }
.summary-false { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
.summary-mixed { background: #fefce8; color: #854d0e; border: 1px solid #fef08a; }
.summary-other { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; }

/* 신뢰도 게이지 */
.confidence-gauge { margin-top: 16px; }
.gauge-label { font-size: 14px; font-weight: 600; margin-bottom: 6px; }
.gauge-bar { background: #e2e8f0; border-radius: 8px; height: 28px; overflow: hidden; }
.gauge-fill { height: 100%; border-radius: 8px; display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; font-size: 14px; transition: width 0.8s ease; min-width: 40px; }

/* 원문 + 하이라이트 */
.original-text-section { margin-bottom: 32px; }
.original-text-section h2 { font-size: 18px; font-weight: 700; margin-bottom: 12px; }
.highlight-legend { display: flex; gap: 16px; margin-bottom: 12px; flex-wrap: wrap; }
.legend-item { display: flex; align-items: center; gap: 4px; font-size: 13px; color: #64748b; }
.legend-dot { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
.legend-dot.claim-highlight { background: #dbeafe; border: 1px solid #93c5fd; }
.legend-dot.supporting-highlight { background: #dcfce7; border: 1px solid #86efac; }
.legend-dot.contradicting-highlight { background: #fee2e2; border: 1px solid #fca5a5; }
.legend-dot.mixed-highlight { background: #fef9c3; border: 1px solid #fde047; }
.original-text { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; font-size: 15px; line-height: 1.8; white-space: pre-wrap; }
mark.supporting-highlight { background: #dcfce7; border-bottom: 2px solid #22c55e; padding: 2px 4px; border-radius: 3px; cursor: pointer; }
mark.contradicting-highlight { background: #fee2e2; border-bottom: 2px solid #ef4444; padding: 2px 4px; border-radius: 3px; cursor: pointer; }
mark.mixed-highlight { background: #fef9c3; border-bottom: 2px solid #eab308; padding: 2px 4px; border-radius: 3px; cursor: pointer; }
mark.claim-highlight { background: #dbeafe; border-bottom: 2px solid #3b82f6; padding: 2px 4px; border-radius: 3px; cursor: pointer; }

/* 주장 카드 */
.claims-section h2 { font-size: 18px; font-weight: 700; margin-bottom: 16px; }
.claim-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; margin-bottom: 20px; overflow: hidden; }
.claim-card.verdict-true { border-left: 4px solid #22c55e; }
.claim-card.verdict-false { border-left: 4px solid #ef4444; }
.claim-card.verdict-mixed { border-left: 4px solid #eab308; }
.claim-card.verdict-outdated { border-left: 4px solid #8b5cf6; }
.claim-card.verdict-unverifiable { border-left: 4px solid #94a3b8; }
.claim-card.verdict-unknown { border-left: 4px solid #94a3b8; }

.claim-header { display: flex; align-items: center; gap: 8px; padding: 14px 20px; background: #f8fafc; border-bottom: 1px solid #f1f5f9; flex-wrap: wrap; }
.verdict-badge { padding: 4px 12px; border-radius: 16px; font-size: 13px; font-weight: 700; }
.verdict-badge.verdict-true { background: #dcfce7; color: #166534; }
.verdict-badge.verdict-false { background: #fee2e2; color: #991b1b; }
.verdict-badge.verdict-mixed { background: #fef9c3; color: #854d0e; }
.verdict-badge.verdict-outdated { background: #ede9fe; color: #5b21b6; }
.verdict-badge.verdict-unverifiable { background: #f1f5f9; color: #475569; }
.verdict-badge.verdict-unknown { background: #f1f5f9; color: #475569; }
.claim-id { font-size: 12px; color: #94a3b8; font-weight: 600; }
.claim-meta { font-size: 12px; color: #94a3b8; margin-left: auto; }

.claim-body { padding: 20px; }
.claim-text h3 { font-size: 14px; color: #64748b; font-weight: 600; margin-bottom: 6px; }
.atomic-claim { font-size: 16px; font-weight: 600; color: #0f172a; margin-bottom: 4px; }
.original-claim { font-size: 13px; color: #94a3b8; font-style: italic; }

.confidence-section { margin-top: 16px; }
.confidence-meter { display: flex; align-items: center; gap: 12px; }
.meter-bar { flex: 1; background: #e2e8f0; border-radius: 6px; height: 10px; overflow: hidden; }
.meter-fill { height: 100%; border-radius: 6px; transition: width 0.6s ease; }
.confidence-value { font-size: 14px; font-weight: 700; color: #334155; min-width: 55px; }

/* 판정 설명 */
.verdict-explanation { padding: 0 20px 16px; }
.verdict-explanation h4 { font-size: 14px; font-weight: 600; color: #475569; margin-bottom: 8px; }
.verdict-explanation p { font-size: 14px; color: #64748b; line-height: 1.6; }
.correction-box { margin-top: 10px; padding: 12px; background: #fff7ed; border: 1px solid #fed7aa; border-radius: 8px; font-size: 13px; color: #9a3412; }

/* 증거 하이라이트 */
.evidence-highlights { padding: 0 20px 16px; }
.evidence-highlights h4 { font-size: 14px; font-weight: 600; color: #475569; margin-bottom: 8px; display: flex; align-items: center; gap: 8px; }
.toggle-btn { font-size: 12px; color: #6366f1; cursor: pointer; font-weight: 500; }
.toggle-btn:hover { text-decoration: underline; }
.highlights-content.collapsed { display: none; }
.highlight-item { display: flex; align-items: flex-start; gap: 8px; padding: 8px 12px; margin-bottom: 6px; border-radius: 8px; font-size: 14px; }
.highlight-item.hl-supporting { background: #f0fdf4; border-left: 3px solid #22c55e; }
.highlight-item.hl-contradicting { background: #fef2f2; border-left: 3px solid #ef4444; }
.highlight-item.hl-keyfact { background: #eff6ff; border-left: 3px solid #3b82f6; }
.highlight-item.hl-claim { background: #f1f5f9; border-left: 3px solid #94a3b8; }
.hl-type-badge { font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px; white-space: nowrap; background: rgba(0,0,0,0.05); }
.hl-text { flex: 1; color: #334155; }
.hl-source { font-size: 12px; color: #94a3b8; white-space: nowrap; }
.hl-context { font-size: 12px; color: #94a3b8; margin-top: 4px; }

/* 출처 카드 */
.sources-section { padding: 0 20px 20px; }
.sources-section h4 { font-size: 14px; font-weight: 600; color: #475569; margin-bottom: 10px; }
.sources-grid { display: grid; gap: 10px; }
.source-card { padding: 12px; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 13px; }
.source-card.source-supporting { border-left: 3px solid #22c55e; }
.source-card.source-contradicting { border-left: 3px solid #ef4444; }
.source-card.source-neutral { border-left: 3px solid #94a3b8; }
.source-header { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.authority-badge { color: #f59e0b; font-size: 12px; }
.source-domain { color: #6366f1; text-decoration: none; font-weight: 600; font-size: 13px; }
.source-domain:hover { text-decoration: underline; }
.quality-score { margin-left: auto; font-size: 12px; color: #64748b; font-weight: 600; }
.source-title { font-weight: 500; color: #334155; margin-bottom: 4px; }
.source-snippet { color: #64748b; font-size: 13px; line-height: 1.5; }
.source-snippet .key-fact { color: #0f172a; background: #fef9c3; padding: 1px 3px; border-radius: 3px; }
.source-stance { margin-top: 8px; }
.stance-tag { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 10px; }
.stance-tag.supporting { background: #dcfce7; color: #166534; }
.stance-tag.contradicting { background: #fee2e2; color: #991b1b; }
.stance-tag.neutral { background: #f1f5f9; color: #475569; }

/* 푸터 */
.report-footer { text-align: center; padding: 24px 0; border-top: 1px solid #e2e8f0; margin-top: 32px; font-size: 13px; color: #94a3b8; }
.disclaimer { margin-top: 8px; font-style: italic; }

/* 반응형 */
@media (max-width: 640px) {
    .container { padding: 12px; }
    .summary-grid { grid-template-columns: repeat(2, 1fr); }
    .claim-header { flex-direction: column; align-items: flex-start; }
    .claim-meta { margin-left: 0; }
    .highlight-legend { flex-direction: column; gap: 6px; }
}
`;
}

// ═══════════════════════════════════════
// JavaScript (인터랙션)
// ═══════════════════════════════════════

function getScript(): string {
    return `
function toggleSection(btn) {
    const content = btn.closest('h4').nextElementSibling;
    if (content.classList.contains('collapsed')) {
        content.classList.remove('collapsed');
        btn.textContent = '접기';
    } else {
        content.classList.add('collapsed');
        btn.textContent = '펼치기';
    }
}

// 하이라이트 클릭 시 해당 주장 카드로 스크롤
document.querySelectorAll('mark[data-claim-id]').forEach(mark => {
    mark.addEventListener('click', () => {
        const id = mark.getAttribute('data-claim-id');
        const card = document.getElementById('claim-' + id);
        if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.style.boxShadow = '0 0 0 3px #6366f1';
            setTimeout(() => { card.style.boxShadow = ''; }, 2000);
        }
    });
});
`;
}
