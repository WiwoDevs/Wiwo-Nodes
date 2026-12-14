import { describe, expect, it } from "vitest";
import { parseMyAccounts } from "../../src/lib/my-accounts";

describe("Mis cuentas", () => {
  it("lee solo ids válidos, sin repetir", () => {
    expect(parseMyAccounts(JSON.stringify(["vans", "converse", "vans", 3, "", null]))).toEqual(["vans", "converse"]);
  });

  it("ignora valores corruptos o vacíos", () => {
    expect(parseMyAccounts(null)).toEqual([]);
    expect(parseMyAccounts("no-es-json")).toEqual([]);
    expect(parseMyAccounts(JSON.stringify({ vans: true }))).toEqual([]);
  });
});
