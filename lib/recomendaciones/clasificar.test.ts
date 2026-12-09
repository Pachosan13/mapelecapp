import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { esSinNovedad, semaforo } from "./clasificar.ts";

// Textos REALES de las observaciones de visitas completadas (oct-dic 2026).
const SIN_NOVEDAD = [
  "Sin novedad",
  "Ninguna",
  "Todo en orden",
  "Todo en orden 😎",
  "-todo en orden",
  "Nada",
  "Todo operativo",
  "Todo bien",
  "Sin novedad todo bien",
  "Todos los pisos abiertos",
  "Todas las estaciones están abiertas",
  "Todos los raicer están abiertos",
  "Todo trabajando abajo y  arriba incendio",
  "Agua potable todo ok",
  ".",
  "",
];

const CON_RECOMENDACION = [
  ">Se recomienda el reemplazo de la válvula de pie en la bomba principal #1.(bomba fuera de servicio)",
  "Liqueo en sello mecánico bomba principal # 2",
  "Bomba reforzadora # 2 dañada",
  "Tanque de presión dañado 100L",
  "Regular piso  10 deja pasar la presión el diagrama",
  "Revisar el transductor de la bomba jockey del piso E8",
  "Todos los pisos abiertos \n Colgador suelto en estacionamiento",
  "Rociadores del piso E-3 mantienen el plástico de protección.",
  "Codo oxidados en el piso 6 derivación hacia plaza comercial",
  "El sistema contra incendio se encuentra apagado\nCotizar la instalación de una válvula de 1\"",
  "Cadena y candado succiónes",
  "Todo operativo / Manómetro dañado de 0-300 psi",
  "Recordar q ha tercera bomba no está funcionando",
];

describe("esSinNovedad (William, 9-dic: filtrar los edificios «todo en orden»)", () => {
  for (const t of SIN_NOVEDAD) {
    it(`sin novedad: ${JSON.stringify(t)}`, () => assert.equal(esSinNovedad(t), true));
  }
  for (const t of CON_RECOMENDACION) {
    it(`recomendación: ${JSON.stringify(t.slice(0, 50))}`, () =>
      assert.equal(esSinNovedad(t), false));
  }
  it("null cuenta como sin novedad (no hay nada que seguir)", () => {
    assert.equal(esSinNovedad(null), true);
  });
});

describe("semaforo (verde = revisada y con el cliente; rojo = no le ha llegado)", () => {
  it("sin enviar es rojo aunque esté revisada", () => {
    assert.equal(semaforo(true, "sin_enviar"), "rojo");
    assert.equal(semaforo(false, "fallo"), "rojo");
  });
  it("enviada y revisada es verde", () => assert.equal(semaforo(true, "enviado"), "verde"));
  it("enviada sin revisar es amarillo", () => assert.equal(semaforo(false, "enviado"), "amarillo"));
});
