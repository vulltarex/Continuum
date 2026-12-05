import { useEffect, useId, useMemo, useState } from 'react';
import { ArrowRight, Ban, Boxes, CheckCircle2, CircleAlert, Factory, Info, PackageSearch } from 'lucide-react';
import type { DemoRole, RequestConfig } from '@carbonclear/shared';
import {
  formatEur,
  formValuesFromRequest,
  toSourcingLaunchInput,
  validateSourcingForm,
  type SourcingFormValues,
  type SourcingLaunchInput,
} from './offer-plan-format.js';

/**
 * Initial procurement entry workspace (#16): material catalog, editable operational requirements and
 * launch of autonomous sourcing through the SAME shared workflow as PO #1042 recovery — plus a
 * one-click way back to the pre-seeded PO #1042 recovery. Owned by Claude 1 Pro (Full-Stack Engineer).
 */

export type WorkspaceView = 'procurement' | 'recovery';

interface CatalogMaterial {
  cnCode: string;
  materialSpec: string;
  category?: string;
  supported: boolean;
  unsupportedReason?: string;
}

interface CatalogPreset {
  presetId: string;
  label: string;
  description?: string;
  request: RequestConfig;
}

interface CatalogResponse {
  materials: CatalogMaterial[];
  presets: CatalogPreset[];
  defaultSourcingRequest: RequestConfig;
}

const DESTINATIONS = [
  { value: 'EU-DE-Munich', label: 'Munich, DE (EU)' },
  { value: 'EU-RO-Pitesti', label: 'Pitești, RO (EU)' },
];

/** Segmented control mounted in the TopBar: keeps PO #1042 recovery one click away at all times. */
export function WorkspaceViewSwitcher({ view, onChange, disabled }: { view: WorkspaceView; onChange: (v: WorkspaceView) => void; disabled?: boolean }) {
  const options: Array<{ value: WorkspaceView; label: string }> = [
    { value: 'procurement', label: 'New procurement' },
    { value: 'recovery', label: 'PO #1042 recovery' },
  ];
  return (
    <div role="group" aria-label="Workspace" className="inline-flex rounded-md border border-slate-700 bg-slate-950/60 p-0.5">
      {options.map((o) => {
        const active = o.value === view;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            disabled={disabled && !active}
            onClick={() => onChange(o.value)}
            className={`rounded px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50 ${
              active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export interface ProcurementEntryPanelProps {
  actorRole: DemoRole;
  isStreaming: boolean;
  /** Server-side rejection (e.g. CATALOG_MATERIAL_UNSUPPORTED) surfaced by useCarbonClearRun. */
  serverError?: string | null;
  onLaunchSourcing: (input: SourcingLaunchInput, actorRole: DemoRole) => Promise<void>;
  onOpenRecovery: () => void;
}

export function ProcurementEntryPanel({ actorRole, isStreaming, serverError, onLaunchSourcing, onOpenRecovery }: ProcurementEntryPanelProps) {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedCn, setSelectedCn] = useState<string | null>(null);
  const [values, setValues] = useState<SourcingFormValues | null>(null);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const formId = useId();

  useEffect(() => {
    let cancelled = false;
    fetch('/api/catalog')
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as CatalogResponse;
      })
      .then((data) => {
        if (cancelled) return;
        setCatalog(data);
        setSelectedCn(data.defaultSourcingRequest.cnCode);
        setValues(formValuesFromRequest(data.defaultSourcingRequest));
        setActivePreset(data.presets.find((p) => p.request.id === data.defaultSourcingRequest.id)?.presetId ?? null);
      })
      .catch((err: unknown) => !cancelled && setLoadError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  const material = useMemo(() => catalog?.materials.find((m) => m.cnCode === selectedCn) ?? null, [catalog, selectedCn]);
  const presets = useMemo(() => {
    if (!catalog) return [];
    const base = catalog.defaultSourcingRequest;
    const singleSource: CatalogPreset = {
      presetId: 'hrc-200t-single',
      label: '200 t single-source',
      description: 'One supplier, smaller scheduled call-off',
      request: { ...base, id: 'preset-200', requiredQtyT: 200, maxSuppliers: 1, budgetCents: 17_000_000 },
    };
    return [singleSource, ...catalog.presets];
  }, [catalog]);

  const errors = values ? validateSourcingForm(values) : {};
  const hasErrors = Object.keys(errors).length > 0;
  const unsupported = material !== null && !material.supported;
  const canLaunch = Boolean(values && material?.supported && !hasErrors && !isStreaming);

  const set = <K extends keyof SourcingFormValues>(key: K, raw: string) => {
    setActivePreset(null);
    setValues((v) => (v ? { ...v, [key]: key === 'destinationRegion' || key === 'cnCode' ? raw : Number(raw) } : v));
  };

  const applyPreset = (preset: CatalogPreset) => {
    setActivePreset(preset.presetId);
    setValues(formValuesFromRequest({ ...preset.request, cnCode: selectedCn ?? preset.request.cnCode }));
  };

  const launch = async () => {
    if (!values || !material || !canLaunch) return;
    await onLaunchSourcing(toSourcingLaunchInput({ ...values, cnCode: material.cnCode }, material.materialSpec), actorRole);
  };

  return (
    <section aria-labelledby={`${formId}-title`} className="flex max-h-[664px] flex-col rounded-lg border border-slate-800 bg-slate-900">
      <header className="flex items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
        <div>
          <h2 id={`${formId}-title`} className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <PackageSearch aria-hidden className="h-4 w-4 text-sky-400" /> New procurement
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">Pick a material, set your constraints, let the agent discover and evaluate suppliers.</p>
        </div>
        <span className="shrink-0 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300" title="Synthetic scenario for demonstration — not a real customer, pilot or endorsement">
          Illustrative automotive scenario · synthetic
        </span>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
        {loadError && (
          <p role="alert" className="flex items-center gap-2 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <CircleAlert aria-hidden className="h-4 w-4" /> Material catalog unavailable ({loadError}). Is the API running on :4000?
          </p>
        )}
        {!catalog && !loadError && (
          <div aria-busy="true" aria-label="Loading catalog" className="space-y-2">
            {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded bg-slate-800/70 motion-reduce:animate-none" />)}
          </div>
        )}

        {catalog && values && (
          <>
            {/* Step 1 — material */}
            <fieldset>
              <legend className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">1 · Material</legend>
              <div role="radiogroup" aria-label="Material catalog" className="space-y-1.5">
                {catalog.materials.map((m) => {
                  const checked = m.cnCode === selectedCn;
                  return (
                    <label
                      key={m.cnCode}
                      className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 transition-colors focus-within:outline-2 focus-within:outline-sky-400 ${
                        checked ? (m.supported ? 'border-sky-500/60 bg-sky-500/10' : 'border-slate-600 bg-slate-800/60') : 'border-slate-800 hover:border-slate-700 hover:bg-slate-800/40'
                      }`}
                    >
                      <input type="radio" name={`${formId}-cn`} value={m.cnCode} checked={checked} onChange={() => setSelectedCn(m.cnCode)} className="sr-only" />
                      <span aria-hidden className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${checked ? 'border-sky-400' : 'border-slate-600'}`}>
                        {checked && <span className="h-2 w-2 rounded-full bg-sky-400" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className="font-mono text-xs text-slate-300">CN {m.cnCode}</span>
                          <span className="truncate text-sm text-slate-100">{m.materialSpec}</span>
                        </span>
                        {m.category && <span className="block text-[11px] text-slate-500">{m.category}</span>}
                      </span>
                      {m.supported ? (
                        <span className="flex shrink-0 items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          <CheckCircle2 aria-hidden className="h-3.5 w-3.5" /> Supported · 3 pre-qualified A2A peers
                        </span>
                      ) : (
                        <span className="flex shrink-0 items-center gap-1 rounded bg-slate-700/60 px-2 py-0.5 text-[11px] text-slate-300">
                          <Ban aria-hidden className="h-3.5 w-3.5" /> Not available yet
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
              {unsupported && material && (
                <p role="status" className="mt-2 flex items-start gap-2 rounded border border-slate-600 bg-slate-800/60 px-3 py-2 text-xs text-slate-200">
                  <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
                  <span>
                    <strong className="font-semibold">CN {material.cnCode} is not covered by the pre-qualified supplier network.</strong>{' '}
                    {material.unsupportedReason ?? 'No suppliers are contacted and no offers are shown for this material.'}
                  </span>
                </p>
              )}
            </fieldset>

            {/* Step 2 — requirements */}
            <fieldset disabled={unsupported} className="disabled:opacity-50">
              <legend className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">2 · Requirements</legend>
              <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick presets">
                {presets.map((p) => (
                  <button
                    key={p.presetId}
                    type="button"
                    aria-pressed={activePreset === p.presetId}
                    title={p.description}
                    onClick={() => applyPreset(p)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                      activePreset === p.presetId ? 'border-sky-500/60 bg-sky-500/15 text-sky-200' : 'border-slate-700 text-slate-300 hover:border-slate-600 hover:text-slate-100'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-x-3 gap-y-2.5">
                <NumberField id={`${formId}-qty`} label="Quantity" unit="t" value={values.requiredQtyT} error={errors.requiredQtyT} onChange={(v) => set('requiredQtyT', v)} step={values.lotStepT} />
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-slate-300">Destination</span>
                  <select
                    value={values.destinationRegion}
                    onChange={(e) => set('destinationRegion', e.target.value)}
                    className="h-8 rounded border border-slate-700 bg-slate-950 px-2 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                  >
                    {DESTINATIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                  </select>
                </label>
                <NumberField id={`${formId}-deadline`} label="Deliver by" prefix="Day" value={values.deliveryDeadlineDay} error={errors.deliveryDeadlineDay} onChange={(v) => set('deliveryDeadlineDay', v)} />
                <NumberField id={`${formId}-budget`} label="Budget (incl. est. CBAM)" prefix="€" value={values.budgetEur} error={errors.budgetEur} onChange={(v) => set('budgetEur', v)} step={500} />
                <NumberField id={`${formId}-stock`} label="Stock on hand" unit="t" value={values.initialStockT} error={errors.initialStockT} onChange={(v) => set('initialStockT', v)} />
                <NumberField id={`${formId}-cons`} label="Line consumption" unit="t/day" value={values.dailyConsumptionT} error={errors.dailyConsumptionT} onChange={(v) => set('dailyConsumptionT', v)} />
                <NumberField id={`${formId}-downtime`} label="Downtime cost" prefix="€" unit="/day" value={values.downtimeCostEurPerDay} error={errors.downtimeCostEurPerDay} onChange={(v) => set('downtimeCostEurPerDay', v)} step={1000} />
                <NumberField id={`${formId}-maxsup`} label="Max suppliers" value={values.maxSuppliers} error={errors.maxSuppliers} onChange={(v) => set('maxSuppliers', v)} />
                <NumberField id={`${formId}-lot`} label="Lot step" unit="t" value={values.lotStepT} error={errors.lotStepT} onChange={(v) => set('lotStepT', v)} />
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Budget cap {formatEur(Math.round(values.budgetEur * 100))} · {values.requiredQtyT} t in {values.lotStepT} t lots · line runs {values.dailyConsumptionT} t/day from {values.initialStockT} t on hand.
              </p>
            </fieldset>

            {serverError && (
              <p role="alert" className="flex items-start gap-2 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                <CircleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /> {serverError}
              </p>
            )}
          </>
        )}
      </div>

      <footer className="flex items-center justify-between gap-3 border-t border-slate-800 px-4 py-3">
        <button
          type="button"
          onClick={onOpenRecovery}
          className="flex items-center gap-1.5 rounded px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <Factory aria-hidden className="h-4 w-4" /> Open PO #1042 recovery
        </button>
        <div className="flex items-center gap-3">
          <span className="hidden text-[11px] text-slate-500 xl:inline">Non-binding RFQs only · nothing is purchased without your approval</span>
          <button
            type="button"
            onClick={launch}
            disabled={!canLaunch}
            aria-describedby={unsupported ? undefined : `${formId}-launch-hint`}
            className="flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm transition-colors hover:bg-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {isStreaming ? (
              <>
                <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-950/30 border-t-slate-950 motion-reduce:animate-none" />
                Evaluating…
              </>
            ) : (
              <>
                <Boxes aria-hidden className="h-4 w-4" /> Discover &amp; evaluate suppliers <ArrowRight aria-hidden className="h-4 w-4" />
              </>
            )}
          </button>
          <span id={`${formId}-launch-hint`} className="sr-only">Sends non-binding requests for quotation to pre-qualified suppliers. Nothing is purchased without approval.</span>
        </div>
      </footer>
    </section>
  );
}

function NumberField({
  id,
  label,
  value,
  onChange,
  error,
  unit,
  prefix,
  step,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (raw: string) => void;
  error?: string | undefined;
  unit?: string;
  prefix?: string;
  step?: number;
}) {
  return (
    <div className="flex flex-col gap-1 text-xs">
      <label htmlFor={id} className="text-slate-300">{label}</label>
      <div className={`flex h-8 items-center rounded border bg-slate-950 focus-within:outline-2 focus-within:outline-sky-400 ${error ? 'border-rose-500/70' : 'border-slate-700'}`}>
        {prefix && <span aria-hidden className="pl-2 text-slate-500">{prefix}</span>}
        <input
          id={id}
          type="number"
          inputMode="decimal"
          value={Number.isFinite(value) ? value : ''}
          step={step}
          min={0}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-err` : undefined}
          className="h-full min-w-0 flex-1 bg-transparent px-2 text-sm tabular-nums text-slate-100 outline-none"
        />
        {unit && <span aria-hidden className="pr-2 text-slate-500">{unit}</span>}
      </div>
      {error && <span id={`${id}-err`} className="text-[11px] leading-tight text-rose-300">{error}</span>}
    </div>
  );
}
