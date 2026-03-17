/**
 * confidence.test.ts — 신뢰도 계산 단위 테스트
 */

import { describe, it, expect } from "vitest";
import { calculateConfidence } from "../src/confidence.js";

describe("calculateConfidence", () => {
    it("출처 없으면 UNVERIFIABLE 반환", () => {
        const result = calculateConfidence({
            agreeingSources: [],
            contradictingSources: [],
            temporalClass: "STATIC",
            newestSourceAgeDays: 0,
            uniqueSourceRatio: 0,
            devilsAdvocateFound: false,
            devilsAdvocateStrength: "none",
            hasAnySource: false,
        });
        expect(result.verdict).toBe("UNVERIFIABLE");
        expect(result.confidence).toBe(0);
    });

    it("AUTH:HIGH 단일 출처면 최대 85점", () => {
        const result = calculateConfidence({
            agreeingSources: [
                { qualityScore: 95, authority: "AUTH:HIGH", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "kostat.go.kr" },
            ],
            contradictingSources: [],
            temporalClass: "STATIC",
            newestSourceAgeDays: 1,
            uniqueSourceRatio: 1,
            devilsAdvocateFound: false,
            devilsAdvocateStrength: "none",
            hasAnySource: true,
        });
        expect(result.confidence).toBeLessThanOrEqual(85);
        expect(result.confidence).toBeGreaterThan(60);
    });

    it("AUTH:MED 단일 출처면 최대 65점", () => {
        const result = calculateConfidence({
            agreeingSources: [
                { qualityScore: 80, authority: "AUTH:MED", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "example.com" },
            ],
            contradictingSources: [],
            temporalClass: "STATIC",
            newestSourceAgeDays: 1,
            uniqueSourceRatio: 1,
            devilsAdvocateFound: false,
            devilsAdvocateStrength: "none",
            hasAnySource: true,
        });
        expect(result.confidence).toBeLessThanOrEqual(65);
    });

    it("MISLEADING 판정: 동의 출처 있으나 강한 맥락 왜곡 반증", () => {
        const result = calculateConfidence({
            agreeingSources: [
                { qualityScore: 80, authority: "AUTH:MED", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "a.com" },
                { qualityScore: 75, authority: "AUTH:MED", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "b.com" },
            ],
            contradictingSources: [],
            temporalClass: "STATIC",
            newestSourceAgeDays: 1,
            uniqueSourceRatio: 1,
            devilsAdvocateFound: true,
            devilsAdvocateStrength: "strong",
            hasAnySource: true,
        });
        expect(result.verdict).toBe("MISLEADING");
    });

    it("3개 이상 동의 출처이면 TRUE", () => {
        const sources = [
            { qualityScore: 90, authority: "AUTH:HIGH", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "a.com" },
            { qualityScore: 85, authority: "AUTH:HIGH", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "b.com" },
            { qualityScore: 80, authority: "AUTH:MED", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "c.com" },
        ];
        const result = calculateConfidence({
            agreeingSources: sources,
            contradictingSources: [],
            temporalClass: "STATIC",
            newestSourceAgeDays: 1,
            uniqueSourceRatio: 1,
            devilsAdvocateFound: false,
            devilsAdvocateStrength: "none",
            hasAnySource: true,
        });
        expect(result.confidence).toBeGreaterThanOrEqual(90);
        expect(result.verdict).toBe("TRUE");
    });

    it("모순 출처가 동의보다 많으면 FALSE", () => {
        const result = calculateConfidence({
            agreeingSources: [
                { qualityScore: 50, authority: "AUTH:LOW", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "a.com" },
            ],
            contradictingSources: [
                { qualityScore: 90, authority: "AUTH:HIGH", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "b.com" },
                { qualityScore: 85, authority: "AUTH:HIGH", independence: "IND:ORIGINAL", recency: "REC:CURRENT", domain: "c.com" },
            ],
            temporalClass: "STATIC",
            newestSourceAgeDays: 1,
            uniqueSourceRatio: 1,
            devilsAdvocateFound: false,
            devilsAdvocateStrength: "none",
            hasAnySource: true,
        });
        expect(result.verdict).toBe("FALSE");
    });

    it("FAST_CHANGE에서 오래된 출처면 OUTDATED", () => {
        const result = calculateConfidence({
            agreeingSources: [
                { qualityScore: 90, authority: "AUTH:HIGH", independence: "IND:ORIGINAL", recency: "REC:OLD", domain: "a.com" },
                { qualityScore: 85, authority: "AUTH:HIGH", independence: "IND:ORIGINAL", recency: "REC:OLD", domain: "b.com" },
                { qualityScore: 80, authority: "AUTH:MED", independence: "IND:ORIGINAL", recency: "REC:OLD", domain: "c.com" },
            ],
            contradictingSources: [],
            temporalClass: "FAST_CHANGE",
            newestSourceAgeDays: 60,
            uniqueSourceRatio: 1,
            devilsAdvocateFound: false,
            devilsAdvocateStrength: "none",
            hasAnySource: true,
        });
        expect(result.verdict).toBe("OUTDATED");
    });
});
