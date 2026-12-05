import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { elegirParaDescarteAuto, elegirVencidasSinDatos } from "./cancelar.ts";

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

describe("elegirParaDescarteAuto (William, 5-dic: «ni se revisó ni se llenó, descartado»)", () => {
  it("descarta las de hoy que nadie abrió y las vencidas vacías", () => {
    const ids = elegirParaDescarteAuto(
      [v("hoy", "planned", HOY), v("ayer", "in_progress", "2026-12-03"), v("viejo", "planned", "2026-07-06")],
      new Map(),
      new Map(),
      HOY
    );
    assert.deepEqual(ids, ["hoy", "ayer", "viejo"]);
  });

  it("NO toca una de hoy ya iniciada aunque esté vacía (puede tener datos sin señal en el celular)", () => {
    const ids = elegirParaDescarteAuto([v("iniciada", "in_progress", HOY)], new Map(), new Map(), HOY);
    assert.deepEqual(ids, []);
  });

  it("NO toca las de mañana, las que tienen datos, ni las cerradas", () => {
    const ids = elegirParaDescarteAuto(
      [
        v("manana", "planned", "2026-12-05"),
        v("con-foto", "planned", HOY),
        v("con-resp", "in_progress", "2026-12-01"),
        v("c", "completed", HOY),
        v("x", "cancelled", HOY),
        v("sin-fecha", "planned", null),
      ],
      new Map([["con-resp", 3]]),
      new Map([["con-foto", 1]]),
      HOY
    );
    assert.deepEqual(ids, []);
  });
});
