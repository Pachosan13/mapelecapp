import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MOTIVO_SIN_ABRIR,
  agruparCaidas,
  mediana,
  mesVecino,
  minutosEnSitio,
  motivoAgrupado,
  rangoDelMes,
  minutosPorDia,
  referenciaMinutosPorDia,
  resumirPorTecnico,
  tipoDeSistema,
  type VisitaEquipo,
} from "./resumen.ts";

const v = (p: Partial<VisitaEquipo>): VisitaEquipo => ({
  id: p.id ?? Math.random().toString(36).slice(2),
  status: "completed",
  scheduled_for: "2026-12-05",
  started_at: null,
  completed_at: null,
  completed_by: null,
  assigned_tech_user_id: null,
  assigned_crew_id: null,
  cancel_reason: null,
  template_name: "Mantenimiento – Bombas",
  ...p,
});

const hora = (h: number, m = 0) => `2026-12-05T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;

describe("tipoDeSistema", () => {
  it("separa bombas, incendio y presurización por el nombre del formulario", () => {
    assert.equal(tipoDeSistema("Mantenimiento – Bombas"), "Bombas");
    assert.equal(tipoDeSistema("RED HÚMEDA CONTRA INCENDIOS"), "Incendio");
    assert.equal(tipoDeSistema("MANTENIMIENTO MENSUAL SISTEMA DE PRESURIZACIÓN DE ESCALERAS"), "Presurización");
    assert.equal(tipoDeSistema(null), "Otros");
  });
});

describe("rangoDelMes y mesVecino", () => {
  it("da el primer y último día, con febrero bisiesto", () => {
    assert.deepEqual(rangoDelMes("2026-12"), { desde: "2026-12-01", hasta: "2026-12-31" });
    assert.deepEqual(rangoDelMes("2028-02"), { desde: "2028-02-01", hasta: "2028-02-29" });
  });
  it("rechaza meses inválidos", () => {
    assert.equal(rangoDelMes("2026-13"), null);
    assert.equal(rangoDelMes("dic"), null);
    assert.equal(rangoDelMes(undefined), null);
  });
  it("cruza el año", () => {
    assert.equal(mesVecino("2026-12", 1), "2027-01");
    assert.equal(mesVecino("2027-01", -1), "2026-12");
  });
});

describe("minutosEnSitio y mediana", () => {
  it("mide entre inicio y cierre", () => {
    assert.equal(minutosEnSitio(hora(9), hora(10, 30)), 90);
  });
  it("descarta datos sin sentido: falta una hora, negativo, o abierta de un día para otro", () => {
    assert.equal(minutosEnSitio(null, hora(10)), null);
    assert.equal(minutosEnSitio(hora(10), hora(9)), null);
    assert.equal(minutosEnSitio("2026-12-05T09:00:00Z", "2026-12-06T10:00:00Z"), null);
  });
  it("mediana par e impar", () => {
    assert.equal(mediana([]), null);
    assert.equal(mediana([5, 1, 3]), 3);
    assert.equal(mediana([4, 1, 3, 2]), 2.5);
  });
});

describe("resumirPorTecnico", () => {
  const visitas = [
    v({ completed_by: "ana", started_at: hora(8), completed_at: hora(9), scheduled_for: "2026-12-01" }),
    v({ completed_by: "ana", started_at: hora(8), completed_at: hora(10), scheduled_for: "2026-12-01" }),
    v({ completed_by: "ana", template_name: "RED HÚMEDA CONTRA INCENDIOS", started_at: hora(8), completed_at: hora(12), scheduled_for: "2026-12-02" }),
    v({ completed_by: "beto", started_at: hora(8), completed_at: hora(9) }),
    v({ status: "in_progress", assigned_tech_user_id: "beto" }),
    v({ status: "in_progress", assigned_tech_user_id: "caro" }),
    v({ status: "cancelled", assigned_crew_id: "c1" }),
  ];
  const r = resumirPorTecnico(visitas);

  it("cuenta completadas por quien cerró, días trabajados y tipos", () => {
    const ana = r.find((t) => t.userId === "ana")!;
    assert.equal(ana.completadas, 3);
    assert.equal(ana.dias, 2);
    assert.deepEqual(ana.porTipo, [
      { tipo: "Bombas", visitas: 2 },
      { tipo: "Incendio", visitas: 1 },
    ]);
    // Día 1: 8-9 y 8-10 se cruzan → 120 min, no 180. Día 2: 240. Mediana: 180.
    assert.equal(ana.minutosPorDia, 180);
  });
  it("las abiertas cuentan para el asignado, aunque no haya cerrado ninguna", () => {
    assert.equal(r.find((t) => t.userId === "beto")!.abiertas, 1);
    const caro = r.find((t) => t.userId === "caro")!;
    assert.equal(caro.completadas, 0);
    assert.equal(caro.abiertas, 1);
  });
  it("ordena de más a menos completadas", () => {
    assert.deepEqual(r.map((t) => t.userId), ["ana", "beto", "caro"]);
  });
  it("la referencia del equipo es la mediana de todos los días-técnico (120, 240, 60)", () => {
    assert.equal(referenciaMinutosPorDia(visitas), 120);
  });
  it("sin horas válidas, el técnico queda sin tiempo", () => {
    assert.equal(r.find((t) => t.userId === "caro")!.minutosPorDia, null);
  });
});

describe("minutosPorDia (visitas abiertas a la vez, como Edgar el 7-dic)", () => {
  it("une los tramos que se cruzan y suma los separados", () => {
    const m = minutosPorDia([
      v({ started_at: hora(9, 19), completed_at: hora(13, 52) }),
      v({ started_at: hora(9, 51), completed_at: hora(13, 53) }),
      v({ started_at: hora(9, 51), completed_at: hora(13, 56) }),
      v({ started_at: hora(13, 57), completed_at: hora(14, 42) }),
    ]);
    // 9:19→13:56 = 277 min, más 13:57→14:42 = 45 min. Por visita habría sumado 841.
    assert.equal(m.get("2026-12-05"), 322);
  });
  it("ignora tramos sin sentido y no inventa días", () => {
    const m = minutosPorDia([v({ started_at: hora(10), completed_at: hora(9) })]);
    assert.equal(m.size, 0);
  });
});

describe("caídas", () => {
  it("agrupa motivos que solo cambian en mayúsculas, espacios o comas", () => {
    assert.equal(
      motivoAgrupado("NO SE REALIZO DIGITAL , YA QUE NO SE CONTABA CON DATA"),
      motivoAgrupado("NO SE REALIZO DIGITAL, YA QUE NO SE CONTABA CON DATA")
    );
    assert.equal(motivoAgrupado("Error"), motivoAgrupado("error"));
    assert.equal(motivoAgrupado("  "), "Sin motivo");
  });
  it("nombra en claro el descarte automático de las 6 p. m.", () => {
    assert.equal(
      motivoAgrupado("Descartada sola a las 6 p. m.: nadie la abrió ni cargó datos"),
      MOTIVO_SIN_ABRIR
    );
  });
  it("solo toma canceladas y ordena de más a menos", () => {
    const g = agruparCaidas([
      v({ status: "cancelled", cancel_reason: "NO ASISTIO" }),
      v({ status: "cancelled", cancel_reason: "Descartada sola a las 6 p. m.: nadie la abrió ni cargó datos" }),
      v({ status: "cancelled", cancel_reason: "Descartada sola a las 6 p. m.: nadie la abrió ni cargó datos" }),
      v({ status: "completed", cancel_reason: "NO ASISTIO" }),
    ]);
    assert.deepEqual(g.map((x) => [x.motivo, x.visitas.length]), [
      [MOTIVO_SIN_ABRIR, 2],
      ["No asistio", 1],
    ]);
  });
});
