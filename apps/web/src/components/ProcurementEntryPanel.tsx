import { useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Factory,
  Handshake,
  Info,
  Lock,
  PackageSearch,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { CarbonClearUiState, DemoRole, RequestConfig } from '@carbonclear/shared';
import {
  formatEur,
  formValuesFromRequest,
  toSourcingLaunchInput,
  validateSourcingForm,
  type SourcingFormValues,
  type SourcingLaunchInput,
} from './offer-plan-format.js';

/**
 * Initial procurement entry workspace (#16): 3-step progressive-disclosure wizard
 * (1. Select Material → 2. Configure Requirements → 3. Review & Launch) + post-launch compact
 * expandable request summary. Uses the exact same shared workflow & API contracts as PO #1042 recovery.
 */

export type WorkspaceView = 'procurement' | 'recovery';

type WizardStep = 1 | 2 | 3;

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

interface DisplayPreset extends CatalogPreset {
  shortTitle: string;
  summaryLine: string;
}

const DESTINATIONS = [
  { value: 'EU-DE-Munich', label: 'Munich, DE (EU)' },
  { value: 'EU-RO-Pitesti', label: 'Pitești, RO (EU)' },
];

const STEPS: ReadonlyArray<{ id: WizardStep; label: string }> = [
  { id: 1, label: 'Select material' },
  { id: 2, label: 'Configure requirements' },
  { id: 3, label: 'Review & launch' },
];

function destinationLabel(value: string): string {
  return DESTINATIONS.find((d) => d.value === value)?.label ?? value;
}

function cleanMaterialName(spec: string): string {
  return spec.replace(/\s*\(.*\)\s*$/, '').trim();
}

function formatPresetCard(preset: CatalogPreset): DisplayPreset {
  const r = preset.request;
  if (preset.presetId === 'hrc-200t-single') {
    return {
      ...preset,
      shortTitle: 'Single-source call-off',
      summaryLine: `${r.requiredQtyT} t · ${formatEur(r.budgetCents)} cap · 1 supplier`,
    };
  }
  if (preset.presetId === 'hrc-500t-continuity') {
    return {
      ...preset,
      shortTitle: 'Continuous line supply',
      summaryLine: `${r.requiredQtyT} t · ${formatEur(r.budgetCents)} cap · ${r.dailyConsumptionT} t/day line`,
    };
  }
  if (preset.presetId === 'hrc-250t-scheduled') {
    return {
      ...preset,
      shortTitle: 'Scheduled replenishment',
      summaryLine: `${r.requiredQtyT} t · ${formatEur(r.budgetCents)} cap · Buyer approval tier`,
    };
  }
  return {
    ...preset,
    shortTitle: preset.label.split('(')[0]?.trim() || preset.label,
    summaryLine: `${r.requiredQtyT} t · ${formatEur(r.budgetCents)} cap · Day ${r.deliveryDeadlineDay}`,
  };
}

/** Segmented control mounted in the TopBar: keeps PO #1042 recovery one click away at all times. */
export function WorkspaceViewSwitcher({ view, onChange, disabled }: { view: WorkspaceView; onChange: (v: WorkspaceView) => void; disabled?: boolean }) {
  const options: Array<{ value: WorkspaceView; label: string }> = [
    { value: 'procurement', label: 'New procurement' },
    { value: 'recovery', label: 'PO #1042 recovery' },
  ];
  return (
    <div role="group" aria-label="Workspace" className="inline-flex rounded-md border border-stone-200 bg-stone-50 p-0.5">
      {options.map((o) => {
        const active = o.value === view;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            disabled={disabled && !active}
            onClick={() => onChange(o.value)}
            className={`rounded px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 ${
              active ? 'bg-stone-100 text-stone-900 shadow-sm' : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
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
  const [step, setStep] = useState<WizardStep>(1);
  const [selectedCn, setSelectedCn] = useState<string | null>(null);
  const [values, setValues] = useState<SourcingFormValues | null>(null);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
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

  const presets: DisplayPreset[] = useMemo(() => {
    if (!catalog) return [];
    const base = catalog.defaultSourcingRequest;
    const singleSource: CatalogPreset = {
      presetId: 'hrc-200t-single',
      label: '200 t single-source',
      description: 'One supplier, smaller scheduled call-off',
      request: { ...base, id: 'preset-200', requiredQtyT: 200, maxSuppliers: 1, budgetCents: 17_000_000 },
    };
    return [singleSource, ...catalog.presets].map(formatPresetCard);
  }, [catalog]);

  const errors = values ? validateSourcingForm(values) : {};
  const hasErrors = Object.keys(errors).length > 0;
  const hasAdvancedErrors = Boolean(
    errors.initialStockT || errors.dailyConsumptionT || errors.downtimeCostEurPerDay || errors.maxSuppliers || errors.lotStepT,
  );
  const unsupported = material !== null && !material.supported;
  const canProceedStep1 = Boolean(values && material?.supported && !isStreaming);
  const canProceedStep2 = Boolean(values && material?.supported && !hasErrors && !isStreaming);
  const canLaunch = canProceedStep2;

  const achizitorLimitCents = catalog?.defaultSourcingRequest.achizitorApprovalLimitCents ?? 20_000_000;

  const set = <K extends keyof SourcingFormValues>(key: K, raw: string) => {
    setActivePreset(null);
    setValues((v) => (v ? { ...v, [key]: key === 'destinationRegion' || key === 'cnCode' ? raw : Number(raw) } : v));
  };

  const applyPreset = (preset: CatalogPreset) => {
    setActivePreset(preset.presetId);
    setValues(formValuesFromRequest({ ...preset.request, cnCode: selectedCn ?? preset.request.cnCode }));
  };

  const goToStep = (target: WizardStep) => {
    if (isStreaming) return;
    if (target === 1) {
      setStep(1);
      return;
    }
    if (target === 2 && canProceedStep1) {
      setStep(2);
      return;
    }
    if (target === 3 && canProceedStep2) {
      setStep(3);
    }
  };

  const launch = async () => {
    if (!values || !material || !canLaunch) return;
    await onLaunchSourcing(toSourcingLaunchInput({ ...values, cnCode: material.cnCode }, material.materialSpec), actorRole);
  };

  const budgetCents = values ? Math.round(values.budgetEur * 100) : 0;
  const impliedMaxPerT = values && values.requiredQtyT > 0 ? Math.round(budgetCents / values.requiredQtyT) : null;
  const bufferDays =
    values && values.dailyConsumptionT > 0 ? Math.floor(values.initialStockT / values.dailyConsumptionT) : null;
  const estimatedApprover = budgetCents > achizitorLimitCents ? 'Aprobator financiar' : 'Achizitor';

  return (
    <section aria-labelledby={`${formId}-title`} className="cc-ui panel proc-wizard-shell flex min-h-0 flex-1 flex-col">
      {/* Header + 3-step progress bar */}
      <header className="border-b border-stone-200/80 bg-white px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80">
              <PackageSearch aria-hidden className="h-4 w-4" />
            </span>
            <div>
              <h2 id={`${formId}-title`} className="text-[15px] font-bold tracking-tight text-stone-900">
                New procurement
              </h2>
              <p className="text-[11.5px] text-stone-500">
                Configure a sourcing request step by step — Continuum finds and negotiates compliant options for your approval.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <span
              className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-700"
              title="Synthetic scenario for demonstration — not a real customer, pilot or endorsement"
            >
              Illustrative · synthetic
            </span>
            <button
              type="button"
              onClick={onOpenRecovery}
              className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-600 transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
            >
              <Factory aria-hidden className="h-3.5 w-3.5" /> PO #1042 recovery
            </button>
          </div>
        </div>

        {/* Step Indicator */}
        <nav aria-label="Procurement steps" className="mt-4">
          <ol className="grid grid-cols-3 gap-2">
            {STEPS.map((s) => {
              const completed = step > s.id;
              const current = step === s.id;
              const reachable = s.id === 1 || (s.id === 2 && canProceedStep1) || (s.id === 3 && canProceedStep2);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={!reachable || isStreaming}
                    aria-current={current ? 'step' : undefined}
                    onClick={() => goToStep(s.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-all ${
                      current
                        ? 'border-emerald-400 bg-emerald-50/70 text-emerald-950 shadow-xs'
                        : completed
                          ? 'border-emerald-200 bg-white text-stone-700 hover:border-emerald-300 hover:bg-emerald-50/40'
                          : 'border-stone-200 bg-stone-50/70 text-stone-400'
                    } disabled:cursor-not-allowed`}
                  >
                    <span
                      aria-hidden
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                        current
                          ? 'bg-emerald-600 text-white'
                          : completed
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-stone-200 text-stone-500'
                      }`}
                    >
                      {completed ? <Check className="h-3 w-3" /> : s.id}
                    </span>
                    <span className="min-w-0 truncate text-[12px] font-semibold">{s.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </header>

      {/* Main wizard canvas — single clean scroll container, zero nested scrollbars */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {loadError && (
          <p role="alert" className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            <CircleAlert aria-hidden className="h-4 w-4 shrink-0" /> Material catalog unavailable ({loadError}). Is the API running on :4000?
          </p>
        )}

        {!catalog && !loadError && (
          <div aria-busy="true" aria-label="Loading catalog" className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-32 animate-pulse rounded-xl bg-stone-100 motion-reduce:animate-none" />
            ))}
          </div>
        )}

        {catalog && values && (
          <div className="proc-step-enter" key={step}>
            {/* ================================================================= */}
            {/* STEP 1 — SELECT MATERIAL                                          */}
            {/* ================================================================= */}
            {step === 1 && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-[14px] font-semibold text-stone-900">Which material do you need to source?</h3>
                  <p className="mt-0.5 text-xs text-stone-500">
                    Choose a material covered by your pre-qualified supplier network to begin configuring delivery and budget constraints.
                  </p>
                </div>

                <div role="radiogroup" aria-label="Material catalog" className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {catalog.materials.map((m) => {
                    const checked = m.cnCode === selectedCn;
                    return (
                      <label
                        key={m.cnCode}
                        className={`group relative flex cursor-pointer flex-col justify-between rounded-xl border p-4 transition-all focus-within:outline-2 focus-within:outline-emerald-500 ${
                          checked
                            ? m.supported
                              ? 'border-emerald-500 bg-emerald-50/50 shadow-sm ring-1 ring-emerald-200'
                              : 'border-stone-400 bg-stone-50'
                            : m.supported
                              ? 'border-stone-200 bg-white hover:border-emerald-300 hover:shadow-xs'
                              : 'border-stone-200/80 bg-stone-50/60 opacity-80 hover:opacity-100'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`${formId}-cn`}
                          value={m.cnCode}
                          checked={checked}
                          onChange={() => setSelectedCn(m.cnCode)}
                          className="sr-only"
                        />
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-stone-600">
                              CN {m.cnCode}
                            </span>
                            <span
                              aria-hidden
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                                checked ? (m.supported ? 'border-emerald-600' : 'border-stone-500') : 'border-stone-300'
                              }`}
                            >
                              {checked && <span className={`h-2 w-2 rounded-full ${m.supported ? 'bg-emerald-600' : 'bg-stone-500'}`} />}
                            </span>
                          </div>
                          <p className="mt-2.5 text-[13.5px] font-semibold leading-snug text-stone-900">
                            {cleanMaterialName(m.materialSpec)}
                          </p>
                          {m.category && <p className="mt-1 text-[11.5px] leading-relaxed text-stone-500">{m.category}</p>}
                        </div>

                        <div className="mt-4 pt-3 border-t border-stone-200/70">
                          {m.supported ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                              <CheckCircle2 aria-hidden className="h-3.5 w-3.5" /> 3 pre-qualified suppliers
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-semibold text-stone-500 ring-1 ring-stone-200">
                              <Ban aria-hidden className="h-3.5 w-3.5" /> Not available yet
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>

                {unsupported && material && (
                  <p role="status" className="flex items-start gap-2.5 rounded-lg border border-stone-300 bg-stone-50 px-4 py-3 text-xs text-stone-700">
                    <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-stone-500" />
                    <span>
                      <strong className="font-semibold text-stone-900">
                        {cleanMaterialName(material.materialSpec)} (CN {material.cnCode}) is not covered by your pre-qualified supplier network yet.
                      </strong>{' '}
                      No suppliers will be contacted and no quotes are fabricated for unavailable materials. Select Hot-Rolled Steel Coil (CN 72083800) to continue.
                    </span>
                  </p>
                )}
              </div>
            )}

            {/* ================================================================= */}
            {/* STEP 2 — CONFIGURE REQUIREMENTS + LIVE SUMMARY                    */}
            {/* ================================================================= */}
            {step === 2 && material && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left: Presets + Core Requirements + Advanced Accordion */}
                <div className="space-y-5 lg:col-span-8">
                  {/* Presets */}
                  <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wider text-stone-500">Quick-start presets</h3>
                      <span className="text-[11px] text-stone-500">Selecting a preset prefills the editable fields below</span>
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="Quick presets">
                      {presets.map((p) => {
                        const isActive = activePreset === p.presetId;
                        return (
                          <button
                            key={p.presetId}
                            type="button"
                            aria-pressed={isActive}
                            title={p.description}
                            onClick={() => applyPreset(p)}
                            className={`flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-all focus-visible:outline-2 focus-visible:outline-emerald-500 ${
                              isActive
                                ? 'border-emerald-500 bg-emerald-50/70 text-emerald-950 ring-1 ring-emerald-200'
                                : 'border-stone-200 bg-white text-stone-700 hover:border-emerald-300 hover:bg-emerald-50/30'
                            }`}
                          >
                            <span className="flex w-full items-center justify-between gap-1 text-[12px] font-semibold leading-tight">
                              <span className="truncate">{p.shortTitle}</span>
                              {isActive && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
                            </span>
                            <span className="mt-1 text-[11px] leading-snug text-stone-500">{p.summaryLine}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Core requirements */}
                  <div>
                    <h3 className="text-[12px] font-semibold uppercase tracking-wider text-stone-500">Core requirements</h3>
                    <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <NumberField
                        id={`${formId}-qty`}
                        label="Quantity"
                        unit="t"
                        value={values.requiredQtyT}
                        error={errors.requiredQtyT}
                        onChange={(v) => set('requiredQtyT', v)}
                        step={values.lotStepT}
                      />
                      <label className="flex flex-col gap-1 text-xs">
                        <span className="font-medium text-stone-700">Destination</span>
                        <select
                          value={values.destinationRegion}
                          onChange={(e) => set('destinationRegion', e.target.value)}
                          className="h-9 rounded-lg border border-stone-200 bg-white px-2.5 text-sm text-stone-900 focus-visible:outline-2 focus-visible:outline-emerald-500"
                        >
                          {DESTINATIONS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <NumberField
                        id={`${formId}-deadline`}
                        label="Delivery deadline"
                        prefix="Day"
                        value={values.deliveryDeadlineDay}
                        error={errors.deliveryDeadlineDay}
                        onChange={(v) => set('deliveryDeadlineDay', v)}
                      />
                      <NumberField
                        id={`${formId}-budget`}
                        label="Commercial budget (incl. est. CBAM)"
                        prefix="€"
                        value={values.budgetEur}
                        error={errors.budgetEur}
                        onChange={(v) => set('budgetEur', v)}
                        step={500}
                      />
                    </div>
                  </div>

                  {/* Expandable Advanced Requirements */}
                  <div className="rounded-xl border border-stone-200 bg-stone-50/50">
                    <button
                      type="button"
                      aria-expanded={advancedOpen || hasAdvancedErrors}
                      onClick={() => setAdvancedOpen((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-stone-700 hover:text-stone-950"
                    >
                      <span className="flex items-center gap-2">
                        <SlidersHorizontal aria-hidden className="h-3.5 w-3.5 text-stone-500" />
                        Advanced requirements
                        <span className="font-normal text-stone-500">
                          (stock {values.initialStockT} t · {values.dailyConsumptionT} t/day · max {values.maxSuppliers} supplier{values.maxSuppliers > 1 ? 's' : ''} · {values.lotStepT} t lots)
                        </span>
                        {hasAdvancedErrors && (
                          <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">Needs attention</span>
                        )}
                      </span>
                      <ChevronDown
                        aria-hidden
                        className={`h-4 w-4 shrink-0 text-stone-500 transition-transform ${advancedOpen || hasAdvancedErrors ? 'rotate-180' : ''}`}
                      />
                    </button>

                    {(advancedOpen || hasAdvancedErrors) && (
                      <div className="space-y-4 border-t border-stone-200/80 bg-white px-4 py-3.5 rounded-b-xl">
                        <div>
                          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-500">Production constraints</p>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <NumberField
                              id={`${formId}-stock`}
                              label="Stock on hand"
                              unit="t"
                              value={values.initialStockT}
                              error={errors.initialStockT}
                              onChange={(v) => set('initialStockT', v)}
                            />
                            <NumberField
                              id={`${formId}-cons`}
                              label="Line consumption"
                              unit="t/day"
                              value={values.dailyConsumptionT}
                              error={errors.dailyConsumptionT}
                              onChange={(v) => set('dailyConsumptionT', v)}
                            />
                            <NumberField
                              id={`${formId}-downtime`}
                              label="Downtime cost"
                              prefix="€"
                              unit="/day"
                              value={values.downtimeCostEurPerDay}
                              error={errors.downtimeCostEurPerDay}
                              onChange={(v) => set('downtimeCostEurPerDay', v)}
                              step={1000}
                            />
                          </div>
                        </div>

                        <div className="border-t border-stone-100 pt-3">
                          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-500">Supplier constraints</p>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <NumberField
                              id={`${formId}-maxsup`}
                              label="Max suppliers"
                              value={values.maxSuppliers}
                              error={errors.maxSuppliers}
                              onChange={(v) => set('maxSuppliers', v)}
                            />
                            <NumberField
                              id={`${formId}-lot`}
                              label="Lot step"
                              unit="t"
                              value={values.lotStepT}
                              error={errors.lotStepT}
                              onChange={(v) => set('lotStepT', v)}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Live Procurement Summary */}
                <aside className="lg:col-span-4">
                  <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">Live procurement summary</p>
                    <p className="mt-2 text-[13.5px] font-semibold text-stone-900">{cleanMaterialName(material.materialSpec)}</p>
                    <p className="font-mono text-[11px] text-stone-500">CN {material.cnCode}</p>

                    <dl className="mt-3.5 space-y-2 border-t border-stone-200/80 pt-3 text-xs">
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500">Order volume</dt>
                        <dd className="font-semibold tabular-nums text-stone-900">
                          {values.requiredQtyT} t ({values.lotStepT} t lots)
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500">Destination</dt>
                        <dd className="font-medium text-stone-900">{destinationLabel(values.destinationRegion)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500">Delivery deadline</dt>
                        <dd className="font-medium tabular-nums text-stone-900">Day {values.deliveryDeadlineDay}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500">Budget cap</dt>
                        <dd className="font-semibold tabular-nums text-stone-900">{formatEur(budgetCents)}</dd>
                      </div>
                      {impliedMaxPerT !== null && Number.isFinite(impliedMaxPerT) && (
                        <div className="flex justify-between gap-2">
                          <dt className="text-stone-500">Implied ceiling</dt>
                          <dd className="tabular-nums text-stone-700">{formatEur(impliedMaxPerT)}/t landed</dd>
                        </div>
                      )}
                      <div className="flex justify-between gap-2 border-t border-stone-200/70 pt-2">
                        <dt className="text-stone-500">Production buffer</dt>
                        <dd className="tabular-nums text-stone-800">
                          {bufferDays !== null ? `${bufferDays}d (${values.initialStockT} t / ${values.dailyConsumptionT} t/d)` : `${values.initialStockT} t (scheduled)`}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500">Split limit</dt>
                        <dd className="text-stone-800">Up to {values.maxSuppliers} supplier{values.maxSuppliers > 1 ? 's' : ''}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500">Approval tier</dt>
                        <dd className="font-medium text-emerald-800">{estimatedApprover}</dd>
                      </div>
                    </dl>
                  </div>
                </aside>
              </div>
            )}

            {/* ================================================================= */}
            {/* STEP 3 — REVIEW & LAUNCH                                          */}
            {/* ================================================================= */}
            {step === 3 && material && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left: Clean structured summary with Edit jumps */}
                <div className="space-y-3.5 lg:col-span-7">
                  <div className="rounded-xl border border-stone-200 bg-white p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">1 · Material</span>
                      <button
                        type="button"
                        onClick={() => setStep(1)}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50"
                      >
                        <Pencil aria-hidden className="h-3 w-3" /> Edit
                      </button>
                    </div>
                    <p className="mt-1.5 text-[14px] font-semibold text-stone-900">{cleanMaterialName(material.materialSpec)}</p>
                    <p className="mt-0.5 text-xs text-stone-500">
                      <span className="font-mono">CN {material.cnCode}</span>
                      {material.category ? ` · ${material.category}` : ''} · 3 pre-qualified suppliers
                    </p>
                  </div>

                  <div className="rounded-xl border border-stone-200 bg-white p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">2 · Configured requirements</span>
                      <button
                        type="button"
                        onClick={() => setStep(2)}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50"
                      >
                        <Pencil aria-hidden className="h-3 w-3" /> Edit
                      </button>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2.5 text-xs">
                      <div>
                        <dt className="text-stone-500">Quantity</dt>
                        <dd className="mt-0.5 font-semibold tabular-nums text-stone-900">{values.requiredQtyT} t</dd>
                      </div>
                      <div>
                        <dt className="text-stone-500">Destination</dt>
                        <dd className="mt-0.5 font-semibold text-stone-900">{destinationLabel(values.destinationRegion)}</dd>
                      </div>
                      <div>
                        <dt className="text-stone-500">Delivery deadline</dt>
                        <dd className="mt-0.5 font-semibold tabular-nums text-stone-900">Day {values.deliveryDeadlineDay}</dd>
                      </div>
                      <div>
                        <dt className="text-stone-500">Commercial budget (incl. est. CBAM)</dt>
                        <dd className="mt-0.5 font-semibold tabular-nums text-stone-900">{formatEur(budgetCents)}</dd>
                      </div>
                      <div>
                        <dt className="text-stone-500">Production profile</dt>
                        <dd className="mt-0.5 tabular-nums text-stone-800">
                          {values.initialStockT} t on hand · {values.dailyConsumptionT} t/day · {formatEur(Math.round(values.downtimeCostEurPerDay * 100))}/day downtime
                        </dd>
                      </div>
                      <div>
                        <dt className="text-stone-500">Supplier constraints</dt>
                        <dd className="mt-0.5 tabular-nums text-stone-800">
                          Max {values.maxSuppliers} supplier{values.maxSuppliers > 1 ? 's' : ''} · {values.lotStepT} t lot steps
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {serverError && (
                    <p role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                      <CircleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /> {serverError}
                    </p>
                  )}
                </div>

                {/* Right: What Continuum will do + Launch CTA */}
                <div className="flex flex-col justify-between rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-5 lg:col-span-5">
                  <div>
                    <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-stone-900">
                      <Sparkles aria-hidden className="h-4 w-4 text-emerald-700" /> What Continuum will do
                    </h3>
                    <ol className="mt-3 space-y-2.5 text-xs text-stone-700">
                      <li className="flex items-start gap-2.5">
                        <Search aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        <span><strong className="font-semibold text-stone-900">Discover suppliers:</strong> request live non-binding quotes from pre-qualified suppliers without exposing your budget or downtime cost.</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <ShieldCheck aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        <span><strong className="font-semibold text-stone-900">Verify compliance:</strong> check EU trade restrictions, melt-and-pour origin evidence, and estimated 2026 CBAM impact.</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Handshake aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        <span><strong className="font-semibold text-stone-900">Negotiate terms:</strong> counteroffer within safe policy guardrails when budget or continuity improvements are available.</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Boxes aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        <span><strong className="font-semibold text-stone-900">Prepare alternatives:</strong> present confirmed, comparable plans ready for your final decision.</span>
                      </li>
                    </ol>
                  </div>

                  <div className="mt-5 space-y-2.5 border-t border-emerald-200/70 pt-4">
                    <button
                      type="button"
                      onClick={() => void launch()}
                      disabled={!canLaunch}
                      className="primary flex w-full items-center justify-center gap-2 rounded-[10px] px-4 py-2.5 text-[13.5px]"
                    >
                      {isStreaming ? (
                        <>
                          <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none" />
                          Finding supplier options…
                        </>
                      ) : (
                        <>
                          Find supplier options <ArrowRight aria-hidden className="h-4 w-4" />
                        </>
                      )}
                    </button>
                    <p className="flex items-start gap-1.5 text-[11px] leading-snug text-stone-600">
                      <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      No purchase order will be created without your explicit human approval.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Consistent wizard footer navigation */}
      {catalog && values && (
        <footer className="flex items-center justify-between gap-3 border-t border-stone-200/80 bg-stone-50/70 px-6 py-3">
          <div>
            {step > 1 ? (
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition-colors hover:border-stone-300 hover:bg-stone-100 disabled:opacity-50"
              >
                <ArrowLeft aria-hidden className="h-3.5 w-3.5" /> Back
              </button>
            ) : (
              <span className="text-[11.5px] text-stone-500">Step 1 of 3 · Select a supported material to continue</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step === 1 && (
              <button
                type="button"
                disabled={!canProceedStep1}
                onClick={() => setStep(2)}
                className="primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
              >
                Continue <ArrowRight aria-hidden className="h-3.5 w-3.5" />
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                disabled={!canProceedStep2}
                onClick={() => setStep(3)}
                className="primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
              >
                Review &amp; launch <ArrowRight aria-hidden className="h-3.5 w-3.5" />
              </button>
            )}
            {step === 3 && (
              <span className="text-[11.5px] text-stone-500">
                Acting as <strong className="font-semibold text-stone-700">{actorRole}</strong>
              </span>
            )}
          </div>
        </footer>
      )}
    </section>
  );
}

/**
 * Compact, expandable request summary shown in the left column AFTER a sourcing run launches,
 * replacing the large 3-step configuration wizard inside the decision dashboard.
 */
export function SourcingRequestSummary({
  state,
  disabled = false,
  onNewRequest,
}: {
  state: CarbonClearUiState;
  disabled?: boolean;
  onNewRequest: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const req = state.request;

  return (
    <section className="cc-ui panel sourcing-summary-card" aria-label="Active procurement request">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-emerald-700">
            <PackageSearch aria-hidden className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-stone-900">
              {cleanMaterialName(req.materialSpec)} · {req.requiredQtyT} t
            </p>
            <p className="truncate text-[11px] text-stone-500">
              <span className="font-mono">CN {req.cnCode}</span> · {formatEur(req.budgetCents)} cap · Day {req.deliveryDeadlineDay} · {destinationLabel(req.destinationRegion)}
            </p>
          </div>
          <ChevronDown
            aria-hidden
            className={`h-4 w-4 shrink-0 text-stone-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onNewRequest}
          title="Configure a new procurement request"
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium text-stone-600 transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-50"
        >
          <Plus aria-hidden className="h-3 w-3" /> New
        </button>
      </div>

      {expanded && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-stone-100 bg-stone-50/50 px-3.5 py-3 text-[11px]">
          <div>
            <dt className="text-stone-500">Destination</dt>
            <dd className="font-medium text-stone-900">{destinationLabel(req.destinationRegion)}</dd>
          </div>
          <div>
            <dt className="text-stone-500">Delivery deadline</dt>
            <dd className="font-medium tabular-nums text-stone-900">Day {req.deliveryDeadlineDay}</dd>
          </div>
          <div>
            <dt className="text-stone-500">Commercial budget</dt>
            <dd className="font-medium tabular-nums text-stone-900">{formatEur(req.budgetCents)} (incl. est. CBAM)</dd>
          </div>
          <div>
            <dt className="text-stone-500">Lot &amp; supplier limit</dt>
            <dd className="font-medium tabular-nums text-stone-900">
              {req.lotStepT} t lots · max {req.maxSuppliers} supplier{req.maxSuppliers > 1 ? 's' : ''}
            </dd>
          </div>
          <div>
            <dt className="text-stone-500">Opening stock &amp; burn</dt>
            <dd className="font-medium tabular-nums text-stone-900">
              {req.initialStockT} t on hand · {req.dailyConsumptionT} t/day
            </dd>
          </div>
          <div>
            <dt className="text-stone-500">Downtime penalty</dt>
            <dd className="font-medium tabular-nums text-stone-900">{formatEur(req.downtimeCostCentsPerDay)}/day</dd>
          </div>
        </dl>
      )}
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
      <label htmlFor={id} className="font-medium text-stone-700">
        {label}
      </label>
      <div
        className={`flex h-9 items-center rounded-lg border bg-white focus-within:outline-2 focus-within:outline-emerald-500 ${
          error ? 'border-rose-400' : 'border-stone-200'
        }`}
      >
        {prefix && (
          <span aria-hidden className="pl-2.5 text-stone-500">
            {prefix}
          </span>
        )}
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
          className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-sm tabular-nums text-stone-900 outline-none"
        />
        {unit && (
          <span aria-hidden className="pr-2.5 text-stone-500">
            {unit}
          </span>
        )}
      </div>
      {error && (
        <span id={`${id}-err`} className="text-[11px] leading-tight text-rose-700">
          {error}
        </span>
      )}
    </div>
  );
}
