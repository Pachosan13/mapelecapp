import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FALLOS_AUTO,
  elegirParaEnvioAuto,
  leerConfigEnvioAuto,
  remitenteDe,
} from "./automatico.ts";

const v = (id: string, completed_at: string, correos = ["c@x.com"], categoria = "fire") => ({
  id,
  completed_at,
  categoria,
  correos,
});

test("sin ENVIO_AUTO_DESDE el envío automático está apagado", () => {
  assert.equal(leerConfigEnvioAuto({}), null);
  assert.equal(leerConfigEnvioAuto({ ENVIO_AUTO_DESDE: "" }), null);
  assert.equal(leerConfigEnvioAuto({ ENVIO_AUTO_DESDE: "5-dic" }), null);
  assert.equal(leerConfigEnvioAuto({ ENVIO_AUTO_DESDE: "2026-13-45" }), null);
});

test("con fecha válida se prende; los remitentes se leen por categoría", () => {
  const c = leerConfigEnvioAuto({
    ENVIO_AUTO_DESDE: " 2026-12-05 ",
    ENVIO_AUTO_REMITENTES: '{"fire": " Jose.Pineda@semco.com.pa ", "pump": ""}',
  });
  assert.deepEqual(c, { desde: "2026-12-05", remitentes: { fire: "jose.pineda@semco.com.pa" } });
  assert.equal(remitenteDe("fire", c!.remitentes), "jose.pineda@semco.com.pa");
  assert.equal(remitenteDe("pump", c!.remitentes), null);
  assert.equal(remitenteDe(null, c!.remitentes), null);
});

test("un JSON de remitentes roto no apaga el envío: todo sale por la cuenta de siempre", () => {
  const c = leerConfigEnvioAuto({ ENVIO_AUTO_DESDE: "2026-12-05", ENVIO_AUTO_REMITENTES: "{roto" });
  assert.deepEqual(c, { desde: "2026-12-05", remitentes: {} });
});

test("lo que ya salió (a mano o solo) no se vuelve a mandar, aunque después haya fallado", () => {
  const r = elegirParaEnvioAuto(
    [v("a", "2026-12-05T15:00:00Z"), v("b", "2026-12-05T14:00:00Z")],
    [
      { visit_id: "a", status: "sent" },
      { visit_id: "a", status: "failed" },
    ]
  );
  assert.deepEqual(r.enviar.map((x) => x.id), ["b"]);
});

test("sale en el orden en que se completó; sin correo va aparte", () => {
  const r = elegirParaEnvioAuto(
    [v("tarde", "2026-12-05T20:00:00Z"), v("sin", "2026-12-05T13:00:00Z", []), v("temprano", "2026-12-05T13:30:00Z")],
    []
  );
  assert.deepEqual(r.enviar.map((x) => x.id), ["temprano", "tarde"]);
  assert.deepEqual(r.sinCorreo.map((x) => x.id), ["sin"]);
});

test(`después de ${MAX_FALLOS_AUTO} fallos deja de intentar y la marca como trabada`, () => {
  const fallos = (n: number) => Array.from({ length: n }, () => ({ visit_id: "a", status: "failed" }));
  assert.deepEqual(elegirParaEnvioAuto([v("a", "2026-12-05T15:00:00Z")], fallos(MAX_FALLOS_AUTO - 1)).enviar.length, 1);
  const r = elegirParaEnvioAuto([v("a", "2026-12-05T15:00:00Z")], fallos(MAX_FALLOS_AUTO));
  assert.equal(r.enviar.length, 0);
  assert.deepEqual(r.trabadas.map((x) => x.id), ["a"]);
});

test("control: sin visitas no hay nada que mandar", () => {
  assert.deepEqual(elegirParaEnvioAuto([], []), { enviar: [], sinCorreo: [], trabadas: [] });
});
