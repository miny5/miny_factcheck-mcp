/**
 * duckduckgo-search.ts — API 키 없이 웹 검색
 *
 * DuckDuckGo HTML 엔드포인트를 cheerio로 파싱하여
 * API 키 없이도 실제 검색 결과를 반환합니다.
 *
 * 엔드포인트: https://html.duckduckgo.com/html/?q=...
 * - API 키 불필요
 * - Rate limiting 관대
 * - 한국어/영어 모두 지원
 */

import * as cheerio from "cheerio";
import type { SearchResult } from "./search.js";

interface DDGSearchOptions {
    query: string;
    maxResults?: number;
    language?: "ko" | "en" | "both";
    dateFilter?: { days: number };
    domainFilter?: string[];
}

/**
 * DuckDuckGo HTML 검색 — API 키 불필요
 *
 * html.duckduckgo.com/html/ 엔드포인트를 사용하여
 * 검색 결과를 HTML에서 직접 파싱합니다.
 */
export async function searchDuckDuckGo(
    options: DDGSearchOptions,
    warnings: string[],
): Promise<SearchResult[]> {
    const results: SearchResult[] = [];
    const maxResults = options.maxResults ?? 10;

    // 한국어/영어별 검색 실행
    const queries: Array<{ query: string; region: string; label: string }> = [];

    if (options.language === "ko" || options.language === "both") {
        queries.push({
            query: options.query,
            region: "kr-kr",
            label: "DDG(ko)",
        });
    }

    if (options.language === "en" || options.language === "both") {
        // 영어 검색은 원래 쿼리가 한국어일 수 있으므로 그대로 사용
        queries.push({
            query: options.query,
            region: "us-en",
            label: "DDG(en)",
        });
    }

    // 병렬 검색
    const searchPromises = queries.map(q => fetchDDGResults(q.query, q.region, q.label, warnings));
    const settled = await Promise.allSettled(searchPromises);

    for (const result of settled) {
        if (result.status === "fulfilled") {
            results.push(...result.value);
        }
    }

    // 도메인 필터 적용
    let filtered = results;
    if (options.domainFilter?.length) {
        filtered = results.filter(r =>
            options.domainFilter!.some(d => r.domain.includes(d))
        );
    }

    // 날짜 필터 적용 (클라이언트 사이드)
    if (options.dateFilter) {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - options.dateFilter.days);
        filtered = filtered.filter(r => {
            if (!r.publishDate) return true;
            return new Date(r.publishDate) >= cutoffDate;
        });
    }

    // URL 중복 제거
    const seen = new Set<string>();
    const deduped = filtered.filter(r => {
        if (seen.has(r.url)) return false;
        seen.add(r.url);
        return true;
    });

    return deduped.slice(0, maxResults);
}

/**
 * DuckDuckGo HTML 페이지를 fetch하여 검색 결과를 파싱합니다.
 */
async function fetchDDGResults(
    query: string,
    region: string,
    label: string,
    warnings: string[],
): Promise<SearchResult[]> {
    const results: SearchResult[] = [];

    try {
        const url = new URL("https://html.duckduckgo.com/html/");
        url.searchParams.set("q", query);
        url.searchParams.set("kl", region);

        const response = await fetch(url.toString(), {
            method: "GET",
            headers: {
                "User-Agent": "Mozilla/5.0 (compatible; FactCheckBot/1.0)",
                "Accept": "text/html",
                "Accept-Language": region === "kr-kr" ? "ko-KR,ko;q=0.9" : "en-US,en;q=0.9",
            },
            signal: AbortSignal.timeout(15000),
        });

        if (!response.ok) {
            warnings.push(`[${label}] HTTP ${response.status} 에러`);
            return results;
        }

        const html = await response.text();
        const $ = cheerio.load(html);

        // DuckDuckGo HTML 결과 파싱
        // 결과는 .result 클래스 또는 .web-result 클래스에 있음
        const resultElements = $(".result, .web-result, .result--web");

        resultElements.each((_index, element) => {
            const el = $(element);

            // 제목 + URL 추출
            const titleLink = el.find(".result__a, .result__title a, a.result__url").first();
            const snippetEl = el.find(".result__snippet, .result__body").first();
            const urlEl = el.find(".result__url, .result__extras__url").first();

            let linkHref = titleLink.attr("href") || "";
            const title = titleLink.text().trim();
            const snippet = snippetEl.text().trim();

            // DDG는 리다이렉트 URL을 사용 — 실제 URL 추출
            linkHref = extractRealUrl(linkHref);

            if (!title || !linkHref || linkHref.startsWith("javascript:")) {
                return; // 유효하지 않은 결과 건너뛰기
            }

            // URL 텍스트에서 도메인 추출 (더 신뢰할 수 있음)
            const urlText = urlEl.text().trim();
            const domain = extractDomainFromResult(linkHref, urlText);

            // 날짜 추출 시도
            const publishDate = extractDateFromSnippet(snippet);

            results.push({
                title: cleanText(title),
                url: linkHref,
                snippet: cleanText(snippet),
                publishDate,
                domain,
                source: "naver" as const, // 타입 호환성을 위해 naver로 표시 (DDG 소스 구분은 별도)
            });
        });

        // 대체 파싱: 결과가 없으면 다른 셀렉터 시도
        if (results.length === 0) {
            $("a[data-testid='result-title-a'], .links_main a").each((_index, element) => {
                const el = $(element);
                const href = extractRealUrl(el.attr("href") || "");
                const title = el.text().trim();

                if (!title || !href || href.startsWith("javascript:")) return;

                const parent = el.closest(".result, .nrn-react-div, div[data-testid]");
                const snippet = parent.find("[data-result='snippet'], .snippet, .result__snippet").text().trim();
                const domain = extractDomainFromResult(href, "");

                results.push({
                    title: cleanText(title),
                    url: href,
                    snippet: cleanText(snippet),
                    publishDate: extractDateFromSnippet(snippet),
                    domain,
                    source: "naver" as const,
                });
            });
        }

        if (results.length === 0) {
            warnings.push(`[${label}] 검색 결과를 파싱하지 못했습니다. HTML 구조가 변경되었을 수 있습니다.`);
        }
    } catch (error: any) {
        const msg = error.name === "TimeoutError"
            ? "타임아웃 (15초)"
            : (error.message || "알 수 없는 오류");
        warnings.push(`[${label}] 검색 실패: ${msg}`);
    }

    return results;
}

/**
 * DuckDuckGo 리다이렉트 URL에서 실제 URL을 추출합니다.
 * DDG는 //duckduckgo.com/l/?uddg=ENCODED_URL 형태로 링크를 래핑합니다.
 */
function extractRealUrl(href: string): string {
    if (!href) return href;

    // DDG 리다이렉트 URL 패턴
    if (href.includes("duckduckgo.com/l/") || href.includes("uddg=")) {
        try {
            const url = new URL(href, "https://duckduckgo.com");
            const realUrl = url.searchParams.get("uddg");
            if (realUrl) return decodeURIComponent(realUrl);
        } catch {
            // URL 파싱 실패 시 원본 반환
        }
    }

    // 상대 URL을 절대 URL로 변환
    if (href.startsWith("//")) {
        return `https:${href}`;
    }

    return href;
}

/**
 * 검색 결과에서 도메인을 추출합니다.
 */
function extractDomainFromResult(url: string, urlText: string): string {
    // URL 텍스트에서 도메인 추출 시도
    if (urlText) {
        const cleanUrl = urlText.replace(/^https?:\/\//, "").split("/")[0];
        if (cleanUrl && cleanUrl.includes(".")) {
            return cleanUrl.replace(/^www\./, "");
        }
    }

    // URL에서 직접 추출
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}

/**
 * 스니펫에서 날짜를 추출합니다.
 */
function extractDateFromSnippet(snippet: string): string | null {
    if (!snippet) return null;

    // 한국어 날짜 패턴: 2024년 3월 15일
    const koMatch = snippet.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
    if (koMatch) {
        const [, year, month, day] = koMatch;
        return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    }

    // ISO 날짜 패턴: 2024-03-15
    const isoMatch = snippet.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
        return isoMatch[0];
    }

    // 영어 날짜 패턴: Mar 15, 2024 / March 15, 2024
    const enMatch = snippet.match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i);
    if (enMatch) {
        const months: Record<string, string> = {
            jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
            jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
        };
        const monthKey = enMatch[1].toLowerCase().slice(0, 3);
        return `${enMatch[3]}-${months[monthKey]}-${enMatch[2].padStart(2, "0")}`;
    }

    return null;
}

/**
 * HTML 엔티티와 불필요한 공백을 정리합니다.
 */
function cleanText(text: string): string {
    return text
        .replace(/\s+/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'")
        .replace(/&nbsp;/g, " ")
        .trim();
}
