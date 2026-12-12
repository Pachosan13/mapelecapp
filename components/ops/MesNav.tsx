import Link from "next/link";
import { mesVecino } from "@/lib/equipo/resumen";

// Cabecera compartida de «Avance del mes» y «Equipo del mes»: pestañas, título y cambio de mes.

const soloMes = (mes: string) => {
  const s = new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", month: "long" }).format(
    new Date(`${mes}-15T12:00:00Z`)
  );
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const nombreMes = (mes: string) =>
  new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${mes}-15T12:00:00Z`)
  );

/** El mes pedido si es válido y no es futuro; si no, el mes en curso. */
export function elegirMes(pedido: string | undefined, mesActual: string): string {
  return pedido && /^\d{4}-(0[1-9]|1[0-2])$/.test(pedido) && pedido <= mesActual ? pedido : mesActual;
}

const PESTANAS = [
  { ruta: "/ops/avance", nombre: "Avance del mes" },
  { ruta: "/ops/equipo", nombre: "Equipo del mes" },
] as const;

export default function MesNav({
  ruta,
  mes,
  mesActual,
  subtitulo,
}: {
  ruta: (typeof PESTANAS)[number]["ruta"];
  mes: string;
  mesActual: string;
  subtitulo: string;
}) {
  const conMes = (r: string, m: string) => (m === mesActual ? r : `${r}?mes=${m}`);
  const anterior = mesVecino(mes, -1);
  const siguiente = mesVecino(mes, 1);
  const boton =
    "rounded-full border border-gray-200 bg-white px-3 py-2.5 text-gray-700 hover:bg-gray-50 sm:py-1.5";
  return (
    <div className="mb-6">
      <nav className="mb-5 flex gap-1 border-b border-gray-200 text-sm" aria-label="Vistas del mes">
        {PESTANAS.map((p) => (
          <Link
            key={p.ruta}
            href={conMes(p.ruta, mes)}
            aria-current={p.ruta === ruta ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 ${
              p.ruta === ruta
                ? "border-gray-900 font-medium text-gray-900"
                : "border-transparent text-gray-500 hover:text-gray-800"
            }`}
          >
            {p.nombre}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            {PESTANAS.find((p) => p.ruta === ruta)!.nombre}
          </h1>
          <p className="mt-1 text-sm text-gray-500">{subtitulo}</p>
        </div>
        <nav className="flex items-center gap-2 text-sm" aria-label="Cambiar de mes">
          <Link href={conMes(ruta, anterior)} className={boton}>
            ‹ {soloMes(anterior)}
          </Link>
          {mes < mesActual ? (
            <Link href={conMes(ruta, siguiente)} className={boton}>
              {soloMes(siguiente)} ›
            </Link>
          ) : null}
        </nav>
      </div>
    </div>
  );
}

export function Cifra({
  etiqueta,
  valor,
  nota,
  href,
  alerta = false,
}: {
  etiqueta: string;
  valor: string | number;
  nota: string;
  href?: string;
  alerta?: boolean;
}) {
  const cuerpo = (
    <>
      <div className="min-h-[2rem] text-xs font-medium uppercase tracking-wide text-gray-500 sm:min-h-0">
        {etiqueta}
      </div>
      <div className={`mt-2 text-3xl font-semibold tabular-nums ${alerta ? "text-amber-700" : "text-gray-900"}`}>
        {valor}
      </div>
      <div className="mt-1 text-sm text-gray-500">
        {nota}
        {href ? " →" : ""}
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
