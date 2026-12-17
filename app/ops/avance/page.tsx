import Link from "next/link";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { getPanamaTodayDateString } from "@/lib/dates/panama";
import { fetchAllRows } from "@/lib/db/fetchAllRows";
import { rangoDelMes } from "@/lib/equipo/resumen";
import {
  avancePorTecnico,
  calendario,
  fueraDelPlan,
  programarMes,
  resumirAvance,
  type EnPapel,
  type Estado,
  type PlanFila,
} from "@/lib/avance/plan";
import MesNav, { Cifra, elegirMes, nombreMes } from "@/components/ops/MesNav";
import { marcarEnPapel, quitarEnPapel } from "./actions";

export const dynamic = "force-dynamic";

// Avance del mes (12-dic-2026, pedido del señor Ulloa vía William): cuántos tocan, cuántos van,
// cuántos faltan, si se va al día y el calendario por día. El plan (qué edificio toca cada mes y
// en qué día) vive en `plan_mantenimiento`, cargado del Excel de control de William. Un edificio
// cuenta como hecho con una visita completada en el mes. Protegida por app/ops/layout.tsx.

const ETIQUETA: Record<Estado, { texto: string; clase: string }> = {
  hecho: { texto: "Hecho", clase: "text-emerald-700" },
  en_curso: { texto: "En curso", clase: "text-blue-700" },
  atrasado: { texto: "Atrasado", clase: "text-amber-700 font-medium" },
  pendiente: { texto: "Pendiente", clase: "text-gray-500" },
  no_se_hizo: { texto: "No se hizo", clase: "text-amber-700 font-medium" },
};

const diaCorto = (dia: string) =>
  new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", day: "numeric", month: "short" }).format(
    new Date(`${dia}T12:00:00Z`)
  );
const diaSemana = (fecha: string) =>
  new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", weekday: "short", day: "numeric" }).format(
    new Date(`${fecha}T12:00:00Z`)
  );

type FilaPlan = {
  building_id: string;
  activo: boolean;
  frecuencia: string;
  meses: number[] | null;
  dia: number | null;
  tecnico: string | null;
  building: { name: string | null } | null;
};
type ClienteSuelto = {
  from: (t: string) => {
    select: (c: string) => {
      order: (c: string) => {
        range: (d: number, h: number) => PromiseLike<{ data: FilaPlan[] | null; error: unknown }>;
      };
    };
  };
};
type ClientePapel = {
  from: (t: string) => {
    select: (c: string) => {
      gte: (c: string, v: string) => {
        lte: (c: string, v: string) => PromiseLike<{ data: EnPapel[] | null; error: unknown }>;
      };
    };
  };
};

export default async function AvanceDelMesPage({
  searchParams,
}: {
  searchParams?: { mes?: string; ver?: string };
}) {
  const hoy = getPanamaTodayDateString();
  const mesActual = hoy.slice(0, 7);
  const mes = elegirMes(searchParams?.mes, mesActual);
  const soloFaltan = searchParams?.ver === "faltan";
  const rango = rangoDelMes(mes)!;

  const supabase = await createClient();
  // `plan_mantenimiento` no está en lib/database.types.ts (igual que finding_status en
  // /ops/recomendaciones): se consulta con un cliente sin tipos y se tipa la fila a mano.
  const sinTipos = supabase as unknown as ClienteSuelto;
  const [planRes, visitasRes, papelRes, user] = await Promise.all([
    fetchAllRows<FilaPlan>((desde, hasta) =>
      sinTipos
        .from("plan_mantenimiento")
        .select("building_id,activo,frecuencia,meses,dia,tecnico,building:buildings(name)")
        .order("building_id")
        .range(desde, hasta)
    ),
    fetchAllRows<{ building_id: string | null; status: string; scheduled_for: string }>((desde, hasta) =>
      supabase
        .from("visits")
        .select("building_id,status,scheduled_for")
        .gte("scheduled_for", rango.desde)
        .lte("scheduled_for", rango.hasta)
        .order("scheduled_for")
        .range(desde, hasta)
    ),
    (supabase as unknown as ClientePapel)
      .from("mantenimiento_en_papel")
      .select("building_id,fecha")
      .gte("fecha", rango.desde)
      .lte("fecha", rango.hasta),
    getCurrentUser(),
  ]);
  const papel = papelRes.data ?? [];
  const esGerente = user?.role === "ops_manager";

  const plan: PlanFila[] = (planRes.data ?? []).map((p) => ({
    building_id: p.building_id,
    building_name: p.building?.name?.trim() || "Edificio sin nombre",
    activo: p.activo,
    frecuencia: p.frecuencia,
    meses: p.meses,
    dia: p.dia,
    tecnico: p.tecnico,
  }));
  const visitas = visitasRes.data ?? [];
  const programados = programarMes(plan, visitas, mes, hoy, papel);
  const av = resumirAvance(programados, mes, hoy);
  const tecnicos = avancePorTecnico(programados);
  const fuera = fueraDelPlan(programados, visitas, mes);
  const noTocan = plan.filter((p) => p.activo).length - av.tocan;
  const esteMes = mes === mesActual;
  const dias = calendario(
    soloFaltan ? programados.filter((p) => p.estado !== "hecho") : programados
  );
  const error = (planRes.error ?? visitasRes.error ?? papelRes.error) as { message?: string } | null;
  // Se puede marcar en papel en el mes en curso y en los pasados, nunca a futuro.
  const fechaMax = rango.hasta < hoy ? rango.hasta : hoy;
  const puedeMarcar = esGerente && mes <= mesActual;
  const sinHacer = programados
    .filter((p) => p.estado !== "hecho")
    .sort((a, b) => a.building_name.localeCompare(b.building_name, "es"));

  const conMes = (q: Record<string, string>) => {
    const p = new URLSearchParams(q);
    if (mes !== mesActual) p.set("mes", mes);
    return `/ops/avance${p.toString() ? `?${p}` : ""}`;
  };

  return (
    <div className="min-h-screen bg-gray-50/40 px-4 py-6 sm:p-8">
      <div className="mx-auto max-w-5xl">
        <MesNav
          ruta="/ops/avance"
          mes={mes}
          mesActual={mesActual}
          subtitulo={`Mantenimientos de ${nombreMes(mes)} contra el plan de cada edificio.`}
        />

        {error ? (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            Error cargando el plan o las visitas: {error.message ?? "desconocido"}
          </div>
        ) : null}

        <div className={`mb-4 grid grid-cols-2 gap-3 ${esteMes ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
          <Cifra
            etiqueta={esteMes ? "Tocan este mes" : "Tocaban"}
            valor={av.tocan}
            nota={noTocan > 0 ? `${noTocan} bimensual${noTocan === 1 ? "" : "es"} no ${esteMes ? "tocan" : "tocaban"}` : "edificios"}
          />
          <Cifra
            etiqueta="Hechos"
            valor={av.hechos}
            nota={
              av.adelantados
                ? `${av.porcentaje} % · ${av.adelantados} adelantado${av.adelantados === 1 ? "" : "s"}`
                : `${av.porcentaje} % de los que ${esteMes ? "tocan" : "tocaban"}`
            }
          />
          {esteMes ? (
            <Cifra
              etiqueta="Faltan"
              valor={av.faltan}
              nota={av.enCurso ? `${av.enCurso} en curso` : "por hacer"}
            />
          ) : null}
          <Cifra
            etiqueta={esteMes ? "Atrasados" : "No se hicieron"}
            valor={av.atrasados}
            nota={
              esteMes
                ? `de ${av.deberianIr} que ya tocaban${av.enCurso ? ` · ${av.enCurso} en curso` : ""}`
                : `de ${av.tocan} que tocaban`
            }
            href={av.atrasados ? `${conMes({ ver: "faltan" })}#calendario` : undefined}
            alerta={av.atrasados > 0}
          />
        </div>

        {av.tocan > 0 ? (
          <div className="mb-8 rounded-2xl border border-gray-100 bg-white p-4">
            <div className="mb-2 flex flex-wrap justify-between gap-x-4 text-sm">
              <span className="text-gray-700">Avance del mes</span>
              <span className="text-gray-500">
                {esteMes ? (av.atrasados === 0 ? "Al día" : "") : "Mes cerrado"}
              </span>
            </div>
            <div className="relative h-3 overflow-hidden rounded-full bg-gray-100" role="presentation">
              <div className="h-full rounded-full bg-emerald-600" style={{ width: `${av.porcentaje}%` }} />
              {esteMes && av.deberianIr > 0 ? (
                <div
                  className="absolute inset-y-0 w-0.5 bg-gray-900"
                  style={{ left: `${Math.round((av.deberianIr / av.tocan) * 100)}%` }}
                  title={`A hoy debían ir ${av.deberianIr}`}
                />
              ) : null}
            </div>
            <p className="mt-2 text-xs text-gray-500">
              Cuenta como hecho el edificio con una visita completada en la app {esteMes ? "este" : "ese"} mes, o
              marcado como hecho en papel.
              {esteMes ? " La raya marca hasta dónde debería ir el verde a hoy, según el día de cada edificio." : ""}
            </p>
          </div>
        ) : (
          <div className="mb-8 rounded-2xl border border-gray-100 bg-white px-5 py-8 text-sm text-gray-500">
            No hay edificios en el plan para este mes.
          </div>
        )}

        <section className="mb-8">
          <h2 className="text-sm font-semibold text-gray-900">Por técnico</h2>
          <p className="mb-3 mt-0.5 text-sm text-gray-500">Según el técnico que el plan le asigna a cada edificio.</p>
          <ul className="overflow-hidden rounded-2xl border border-gray-100 bg-white">
            {tecnicos.map((t, i) => {
              const pct = t.tocan ? Math.round((t.hechos / t.tocan) * 100) : 0;
              return (
                <li
                  key={t.tecnico}
                  className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-3 sm:grid-cols-[12rem_minmax(0,1fr)_11rem] ${
                    i === 0 ? "" : "border-t border-gray-100"
                  }`}
                >
                  <span className="font-medium text-gray-900">{t.tecnico}</span>
                  <span className="text-right text-sm tabular-nums text-gray-700 sm:order-last">
                    {t.hechos} de {t.tocan}
                    {t.atrasados ? (
                      <span className="ml-1 whitespace-nowrap text-amber-700">
                        · {t.atrasados} {esteMes ? `atrasado${t.atrasados === 1 ? "" : "s"}` : "no se hicieron"}
                      </span>
                    ) : null}
                  </span>
                  <div className="col-span-2 h-2 overflow-hidden rounded-full bg-gray-100 sm:col-span-1">
                    <div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section id="calendario" className="mb-8 scroll-mt-6">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-gray-900">Calendario</h2>
              <p className="mt-0.5 text-sm text-gray-500">
                El día en que suele hacerse cada edificio, en orden. Lo adelantado cuenta como hecho.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              {esteMes ? (
                <a
                  href="#hoy"
                  className="rounded-full border border-gray-200 bg-white px-3 py-2 text-gray-700 hover:bg-gray-50 sm:py-1.5"
                >
                  Ir a hoy ↓
                </a>
              ) : null}
              {[
                { ver: undefined, nombre: "Todos" },
                { ver: "faltan", nombre: "Solo los que faltan" },
              ].map((o) => {
                const activo = (o.ver === "faltan") === soloFaltan;
                return (
                  <Link
                    key={o.nombre}
                    href={`${conMes(o.ver ? { ver: o.ver } : {})}#calendario`}
                    aria-current={activo ? "true" : undefined}
                    className={
                      activo
                        ? "rounded-full bg-gray-900 px-3 py-2 text-white sm:py-1.5"
                        : "rounded-full border border-gray-200 bg-white px-3 py-2 text-gray-700 hover:bg-gray-50 sm:py-1.5"
                    }
                  >
                    {o.nombre}
                  </Link>
                );
              })}
            </div>
          </div>
          {puedeMarcar && sinHacer.length > 0 ? (
            <form
              action={marcarEnPapel}
              className="mb-3 flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-4 text-sm sm:flex-row sm:flex-wrap sm:items-end"
            >
              <div className="sm:w-full">
                <p className="font-medium text-gray-900">¿Se hizo en papel?</p>
                <p className="mt-0.5 text-gray-500">
                  Si el técnico lo hizo en la hoja y no en la app, márcalo aquí para que cuente. No se le manda nada al
                  cliente.
                </p>
              </div>
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-gray-700">
                Edificio
                <select
                  name="building_id"
                  required
                  defaultValue=""
                  className="min-w-0 rounded-lg border border-gray-200 bg-white px-3 py-2 text-gray-900"
                >
                  <option value="" disabled>
                    Elige el edificio
                  </option>
                  {sinHacer.map((e) => (
                    <option key={e.building_id} value={e.building_id}>
                      {e.building_name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-gray-700">
                Fecha en que se hizo
                <input
                  type="date"
                  name="fecha"
                  required
                  min={rango.desde}
                  max={fechaMax}
                  defaultValue={fechaMax}
                  className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-gray-900"
                />
              </label>
              <button
                type="submit"
                className="rounded-lg bg-gray-900 px-4 py-2 font-medium text-white hover:bg-gray-800"
              >
                Marcar como hecho
              </button>
            </form>
          ) : null}
          {dias.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white px-5 py-8 text-sm text-gray-500">
              {soloFaltan ? "No falta ninguno." : "Nada programado."}
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white">
              {dias.map((d, i) => {
                const fecha = `${mes}-${String(d.dia).padStart(2, "0")}`;
                const esHoy = fecha === hoy;
                const ancla = esteMes && fecha >= hoy && (i === 0 || `${mes}-${String(dias[i - 1].dia).padStart(2, "0")}` < hoy);
                return (
                  <div
                    key={d.dia}
                    id={ancla ? "hoy" : undefined}
                    className={`grid scroll-mt-6 gap-x-6 px-5 py-3 sm:grid-cols-[5rem_minmax(0,1fr)] ${
                      i === 0 ? "" : "border-t border-gray-100"
                    } ${esHoy ? "bg-blue-50/50" : ""}`}
                  >
                    <div className="mb-1 text-sm font-medium capitalize text-gray-900 sm:mb-0 sm:pt-0.5">
                      {diaSemana(fecha)}
                      {esHoy ? <span className="ml-1 text-xs font-normal normal-case text-blue-700">hoy</span> : null}
                    </div>
                    <ul className="text-sm">
                      {d.edificios.map((e) => (
                        <li
                          key={e.building_id}
                          className="flex flex-col py-1 sm:grid sm:grid-cols-[minmax(0,1fr)_9rem_10rem] sm:items-baseline sm:gap-x-4"
                        >
                          <span className="min-w-0 text-gray-900">
                            {e.building_name}
                            {e.frecuencia !== "mensual" ? (
                              <span className="ml-1.5 text-xs text-gray-400">{e.frecuencia}</span>
                            ) : null}
                          </span>
                          <span className="text-gray-500">
                            {e.tecnico ?? "—"}
                            <span className="sm:hidden">
                              {" · "}
                              <span className={ETIQUETA[e.estado].clase}>
                                {ETIQUETA[e.estado].texto}
                                {e.enPapel ? " en papel" : ""}
                                {e.hechoEl ? ` ${diaCorto(e.hechoEl)}` : ""}
                              </span>
                            </span>
                          </span>
                          <span className={`hidden sm:block ${ETIQUETA[e.estado].clase}`}>
                            {ETIQUETA[e.estado].texto}
                            {e.enPapel ? " en papel" : ""}
                            {e.hechoEl ? ` ${diaCorto(e.hechoEl)}` : ""}
                          </span>
                          {e.enPapel && e.hechoEl && esGerente ? (
                            <form action={quitarEnPapel} className="sm:col-start-3">
                              <input type="hidden" name="building_id" value={e.building_id} />
                              <input type="hidden" name="fecha" value={e.hechoEl} />
                              <button type="submit" className="text-xs text-gray-500 underline hover:text-gray-900">
                                Quitar marca de papel
                              </button>
                            </form>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {fuera.length > 0 ? (
          <p className="text-sm text-gray-500">
            Además, {fuera.length} edificio{fuera.length === 1 ? "" : "s"} con mantenimiento este mes que no
            {fuera.length === 1 ? " está" : " están"} en el plan.
          </p>
        ) : null}
      </div>
    </div>
  );
}
