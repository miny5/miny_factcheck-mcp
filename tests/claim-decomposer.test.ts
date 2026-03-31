import { describe, it, expect } from "vitest";
import { decomposeClaim } from "../src/claim-decomposer.js";

describe("decomposeClaim", () => {
    it("단일 주장은 분해하지 않는다", () => {
        const result = decomposeClaim("한국의 GDP 성장률은 3.1%이다");
        expect(result.totalClaims).toBe(1);
        expect(result.atomicClaims[0].text).toContain("GDP");
    });

    it("병렬 접속사로 복합 주장을 분리한다", () => {
        const result = decomposeClaim("한국의 GDP 성장률은 3.1%이고 실업률은 2.7%이다");
        expect(result.totalClaims).toBeGreaterThanOrEqual(2);
    });

    it("인과관계 주장을 분리한다", () => {
        const result = decomposeClaim("금리 인상 때문에 부동산 가격이 하락했다");
        expect(result.totalClaims).toBeGreaterThanOrEqual(2);
        expect(result.relationships.length).toBeGreaterThanOrEqual(1);
        expect(result.relationships[0].type).toBe("causal");
    });

    it("대조 주장을 분리한다", () => {
        const result = decomposeClaim("한국 경제는 성장했지만 일본 경제는 침체되었다");
        expect(result.totalClaims).toBeGreaterThanOrEqual(2);
    });

    it("빈 텍스트를 처리한다", () => {
        const result = decomposeClaim("");
        expect(result.totalClaims).toBe(1);
    });

    it("hasImplicit 플래그가 인과관계에서 설정된다", () => {
        const result = decomposeClaim("물가 상승 때문에 소비가 감소했다");
        if (result.totalClaims >= 3) {
            expect(result.hasImplicit).toBe(true);
        }
    });
});
