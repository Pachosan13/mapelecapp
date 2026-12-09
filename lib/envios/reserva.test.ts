import { test } from "node:test";
import assert from "node:assert/strict";
import { RESERVA_VENCE_MS, reservarEnvio, soltarEnvio, type BaseReserva } from "./reserva.ts";

// Base falsa: una tabla con llave primaria visit_id, como report_send_claims.
function baseFalsa(opts: { sinTabla?: boolean; ahora?: () => number } = {}) {
  const filas = new Map<string, number>(); // visit_id → claimed_at (ms)
  const ahora = opts.ahora ?? Date.now;
  const faltaTabla = { error: { code: "PGRST205", message: "no existe" } };
  const db: BaseReserva = {
    from: () => ({
      insert: async (fila: { visit_id: string }) => {
        if (opts.sinTabla) return faltaTabla;
        if (filas.has(fila.visit_id)) return { error: { code: "23505", message: "duplicada" } };
        filas.set(fila.visit_id, ahora());
        return { error: null };
      },
      delete: () => {
        const filtro: any = {
          eq: (_c: string, id: string) => {
            const borrar = (antesDe?: number) => {
              if (opts.sinTabla) return faltaTabla;
              const t = filas.get(id);
              if (t !== undefined && (antesDe === undefined || t < antesDe)) filas.delete(id);
              return { error: null };
            };
            // Perezoso como el builder de Supabase: borra al hacer await, no al llamar eq().
            return {
              then: (ok: (r: unknown) => unknown, mal?: (e: unknown) => unknown) =>
                Promise.resolve(borrar()).then(ok, mal),
              lt: async (_c2: string, iso: string) => borrar(Date.parse(iso)),
            };
          },
        };
        return filtro;
      },
    }),
  };
  return { db, filas };
}

test("la primera corrida reserva la visita y la segunda la salta", async () => {
  const { db } = baseFalsa();
  assert.equal(await reservarEnvio(db, "v1"), true);
  assert.equal(await reservarEnvio(db, "v1"), false);
  assert.equal(await reservarEnvio(db, "v2"), true);
});

test("dos corridas a la vez: solo una gana cada visita", async () => {
  const { db } = baseFalsa();
  const [a, b] = await Promise.all([reservarEnvio(db, "v1"), reservarEnvio(db, "v1")]);
  assert.deepEqual([a, b].sort(), [false, true]);
});

test("al soltarla, la visita se puede volver a reservar", async () => {
  const { db, filas } = baseFalsa();
  await reservarEnvio(db, "v1");
  await soltarEnvio(db, "v1");
  assert.equal(filas.has("v1"), false);
  assert.equal(await reservarEnvio(db, "v1"), true);
});

test("una reserva de una corrida caída se libera pasados 15 minutos", async () => {
  let t = Date.parse("2026-12-09T23:00:00Z");
  const { db } = baseFalsa({ ahora: () => t });
  assert.equal(await reservarEnvio(db, "v1", () => t), true);
  t += RESERVA_VENCE_MS - 1000;
  assert.equal(await reservarEnvio(db, "v1", () => t), false, "todavía vigente");
  t += 2000;
  assert.equal(await reservarEnvio(db, "v1", () => t), true, "vencida: se toma de nuevo");
});

test("sin la tabla (deploy antes de la migración) se envía como antes", async () => {
  const { db } = baseFalsa({ sinTabla: true });
  assert.equal(await reservarEnvio(db, "v1"), true);
  await soltarEnvio(db, "v1"); // no revienta
});
