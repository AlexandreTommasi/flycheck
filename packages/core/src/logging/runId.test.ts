import { describe, expect, it } from "vitest";
import { createRunId } from "./runId";

describe("createRunId", () => {
  it("uses the timestamp-suffix format", () => {
    expect(createRunId()).toMatch(/^\d{13}-[a-z0-9]{1,6}$/);
  });

  it("starts with the current timestamp", () => {
    const before = Date.now();
    const timestamp = Number(createRunId().split("-")[0]);

    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(Date.now());
  });

  it("produces distinct ids even when called in the same millisecond", () => {
    const ids = new Set(Array.from({ length: 200 }, () => createRunId()));

    // The random suffix is what keeps ids apart inside one millisecond; a few
    // collisions across 200 draws would still be acceptable, none is expected.
    expect(ids.size).toBe(200);
  });
});
