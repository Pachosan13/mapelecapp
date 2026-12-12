import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPanamaTodayDateString } from "@/lib/dates/panama";
import { formatShortDateLabel } from "@/lib/dates/dateOnly";
import { fetchAllRows } from "@/lib/db/fetchAllRows";
import { getCrewsWithDisplay } from "@/lib/crews/withMembers";
import { formatCrewLabel } from "@/lib/formatters/crewLabel";
import { contarPendientes, estadoPorVisita, type EnvioRegistrado } from "@/lib/envios/pendientes";
import {
  MOTIVO_SIN_ABRIR,
  agruparCaidas,
  mesVecino,
  rangoDelMes,
  referenciaMinutosPorDia,
  resumirPorTecnico,
  tipoDeSistema,
  type VisitaEquipo,
} from "@/lib/equipo/resumen";

export const dynamic = "force-dynamic";

// Equipo del mes (12-dic-2026): lo que hizo cada técnico en el mes, para el gerente de
// mantenimiento. Cuenta por la fecha de la visita (`scheduled_for`). Protegida por
// requireRole(["ops_manager"]) en app/ops/layout.tsx; `report_sends` solo se lee con el
// cliente admin, como en /ops/envios.

const nombreMes = (mes: string) =>
  new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${mes}-15T12:00:00Z`)
  );
const soloMes = (mes: string) =>
  new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", month: "long" }).format(
    new Date(`${mes}-15T12:00:00Z`)
  );
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const duracion = (min: number | null) => {
  if (min === null) return "—";
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
};

type Fila = VisitaEquipo & { building_name: string | null };

export default async function EquipoDelMesPage({
  searchParams,
}: {
  searchParams?: { mes?: string };
}) {
  const hoy = getPanamaTodayDateString();
  const mesActual = hoy.slice(0, 7);
  const pedido = searchParams?.mes && searchParams.mes <= mesActual ? searchParams.mes : null;
  const mes = rangoDelMes(pedido) ? (pedido as string) : mesActual;
  const rango = rangoDelMes(mes)!;

  const supabase = await createClient();
  const [visitasRes, techsRes, crewsRes] = await Promise.all([
    fetchAllRows<{
      id: string;
      building_id: string | null;
      status: string;
      scheduled_for: string;
      started_at: string | null;
      completed_at: string | null;
      completed_by: string | null;
      assigned_tech_user_id: string | null;
      assigned_crew_id: string | null;
      cancel_reason: string | null;
      template: { name: string | null } | null;
      building: { name: string | null } | null;
    }>((desde, hasta) =>
      supabase
        .from("visits")
        .select(
          "id,building_id,status,scheduled_for,started_at,completed_at,completed_by,assigned_tech_user_id,assigned_crew_id,cancel_reason,template:visit_templates(name),building:buildings(name)"
        )
        .gte("scheduled_for", rango.desde)
        .lte("scheduled_for", rango.hasta)
        .order("scheduled_for", { ascending: true })
        .range(desde, hasta)
    ),
    supabase.from("profiles").select("user_id,full_name,home_crew_id,created_at,role"),
    supabase.from("crews").select("id,name"),
  ]);

  const filas: Fila[] = (visitasRes.data ?? []).map((v) => ({
    id: v.id,
    status: v.status,
    scheduled_for: v.scheduled_for,
    started_at: v.started_at,
    completed_at: v.completed_at,
    completed_by: v.completed_by,
    assigned_tech_user_id: v.assigned_tech_user_id,
    assigned_crew_id: v.assigned_crew_id,
    cancel_reason: v.cancel_reason,
    template_name: v.template?.name ?? null,
    building_name: v.building?.name ?? null,
  }));

  const perfiles = (techsRes.data ?? []) as Array<{
    user_id: string;
    full_name: string | null;
    home_crew_id: string | null;
    created_at: string | null;
    role: string | null;
  }>;
  const nombre = new Map(perfiles.map((p) => [p.user_id, p.full_name?.trim() || "Sin nombre"]));
  const cuadrilla = new Map(
    getCrewsWithDisplay(
      (crewsRes.data ?? []) as Array<{ id: string; name: string }>,
      perfiles.filter((p) => p.role === "tech")
    ).map((c) => [c.id, formatCrewLabel(c)])
  );

  const completadas = filas.filter((f) => f.status === "completed");
  const tecnicos = resumirPorTecnico(filas);
  const referenciaDia = referenciaMinutosPorDia(filas);
  const caidas = agruparCaidas(filas);
  const totalCaidas = caidas.reduce((n, g) => n + g.visitas.length, 0);
  const sinAbrir = caidas.find((g) => g.motivo === MOTIVO_SIN_ABRIR)?.visitas.length ?? 0;
  const abiertas = filas.filter((f) => f.status === "in_progress").length;
  const edificios = new Set(
    (visitasRes.data ?? []).filter((v) => v.status === "completed").map((v) => v.building_id)
  ).size;

  const admin = createAdminClient();
  const ids = completadas.map((f) => f.id);
  const envios: EnvioRegistrado[] = [];
  // Por tandas: una lista larga de ids en `in()` revienta el largo de la URL de PostgREST.
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await admin
      .from("report_sends")
      .select("visit_id,status,created_at")
      .in("visit_id", ids.slice(i, i + 150));
    envios.push(...(data ?? []));
  }
  const sinEnviar = contarPendientes(ids, estadoPorVisita(envios));

  const anterior = mesVecino(mes, -1);
  const siguiente = mesVecino(mes, 1);
  const hayVisitas = filas.length > 0;

  return (
    <div className="min-h-screen bg-gray-50/40 px-4 py-6 sm:p-8">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">Equipo del mes</h1>
            <p className="mt-1 text-sm text-gray-500">
              Lo que hizo cada técnico en {nombreMes(mes)}, según la fecha de la visita.
            </p>
          </div>
          <nav className="flex items-center gap-1 text-sm" aria-label="Cambiar de mes">
            <Link
              href={`/ops/equipo?mes=${anterior}`}
              className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-gray-700 hover:bg-gray-50"
            >
              ‹ {capital(soloMes(anterior))}
            </Link>
            {mes < mesActual ? (
              <Link
                href={siguiente === mesActual ? "/ops/equipo" : `/ops/equipo?mes=${siguiente}`}
                className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-gray-700 hover:bg-gray-50"
              >
                {capital(soloMes(siguiente))} ›
              </Link>
            ) : null}
          </nav>
        </div>

        {visitasRes.error ? (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            Error cargando visitas: {(visitasRes.error as { message?: string }).message ?? "desconocido"}
          </div>
        ) : null}

        <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Cifra
            etiqueta="Completadas"
            valor={completadas.length}
            nota={`en ${edificios} edificio${edificios === 1 ? "" : "s"}`}
          />
          <Cifra
            etiqueta="Abiertas sin cerrar"
            valor={abiertas}
            nota={abiertas ? "no generan informe" : "ninguna"}
            href={abiertas ? "/ops/visitas-abiertas" : undefined}
            alerta={abiertas > 0}
          />
          <Cifra
            etiqueta="Se cayeron"
            valor={totalCaidas}
            nota={sinAbrir ? `${sinAbrir} nadie las abrió` : "canceladas"}
            alerta={totalCaidas > 0}
          />
          <Cifra
            etiqueta="Informes sin enviar"
            valor={sinEnviar}
            nota={`de ${completadas.length} completadas`}
            href={sinEnviar ? "/ops/envios" : undefined}
            alerta={sinEnviar > 0}
          />
        </div>

        <section className="mb-8">
          <h2 className="text-sm font-semibold text-gray-900">Por técnico</h2>
          <p className="mb-3 mt-0.5 max-w-3xl text-sm text-gray-500">
            Cada visita completada cuenta para quien la cerró. «En sitio al día» es el tiempo entre
            Iniciar y Completar en un día típico; si abrió varias visitas a la vez, esas horas
            cuentan una sola vez.
            {referenciaDia !== null ? ` Lo típico del equipo: ${duracion(referenciaDia)}.` : ""}
          </p>
          {tecnicos.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white px-5 py-8 text-sm text-gray-500">
              {hayVisitas ? "Nadie ha cerrado visitas este mes." : "No hay visitas este mes."}
            </div>
          ) : (
            <ul className="overflow-hidden rounded-2xl border border-gray-100 bg-white">
              {tecnicos.map((t, i) => (
                <li
                  key={t.userId}
                  className={`grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_9rem_10rem] sm:items-center ${
                    i === 0 ? "" : "border-t border-gray-100"
                  }`}
                >
                  <div className="col-span-2 min-w-0 sm:col-span-1">
                    <div className="font-medium text-gray-900">{nombre.get(t.userId) ?? "Sin nombre"}</div>
                    <div className="mt-0.5 text-sm text-gray-500">
                      {t.porTipo.length
                        ? t.porTipo.map((p) => `${p.tipo} ${p.visitas}`).join(" · ")
                        : "Sin visitas cerradas"}
                    </div>
                    {t.abiertas ? (
                      <Link
                        href="/ops/visitas-abiertas"
                        className="mt-1 inline-block text-sm font-medium text-amber-700 hover:underline"
                      >
                        {t.abiertas} abierta{t.abiertas === 1 ? "" : "s"} sin cerrar →
                      </Link>
                    ) : null}
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">Completadas</div>
                    <div className="text-lg font-semibold tabular-nums text-gray-900">
                      {t.completadas}
                      <span className="ml-1 text-sm font-normal text-gray-500">
                        {t.dias ? `en ${t.dias} día${t.dias === 1 ? "" : "s"}` : ""}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">En sitio al día</div>
                    <div className="text-lg font-semibold tabular-nums text-gray-900">
                      {duracion(t.minutosPorDia)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="text-sm font-semibold text-gray-900">Visitas que se cayeron</h2>
          <p className="mb-3 mt-0.5 text-sm text-gray-500">
            Canceladas este mes, agrupadas por el motivo que se anotó.
          </p>
          {caidas.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white px-5 py-8 text-sm text-gray-500">
              Ninguna.
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white">
              {caidas.map((g, i) => (
                <details key={g.motivo} className={i === 0 ? "" : "border-t border-gray-100"}>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-3.5 hover:bg-gray-50">
                    <span className="text-gray-900">{g.motivo}</span>
                    <span className="text-lg font-semibold tabular-nums text-gray-900">{g.visitas.length}</span>
                  </summary>
                  <ul className="border-t border-gray-100 bg-gray-50/60 px-5 py-2 text-sm">
                    {g.visitas.map((v) => (
                      <li key={v.id} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                        <span className="text-gray-900">
                          {(v as Fila).building_name ?? "Edificio sin nombre"}
                        </span>
                        <span className="text-gray-500">
                          {formatShortDateLabel(v.scheduled_for)} · {tipoDeSistema(v.template_name)} ·{" "}
                          {v.assigned_tech_user_id
                            ? nombre.get(v.assigned_tech_user_id) ?? "Sin nombre"
                            : v.assigned_crew_id
                              ? cuadrilla.get(v.assigned_crew_id) ?? "Cuadrilla"
                              : "Sin asignar"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Cifra({
  etiqueta,
  valor,
  nota,
  href,
  alerta = false,
}: {
  etiqueta: string;
  valor: number;
  nota: string;
  href?: string;
  alerta?: boolean;
}) {
  const cuerpo = (
    <>
      <div className="text-xs font-medium uppercase tracking-wide text-gray-500">{etiqueta}</div>
      <div
        className={`mt-2 text-3xl font-semibold tabular-nums ${alerta ? "text-amber-700" : "text-gray-900"}`}
      >
        {valor}
      </div>
      <div className="mt-1 text-sm text-gray-500">
        {nota}
        {href ? " →" : ""}
      </div>
    </>
  );
  const clase = "block rounded-2xl border border-gray-100 bg-white p-4";
  return href ? (
    <Link href={href} className={`${clase} transition hover:border-gray-200 hover:shadow-sm`}>
      {cuerpo}
    </Link>
  ) : (
    <div className={clase}>{cuerpo}</div>
  );
}
