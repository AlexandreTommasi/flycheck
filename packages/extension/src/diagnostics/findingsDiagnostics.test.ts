import { describe, expect, it } from "vitest";
import { FindingsDiagnostics } from "./findingsDiagnostics";
import { mockDiagnosticCollection } from "../__mocks__/vscode";

describe("FindingsDiagnostics", () => {
  it("instancia e cria a DiagnosticCollection", () => {
    const diagnostics = new FindingsDiagnostics();
    expect(diagnostics).toBeDefined();
  });

  it("clear limpa a coleção de diagnósticos", () => {
    const diagnostics = new FindingsDiagnostics();
    diagnostics.clear();
    expect(mockDiagnosticCollection.clear).toHaveBeenCalled();
  });

  it("dispose descarta a coleção de diagnósticos", () => {
    const diagnostics = new FindingsDiagnostics();
    diagnostics.dispose();
    expect(mockDiagnosticCollection.dispose).toHaveBeenCalled();
  });
});
