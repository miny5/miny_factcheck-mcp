/**
 * query-generator.test.ts — 쿼리 생성기 단위 테스트
 */

import { describe, it, expect } from "vitest";
import { generateSearchQueries, classifyClaim } from "../src/query-generator.js";

describe("generateSearchQueries", () => {
    it("5전략 쿼리를 6개 생성 (contradiction은 ko+en 2개)", () => {
        const queries = generateSearchQueries(
            "한국의 GDP는 1.8조 달러이다",
            "NUMBER",
            "SLOW_CHANGE",
        );
        expect(queries.length).toBe(6);
        expect(queries.map(q => q.strategy)).toContain("precision");
        expect(queries.map(q => q.strategy)).toContain("recall");
        expect(queries.map(q => q.strategy)).toContain("primary_source");
        expect(queries.map(q => q.strategy)).toContain("contradiction");
        expect(queries.map(q => q.strategy)).toContain("local_language");
    });

    it("FAST_CHANGE면 날짜 필터 7일", () => {
        const queries = generateSearchQueries(
            "비트코인 가격이 10만 달러를 돌파했다",
            "NUMBER",
            "FAST_CHANGE",
        );
        const withDateFilter = queries.filter(q => q.dateFilter);
        expect(withDateFilter.length).toBeGreaterThan(0);
        expect(withDateFilter[0].dateFilter!.days).toBe(7);
    });

    it("STATIC이면 날짜 필터 없음", () => {
        const queries = generateSearchQueries(
            "피타고라스 정리는 직각삼각형에 관한 정리이다",
            "GENERAL",
            "STATIC",
        );
        const withDateFilter = queries.filter(q => q.dateFilter);
        expect(withDateFilter.length).toBe(0);
    });
});

describe("classifyClaim", () => {
    it("숫자 포함이면 NUMBER", () => {
        const result = classifyClaim("한국의 GDP는 1.8조 달러이다");
        expect(result.category).toBe("NUMBER");
    });

    it("순위 포함이면 RANKING", () => {
        const result = classifyClaim("삼성전자는 세계 반도체 매출 1위이다");
        expect(result.category).toBe("RANKING");
    });

    it("실시간 데이터면 FAST_CHANGE", () => {
        const result = classifyClaim("오늘 환율이 1300원을 돌파했다");
        expect(result.temporal).toBe("FAST_CHANGE");
    });

    it("역사적 사실이면 STATIC", () => {
        const result = classifyClaim("피타고라스 정리는 과학 역사상 가장 중요한 발견이다");
        expect(result.temporal).toBe("STATIC");
    });
});
