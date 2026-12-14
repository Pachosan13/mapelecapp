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

describe("buildSpecs — selector «Alimentación»", () => {
  const fd = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };

  it("monofásica en cualquiera de los 4 sistemas guarda alimentacion=110v", () => {
    for (const system of ["achique_pluvial", "sanitario", "reforzador_agua_potable", "transferencia_agua_potable"]) {
      assert.equal(buildSpecs(fd({ system, alimentacion: "110v" }), "bomba").alimentacion, "110v", system);
    }
  });

  it("trifásica, o en otro sistema, no la guarda", () => {
    assert.equal(buildSpecs(fd({ system: "achique_pluvial", alimentacion: "trifasica" }), "bomba").alimentacion, undefined);
    assert.equal(buildSpecs(fd({ system: "achique_pluvial" }), "bomba").alimentacion, undefined);
    assert.equal(buildSpecs(fd({ system: "contra_incendios", alimentacion: "110v" }), "bomba").alimentacion, undefined);
    assert.equal(buildSpecs(fd({ system: "achique_elevador", alimentacion: "110v" }), "bomba").alimentacion, undefined);
  });
});

// Monofásicas 110 V en transferencia, reforzadora y sanitario — William, SOFÍA TOWER, 14-dic-2026:
// "si son monofásicas… solamente con dos líneas". Solo se van L2-L3 y L1-L3; el resto queda.
describe("monofásica 110 V en los otros sistemas", () => {
  const bomba = (system: string, name: string, mono: boolean): EquipmentRow => ({
    name, system, kind: "bomba", specs: mono ? { alimentacion: "110v" } : {},
  });
  const casos: Array<[string, string]> = [
    ["reforzador_agua_potable", "Bomba reforzadora 1"],
    ["transferencia_agua_potable", "Bombas principales - Bomba 1"],
    ["sanitario", "Bombas sumergibles - Sistema sanitario - Sanitario - Bomba 1"],
  ];
  const suf = (sys: string, mag: "V" | "A") => (sys === "sanitario" ? ` (${mag})` : "");

  for (const [sys, pre] of casos) {
    it(`${sys}: monofásica pide una línea de voltaje y una de amperaje`, () => {
      const rows = [bomba(sys, "#1", true), bomba(sys, "#2", true)];
      const scope = buildBuildingScope(rows);
      assert.ok(scope.sistemasMonofasicos.has(sys));
      assert.equal(itemAppliesToBuilding(`${pre} - Voltaje L1-L2${suf(sys, "V")}`, scope), true);
      assert.equal(itemAppliesToBuilding(`${pre} - Amperaje L1-L2${suf(sys, "A")}`, scope), true);
      for (const l of ["L2-L3", "L1-L3"]) {
        assert.equal(itemAppliesToBuilding(`${pre} - Voltaje ${l}${suf(sys, "V")}`, scope), false, l);
        assert.equal(itemAppliesToBuilding(`${pre} - Amperaje ${l}${suf(sys, "A")}`, scope), false, l);
      }
      // Lo demás del formato se queda.
      assert.equal(itemAppliesToBuilding(`${pre} - Check valve`, scope), true);
      assert.equal(
        etiquetaSegunInventario(`${pre} - Voltaje L1-L2${suf(sys, "V")}`, scope),
        `${pre} - Voltaje${suf(sys, "V")}`
      );
      assert.equal(
        etiquetaSegunInventario(`${pre} - Amperaje L1-L2${suf(sys, "A")}`, scope),
        `${pre} - Amperaje${suf(sys, "A")}`
      );
    });

    it(`${sys}: trifásica o mixta queda con las tres líneas`, () => {
      for (const rows of [
        [bomba(sys, "#1", false), bomba(sys, "#2", false)],
        [bomba(sys, "#1", true), bomba(sys, "#2", false)],
      ]) {
        const scope = buildBuildingScope(rows);
        assert.equal(scope.sistemasMonofasicos.has(sys), false);
        assert.equal(itemAppliesToBuilding(`${pre} - Voltaje L2-L3${suf(sys, "V")}`, scope), true);
        assert.equal(
          etiquetaSegunInventario(`${pre} - Voltaje L1-L2${suf(sys, "V")}`, scope),
          `${pre} - Voltaje L1-L2${suf(sys, "V")}`
        );
      }
    });
  }

  it("cada sistema va por su lado: reforzadora monofásica no toca la transferencia trifásica", () => {
    const rows = [
      bomba("reforzador_agua_potable", "Ref #1", true),
      bomba("transferencia_agua_potable", "Trans #1", false),
    ];
    const scope = buildBuildingScope(rows);
    assert.equal(itemAppliesToBuilding("Bomba reforzadora 1 - Voltaje L2-L3", scope), false);
    assert.equal(itemAppliesToBuilding("Bombas principales - Bomba 1 - Voltaje L2-L3", scope), true);
  });

  it("la reforzadora monofásica sigue recortada al nº de bombas", () => {
    const scope = buildBuildingScope([bomba("reforzador_agua_potable", "Ref #1", true)]);
    assert.equal(itemAppliesToBuilding("Bomba reforzadora 2 - Voltaje L1-L2", scope), false);
  });
});
