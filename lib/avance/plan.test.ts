import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  avancePorTecnico,
  calendario,
  fueraDelPlan,
  programarMes,
  resumirAvance,
  tocaEnMes,
  type PlanFila,
  type VisitaMes,
} from "./plan.ts";

const p = (id: string, x: Partial<PlanFila> = {}): PlanFila => ({
  building_id: id,
  building_name: id.toUpperCase(),
  activo: true,
  frecuencia: "mensual",
  meses: null,
  dia: 10,
  tecnico: "Perea",
  ...x,
});
const v = (building_id: string, status: string, scheduled_for: string): VisitaMes => ({
  building_id,
  status,
  scheduled_for,
});

describe("tocaEnMes", () => {
  it("mensual toca siempre; bimensual solo en sus meses; sin servicio nunca", () => {
    assert.equal(tocaEnMes({ activo: true, meses: null }, 12), true);
    assert.equal(tocaEnMes({ activo: true, meses: [1, 3, 5, 7, 9, 11] }, 12), false);
    assert.equal(tocaEnMes({ activo: true, meses: [2, 4, 6, 8, 10, 12] }, 12), true);
    assert.equal(tocaEnMes({ activo: false, meses: null }, 12), false);
  });
});

describe("programarMes (hoy 12-dic)", () => {
  const plan = [
    p("a", { dia: 3 }),
    p("b", { dia: 5 }),
    p("c", { dia: 11 }),
    p("d", { dia: 20 }),
    p("e", { dia: 2, meses: [1, 3, 5, 7, 9, 11] }), // bimensual que no toca en dic
    p("f", { dia: 31, activo: false }), // sin servicio
    p("g", { dia: null }),
  ];
  const visitas = [
    v("a", "completed", "2026-12-04"),
    v("a", "completed", "2026-12-02"),
    v("b", "in_progress", "2026-12-12"),
    v("d", "completed", "2026-12-07"), // adelantado: cuenta como hecho
    v("c", "cancelled", "2026-12-11"),
    v("x", "completed", "2026-12-05"), // fuera del plan
    v("c", "completed", "2026-11-11"), // de otro mes: no cuenta
  ];
  const r = programarMes(plan, visitas, "2026-12", "2026-12-12");
  const estado = Object.fromEntries(r.map((x) => [x.building_id, x.estado]));

  it("solo programa lo que toca este mes", () => {
    assert.deepEqual(r.map((x) => x.building_id).sort(), ["a", "b", "c", "d", "g"]);
  });
  it("hecho con la primera fecha; en curso; atrasado si su día ya pasó; pendiente si no", () => {
    assert.equal(estado.a, "hecho");
    assert.equal(r.find((x) => x.building_id === "a")!.hechoEl, "2026-12-02");
    assert.equal(estado.b, "en_curso");
    assert.equal(estado.c, "atrasado");
    assert.equal(estado.d, "hecho");
    assert.equal(estado.g, "pendiente");
  });
  it("sin día va al último del mes y ordena por día", () => {
    assert.equal(r.find((x) => x.building_id === "g")!.diaDelMes, 31);
    assert.deepEqual(r.map((x) => x.diaDelMes), [3, 5, 11, 20, 31]);
  });
  it("resumen: tocan, hechos, faltan, % y cuántos deberían ir a hoy", () => {
    assert.deepEqual(resumirAvance(r, "2026-12", "2026-12-12"), {
      tocan: 5,
      hechos: 2,
      faltan: 3,
      porcentaje: 40,
      deberianIr: 3, // a, b, c (días 3, 5 y 11)
      atrasados: 1,
      adelantados: 1, // d (día 20) se hizo el 7
      enCurso: 1,
    });
  });
  it("mes pasado: lo que no se hizo queda «no se hizo» y todos deberían ir", () => {
    const nov = programarMes([p("c", { dia: 11 }), p("z", { dia: 30 })], visitas, "2026-11", "2026-12-12");
    assert.deepEqual(nov.map((x) => x.estado), ["hecho", "no_se_hizo"]);
    assert.equal(resumirAvance(nov, "2026-11", "2026-12-12").deberianIr, 2);
  });
  it("el día 31 se ajusta al último día de un mes corto", () => {
    const feb = programarMes([p("a", { dia: 31 })], [], "2027-02", "2027-02-01");
    assert.equal(feb[0].diaDelMes, 28);
  });
  it("por técnico, calendario y fuera del plan", () => {
    assert.deepEqual(avancePorTecnico(r), [{ tecnico: "Perea", tocan: 5, hechos: 2, atrasados: 1 }]);
    assert.deepEqual(calendario(r).map((d) => [d.dia, d.edificios.length]), [[3, 1], [5, 1], [11, 1], [20, 1], [31, 1]]);
    assert.deepEqual(fueraDelPlan(r, visitas, "2026-12"), ["x"]);
  });
});

describe("programarMes con mantenimientos en papel (17-dic)", () => {
  const plan = [p("a", { dia: 1 }), p("b", { dia: 3 }), p("c", { dia: 5 })];
  it("lo marcado en papel cuenta como hecho, con su fecha, y se distingue de la app", () => {
    const r = programarMes(plan, [v("b", "completed", "2026-12-04")], "2026-12", "2026-12-17", [
      { building_id: "a", fecha: "2026-12-01" },
    ]);
    const a = r.find((x) => x.building_id === "a")!;
    const b = r.find((x) => x.building_id === "b")!;
    const c = r.find((x) => x.building_id === "c")!;
    assert.equal(a.estado, "hecho");
    assert.equal(a.hechoEl, "2026-12-01");
    assert.equal(a.enPapel, true);
    assert.equal(b.enPapel, false);
    assert.equal(c.estado, "atrasado");
    assert.equal(resumirAvance(r, "2026-12", "2026-12-17").hechos, 2);
  });
  it("si también hay visita en la app no se marca como papel; el papel de otro mes no cuenta", () => {
    const r = programarMes(plan, [v("a", "completed", "2026-12-02")], "2026-12", "2026-12-17", [
      { building_id: "a", fecha: "2026-12-01" },
      { building_id: "c", fecha: "2026-11-28" },
    ]);
    const a = r.find((x) => x.building_id === "a")!;
    assert.equal(a.enPapel, false);
    assert.equal(a.hechoEl, "2026-12-01");
    assert.equal(r.find((x) => x.building_id === "c")!.estado, "atrasado");
  });
});
