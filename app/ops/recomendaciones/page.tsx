import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole } from "@/lib/auth/requireRole";
import { fetchAllRows } from "@/lib/db/fetchAllRows";
import { getPanamaTodayDateString } from "@/lib/dates/panama";
import { esFechaValida, sumarDias } from "@/lib/fact/rango";
import { listarCompletados } from "@/lib/fact/queries";
import { estadoPorVisita, type EnvioRegistrado } from "@/lib/envios/pendientes";
import { leerConfigEnvioAuto } from "@/lib/envios/automatico";
import {
  coincideTipo,
  esSinNovedad,
  leerTipo,
  semaforo,
  type Semaforo,
} from "@/lib/recomendaciones/clasificar";

/**
 * Seguimiento de recomendaciones (pedido de William e Ing. Cárdenas, 9-dic-2026).
 *
 * «Una sección exclusiva donde salgan las recomendaciones de cada edificio y el estado de
 * las mismas: verde para validar que ya las revisé y las tiene el cliente, rojo si está
 * pendiente de que le llegue al cliente, para cerrar el ciclo del mantenimiento.» Y: «hay
 * edificios que no tienen recomendaciones, todo en orden, y se podrían filtrar».
 *
 * Una tarjeta por mantenimiento completado cuyas observaciones traen algo que hacer. El
 * estado (revisada · cotización · nota) vive en `finding_status`, por (visit_id, item_id),
 * la misma fila que ya usa /ops/hallazgos: marcar «Cotizado» aquí se ve allá y al revés.
 * Si un mantenimiento tiene observaciones en varios campos (red húmeda: recorrido y
 * rociadores), la tarjeta guarda el mismo estado en todos.
 *
 * «Le llegó al cliente» sale de `report_sends` (al menos un envío OK), que se lee con el
 * cliente admin igual que /ops/envios.
 */

export const dynamic = "force-dynamic";

const PANAMA = "America/Panama";

const ESTADOS = ["abierto", "cotizado", "aprobado", "descartado"] as const;
type Estado = (typeof ESTADOS)[number];
const ETIQUETA_ESTADO: Record<Estado, string> = {
  abierto: "Sin cotizar",
  cotizado: "Cotizado",
  aprobado: "Aprobado",
  descartado: "Descartado",
};
const COLOR_ESTADO: Record<Estado, string> = {
  abierto: "bg-gray-100 text-gray-700",
  cotizado: "bg-blue-100 text-blue-800",
  aprobado: "bg-green-100 text-green-800",
  descartado: "bg-gray-100 text-gray-500",
};

const BORDE: Record<Semaforo, string> = {
  verde: "border-l-emerald-500 bg-emerald-50/40",
  amarillo: "border-l-amber-400",
  rojo: "border-l-red-500",
};

const VISTAS = ["pendientes", "todas"] as const;
type Vista = (typeof VISTAS)[number];

const fechaHora = (iso: string) =>
  new Intl.DateTimeFormat("es-PA", {
    timeZone: PANAMA,
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));

const sinTildes = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// `finding_status` no está en los tipos generados (ver /ops/hallazgos). Vista mínima a mano.
type FilaEstado = {
  visit_id: string;
  item_id: string;
  estado: Estado;
  nota: string | null;
  revisada_at: string | null;
  presupuesto_enviado_at: string | null;
  presupuesto_enviado_by: string | null;
};
type ClienteSuelto = {
  from: (t: string) => {
    select: (c: string) => {
      in: (
        col: string,
        vals: string[]
      ) => {
        range: (d: number, h: number) => PromiseLike<{ data: FilaEstado[] | null; error: unknown }>;
      };
    };
    upsert: (
      filas: Record<string, unknown>[],
      opts: { onConflict: string }
    ) => Promise<{ error: unknown }>;
  };
};

async function guardarSeguimiento(formData: FormData) {
  "use server";

  const destino = String(formData.get("volver") ?? "/ops/recomendaciones");
  const user = await getCurrentUser();
  // Marcar revisada o cotizada es del gerente; el director mira (igual que Hallazgos).
  if (!user || user.role !== "ops_manager") redirect(destino);

  const visitId = String(formData.get("visit_id") ?? "");
  const itemIds = String(formData.get("item_ids") ?? "")
    .split(",")
    .filter(Boolean);
  const presupuesto = formData.get("presupuesto") === "1";
  const presupuestoAntes = String(formData.get("presupuesto_antes") ?? "");
  const presupuestoByAntes = String(formData.get("presupuesto_by_antes") ?? "");
  // Mandar el presupuesto es cotizar: si quedó en «Sin cotizar», pasa a «Cotizado» solo.
  const estadoForm = String(formData.get("estado") ?? "");
  const estado = presupuesto && estadoForm === "abierto" ? "cotizado" : estadoForm;
  const nota = String(formData.get("nota") ?? "").trim();
  const revisada = formData.get("revisada") === "1";
  const revisadaAntes = String(formData.get("revisada_antes") ?? "");

  if (!visitId || itemIds.length === 0 || !ESTADOS.includes(estado as Estado)) {
    redirect(destino);
  }

  const db = (await createClient()).schema("public") as unknown as ClienteSuelto;
  await db.from("finding_status").upsert(
    itemIds.map((itemId) => ({
      visit_id: visitId,
      item_id: itemId,
      estado,
      nota: nota || null,
      updated_by: user.id,
      // Si ya estaba revisada se conserva la fecha original; desmarcar la borra.
      revisada_at: revisada ? revisadaAntes || new Date().toISOString() : null,
      revisada_by: revisada ? user.id : null,
      // Lo mismo con el presupuesto: es la constancia para el cliente («se le envió el
      // 10 dic»), así que volver a guardar la tarjeta no le cambia ni la fecha ni el autor.
      presupuesto_enviado_at: presupuesto ? presupuestoAntes || new Date().toISOString() : null,
      presupuesto_enviado_by: presupuesto ? (presupuestoAntes && presupuestoByAntes) || user.id : null,
    })),
    { onConflict: "visit_id,item_id" }
  );

  revalidatePath("/ops/recomendaciones");
  revalidatePath("/ops/hallazgos");
  redirect(`${destino}${destino.includes("?") ? "&" : "?"}ok=${visitId.slice(0, 8)}#v-${visitId}`);
}

type Bloque = { itemId: string; campo: string; texto: string };

export default async function RecomendacionesPage({
  searchParams,
}: {
  searchParams?: {
    desde?: string;
    hasta?: string;
    q?: string;
    ver?: string;
    novedad?: string;
    tipo?: string;
    presupuesto?: string;
    ok?: string;
  };
}) {
  const { user } = await requireRole(["ops_manager", "director"]);
  const puedeEditar = user.role === "ops_manager";

  const hoy = getPanamaTodayDateString();
  const hasta = esFechaValida(searchParams?.hasta) ? searchParams!.hasta! : hoy;
  const desde = esFechaValida(searchParams?.desde) ? searchParams!.desde! : sumarDias(hasta, -59);
  const q = (searchParams?.q ?? "").trim();
  const vista: Vista = searchParams?.ver === "todas" ? "todas" : "pendientes";
  const conSinNovedad = searchParams?.novedad === "1";
  const tipo = leerTipo(searchParams?.tipo);
  const presupuesto: "todos" | "enviado" | "pendiente" =
    searchParams?.presupuesto === "enviado" || searchParams?.presupuesto === "pendiente"
      ? searchParams.presupuesto
      : "todos";

  const params = new URLSearchParams({ desde, hasta, ver: vista });
  if (q) params.set("q", q);
  if (conSinNovedad) params.set("novedad", "1");
  if (tipo !== "todo") params.set("tipo", tipo);
  if (presupuesto !== "todos") params.set("presupuesto", presupuesto);
  const urlActual = `/ops/recomendaciones?${params.toString()}`;
  const urlCon = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(cambios)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    return `/ops/recomendaciones?${p.toString()}`;
  };

  const { filas: completados, error } = await listarCompletados(desde, hasta);
  // El tipo se filtra antes de todo, para que los contadores de arriba sean de ese tipo.
  const visitas = completados.filter((v) => coincideTipo(v.categoria, tipo));
  const supabase = (await createClient()).schema("public");
  const admin = createAdminClient();
  const visitIds = visitas.map((v) => v.id);

  // Campos de observaciones (5 en prod: bombas, recorrido, rociadores, cierre, datos generales).
  const { data: itemsObs } = await fetchAllRows<{ id: string; label: string }>((a, b) =>
    supabase.from("template_items").select("id,label").ilike("label", "%observaci%").range(a, b)
  );
  const campoDe = new Map(itemsObs.map((i) => [i.id, i.label]));
  const idsObs = itemsObs.map((i) => i.id);

  // Por tandas: una lista larga de ids en `in()` revienta el largo de la URL de PostgREST.
  const TANDA = 120;
  const respuestas: Array<{ visit_id: string | null; item_id: string | null; value_text: string | null }> = [];
  const envios: EnvioRegistrado[] = [];
  const estados: FilaEstado[] = [];
  const dbSuelto = supabase as unknown as ClienteSuelto;
  for (let i = 0; i < visitIds.length && idsObs.length; i += TANDA) {
    const tanda = visitIds.slice(i, i + TANDA);
    const [r, e, s] = await Promise.all([
      fetchAllRows<{ visit_id: string | null; item_id: string | null; value_text: string | null }>((a, b) =>
        supabase
          .from("visit_responses")
          .select("visit_id,item_id,value_text")
          .in("visit_id", tanda)
          .in("item_id", idsObs)
          .range(a, b)
      ),
      admin.from("report_sends").select("visit_id,status,created_at").in("visit_id", tanda),
      fetchAllRows<FilaEstado>((a, b) =>
        dbSuelto
          .from("finding_status")
          .select("visit_id,item_id,estado,nota,revisada_at,presupuesto_enviado_at,presupuesto_enviado_by")
          .in("visit_id", tanda)
          .range(a, b)
      ),
    ]);
    respuestas.push(...r.data);
    envios.push(...((e.data ?? []) as EnvioRegistrado[]));
    estados.push(...s.data);
  }
  const envioPorVisita = estadoPorVisita(envios);
  const estadoPorClave = new Map(estados.map((s) => [`${s.visit_id}:${s.item_id}`, s]));

  // Quién marcó cada presupuesto enviado, para la constancia de la tarjeta.
  const quienIds = Array.from(
    new Set(estados.map((s) => s.presupuesto_enviado_by).filter((x): x is string => Boolean(x)))
  );
  const nombrePorUsuario = new Map<string, string>();
  if (quienIds.length > 0) {
    const { data } = await supabase.from("profiles").select("user_id,full_name").in("user_id", quienIds);
    (data ?? []).forEach((p) => {
      if (p.user_id && p.full_name) nombrePorUsuario.set(p.user_id, p.full_name);
    });
  }

  const edificioIds = Array.from(new Set(visitas.map((v) => v.edificioId)));
  const conCorreo = new Set<string>();
  for (let i = 0; i < edificioIds.length; i += TANDA) {
    const { data } = await admin
      .from("buildings")
      .select("id,client_emails")
      .in("id", edificioIds.slice(i, i + TANDA));
    (data ?? []).forEach((b) => {
      if ((b.client_emails ?? []).length > 0) conCorreo.add(b.id);
    });
  }

  // ── Una tarjeta por mantenimiento con texto en sus observaciones ──
  const bloquesPorVisita = new Map<string, Bloque[]>();
  for (const r of respuestas) {
    const texto = (r.value_text ?? "").trim();
    if (!r.visit_id || !r.item_id || !texto) continue;
    const lista = bloquesPorVisita.get(r.visit_id) ?? [];
    const campo = campoDe.get(r.item_id) ?? "Observaciones";
    lista.push({ itemId: r.item_id, campo, texto });
    bloquesPorVisita.set(r.visit_id, lista);
  }

  const tarjetas = visitas
    .filter((v) => bloquesPorVisita.has(v.id))
    .map((v) => {
      const bloques = bloquesPorVisita.get(v.id)!.sort((a, b) => a.campo.localeCompare(b.campo));
      const guardados = bloques.map((b) => estadoPorClave.get(`${v.id}:${b.itemId}`));
      const primero = guardados.find(Boolean);
      const revisadaAt =
        guardados.every((g) => g?.revisada_at) ? (primero?.revisada_at ?? null) : null;
      const presupuestoAt = primero?.presupuesto_enviado_at ?? null;
      const presupuestoBy = primero?.presupuesto_enviado_by ?? null;
      const envio = envioPorVisita.get(v.id);
      const estadoEnvio = envio?.estado ?? "sin_enviar";
      return {
        ...v,
        bloques,
        sinNovedad: bloques.every((b) => esSinNovedad(b.texto)),
        estado: (primero?.estado ?? "abierto") as Estado,
        nota: primero?.nota ?? null,
        revisadaAt,
        presupuestoAt,
        presupuestoBy,
        presupuestoQuien: presupuestoBy ? (nombrePorUsuario.get(presupuestoBy) ?? null) : null,
        estadoEnvio,
        enviadoAt: envio?.estado === "enviado" ? envio.ultimo : null,
        tieneCorreo: conCorreo.has(v.edificioId),
        color: semaforo(Boolean(revisadaAt), estadoEnvio),
      };
    });

  const conRecomendacion = tarjetas.filter((t) => !t.sinNovedad);
  const cuenta = {
    rojo: conRecomendacion.filter((t) => t.color === "rojo").length,
    amarillo: conRecomendacion.filter((t) => t.color === "amarillo").length,
    verde: conRecomendacion.filter((t) => t.color === "verde").length,
    cotizadas: conRecomendacion.filter((t) => t.estado === "cotizado").length,
    presupuestos: conRecomendacion.filter((t) => t.presupuestoAt).length,
    aprobadas: conRecomendacion.filter((t) => t.estado === "aprobado").length,
    sinNovedad: tarjetas.length - conRecomendacion.length,
    sinObservaciones: visitas.length - tarjetas.length,
  };

  const buscado = sinTildes(q);
  const visibles = tarjetas
    .filter((t) => conSinNovedad || !t.sinNovedad)
    .filter((t) => vista === "todas" || t.color !== "verde")
    .filter((t) => presupuesto === "todos" || (presupuesto === "enviado") === Boolean(t.presupuestoAt))
    .filter((t) => !buscado || sinTildes(t.edificio).includes(buscado));

  const recienGuardada = searchParams?.ok ?? "";
  const envioAuto = leerConfigEnvioAuto(process.env);

  const Tab = ({ destino, texto, activo }: { destino: string; texto: string; activo: boolean }) => (
    <Link
      href={destino}
      className={`rounded-full px-3 py-1.5 text-xs font-medium ${
        activo ? "bg-gray-900 text-white" : "border border-gray-300 bg-white text-gray-700"
      }`}
    >
      {texto}
    </Link>
  );

  return (
    <div className="min-h-screen bg-gray-50/40 p-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-gray-900">Recomendaciones</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-600">
          Lo que los técnicos recomiendan en cada mantenimiento, hasta que le llega al cliente y se
          cotiza. <span className="font-medium text-red-700">Rojo</span>: el informe todavía no le
          llega al cliente. <span className="font-medium text-amber-700">Amarillo</span>: el cliente
          ya lo tiene, falta que lo revises.{" "}
          <span className="font-medium text-emerald-700">Verde</span>: revisada y con el cliente.
        </p>
        {!puedeEditar ? (
          <p className="mt-2 text-xs text-gray-500">
            Estás viendo en modo lectura. Marcar recomendaciones es del gerente de operaciones.
          </p>
        ) : null}
      </div>

      <div className="mb-6 grid gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {[
          { n: cuenta.rojo, t: "no le han llegado al cliente", c: "text-red-700" },
          { n: cuenta.amarillo, t: "con el cliente, por revisar", c: "text-amber-700" },
          { n: cuenta.verde, t: "revisadas y con el cliente", c: "text-emerald-700" },
          { n: cuenta.cotizadas, t: "cotizadas", c: "text-blue-700" },
          { n: cuenta.presupuestos, t: "con presupuesto enviado", c: "text-indigo-700" },
          { n: cuenta.aprobadas, t: "aprobadas", c: "text-green-700" },
          { n: cuenta.sinNovedad + cuenta.sinObservaciones, t: "mantenimientos sin novedad", c: "text-gray-500" },
        ].map((x) => (
          <div key={x.t} className="rounded-xl border border-gray-100 bg-white p-4">
            <p className={`text-2xl font-semibold ${x.c}`}>{x.n}</p>
            <p className="text-xs text-gray-500">{x.t}</p>
          </div>
        ))}
      </div>

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <input type="hidden" name="ver" value={vista} />
        {conSinNovedad ? <input type="hidden" name="novedad" value="1" /> : null}
        {tipo !== "todo" ? <input type="hidden" name="tipo" value={tipo} /> : null}
        {presupuesto !== "todos" ? <input type="hidden" name="presupuesto" value={presupuesto} /> : null}
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-600">Buscar edificio</label>
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Nombre del proyecto"
            className="w-64 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-600">Desde</label>
          <input
            type="date"
            name="desde"
            defaultValue={desde}
            className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-600">Hasta</label>
          <input
            type="date"
            name="hasta"
            defaultValue={hasta}
            className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <button type="submit" className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm">
          Filtrar
        </button>
        <Link href="/ops/recomendaciones" className="rounded-full px-4 py-2 text-sm text-gray-600 hover:bg-white">
          Limpiar
        </Link>
      </form>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-500">Tipo:</span>
        <Tab destino={urlCon({ tipo: null })} texto="Todo" activo={tipo === "todo"} />
        <Tab destino={urlCon({ tipo: "bombas" })} texto="Bombas" activo={tipo === "bombas"} />
        <Tab
          destino={urlCon({ tipo: "incendio" })}
          texto="Red húmeda e incendio"
          activo={tipo === "incendio"}
        />
        <span className="mx-2 h-4 w-px bg-gray-200" />
        <span className="text-xs text-gray-500">Presupuesto:</span>
        <Tab destino={urlCon({ presupuesto: null })} texto="Todos" activo={presupuesto === "todos"} />
        <Tab destino={urlCon({ presupuesto: "enviado" })} texto="Enviado" activo={presupuesto === "enviado"} />
        <Tab destino={urlCon({ presupuesto: "pendiente" })} texto="Sin enviar" activo={presupuesto === "pendiente"} />
      </div>

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-500">Mostrar:</span>
        <Tab destino={urlCon({ ver: "pendientes" })} texto="Por cerrar (rojo y amarillo)" activo={vista === "pendientes"} />
        <Tab destino={urlCon({ ver: "todas" })} texto="Todas" activo={vista === "todas"} />
        <span className="mx-2 h-4 w-px bg-gray-200" />
        <Tab
          destino={urlCon({ novedad: conSinNovedad ? null : "1" })}
          texto={conSinNovedad ? "Ocultar «sin novedad»" : "Ver también «sin novedad»"}
          activo={conSinNovedad}
        />
      </div>

      {error ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      ) : null}

      <p className="mb-3 text-xs text-gray-500">
        {visibles.length} {visibles.length === 1 ? "mantenimiento" : "mantenimientos"} · del más
        reciente al más antiguo · {visitas.length} completados entre {desde} y {hasta}
      </p>

      <div className="space-y-3">
        {visibles.length === 0 ? (
          <p className="rounded-xl border border-gray-100 bg-white p-6 text-sm text-gray-500">
            {vista === "pendientes"
              ? "No queda ninguna recomendación por cerrar con estos filtros."
              : "No hay recomendaciones con estos filtros."}
          </p>
        ) : (
          visibles.map((t) => (
            <div
              key={t.id}
              id={`v-${t.id}`}
              className={`rounded-xl border border-l-4 border-gray-100 bg-white p-4 ${
                t.sinNovedad ? "border-l-gray-200 opacity-70" : BORDE[t.color]
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{t.edificio}</p>
                  <p className="text-xs text-gray-500">
                    {fechaHora(t.completedAt)} · {t.formulario}
                    {t.responsable ? ` · ${t.responsable}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {t.sinNovedad ? (
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 font-medium text-gray-600">
                        Sin novedad
                      </span>
                    ) : null}
                    {t.estadoEnvio === "enviado" && t.enviadoAt ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800">
                        ✓ Con el cliente · {fechaHora(t.enviadoAt)}
                      </span>
                    ) : (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 font-medium text-red-800">
                        {t.estadoEnvio === "fallo"
                          ? "✕ El envío falló"
                          : !t.tieneCorreo
                            ? "● No le ha llegado: el edificio no tiene correo"
                            : envioAuto && t.dia >= envioAuto.desde
                              ? "● No le ha llegado al cliente · sale solo a las 6 p. m."
                              : "● No le ha llegado al cliente"}
                      </span>
                    )}
                    {t.revisadaAt ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800">
                        ✓ Revisada
                      </span>
                    ) : null}
                    <span className={`rounded-full px-2 py-0.5 font-medium ${COLOR_ESTADO[t.estado]}`}>
                      {ETIQUETA_ESTADO[t.estado]}
                    </span>
                    {t.presupuestoAt ? (
                      <span
                        data-presupuesto-enviado
                        className="rounded-full bg-indigo-100 px-2 py-0.5 font-medium text-indigo-800"
                      >
                        ✉ Presupuesto enviado · {fechaHora(t.presupuestoAt)}
                        {t.presupuestoQuien ? ` · ${t.presupuestoQuien}` : ""}
                      </span>
                    ) : null}
                    {recienGuardada === t.id.slice(0, 8) ? (
                      <span className="font-medium text-emerald-700">Guardado ✓</span>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`/api/reports/service-report?visitId=${t.id}&view=1`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full bg-gray-900 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    Ver informe
                  </a>
                  <Link href={`/ops/visits/${t.id}`} className="rounded-full border border-gray-200 px-3 py-1.5 text-xs">
                    {t.estadoEnvio === "enviado" ? "Abrir visita" : "Abrir visita y enviar"}
                  </Link>
                </div>
              </div>

              <div className="mt-3 space-y-2">
                {t.bloques.map((b) => (
                  <div key={b.itemId}>
                    {t.bloques.length > 1 ? (
                      <p className="text-xs font-medium text-gray-500">{b.campo}</p>
                    ) : null}
                    <p className="whitespace-pre-wrap text-sm text-gray-800">{b.texto}</p>
                  </div>
                ))}
              </div>

              {puedeEditar ? (
                <form action={guardarSeguimiento} className="mt-3 flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3">
                  <input type="hidden" name="visit_id" value={t.id} />
                  <input type="hidden" name="item_ids" value={t.bloques.map((b) => b.itemId).join(",")} />
                  <input type="hidden" name="revisada_antes" value={t.revisadaAt ?? ""} />
                  <input type="hidden" name="presupuesto_antes" value={t.presupuestoAt ?? ""} />
                  <input type="hidden" name="presupuesto_by_antes" value={t.presupuestoBy ?? ""} />
                  <input type="hidden" name="volver" value={urlActual} />
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input type="checkbox" name="revisada" value="1" defaultChecked={Boolean(t.revisadaAt)} />
                    Ya la revisé
                  </label>
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="presupuesto"
                      value="1"
                      defaultChecked={Boolean(t.presupuestoAt)}
                    />
                    Presupuesto enviado
                  </label>
                  <label className="inline-flex items-center gap-2 text-sm">
                    <span className="text-xs text-gray-500">Cotización</span>
                    <select name="estado" defaultValue={t.estado} className="rounded border border-gray-200 px-2 py-1 text-sm">
                      {ESTADOS.map((e) => (
                        <option key={e} value={e}>
                          {ETIQUETA_ESTADO[e]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <input
                    type="text"
                    name="nota"
                    defaultValue={t.nota ?? ""}
                    placeholder="Nota: n.º de cotización, a quién se mandó…"
                    className="min-w-[16rem] flex-1 rounded border border-gray-200 px-2 py-1 text-sm"
                  />
                  <button type="submit" className="rounded-full border border-gray-300 px-3 py-1 text-sm font-medium">
                    Guardar
                  </button>
                </form>
              ) : t.nota ? (
                <p className="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-600">Nota: {t.nota}</p>
              ) : null}            </div>
          ))
        )}
      </div>
    </div>
  );
}
