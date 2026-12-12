import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildBuildingScope,
  esBombaPluvial110,
  etiquetaSegunInventario,
  itemAppliesToBuilding,
  type EquipmentRow,
} from "./checklistFilter.ts";
import { buildSpecs } from "../equipment/specs.ts";

// Pluviales monofásicas de 110 V — William, PASEO DRIVE, 12-dic-2026.
const pluvial = (name: string, specs: Record<string, unknown> = {}): EquipmentRow => ({
  name,
  system: "achique_pluvial",
  kind: "bomba",
  specs,
});
const de110 = (name: string) => pluvial(name, { alimentacion: "110v" });

const P = "Bombas sumergibles - Sistema pluvial - Pluvial 1";
const paseoDrive = [de110("Bomba pluvial #1"), de110("Bomba pluvial #2"), de110("Bomba pluvial #3")];
const aplica = (label: string, rows: EquipmentRow[]) =>
  itemAppliesToBuilding(label, buildBuildingScope(rows));

describe("pluvial monofásica 110 V", () => {
  it("solo cuenta con la marca positiva", () => {
    assert.equal(esBombaPluvial110(de110("Bomba pluvial #1")), true);
    assert.equal(esBombaPluvial110(pluvial("Bomba pluvial #1")), false);
    assert.equal(
      esBombaPluvial110({ name: "Bomba", system: "sanitario", kind: "bomba", specs: { alimentacion: "110v" } }),
      false
    );
  });

  it("con las tres marcadas pide voltaje, amperaje, check valve y estado del foso", () => {
    for (const n of [1, 2, 3]) {
      assert.equal(aplica(`${P} - Bomba ${n} - Voltaje L1-L2 (V)`, paseoDrive), true);
      assert.equal(aplica(`${P} - Bomba ${n} - Amperaje L1-L2 (A)`, paseoDrive), true);
      assert.equal(aplica(`${P} - Bomba ${n} - Check valve`, paseoDrive), true);
    }
    assert.equal(aplica(`${P} - Estado del foso`, paseoDrive), true);
  });

  it("y esconde lo que una bomba de tomacorriente no tiene", () => {
    for (const campo of [
      "Voltaje L2-L3 (V)",
      "Voltaje L1-L3 (V)",
      "Amperaje L2-L3 (A)",
      "Amperaje L1-L3 (A)",
      "Contactor (A)",
      "Térmica (A)",
      "Pruebas sensor de nivel",
      "Pruebas sensor de desborde",
    ]) {
      assert.equal(aplica(`${P} - Bomba 1 - ${campo}`, paseoDrive), false, campo);
    }
    for (const campo of ["Luces piloto", "Supervisor de voltaje", "Relay alternador", "Mini breaker", "Selector de posición"]) {
      assert.equal(aplica(`${P} - Panel de control - ${campo}`, paseoDrive), false, campo);
    }
  });

  it("sigue recortando por nº de bombas (3 → no sale la Bomba 4)", () => {
    assert.equal(aplica(`${P} - Bomba 4 - Voltaje L1-L2 (V)`, paseoDrive), false);
  });

  it("si solo algunas están marcadas, sale el formato completo", () => {
    const mixto = [de110("Bomba pluvial #1"), de110("Bomba pluvial #2"), pluvial("Bomba pluvial #3")];
    assert.equal(buildBuildingScope(mixto).pluvialMonofasica, false);
    assert.equal(aplica(`${P} - Bomba 1 - Contactor (A)`, mixto), true);
    assert.equal(aplica(`${P} - Bomba 1 - Pruebas sensor de nivel`, mixto), true);
  });

  it("sin marca, nada cambia", () => {
    const normal = [pluvial("Bomba pluvial #1"), pluvial("Bomba pluvial #2")];
    assert.equal(aplica(`${P} - Bomba 1 - Voltaje L2-L3 (V)`, normal), true);
    assert.equal(aplica(`${P} - Panel de control - Luces piloto`, normal), true);
  });

  it("no toca los otros sistemas del edificio", () => {
    const rows = [...paseoDrive, { name: "Bomba Reforzadora #1", system: "reforzador_agua_potable", kind: "bomba" }];
    assert.equal(aplica("Bomba reforzadora 1 - Voltaje L2-L3", rows), true);
  });

  it("muestra «Voltaje (V)» y «Amperaje (A)» sin L1-L2", () => {
    const scope = buildBuildingScope(paseoDrive);
    assert.equal(
      etiquetaSegunInventario(`${P} - Bomba 2 - Voltaje L1-L2 (V)`, scope),
      `${P} - Bomba 2 - Voltaje (V)`
    );
    assert.equal(
      etiquetaSegunInventario(`${P} - Bomba 2 - Amperaje L1-L2 (A)`, scope),
      `${P} - Bomba 2 - Amperaje (A)`
    );
    assert.equal(etiquetaSegunInventario(`${P} - Bomba 2 - Check valve`, scope), `${P} - Bomba 2 - Check valve`);
    // Edificio normal: la etiqueta no cambia.
    const normal = buildBuildingScope([pluvial("Bomba pluvial #1")]);
    assert.equal(
      etiquetaSegunInventario(`${P} - Bomba 1 - Voltaje L1-L2 (V)`, normal),
      `${P} - Bomba 1 - Voltaje L1-L2 (V)`
    );
  });
});

describe("buildSpecs — casilla «Monofásica 110 V»", () => {
  const fd = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };

  it("marcada en una pluvial guarda alimentacion=110v", () => {
    assert.equal(buildSpecs(fd({ system: "achique_pluvial", monofasica_110: "1" }), "bomba").alimentacion, "110v");
  });

  it("desmarcada, o en otro sistema, no la guarda", () => {
    assert.equal(buildSpecs(fd({ system: "achique_pluvial" }), "bomba").alimentacion, undefined);
    assert.equal(buildSpecs(fd({ system: "sanitario", monofasica_110: "1" }), "bomba").alimentacion, undefined);
  });
});
