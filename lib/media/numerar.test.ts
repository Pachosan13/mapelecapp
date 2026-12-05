import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { numerarEvidencia } from "./numerar.ts";

describe("numerarEvidencia", () => {
  it("numera la evidencia en orden de subida y salta las firmas", () => {
    const n = numerarEvidencia([
      // Llegan en desorden (listMedia las trae de la más nueva a la más vieja).
      { id: "c", kind: "evidence", created_at: "2026-12-04T15:03:00+00:00" },
      { id: "firma", kind: "signature", created_at: "2026-12-04T15:02:00+00:00" },
      { id: "a", kind: "evidence", created_at: "2026-12-04T15:00:00+00:00" },
      { id: "b", kind: null, created_at: "2026-12-04T15:01:00.5+00:00" },
    ]);
    assert.equal(n.get("a"), 1);
    assert.equal(n.get("b"), 2);
    assert.equal(n.get("c"), 3);
    assert.equal(n.has("firma"), false);
  });

  it("dos fotos del mismo instante: desempata por id, siempre igual", () => {
    const filas = [
      { id: "z", kind: "evidence", created_at: "2026-12-04T15:00:00+00:00" },
      { id: "m", kind: "evidence", created_at: "2026-12-04T15:00:00+00:00" },
    ];
    assert.deepEqual([...numerarEvidencia(filas)], [["m", 1], ["z", 2]]);
    assert.deepEqual([...numerarEvidencia([...filas].reverse())], [["m", 1], ["z", 2]]);
  });

  it("control: sin evidencia no hay números", () => {
    assert.equal(numerarEvidencia([]).size, 0);
  });
});
