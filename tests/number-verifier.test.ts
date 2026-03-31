import { describe, it, expect } from "vitest";
import { extractNumbers, verifyNumbers } from "../src/number-verifier.js";

describe("extractNumbers", () => {
    it("한국어 숫자+단위를 추출한다", () => {
        const result = extractNumbers("GDP 성장률은 3.1%이다");
        expect(result.length).toBeGreaterThanOrEqual(1);
        expect(result[0].unit).toBe("%");
    });

    it("여러 숫자를 추출한다", () => {
        const result = extractNumbers("수출은 100억달러이고 수입은 80억달러이다");
        expect(result.length).toBeGreaterThanOrEqual(2);
    });

    it("숫자가 없으면 빈 배열을 반환한다", () => {
        const result = extractNumbers("한국은 아시아에 위치한 나라이다");
        expect(result.length).toBe(0);
    });
});

describe("verifyNumbers", () => {
    it("정확 일치를 감지한다", () => {
        const result = verifyNumbers(
            "한국 GDP 성장률은 3.1%이다",
            [{ text: "한국의 GDP 성장률은 3.1%를 기록했다", source: "kostat.go.kr" }],
        );
        expect(result.overallMatch).not.toBe("no_numbers");
    });

    it("숫자가 없는 주장을 처리한다", () => {
        const result = verifyNumbers(
            "서울은 한국의 수도이다",
            [{ text: "서울은 대한민국의 수도입니다", source: "wiki" }],
        );
        expect(result.overallMatch).toBe("no_numbers");
    });

    it("증거가 비어있으면 처리한다", () => {
        const result = verifyNumbers("GDP는 3.1%이다", []);
        expect(result.comparisons.length).toBe(0);
    });
});
