/**
 * search.ts — 실제 HTTP 검색 엔진
 *
 * Naver Search API와 Google 검색을 활용하여 실제 웹 검색을 수행합니다.
 * API 키가 없으면 DuckDuckGo HTML 스크래핑으로 자동 폴백합니다.
 *
 * v1.2 개선사항:
 * - DuckDuckGo HTML 스크래핑 폴백 (API 키 불필요)
 *
 * v1.1 개선사항:
 * - 에러 핸들링: 사일런트 실패 → warnings 배열로 사용자에게 전달
 * - Naver/Google 병렬 검색 (Promise.allSettled)
 * - Naver 날짜 필터 클라이언트 사이드 즉시 적용
 * - Google 도메인 필터 쿼리 덮어쓰기 버그 수정
 * - Rate Limiting 경고 + 재시도 로직 (1회, exponential backoff)
 * - 메모리 기반 캐싱 (TTL 5분)
 */

import { searchDuckDuckGo } from "./duckduckgo-search.js";

export interface SearchResult {
    title: string;
    url: string;
    snippet: string;
    publishDate: string | null;
    domain: string;
    source: "naver" | "google";
}

export interface SearchOptions {
    query: string;
    dateFilter?: { days: number };
    domainFilter?: string[];
    maxResults?: number;
    language?: "ko" | "en" | "both";
}

export interface SearchResponse {
    results: SearchResult[];
    totalFound: number;
    query: string;
    strategy: string;
    executedAt: string;
    warnings: string[];  // [개선 #1] 에러/경고 정보 전달
}

// ═══════════════════════════════════════
// [개선 #13] 메모리 기반 캐싱 (TTL 5분)
// ═══════════════════════════════════════

interface CacheEntry {
    results: SearchResult[];
    timestamp: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5분
const searchCache = new Map<string, CacheEntry>();

function getCacheKey(query: string, language: string, dateFilter?: { days: number }, domainFilter?: string[]): string {
    return JSON.stringify({ query, language, dateFilter, domainFilter });
}

function getCachedResults(key: string): SearchResult[] | null {
    const entry = searchCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        searchCache.delete(key);
        return null;
    }
    return entry.results;
}

function setCacheResults(key: string, results: SearchResult[]): void {
    // 캐시 크기 제한 (최대 100개)
    if (searchCache.size >= 100) {
        const oldest = searchCache.keys().next().value;
        if (oldest) searchCache.delete(oldest);
    }
    searchCache.set(key, { results, timestamp: Date.now() });
}

// ═══════════════════════════════════════
// [개선 #14] 재시도 로직 (1회, backoff)
// ═══════════════════════════════════════

async function fetchWithRetry(
    url: string,
    options: RequestInit,
    retries: number = 1,
    baseDelay: number = 500,
): Promise<Response> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const response = await fetch(url, {
                ...options,
                signal: AbortSignal.timeout(10000),
            });
            // 5xx 에러면 재시도
            if (response.status >= 500 && attempt < retries) {
                await new Promise(resolve => setTimeout(resolve, baseDelay * Math.pow(2, attempt)));
                continue;
            }
            return response;
        } catch (error: any) {
            lastError = error;
            if (attempt < retries) {
                await new Promise(resolve => setTimeout(resolve, baseDelay * Math.pow(2, attempt)));
            }
        }
    }
    throw lastError || new Error("Fetch failed after retries");
}

/**
 * 네이버 검색 API를 사용하여 뉴스/웹 검색을 수행합니다.
 * 
 * 환경 변수: NAVER_CLIENT_ID, NAVER_CLIENT_SECRET
 */
async function searchNaver(options: SearchOptions, warnings: string[]): Promise<SearchResult[]> {
    const clientId = process.env.NAVER_CLIENT_ID;
    const clientSecret = process.env.NAVER_CLIENT_SECRET;

    const results: SearchResult[] = [];
    const maxResults = options.maxResults ?? 10;

    if (!clientId || !clientSecret) {
        warnings.push("[Naver] API 키(NAVER_CLIENT_ID, NAVER_CLIENT_SECRET)가 설정되지 않았습니다.");
        return results;
    }

    // Naver News API
    try {
        const newsUrl = new URL("https://openapi.naver.com/v1/search/news.json");
        newsUrl.searchParams.set("query", options.query);
        newsUrl.searchParams.set("display", String(Math.min(maxResults, 10)));
        newsUrl.searchParams.set("sort", "date");

        const newsRes = await fetchWithRetry(newsUrl.toString(), {
            headers: {
                "X-Naver-Client-Id": clientId,
                "X-Naver-Client-Secret": clientSecret,
            },
        });

        if (newsRes.ok) {
            const data = await newsRes.json() as any;
            for (const item of data.items ?? []) {
                const url = item.originallink || item.link;
                const domain = extractDomain(url);
                const publishDate = item.pubDate ? formatDate(item.pubDate) : null;

                results.push({
                    title: stripHtml(item.title),
                    url,
                    snippet: stripHtml(item.description),
                    publishDate,
                    domain,
                    source: "naver",
                });
            }
        } else if (newsRes.status === 429) {
            // [개선 #14] Rate Limiting 경고
            warnings.push(`[Naver] API 할당량 초과 (HTTP 429). 일일 25,000건 한도를 확인하세요.`);
        } else if (newsRes.status === 401 || newsRes.status === 403) {
            warnings.push(`[Naver] 인증 실패 (HTTP ${newsRes.status}). API 키를 확인하세요.`);
        } else {
            warnings.push(`[Naver News] HTTP ${newsRes.status} 에러 발생.`);
        }
    } catch (error: any) {
        // [개선 #1] 에러를 warnings에 기록
        const msg = error.name === "TimeoutError" ? "타임아웃" : error.message || "알 수 없는 오류";
        warnings.push(`[Naver News] 검색 실패: ${msg}`);
    }

    // [개선 #5] Naver 날짜 필터 클라이언트 사이드 즉시 적용
    if (options.dateFilter && results.length > 0) {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - options.dateFilter.days);
        const beforeCount = results.length;
        const filteredResults = results.filter(r => {
            if (!r.publishDate) return true;
            return new Date(r.publishDate) >= cutoffDate;
        });
        if (filteredResults.length < beforeCount) {
            warnings.push(`[Naver] 날짜 필터 적용: ${beforeCount}건 → ${filteredResults.length}건 (최근 ${options.dateFilter.days}일)`);
        }
        results.length = 0;
        results.push(...filteredResults);
    }

    // Naver Web API (보충)
    if (results.length < maxResults) {
        try {
            const webUrl = new URL("https://openapi.naver.com/v1/search/webkr.json");
            webUrl.searchParams.set("query", options.query);
            webUrl.searchParams.set("display", String(Math.min(maxResults - results.length, 10)));

            const webRes = await fetchWithRetry(webUrl.toString(), {
                headers: {
                    "X-Naver-Client-Id": clientId,
                    "X-Naver-Client-Secret": clientSecret,
                },
            });

            if (webRes.ok) {
                const data = await webRes.json() as any;
                for (const item of data.items ?? []) {
                    const domain = extractDomain(item.link);
                    if (!results.some(r => r.url === item.link)) {
                        results.push({
                            title: stripHtml(item.title),
                            url: item.link,
                            snippet: stripHtml(item.description),
                            publishDate: null,
                            domain,
                            source: "naver",
                        });
                    }
                }
            } else if (webRes.status === 429) {
                warnings.push(`[Naver Web] API 할당량 초과.`);
            }
        } catch (error: any) {
            const msg = error.name === "TimeoutError" ? "타임아웃" : error.message || "알 수 없는 오류";
            warnings.push(`[Naver Web] 검색 실패: ${msg}`);
        }
    }

    return results;
}

/**
 * Google Custom Search API를 사용하여 검색합니다.
 * 
 * 환경 변수: GOOGLE_API_KEY, GOOGLE_CSE_ID
 */
async function searchGoogle(options: SearchOptions, warnings: string[]): Promise<SearchResult[]> {
    const apiKey = process.env.GOOGLE_API_KEY;
    const cseId = process.env.GOOGLE_CSE_ID;
    const results: SearchResult[] = [];
    const maxResults = options.maxResults ?? 10;

    if (!apiKey || !cseId) {
        warnings.push("[Google] API 키(GOOGLE_API_KEY, GOOGLE_CSE_ID)가 설정되지 않았습니다.");
        return results;
    }

    try {
        const url = new URL("https://www.googleapis.com/customsearch/v1");
        url.searchParams.set("key", apiKey);
        url.searchParams.set("cx", cseId);
        url.searchParams.set("q", options.query);
        url.searchParams.set("num", String(Math.min(maxResults, 10)));

        // [개선 #2] 구글에서도 한국어 검색 지원
        if (options.language === "ko") {
            url.searchParams.set("lr", "lang_ko");
            url.searchParams.set("gl", "kr");
        }

        // 날짜 필터
        if (options.dateFilter) {
            const dateStr = getDateRestrict(options.dateFilter.days);
            url.searchParams.set("dateRestrict", dateStr);
        }

        // [개선 #6] 도메인 필터 버그 수정 — siteSearch 파라미터 사용
        if (options.domainFilter?.length) {
            // Google CSE는 siteSearch로 도메인 제한 (최대 1개만 지원)
            // 여러 도메인이면 쿼리에 OR로 추가하되 기존 쿼리를 보존
            const originalQuery = options.query;
            const siteFilter = options.domainFilter.map(d => `site:${d}`).join(" OR ");
            url.searchParams.set("q", `${originalQuery} (${siteFilter})`);
        }

        const res = await fetchWithRetry(url.toString(), {});
        if (res.ok) {
            const data = await res.json() as any;
            for (const item of data.items ?? []) {
                const domain = extractDomain(item.link);
                results.push({
                    title: item.title,
                    url: item.link,
                    snippet: item.snippet || "",
                    publishDate: extractDateFromMeta(item.pagemap) ?? null,
                    domain,
                    source: "google",
                });
            }
        } else if (res.status === 429) {
            warnings.push(`[Google] API 할당량 초과 (HTTP 429). 일일 100건 한도를 확인하세요.`);
        } else if (res.status === 401 || res.status === 403) {
            warnings.push(`[Google] 인증 실패 (HTTP ${res.status}). API 키를 확인하세요.`);
        } else {
            warnings.push(`[Google] HTTP ${res.status} 에러 발생.`);
        }
    } catch (error: any) {
        const msg = error.name === "TimeoutError" ? "타임아웃" : error.message || "알 수 없는 오류";
        warnings.push(`[Google] 검색 실패: ${msg}`);
    }

    return results;
}

/**
 * 통합 검색 — Naver + Google 병렬 실행
 * 
 * [개선 #2] Promise.allSettled로 병렬 실행
 */
export async function searchEvidence(
    query: string,
    strategy: string,
    options: Partial<SearchOptions> = {}
): Promise<SearchResponse> {
    const searchOpts: SearchOptions = {
        query,
        maxResults: options.maxResults ?? 10,
        language: options.language ?? "both",
        dateFilter: options.dateFilter,
        domainFilter: options.domainFilter,
    };

    const warnings: string[] = [];

    // [개선 #13] 캐시 확인
    const cacheKey = getCacheKey(query, searchOpts.language!, searchOpts.dateFilter, searchOpts.domainFilter);
    const cached = getCachedResults(cacheKey);
    if (cached) {
        return {
            results: cached.slice(0, searchOpts.maxResults),
            totalFound: cached.length,
            query,
            strategy,
            executedAt: new Date().toISOString(),
            warnings: ["캐시된 결과 반환 (TTL 5분)"],
        };
    }

    // [개선 #2] 병렬 검색 실행
    const searchPromises: Promise<SearchResult[]>[] = [];
    const searchLabels: string[] = [];

    if (searchOpts.language === "ko" || searchOpts.language === "both") {
        searchPromises.push(searchNaver(searchOpts, warnings));
        searchLabels.push("Naver");
    }

    if (searchOpts.language === "en" || searchOpts.language === "both") {
        searchPromises.push(searchGoogle(searchOpts, warnings));
        searchLabels.push("Google");
    }

    // [개선 #2] 구글에서도 한국어 검색 (language === "ko"일 때)
    if (searchOpts.language === "ko") {
        searchPromises.push(searchGoogle({ ...searchOpts, language: "ko" }, warnings));
        searchLabels.push("Google(ko)");
    }

    const settled = await Promise.allSettled(searchPromises);
    let allResults: SearchResult[] = [];

    settled.forEach((result, idx) => {
        if (result.status === "fulfilled") {
            allResults.push(...result.value);
        } else {
            warnings.push(`[${searchLabels[idx]}] 검색 Promise 실패: ${result.reason?.message || "알 수 없는 오류"}`);
        }
    });

    // [v1.2] API 키가 없으면 DuckDuckGo HTML 스크래핑으로 자동 폴백
    if (allResults.length === 0 && warnings.length > 0) {
        const hasNaverKey = !!(process.env.NAVER_CLIENT_ID && process.env.NAVER_CLIENT_SECRET);
        const hasGoogleKey = !!(process.env.GOOGLE_API_KEY && process.env.GOOGLE_CSE_ID);

        if (!hasNaverKey && !hasGoogleKey) {
            warnings.push("[폴백] API 키 미설정 → DuckDuckGo HTML 스크래핑으로 자동 전환");
            try {
                const ddgResults = await searchDuckDuckGo({
                    query: searchOpts.query,
                    maxResults: searchOpts.maxResults,
                    language: searchOpts.language,
                    dateFilter: searchOpts.dateFilter,
                    domainFilter: searchOpts.domainFilter,
                }, warnings);
                allResults.push(...ddgResults);
            } catch (error: any) {
                warnings.push(`[DDG] 폴백 검색 실패: ${error.message || "알 수 없는 오류"}`);
            }
        }

        // DDG에서도 결과가 없으면 수동 검색 URL 제공
        if (allResults.length === 0) {
            allResults = [{
                title: `[검색 필요] ${query}`,
                url: `https://search.naver.com/search.naver?query=${encodeURIComponent(query)}`,
                snippet: `API 키가 설정되지 않았거나 검색에 실패했습니다. 경고: ${warnings.join("; ")}`,
                publishDate: null,
                domain: "search.naver.com",
                source: "naver",
            }, {
                title: `[검색 필요] ${query}`,
                url: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
                snippet: "Google에서 직접 검색해주세요.",
                publishDate: null,
                domain: "google.com",
                source: "google",
            }];
        }
    }

    // 날짜 필터 적용 (클라이언트 사이드 — Google 결과에도 적용)
    if (options.dateFilter) {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - options.dateFilter.days);
        allResults = allResults.filter(r => {
            if (!r.publishDate) return true; // 날짜 없으면 포함
            return new Date(r.publishDate) >= cutoffDate;
        });
    }

    // 도메인 필터 적용 (클라이언트 사이드 보강)
    if (options.domainFilter?.length) {
        allResults = allResults.filter(r =>
            options.domainFilter!.some(d => r.domain.includes(d))
        );
    }

    // 중복 URL 제거
    const seen = new Set<string>();
    allResults = allResults.filter(r => {
        if (seen.has(r.url)) return false;
        seen.add(r.url);
        return true;
    });

    const finalResults = allResults.slice(0, searchOpts.maxResults);

    // [개선 #13] 캐시 저장
    setCacheResults(cacheKey, allResults);

    return {
        results: finalResults,
        totalFound: allResults.length,
        query,
        strategy,
        executedAt: new Date().toISOString(),
        warnings,
    };
}

// ═══════════════════════════════════════
// 유틸리티
// ═══════════════════════════════════════

function stripHtml(html: string): string {
    return html.replace(/<[^>]*>/g, "").replace(/&[a-z]+;/g, " ").trim();
}

function extractDomain(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}

function formatDate(dateStr: string): string {
    try {
        return new Date(dateStr).toISOString().split("T")[0];
    } catch {
        return dateStr;
    }
}

function getDateRestrict(days: number): string {
    if (days <= 7) return "w1";
    if (days <= 30) return "m1";
    if (days <= 90) return "m3";
    if (days <= 365) return "y1";
    return "y5";
}

function extractDateFromMeta(pagemap: any): string | undefined {
    if (!pagemap) return undefined;
    const metatags = pagemap.metatags?.[0];
    if (!metatags) return undefined;
    const dateStr =
        metatags["article:published_time"] ||
        metatags["datePublished"] ||
        metatags["date"] ||
        metatags["og:article:published_time"];
    if (dateStr) {
        try {
            return new Date(dateStr).toISOString().split("T")[0];
        } catch {
            return undefined;
        }
    }
    return undefined;
}
