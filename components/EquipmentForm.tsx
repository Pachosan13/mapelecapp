"use client";

import Link from "next/link";
import { useState } from "react";
import { SYSTEMS, KINDS } from "@/lib/equipment/systems";
import { SISTEMAS_MONOFASICA } from "@/lib/bombas/checklistFilter";

const STARTERS: [string, string][] = [
  ["arrancador_suave", "Arrancador suave"],
  ["variador_frecuencia", "Variador de frecuencia"],
  ["contactor_termica", "Contactor + térmica"],
  ["presion_constante", "Presión constante"],
  ["hidroneumatico", "Hidroneumático"],
];

const inputCls = "w-full rounded border px-3 py-2";

function NumField({
  label,
  name,
  defaultValue,
}: {
  label: string;
  name: string;
  defaultValue?: string;
}) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium">{label}</label>
      <input
        type="number"
        step="any"
        name={name}
        defaultValue={defaultValue}
        className={inputCls}
      />
    </div>
  );
}

export type EquipmentFormDefaults = {
  name: string;
  system: string;
  kind: string;
  manufacturer: string;
  model: string;
  serial: string;
  location: string;
  tag: string;
  notes: string;
  isActive: boolean;
  specs: Record<string, unknown>;
};

export default function EquipmentForm({
  buildingId,
  equipmentId,
  action,
  error,
  cancelHref,
  doneHref,
  saved,
  defaults,
  submitLabel = "Guardar equipo",
}: {
  buildingId: string;
  /** Solo en edición: el server action lo lee para saber qué fila actualizar. */
  equipmentId?: string;
  action: (formData: FormData) => void;
  error?: string;
  cancelHref: string;
  doneHref?: string;
  saved?: boolean;
  defaults?: EquipmentFormDefaults;
  submitLabel?: string;
}) {
  // Equipos creados antes de la migración system/kind traen kind vacío: caen a "bomba".
  const [kind, setKind] = useState(defaults?.kind || "bomba");
  const [system, setSystem] = useState(defaults?.system ?? "");

  const spec = (k: string): string | undefined => {
    const v = defaults?.specs?.[k];
    return v == null ? undefined : String(v);
  };

  return (
    <form action={action} className="max-w-xl space-y-4">
      <input type="hidden" name="building_id" value={buildingId} />
      {equipmentId ? <input type="hidden" name="id" value={equipmentId} /> : null}

      {saved ? (
        <div className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-700">
          ✅ Equipo agregado. Llena el siguiente, o toca &quot;Listo&quot; para volver.
        </div>
      ) : null}

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div>
        <label className="mb-1 block text-sm font-medium">Nombre del equipo</label>
        <input
          type="text"
          name="name"
          required
          defaultValue={defaults?.name}
          placeholder="Ej: Bomba principal #1"
          className={inputCls}
        />
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium">Sistema</label>
        <select
          name="system"
          required
          value={system}
          onChange={(e) => setSystem(e.target.value)}
          className={inputCls}
        >
          <option value="">Selecciona el sistema</option>
          {SYSTEMS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium">Tipo de equipo</label>
        <select
          name="kind"
          required
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          className={inputCls}
        >
          {KINDS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium">Fabricante</label>
        <input
          type="text"
          name="manufacturer"
          defaultValue={defaults?.manufacturer}
          placeholder="Ej: LEO, SPP, FIRETROL"
          className={inputCls}
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium">Modelo</label>
        <input
          type="text"
          name="model"
          defaultValue={defaults?.model}
          placeholder="Ej: LVS 45-6-2"
          className={inputCls}
        />
      </div>

      {/* Datos de placa — cambian según el tipo de equipo */}
      <fieldset className="rounded border bg-gray-50 p-3">
        <legend className="px-1 text-xs font-semibold uppercase text-gray-500">Datos de placa</legend>
        {kind === "bomba" && (
          <div className="grid grid-cols-2 gap-3" key={kind}>
            <NumField label="Potencia (HP)" name="hp" defaultValue={spec("hp")} />
            <NumField label="Voltaje (V)" name="voltage" defaultValue={spec("voltage")} />
            <NumField label="Presión (PSI)" name="pressure_psi" defaultValue={spec("pressure_psi")} />
            <NumField label="Caudal (GPM)" name="flow_gpm" defaultValue={spec("flow_gpm")} />
            {/* Trifásica / monofásica 110 V (William: pluviales 12-dic, todos los sistemas
                14-dic-2026). Ver SISTEMAS_MONOFASICA en lib/bombas/checklistFilter. */}
            {SISTEMAS_MONOFASICA.has(system) && (
              <div className="col-span-2">
                <label className="mb-1 block text-sm font-medium">Alimentación</label>
                <select
                  name="alimentacion"
                  defaultValue={spec("alimentacion") === "110v" ? "110v" : "trifasica"}
                  className={inputCls}
                >
                  <option value="trifasica">Trifásica (L1-L2, L2-L3, L1-L3)</option>
                  <option value="110v">Monofásica 110 V</option>
                </select>
                <span className="mt-1 block text-xs text-gray-500">
                  {system === "achique_pluvial"
                    ? "Si todas las pluviales del edificio son monofásicas, el formato pide solo voltaje, amperaje, check valve y estado del foso (sin sensores ni panel)."
                    : "Si todas las bombas de este sistema en el edificio son monofásicas, el formato pide un solo voltaje y un solo amperaje por bomba."}
                </span>
              </div>
            )}
          </div>
        )}
        {kind === "panel_control" && (
          <div className="grid grid-cols-2 gap-3" key={kind}>
            <div className="col-span-2">
              <label className="mb-1 block text-sm font-medium">Tipo de arranque</label>
              <select
                name="starter_type"
                defaultValue={spec("starter_type") ?? ""}
                className={inputCls}
              >
                <option value="">Selecciona…</option>
                {STARTERS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <NumField label="Potencia" name="power" defaultValue={spec("power")} />
            <NumField label="Voltaje (V)" name="voltage" defaultValue={spec("voltage")} />
          </div>
        )}
        {kind === "generador" && (
          <div className="grid grid-cols-2 gap-3" key={kind}>
            <NumField label="Potencia (KVA)" name="kva" defaultValue={spec("kva")} />
            <NumField label="Potencia real (KW)" name="kw" defaultValue={spec("kw")} />
            <NumField label="Corriente (A)" name="current_a" defaultValue={spec("current_a")} />
            <NumField label="Voltaje (V)" name="voltage" defaultValue={spec("voltage")} />
          </div>
        )}
      </fieldset>

      <div>
        <label className="mb-1 block text-sm font-medium">Serial</label>
        <input
          type="text"
          name="serial"
          defaultValue={defaults?.serial}
          className={inputCls}
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium">Ubicación</label>
        <input
          type="text"
          name="location"
          defaultValue={defaults?.location}
          placeholder="Ej: Sótano 2, cuarto de bombas"
          className={inputCls}
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium">Etiqueta</label>
        <input
          type="text"
          name="tag"
          defaultValue={defaults?.tag}
          className={inputCls}
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium">Notas</label>
        <textarea
          name="notes"
          rows={3}
          defaultValue={defaults?.notes}
          className={inputCls}
        />
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="is_active"
          defaultChecked={defaults ? defaults.isActive : true}
        />
        <span>Activo</span>
      </label>

      <div className="flex flex-wrap gap-3">
        <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">
          {submitLabel}
        </button>
        {doneHref ? (
          <Link href={doneHref} className="rounded bg-slate-600 px-4 py-2 text-white">
            Listo
          </Link>
        ) : null}
        <Link href={cancelHref} className="rounded border px-4 py-2 text-gray-700">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
