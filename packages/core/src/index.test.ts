import { describe, expect, it } from "vitest";
import { gerarIdAchado, scanWorkspace } from "./index";

describe("packages/core entrypoint", () => {
  it("exporta scanWorkspace e helpers públicos", () => {
    expect(typeof scanWorkspace).toBe("function");
    expect(typeof gerarIdAchado).toBe("function");
  });
});
