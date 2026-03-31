import { describe, it, expect } from "vitest";
import { scoreRelevance, scoreMultipleRelevance } from "../src/relevance-scorer.js";

describe("scoreRelevance", () => {
    it("관련성 높은 증거에 높은 점수를 준다", () => {
        const result = scoreRelevance({
            claim: "한국 GDP 성장률은 3.1%이다",
            evidenceTitle: "한국 GDP 성장률 3.1% 달성",
            evidenceSnippet: "한국의 GDP 성장률이 3.1%를 기록했다고 통계청이 발표했다",
            evidenceDomain: "kostat.go.kr",
        });
        expect(result.score).toBeGreaterThanOrEqual(50);
        expect(result.recommendation).not.toBe("exclude");
    });

    it("관련 없는 증거에 낮은 점수를 준다", () => {
        const result = scoreRelevance({
            claim: "한국 GDP 성장률은 3.1%이다",
            evidenceTitle: "오늘의 날씨 맑음",
            evidenceSnippet: "서울 지역 오늘 최고기온 25도 예상됩니다",
            evidenceDomain: "weather.com",
        });
        expect(result.score).toBeLessThan(30);
    });

    it("부분 관련 증거에 중간 점수를 준다", () => {
        const result = scoreRelevance({
            claim: "삼성전자 매출은 300조원이다",
            evidenceTitle: "삼성전자 실적 발표",
            evidenceSnippet: "삼성전자가 올해 실적을 발표했다. 영업이익은 크게 증가했다.",
            evidenceDomain: "news.com",
        });
        expect(result.score).toBeGreaterThan(20);
        expect(result.score).toBeLessThan(80);
    });
});

describe("scoreMultipleRelevance", () => {
    it("여러 증거를 한번에 채점한다", () => {
        const results = scoreMultipleRelevance("한국 GDP 3.1%", [
            { title: "한국 GDP 3.1% 기록", snippet: "GDP 성장률 3.1%", domain: "a.com" },
            { title: "오늘의 날씨", snippet: "맑음 25도", domain: "b.com" },
        ]);
        expect(results.length).toBe(2);
        expect(results[0].score).toBeGreaterThan(results[1].score);
    });
});
