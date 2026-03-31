/**
 * visual-evidence.ts — 증거 중심 시각적 보고서 생성기 v2
 *
 * 핵심 철학: 원문(프롬프트) 하이라이트가 아니라,
 * 실제 수집한 출처 페이지의 콘텐츠를 "브라우저 캡처"처럼 보여주고
 * 그 안에서 핵심 증거 부분을 하이라이트합니다.
 *
 * - 출처별 "브라우저 프레임" UI (URL 바 + 페이지 콘텐츠)
 * - 출처 콘텐츠 내 핵심 증거를 색상으로 강조
 * - 주장과 증거의 대조 레이아웃
 * - 출처 품질 배지 오버레이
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
    /** 출처에서 추출한 실제 본문 텍스트 (extract_page_content 결과) */
    snippet: string;
    authority: string;
    qualityScore: number;
    stance: "supporting" | "contradicting" | "neutral";
    /** 출처 발행일 */
    publishDate?: string;
}

export interface EvidenceHighlight {
    /** 하이라이트할 텍스트 (출처 본문에서 발췌) */
    text: string;
    type: "claim" | "supporting" | "contradicting" | "key-fact";
    /** 어느 출처에서 온 텍스트인지 */
    source?: string;
    /** 이 하이라이트가 왜 중요한지 AI의 설명 */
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

export function generateVisualReport(input: VisualReportInput): string {
    const { title, claims, executedAt, searchMode } = input;

    const trueCount = claims.filter(c => c.verdict === "TRUE" || c.verdict === "LIKELY_TRUE").length;
    const falseCount = claims.filter(c => c.verdict === "FALSE" || c.verdict === "LIKELY_FALSE").length;
    const mixedCount = claims.filter(c => c.verdict === "MIXED" || c.verdict === "MISLEADING").length;
    const otherCount = claims.length - trueCount - falseCount - mixedCount;
    const avgConfidence = claims.length > 0
        ? Math.round(claims.reduce((sum, c) => sum + c.confidence, 0) / claims.length)
        : 0;

    const claimSections = claims.map(c => renderClaimSection(c)).join("\n");

    return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<style>${getStyles()}</style>
</head>
<body>
<div class="container">

    <header class="report-header">
        <div class="header-badge">${searchMode}</div>
        <h1>${esc(title)}</h1>
        <p class="meta">${executedAt} | ${claims.length}건 검증</p>
    </header>

    <!-- 종합 요약 -->
    <section class="summary-section">
        <div class="summary-grid">
            <div class="summary-card summary-true"><div class="summary-number">${trueCount}</div><div class="summary-label">사실</div></div>
            <div class="summary-card summary-false"><div class="summary-number">${falseCount}</div><div class="summary-label">거짓</div></div>
            <div class="summary-card summary-mixed"><div class="summary-number">${mixedCount}</div><div class="summary-label">혼합</div></div>
            ${otherCount > 0 ? `<div class="summary-card summary-other"><div class="summary-number">${otherCount}</div><div class="summary-label">기타</div></div>` : ""}
        </div>
        <div class="gauge-bar"><div class="gauge-fill" style="width:${avgConfidence}%;background:${confidenceColor(avgConfidence)}">${avgConfidence}%</div></div>
    </section>

    <!-- 범례 -->
    <div class="legend">
        <span class="legend-item"><span class="dot dot-support"></span> 지지 증거</span>
        <span class="legend-item"><span class="dot dot-contra"></span> 반박 증거</span>
        <span class="legend-item"><span class="dot dot-keyfact"></span> 핵심 수치</span>
    </div>

    <!-- 주장별 증거 섹션 -->
    ${claimSections}

    <footer class="report-footer">
        <p>miny_factcheck-mcp v1.3.0 | ${searchMode}</p>
        <p class="disclaimer">AI 기반 자동 팩트체크 결과입니다. 중요한 의사결정에는 전문가 검증을 권장합니다.</p>
    </footer>

</div>
<script>${getScript()}</script>
</body>
</html>`;
}

// ═══════════════════════════════════════
// 주장 섹션 렌더링
// ═══════════════════════════════════════

function renderClaimSection(claim: VisualClaimEvidence): string {
    const vc = verdictClass(claim.verdict);

    // 출처별 브라우저 프레임
    const sourceFrames = claim.sources.map(s =>
        renderBrowserFrame(s, claim.atomicClaim, claim.highlights)
    ).join("\n");

    return `
    <section class="claim-section" id="claim-${claim.id}">

        <!-- 주장 헤더 -->
        <div class="claim-banner ${vc}">
            <div class="claim-banner-left">
                <span class="verdict-pill ${vc}">${claim.verdictEmoji} ${verdictLabel(claim.verdict)}</span>
                <span class="confidence-pill">${claim.confidence}/100</span>
            </div>
            <span class="claim-id">#${claim.id} ${claim.category}</span>
        </div>

        <!-- 검증 주장 -->
        <div class="claim-statement">
            <p>"${esc(claim.atomicClaim)}"</p>
        </div>

        <!-- 판정 근거 -->
        <div class="verdict-reason">
            <p>${esc(claim.explanation)}</p>
            ${claim.correctionSuggestion ? `<div class="correction-box">${esc(claim.correctionSuggestion)}</div>` : ""}
        </div>

        <!-- 실제 출처 증거 (브라우저 프레임) -->
        ${claim.sources.length > 0 ? `
        <div class="evidence-section">
            <h3>수집된 증거 자료 (${claim.sources.length}건)</h3>
            ${sourceFrames}
        </div>` : `
        <div class="no-evidence">출처를 찾지 못했습니다.</div>`}

    </section>`;
}

// ═══════════════════════════════════════
// 브라우저 프레임 (핵심!)
// ═══════════════════════════════════════

/**
 * 출처 콘텐츠를 브라우저 캡처처럼 보여주고,
 * 그 안에서 핵심 증거 부분을 하이라이트합니다.
 */
function renderBrowserFrame(
    source: VisualSource,
    claimText: string,
    highlights: EvidenceHighlight[],
): string {
    const stanceClass = source.stance === "supporting" ? "frame-support"
        : source.stance === "contradicting" ? "frame-contra"
        : "frame-neutral";
    const stanceLabel = source.stance === "supporting" ? "지지"
        : source.stance === "contradicting" ? "반박"
        : "중립";
    const stanceIcon = source.stance === "supporting" ? "&#10003;"
        : source.stance === "contradicting" ? "&#10007;"
        : "&#8212;";

    const authorityStars = source.authority.includes("HIGH") ? "&#9733;&#9733;&#9733;"
        : source.authority.includes("MED") ? "&#9733;&#9733;"
        : "&#9733;";

    // 출처 본문에서 하이라이트 적용
    const annotatedContent = applyHighlightsToContent(source.snippet, highlights, source.domainName);

    // 해당 출처와 매칭되는 하이라이트의 설명(context) 수집
    const relevantAnnotations = highlights
        .filter(h => !h.source || h.source === source.domainName || h.source === source.domain)
        .filter(h => h.context)
        .map(h => renderAnnotation(h));

    return `
    <div class="browser-frame ${stanceClass}">

        <!-- 브라우저 타이틀 바 -->
        <div class="browser-titlebar">
            <div class="browser-dots">
                <span class="dot-red"></span><span class="dot-yellow"></span><span class="dot-green"></span>
            </div>
            <div class="browser-url">
                <span class="url-lock">&#128274;</span>
                <span class="url-text">${esc(source.url.length > 70 ? source.url.slice(0, 70) + "..." : source.url)}</span>
            </div>
            <a href="${esc(source.url)}" target="_blank" rel="noopener" class="url-open" title="원본 페이지 열기">&#8599;</a>
        </div>

        <!-- 출처 메타 오버레이 -->
        <div class="source-meta-bar">
            <span class="source-name">${esc(source.domainName)}</span>
            <span class="source-stars">${authorityStars}</span>
            <span class="source-score">${source.qualityScore}점</span>
            ${source.publishDate ? `<span class="source-date">${esc(source.publishDate)}</span>` : ""}
            <span class="stance-pill ${stanceClass}">${stanceIcon} ${stanceLabel}</span>
        </div>

        <!-- 페이지 콘텐츠 (실제 출처 텍스트 + 하이라이트) -->
        <div class="browser-content">
            <h4 class="page-title">${esc(source.title)}</h4>
            <div class="page-body">${annotatedContent}</div>
        </div>

        <!-- 증거 해석 주석 -->
        ${relevantAnnotations.length > 0 ? `
        <div class="annotations">
            <div class="annotation-header">왜 이 부분이 중요한가</div>
            ${relevantAnnotations.join("\n")}
        </div>` : ""}

    </div>`;
}

// ═══════════════════════════════════════
// 출처 본문 하이라이트 적용
// ═══════════════════════════════════════

/**
 * 출처 본문 텍스트에서 highlights에 해당하는 부분을 찾아
 * <mark> 태그로 감싸서 시각적으로 강조합니다.
 */
function applyHighlightsToContent(
    content: string,
    highlights: EvidenceHighlight[],
    sourceName: string,
): string {
    let html = esc(content);

    // 이 출처에 해당하는 하이라이트만 필터
    const relevant = highlights.filter(h =>
        !h.source || h.source === sourceName
    );

    // 긴 텍스트부터 먼저 매칭 (겹침 방지)
    const sorted = [...relevant].sort((a, b) => b.text.length - a.text.length);

    for (const hl of sorted) {
        const escaped = esc(hl.text);
        const idx = html.indexOf(escaped);
        if (idx < 0) continue;

        const markClass = hl.type === "supporting" ? "hl-support"
            : hl.type === "contradicting" ? "hl-contra"
            : hl.type === "key-fact" ? "hl-keyfact"
            : "hl-neutral";

        const label = hl.type === "supporting" ? "지지"
            : hl.type === "contradicting" ? "반박"
            : hl.type === "key-fact" ? "핵심"
            : "";

        html = html.slice(0, idx)
            + `<mark class="${markClass}" title="${esc(hl.context || "")}">`
            + `<span class="hl-label">${label}</span>`
            + escaped
            + `</mark>`
            + html.slice(idx + escaped.length);
    }

    // 추가: 숫자+단위 자동 하이라이트 (highlights에 없어도)
    html = autoHighlightNumbers(html);

    return html;
}

/**
 * 아직 하이라이트되지 않은 숫자+단위를 약하게 강조합니다.
 */
function autoHighlightNumbers(html: string): string {
    return html.replace(
        /(?<!<mark[^>]*>)(?<!<[^>]*)(\d[\d,.]*\s*(?:억|만|조|원|달러|%|위|명|건|개|배))/g,
        '<span class="auto-number">$1</span>',
    );
}

function renderAnnotation(hl: EvidenceHighlight): string {
    const icon = hl.type === "supporting" ? "&#10003;"
        : hl.type === "contradicting" ? "&#10007;"
        : "&#9679;";
    const cls = hl.type === "supporting" ? "ann-support"
        : hl.type === "contradicting" ? "ann-contra"
        : "ann-neutral";

    return `<div class="annotation-item ${cls}">
        <span class="ann-icon">${icon}</span>
        <span class="ann-text">${esc(hl.context || hl.text)}</span>
    </div>`;
}

// ═══════════════════════════════════════
// 유틸리티
// ═══════════════════════════════════════

function esc(text: string): string {
    return text
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function verdictClass(v: Verdict): string {
    if (v === "TRUE" || v === "LIKELY_TRUE") return "vt-true";
    if (v === "FALSE" || v === "LIKELY_FALSE") return "vt-false";
    if (v === "MIXED" || v === "MISLEADING") return "vt-mixed";
    if (v === "OUTDATED") return "vt-outdated";
    return "vt-unknown";
}

function verdictLabel(v: Verdict): string {
    const m: Record<string, string> = {
        TRUE: "사실", LIKELY_TRUE: "대체로 사실", MIXED: "혼합",
        MISLEADING: "오해 소지", LIKELY_FALSE: "대체로 거짓",
        FALSE: "거짓", OUTDATED: "정보 변경됨", UNVERIFIABLE: "확인 불가",
    };
    return m[v] || v;
}

function confidenceColor(c: number): string {
    if (c >= 80) return "#22c55e";
    if (c >= 60) return "#eab308";
    if (c >= 40) return "#f97316";
    return "#ef4444";
}

// ═══════════════════════════════════════
// CSS
// ═══════════════════════════════════════

function getStyles(): string {
    return `
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Pretendard',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f1f5f9;color:#1e293b;line-height:1.6}
.container{max-width:960px;margin:0 auto;padding:24px}

/* 헤더 */
.report-header{text-align:center;padding:28px 0 20px;margin-bottom:20px}
.header-badge{display:inline-block;background:#6366f1;color:#fff;padding:3px 10px;border-radius:12px;font-size:11px;font-weight:700;margin-bottom:6px}
.report-header h1{font-size:22px;font-weight:800;margin:6px 0}
.meta{color:#64748b;font-size:13px}

/* 종합 */
.summary-section{margin-bottom:20px}
.summary-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:10px;margin-bottom:14px}
.summary-card{text-align:center;padding:14px 8px;border-radius:10px}
.summary-number{font-size:28px;font-weight:800}
.summary-label{font-size:12px;font-weight:600;margin-top:2px}
.summary-true{background:#f0fdf4;color:#166534;border:1px solid #bbf7d0}
.summary-false{background:#fef2f2;color:#991b1b;border:1px solid #fecaca}
.summary-mixed{background:#fefce8;color:#854d0e;border:1px solid #fef08a}
.summary-other{background:#f1f5f9;color:#475569;border:1px solid #e2e8f0}
.gauge-bar{background:#e2e8f0;border-radius:8px;height:26px;overflow:hidden}
.gauge-fill{height:100%;border-radius:8px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:13px;min-width:36px;transition:width .6s}

/* 범례 */
.legend{display:flex;gap:16px;margin-bottom:24px;flex-wrap:wrap}
.legend-item{display:flex;align-items:center;gap:5px;font-size:12px;color:#64748b}
.dot{width:10px;height:10px;border-radius:3px}
.dot-support{background:#22c55e}
.dot-contra{background:#ef4444}
.dot-keyfact{background:#3b82f6}

/* 주장 섹션 */
.claim-section{margin-bottom:32px;background:#fff;border-radius:14px;border:1px solid #e2e8f0;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.04)}
.claim-banner{display:flex;align-items:center;justify-content:space-between;padding:12px 18px;flex-wrap:wrap;gap:8px}
.claim-banner.vt-true{background:#f0fdf4;border-bottom:2px solid #22c55e}
.claim-banner.vt-false{background:#fef2f2;border-bottom:2px solid #ef4444}
.claim-banner.vt-mixed{background:#fefce8;border-bottom:2px solid #eab308}
.claim-banner.vt-outdated{background:#f5f3ff;border-bottom:2px solid #8b5cf6}
.claim-banner.vt-unknown{background:#f8fafc;border-bottom:2px solid #94a3b8}
.claim-banner-left{display:flex;align-items:center;gap:8px}
.verdict-pill{padding:4px 12px;border-radius:14px;font-size:13px;font-weight:700}
.verdict-pill.vt-true{background:#dcfce7;color:#166534}
.verdict-pill.vt-false{background:#fee2e2;color:#991b1b}
.verdict-pill.vt-mixed{background:#fef9c3;color:#854d0e}
.verdict-pill.vt-outdated{background:#ede9fe;color:#5b21b6}
.verdict-pill.vt-unknown{background:#f1f5f9;color:#475569}
.confidence-pill{font-size:12px;font-weight:700;color:#475569;background:#f1f5f9;padding:3px 8px;border-radius:8px}
.claim-id{font-size:12px;color:#94a3b8;font-weight:600}
.claim-statement{padding:16px 18px 8px;font-size:16px;font-weight:600;color:#0f172a}
.verdict-reason{padding:0 18px 14px;font-size:13px;color:#64748b;line-height:1.6}
.correction-box{margin-top:8px;padding:10px 12px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;font-size:12px;color:#9a3412}

/* 증거 섹션 */
.evidence-section{padding:0 18px 18px}
.evidence-section h3{font-size:14px;font-weight:700;color:#334155;margin-bottom:12px}
.no-evidence{padding:16px 18px;color:#94a3b8;font-size:13px;font-style:italic}

/* ============================
   브라우저 프레임 (핵심 UI)
   ============================ */
.browser-frame{border:1px solid #d1d5db;border-radius:10px;overflow:hidden;margin-bottom:16px;background:#fff}
.browser-frame.frame-support{border-color:#86efac}
.browser-frame.frame-contra{border-color:#fca5a5}
.browser-frame.frame-neutral{border-color:#d1d5db}

/* 타이틀 바 */
.browser-titlebar{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#f1f5f9;border-bottom:1px solid #e2e8f0}
.browser-dots{display:flex;gap:5px}
.browser-dots span{width:10px;height:10px;border-radius:50%}
.dot-red{background:#ef4444}
.dot-yellow{background:#eab308}
.dot-green{background:#22c55e}
.browser-url{flex:1;display:flex;align-items:center;gap:4px;background:#fff;border:1px solid #e2e8f0;border-radius:6px;padding:4px 10px;font-size:12px;color:#64748b;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.url-lock{font-size:10px}
.url-text{overflow:hidden;text-overflow:ellipsis}
.url-open{font-size:16px;text-decoration:none;color:#6366f1;padding:2px 4px}
.url-open:hover{color:#4f46e5}

/* 출처 메타 바 */
.source-meta-bar{display:flex;align-items:center;gap:8px;padding:6px 14px;background:#f8fafc;border-bottom:1px solid #f1f5f9;flex-wrap:wrap}
.source-name{font-size:12px;font-weight:700;color:#334155}
.source-stars{color:#f59e0b;font-size:11px}
.source-score{font-size:11px;color:#64748b;font-weight:600}
.source-date{font-size:11px;color:#94a3b8}
.stance-pill{margin-left:auto;font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px}
.stance-pill.frame-support{background:#dcfce7;color:#166534}
.stance-pill.frame-contra{background:#fee2e2;color:#991b1b}
.stance-pill.frame-neutral{background:#f1f5f9;color:#475569}

/* 페이지 본문 */
.browser-content{padding:16px 18px}
.page-title{font-size:15px;font-weight:700;color:#0f172a;margin-bottom:10px;line-height:1.4}
.page-body{font-size:13px;color:#334155;line-height:1.8;white-space:pre-wrap;word-break:break-word}

/* 하이라이트 마크 */
mark.hl-support{background:#dcfce7;border-bottom:2px solid #22c55e;padding:1px 3px;border-radius:3px;cursor:help;position:relative}
mark.hl-contra{background:#fee2e2;border-bottom:2px solid #ef4444;padding:1px 3px;border-radius:3px;cursor:help;position:relative}
mark.hl-keyfact{background:#dbeafe;border-bottom:2px solid #3b82f6;padding:1px 3px;border-radius:3px;cursor:help;position:relative}
mark.hl-neutral{background:#f1f5f9;border-bottom:2px solid #94a3b8;padding:1px 3px;border-radius:3px;cursor:help}
.hl-label{font-size:9px;font-weight:800;text-transform:uppercase;padding:1px 4px;border-radius:3px;margin-right:2px;vertical-align:middle}
mark.hl-support .hl-label{background:#166534;color:#fff}
mark.hl-contra .hl-label{background:#991b1b;color:#fff}
mark.hl-keyfact .hl-label{background:#1d4ed8;color:#fff}

/* 자동 숫자 하이라이트 (약한 강조) */
.auto-number{background:#fef9c3;padding:0 2px;border-radius:2px}

/* 증거 해석 주석 */
.annotations{padding:10px 14px;background:#f8fafc;border-top:1px solid #e2e8f0}
.annotation-header{font-size:11px;font-weight:700;color:#64748b;margin-bottom:6px;text-transform:uppercase;letter-spacing:.5px}
.annotation-item{display:flex;align-items:flex-start;gap:6px;padding:5px 0;font-size:12px;color:#475569;line-height:1.5}
.ann-icon{font-size:12px;min-width:14px;text-align:center;margin-top:1px}
.ann-support .ann-icon{color:#22c55e}
.ann-contra .ann-icon{color:#ef4444}
.ann-neutral .ann-icon{color:#94a3b8}

/* 푸터 */
.report-footer{text-align:center;padding:20px 0;margin-top:24px;font-size:12px;color:#94a3b8;border-top:1px solid #e2e8f0}
.disclaimer{margin-top:4px;font-style:italic}

/* 반응형 */
@media(max-width:640px){
    .container{padding:12px}
    .summary-grid{grid-template-columns:repeat(2,1fr)}
    .browser-url{display:none}
    .source-meta-bar{font-size:11px}
}
`;
}

function getScript(): string {
    return `
// 하이라이트에 마우스 오버 시 툴팁 표시
document.querySelectorAll('mark[title]').forEach(m => {
    m.addEventListener('mouseenter', e => {
        if (!m.getAttribute('title')) return;
        const tip = document.createElement('div');
        tip.className = 'tooltip';
        tip.textContent = m.getAttribute('title');
        tip.style.cssText = 'position:fixed;background:#0f172a;color:#fff;padding:6px 10px;border-radius:6px;font-size:12px;max-width:280px;z-index:999;pointer-events:none;line-height:1.4';
        document.body.appendChild(tip);
        const r = m.getBoundingClientRect();
        tip.style.left = Math.min(r.left, window.innerWidth - 300) + 'px';
        tip.style.top = (r.bottom + 6) + 'px';
        m._tip = tip;
    });
    m.addEventListener('mouseleave', () => {
        if (m._tip) { m._tip.remove(); m._tip = null; }
    });
});
`;
}
