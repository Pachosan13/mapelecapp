import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { elegirVencidasSinDatos } from "./cancelar.ts";

const HOY = "2026-12-04";
const v = (id: string, status: string, scheduled_for: string | null) => ({ id, status, scheduled_for });

describe("elegirVencidasSinDatos (William, 4-dic: «hay un pocotón de los viejos»)", () => {
  it("cancela planeadas e iniciadas VACÍAS de días anteriores", () => {
    const ids = elegirVencidasSinDatos(
      [v("a", "planned", "2026-07-06"), v("b", "in_progress", "2026-12-03")],
      new Map(),
      new Map(),
      HOY
    );
    assert.deepEqual(ids, ["a", "b"]);
  });

  it("NO toca las de hoy ni las futuras", () => {
    const ids = elegirVencidasSinDatos(
      [v("hoy", "planned", HOY), v("manana", "planned", "2026-12-05"), v("sin-fecha", "planned", null)],
      new Map(),
      new Map(),
      HOY
    );
    assert.deepEqual(ids, []);
  });

  it("NO toca las que tienen respuestas o fotos (Montemadero, 138 respuestas)", () => {
    const ids = elegirVencidasSinDatos(
      [v("monte", "in_progress", "2026-08-10"), v("evergreen", "in_progress", "2026-07-09"), v("vacia", "in_progress", "2026-07-09")],
      new Map([["monte", 138]]),
      new Map([["evergreen", 4]]),
      HOY
    );
    assert.deepEqual(ids, ["vacia"]);
  });

  it("NO toca completadas ni canceladas", () => {
    const ids = elegirVencidasSinDatos(
      [v("c", "completed", "2026-07-01"), v("x", "cancelled", "2026-07-01")],
      new Map(),
      new Map(),
      HOY
    );
    assert.deepEqual(ids, []);
  });
});
