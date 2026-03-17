/**
 * extractor.ts — URL 콘텐츠 추출기
 * 
 * cheerio를 사용하여 HTML에서 본문 텍스트, 메타데이터, 핵심 팩트를 추출합니다.
 * 
 * v1.1 개선사항:
 * - [#3] Readability 스타일 점수 기반 본문 추출 개선 + 짧은 본문 경고
 * - [#11] 콘텐츠 최대 길이 설정 가능 (기본 5000자 → maxLength 매개변수)
 * - [#13] 추출 결과 메모리 캐싱 (TTL 5분)
 */

import * as cheerio from "cheerio";

export interface ExtractedContent {
    title: string;
    content: string;
    publishDate: string | null;
    author: string | null;
    domain: string;
    wordCount: number;
    keyFacts: KeyFact[];
    success: boolean;
    error?: string;
    warnings: string[];  // [개선 #1] 경고 정보 전달
}

export interface KeyFact {
    type: "number" | "date" | "entity" | "percentage" | "currency";
    value: string;
    context: string;
}

// ═══════════════════════════════════════
// [개선 #13] 추출 결과 캐싱
// ═══════════════════════════════════════

const CACHE_TTL_MS = 5 * 60 * 1000;
const extractCache = new Map<string, { result: ExtractedContent; timestamp: number }>();

/**
 * URL에서 본문 콘텐츠를 추출합니다.
 * 
 * @param maxLength - 본문 최대 글자수 (기본 5000자)
 */
export async function extractPageContent(url: string, maxLength: number = 5000): Promise<ExtractedContent> {
    const domain = extractDomain(url);

    // [개선 #13] 캐시 확인
    const cached = extractCache.get(url);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
        return { ...cached.result, warnings: [...cached.result.warnings, "캐시된 결과 반환 (TTL 5분)"] };
    }

    try {
        const response = await fetch(url, {
            headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
            },
            signal: AbortSignal.timeout(10000), // 10초 타임아웃
        });

        if (!response.ok) {
            return createErrorResult(url, domain, `HTTP ${response.status}`);
        }

        const contentType = response.headers.get("content-type") || "";
        if (!contentType.includes("text/html") && !contentType.includes("text/plain")) {
            return createErrorResult(url, domain, `Unsupported content type: ${contentType}`);
        }

        const html = await response.text();
        const result = parseHtml(html, url, domain, maxLength);

        // [개선 #13] 캐시 저장
        if (result.success) {
            if (extractCache.size >= 50) {
                const oldest = extractCache.keys().next().value;
                if (oldest) extractCache.delete(oldest);
            }
            extractCache.set(url, { result, timestamp: Date.now() });
        }

        return result;
    } catch (error: any) {
        // [개선 #1] 에러 유형 분류
        const msg = error.name === "TimeoutError"
            ? "요청 타임아웃 (10초 초과)"
            : error.name === "AbortError"
                ? "요청이 중단되었습니다"
                : error.message || "Fetch 실패";
        return createErrorResult(url, domain, msg);
    }
}

/**
 * HTML을 파싱하여 콘텐츠를 추출합니다.
 */
function parseHtml(html: string, url: string, domain: string, maxLength: number): ExtractedContent {
    const $ = cheerio.load(html);
    const warnings: string[] = [];

    // 불필요한 요소 제거
    $("script, style, nav, header, footer, aside, .ad, .advertisement, .sidebar, .comment, .comments, .related, .share, .social, noscript, iframe").remove();

    // 제목 추출
    const title = extractTitle($);

    // 발행일 추출
    const publishDate = extractPublishDate($);

    // 저자 추출
    const author = extractAuthor($);

    // 본문 추출
    const content = extractMainContent($);

    // [개선 #3] 짧은 본문 경고 — JS 렌더링 필요 가능성
    if (content.length < 100) {
        warnings.push("본문이 매우 짧습니다 (<100자). 이 페이지는 JavaScript 렌더링이 필요할 수 있습니다.");
        warnings.push(`직접 확인 URL: ${url}`);
    } else if (content.length < 300) {
        warnings.push("본문이 짧습니다 (<300자). 동적 콘텐츠가 누락되었을 수 있습니다.");
    }

    // 핵심 팩트 추출
    const keyFacts = extractKeyFacts(content);

    // 글자수
    const wordCount = content.replace(/\s+/g, "").length;

    // [개선 #11] 최대 길이 설정 가능
    const truncatedContent = content.slice(0, maxLength);
    if (content.length > maxLength) {
        warnings.push(`본문이 ${content.length}자에서 ${maxLength}자로 잘렸습니다. 후반부 팩트가 누락되었을 수 있습니다.`);
    }

    return {
        title,
        content: truncatedContent,
        publishDate,
        author,
        domain,
        wordCount,
        keyFacts,
        success: true,
        warnings,
    };
}

/**
 * 제목 추출 (여러 소스 우선순위)
 */
function extractTitle($: cheerio.CheerioAPI): string {
    return (
        $('meta[property="og:title"]').attr("content") ||
        $("h1").first().text().trim() ||
        $("title").text().trim() ||
        ""
    ).slice(0, 200);
}

/**
 * 발행일 추출 (여러 메타 태그 우선순위)
 */
function extractPublishDate($: cheerio.CheerioAPI): string | null {
    const dateStr =
        $('meta[property="article:published_time"]').attr("content") ||
        $('meta[name="article:published_time"]').attr("content") ||
        $('meta[property="og:article:published_time"]').attr("content") ||
        $('meta[name="date"]').attr("content") ||
        $('meta[name="pubdate"]').attr("content") ||
        $('meta[name="DC.date"]').attr("content") ||
        $('time[datetime]').first().attr("datetime") ||
        $(".date, .published, .pub-date, .article-date").first().text().trim();

    if (!dateStr) return null;

    try {
        const date = new Date(dateStr);
        if (isNaN(date.getTime())) return null;
        return date.toISOString().split("T")[0];
    } catch {
        return null;
    }
}

/**
 * 저자 추출
 */
function extractAuthor($: cheerio.CheerioAPI): string | null {
    return (
        $('meta[name="author"]').attr("content") ||
        $('meta[property="article:author"]').attr("content") ||
        $(".author, .byline, .writer").first().text().trim() ||
        null
    );
}

/**
 * 본문 콘텐츠 추출 — [개선 #3] Readability 스타일 점수 기반
 */
function extractMainContent($: cheerio.CheerioAPI): string {
    // 뉴스/기사 본문 셀렉터 우선순위
    const selectors = [
        "article .body",
        "article .content",
        "article .article-body",
        ".article-content",
        ".article_body",
        ".news_body",
        ".newsct_article",        // 네이버 뉴스
        "#articleBodyContents",    // 네이버 뉴스
        "#newsEndContents",        // 네이버 뉴스
        ".news_end",               // 네이버 뉴스
        "#article-view-content-div", // 미디어오늘 등
        ".post-content",
        ".entry-content",
        "article",
        '[role="main"]',
        "main",
        ".content",
    ];

    // [개선 #3] 점수 기반 콘텐츠 선택 — 가장 긴 텍스트 블록 우선
    let bestContent = "";
    let bestScore = 0;

    for (const selector of selectors) {
        const el = $(selector).first();
        if (el.length) {
            const text = el.text().replace(/\s+/g, " ").trim();
            // 점수: 텍스트 길이 + <p> 태그 밀도 보너스
            const pCount = el.find("p").length;
            const score = text.length + (pCount * 50);

            if (score > bestScore && text.length > 100) {
                bestContent = text;
                bestScore = score;
            }
        }
    }

    if (bestContent) return bestContent;

    // 폴백: <p> 태그들 합치기
    const paragraphs: string[] = [];
    $("p").each((_, el) => {
        const text = $(el).text().trim();
        if (text.length > 20) {
            paragraphs.push(text);
        }
    });

    return paragraphs.join("\n\n") || $("body").text().replace(/\s+/g, " ").trim().slice(0, 3000);
}

/**
 * 본문에서 핵심 팩트 (숫자, 날짜, 비율 등)를 추출합니다.
 */
function extractKeyFacts(content: string): KeyFact[] {
    const facts: KeyFact[] = [];
    const contextLength = 50;

    // 숫자 (단위 포함)
    const numberPatterns = [
        /(\d[\d,.]*)\\s*(억|만|조|원|달러|달러|%|위|명|개|건|회|배|시간|일|개월|년)/g,
        /(\$[\d,.]+\s*(?:billion|million|trillion)?)/gi,
        /([\d,.]+\s*(?:billion|million|trillion|percent|%))/gi,
    ];

    for (const pattern of numberPatterns) {
        let match;
        while ((match = pattern.exec(content)) !== null) {
            const start = Math.max(0, match.index - contextLength);
            const end = Math.min(content.length, match.index + match[0].length + contextLength);
            facts.push({
                type: match[0].includes("%") || match[0].includes("percent") ? "percentage" :
                    match[0].includes("$") || match[0].includes("원") || match[0].includes("달러") ? "currency" : "number",
                value: match[0].trim(),
                context: content.slice(start, end).trim(),
            });
            if (facts.length >= 20) break;
        }
        if (facts.length >= 20) break;
    }

    // 날짜 패턴
    const datePatterns = [
        /(\d{4})\s*년\s*(\d{1,2})\s*월(?:\s*(\d{1,2})\s*일)?/g,
        /(\d{4})-(\d{2})-(\d{2})/g,
    ];

    for (const pattern of datePatterns) {
        let match;
        while ((match = pattern.exec(content)) !== null) {
            const start = Math.max(0, match.index - contextLength);
            const end = Math.min(content.length, match.index + match[0].length + contextLength);
            facts.push({
                type: "date",
                value: match[0].trim(),
                context: content.slice(start, end).trim(),
            });
            if (facts.length >= 25) break;
        }
        if (facts.length >= 25) break;
    }

    return facts;
}

function createErrorResult(url: string, domain: string, error: string): ExtractedContent {
    return {
        title: "",
        content: "",
        publishDate: null,
        author: null,
        domain,
        wordCount: 0,
        keyFacts: [],
        success: false,
        error,
        warnings: [`추출 실패: ${error}`],
    };
}

function extractDomain(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}
