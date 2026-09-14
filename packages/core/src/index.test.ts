import { describe, expect, it } from "vitest";
import { generateFindingId, scanWorkspace } from "./index";

describe("packages/core entrypoint", () => {
  it("exports scanWorkspace and public helpers", () => {
    expect(typeof scanWorkspace).toBe("function");
    expect(typeof generateFindingId).toBe("function");
  });
});
