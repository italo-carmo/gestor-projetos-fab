import { describe, expect, it } from "vitest";
import {
  formatOmLabel,
  formatOmNameWithCode,
  getOmLabelParts,
} from "./omLabel";

describe("rótulos de OM", () => {
  it.each([
    ["AFA", "AFA", "AFA"],
    ["AFA", " afa ", "AFA"],
    ["1/1 GCC", "1 / 1GCC", "1/1 GCC"],
    ["BACO", "Base Aérea de Canoas", "BACO - Base Aérea de Canoas"],
    [null, "Base Aérea de Canoas", "Base Aérea de Canoas"],
    ["BACO", " ", "BACO"],
    [undefined, null, ""],
  ])("formata %s e %s como %s", (code, name, expected) => {
    expect(formatOmLabel(code, name)).toBe(expected);
  });

  it("omite a linha secundária quando o nome repete a sigla", () => {
    expect(getOmLabelParts("AFA", "AFA")).toEqual({
      primary: "AFA",
      secondary: "",
    });
  });

  it("preserva os parênteses quando o seletor exibe um nome diferente da sigla", () => {
    expect(formatOmNameWithCode("AFA", "AFA")).toBe("AFA");
    expect(formatOmNameWithCode("Base Aérea de Canoas", "BACO")).toBe(
      "Base Aérea de Canoas (BACO)",
    );
  });
});
