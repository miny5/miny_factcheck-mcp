/**
 * domains.test.ts — 도메인 권위 DB 단위 테스트
 */

import { describe, it, expect } from "vitest";
import { getDomainAuthority } from "../src/domains.js";

describe("getDomainAuthority", () => {
    it("고권위 공식 도메인", () => {
        const result = getDomainAuthority("kostat.go.kr");
        expect(result.authority).toBe("AUTH:HIGH");
    });

    it("나무위키는 AUTH:LOW (#12)", () => {
        const result = getDomainAuthority("namu.wiki");
        expect(result.authority).toBe("AUTH:LOW");
    });

    it("위키백과는 AUTH:MED", () => {
        const result = getDomainAuthority("ko.wikipedia.org");
        expect(result.authority).toBe("AUTH:MED");
    });

    it("알려지지 않은 도메인은 AUTH:LOW", () => {
        const result = getDomainAuthority("random-unknown-blog.xyz");
        expect(result.authority).toBe("AUTH:LOW");
    });
});
