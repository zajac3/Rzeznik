import React, { useState, useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Flag,
  Plus,
  X,
  Check,
  Trash2,
  Edit2,
  ChevronDown,
  TrendingUp,
  TrendingDown,
  Minus,
  Scale,
  Ruler,
  Dumbbell,
  Calendar as CalendarIcon,
  FileText,
} from 'lucide-react';
import {
  db,
  createTrainingCycle,
  updateTrainingCycle,
  saveTrainingCycleEndData,
  deleteTrainingCycle,
  calculateEpley1RM,
  type TrainingCycle,
  type TrainingCycleMeasurementSnapshot,
  type TrainingCycleStrengthSnapshot,
  type TrainingCycleSnapshot,
} from '../db/db';
import { formatDateToISO, getTodayISO, parseISODate } from '../utils/dateUtils';

function parseDecimalInput(raw: string): number | undefined {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return undefined;
  const num = Number(normalized);
  if (Number.isNaN(num) || !Number.isFinite(num) || num <= 0) return undefined;
  return Math.round(num * 10) / 10;
}

function formatShortDatePL(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function getCycleDurationDays(startISO: string, endISO: string): number {
  const start = parseISODate(startISO);
  const end = parseISODate(endISO);
  const diffMs = end.getTime() - start.getTime();
  return Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1);
}

function formatSignedDelta(delta: number, unit: string): string {
  const rounded = Math.round(delta * 10) / 10;
  if (rounded > 0) return `+${rounded} ${unit}`;
  if (rounded < 0) return `${rounded} ${unit}`;
  return `0 ${unit}`;
}

export function formatCalendarCycleLabel(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'CYKL';
  const upper = cleaned.toUpperCase();
  if (upper.startsWith('MASA')) return 'MASA';
  if (upper.startsWith('REDUK')) return 'RED';
  if (upper.startsWith('REKOM')) return 'REK';
  if (upper.length <= 5) return upper;
  return upper.slice(0, 4);
}

interface MeasurementDraftRow {
  key: string;
  type_id?: number;
  name: string;
  unit: string;
  valueStr: string;
  startValue?: number;
}

interface StrengthDraftRow {
  key: string;
  exercise_id?: number;
  exercise_name: string;
  weightStr: string;
  repsStr: string;
  startWeight?: number;
  startReps?: number;
}

export interface TrainingCyclesSectionProps {
  cycles: TrainingCycle[];
  openEndModalCycleId?: number | null;
  onClearOpenEndModalCycleId?: () => void;
}

export const TrainingCyclesSection: React.FC<TrainingCyclesSectionProps> = ({
  cycles,
  openEndModalCycleId,
  onClearOpenEndModalCycleId,
}) => {
  const todayISO = getTodayISO();

  const exercises =
    useLiveQuery(async () => {
      const list = await db.exercises.toArray();
      return list.sort((a, b) => a.name.localeCompare(b.name, 'pl'));
    }, []) ?? [];

  const measurementTypes =
    useLiveQuery(async () => {
      return await db.measurementTypes.orderBy('created_at').toArray();
    }, []) ?? [];

  const latestBodyWeight = useLiveQuery(async () => {
    const all = await db.bodyWeights.orderBy('date').toArray();
    return all.length > 0 ? all[all.length - 1] : undefined;
  }, []);

  // Rozwinięte karty cykli
  const [expandedCycleIds, setExpandedCycleIds] = useState<Set<number>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Modal tworzenia / edycji cyklu
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingCycle, setEditingCycle] = useState<TrainingCycle | null>(null);

  // Modal wprowadzania danych końcowych
  const [endDataModalCycle, setEndDataModalCycle] = useState<TrainingCycle | null>(null);

  // Obsługa otwarcia modala końcowego z zewnątrz (np. po kliknięciu dnia zakończenia w kalendarzu)
  useEffect(() => {
    if (!openEndModalCycleId) return;
    const found = cycles.find((c) => c.id === openEndModalCycleId);
    if (found) {
      setEndDataModalCycle(found);
      if (found.id) {
        setExpandedCycleIds((prev) => new Set(prev).add(found.id!));
      }
    }
    onClearOpenEndModalCycleId?.();
  }, [openEndModalCycleId, cycles, onClearOpenEndModalCycleId]);

  const toggleCycleCollapse = (id: number) => {
    setExpandedCycleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleOpenCreate = () => {
    setEditingCycle(null);
    setIsFormModalOpen(true);
  };

  const handleOpenEdit = (cycle: TrainingCycle) => {
    setEditingCycle(cycle);
    setIsFormModalOpen(true);
  };

  const handleDeleteCycle = async (id: number) => {
    await deleteTrainingCycle(id);
    setConfirmDeleteId(null);
  };

  return (
    <div className="space-y-3 pt-2">
      {/* Nagłówek sekcji Cykle */}
      <div className="flex items-center justify-between px-1">
        <div>
          <h3 className="text-base sm:text-lg font-bold text-white tracking-wider uppercase whitespace-nowrap">
            Cykle treningowe
          </h3>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
          className="flex items-center gap-1.5 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider rounded-none px-3.5 sm:px-4 py-2 text-xs shadow-none cursor-pointer shrink-0 ml-2"
        >
          <span className="text-base font-bold leading-none">+</span>
          <span>Dodaj</span>
        </button>
      </div>

      {/* Lista cykli */}
      {cycles.length === 0 ? (
        <div className="rounded-none bg-gradient-to-b from-zinc-900 to-zinc-950 p-6 text-center border-2 border-zinc-800 shadow-none">
          <p className="text-sm font-semibold text-zinc-300">Brak zdefiniowanych cykli</p>
        </div>
      ) : (
        cycles.map((cycle) => {
          if (!cycle.id) return null;
          const isExpanded = expandedCycleIds.has(cycle.id);
          const isConfirmingDelete = confirmDeleteId === cycle.id;
          const hasEndData = Boolean(cycle.end_data);
          const isEndReached = todayISO >= cycle.end_date;
          const isBeforeStart = todayISO < cycle.start_date;

          const totalDays = getCycleDurationDays(cycle.start_date, cycle.end_date);
          const elapsedDays = (() => {
            if (isBeforeStart) return 0;
            if (todayISO >= cycle.end_date) return totalDays;
            return getCycleDurationDays(cycle.start_date, todayISO);
          })();
          const progressPct = Math.min(100, Math.max(0, Math.round((elapsedDays / totalDays) * 100)));
          const remainingDays =
            hasEndData || isEndReached
              ? 0
              : isBeforeStart
              ? totalDays
              : Math.max(0, totalDays - elapsedDays);

          return (
            <div
              key={cycle.id}
              className="rounded-none bg-gradient-to-b from-[#141417] via-[#0e0e11] to-[#08080a] p-4 sm:p-5 border-2 border-zinc-700/80 shadow-lg shadow-black/50"
            >
              {/* Header karty cyklu */}
              <div
                onClick={() => toggleCycleCollapse(cycle.id!)}
                className="flex items-center justify-between gap-2 select-none group cursor-pointer outline-none focus:outline-none"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm sm:text-base font-bold text-white tracking-wider uppercase truncate group-hover:text-red-400">
                      {cycle.name}
                    </h4>

                    {hasEndData ? (
                      <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-950/80 border border-emerald-700/80 text-emerald-300">
                        Zakończony
                      </span>
                    ) : isEndReached ? (
                      <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-950/80 border border-emerald-600/80 text-emerald-300">
                        Wpisz dane końcowe
                      </span>
                    ) : isBeforeStart ? (
                      <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-zinc-900 border border-zinc-700 text-zinc-400">
                        Zaplanowany
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2 mt-1 text-[11px] text-zinc-400 font-medium tabular-nums flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 bg-red-500 inline-block" />
                      <span>{formatShortDatePL(cycle.start_date)}</span>
                    </span>
                    <span className="text-zinc-600">→</span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 bg-emerald-500 inline-block" />
                      <span>{formatShortDatePL(cycle.end_date)}</span>
                    </span>
                  </div>
                </div>

                {/* Akcje po prawej */}
                <div
                  className="flex items-center gap-1.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(cycle)}
                    className="flex items-center justify-center rounded-none border border-zinc-800 bg-black px-2 py-1 text-xs text-zinc-400 hover:border-zinc-600 hover:text-white cursor-pointer"
                    title="Edytuj cykl"
                    aria-label="Edytuj cykl"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDeleteId((prev) => (prev === cycle.id ? null : cycle.id!))
                    }
                    className={`flex items-center justify-center rounded-none border px-2 py-1 text-xs cursor-pointer ${
                      isConfirmingDelete
                        ? 'border-red-700 bg-red-950/60 text-rose-300'
                        : 'border-zinc-800 bg-black text-zinc-400 hover:border-red-900 hover:text-rose-400'
                    }`}
                    title="Usuń cykl"
                    aria-label="Usuń cykl"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCycleCollapse(cycle.id!)}
                    className="flex items-center justify-center h-7 w-7 rounded-none border border-zinc-800 bg-black text-zinc-400 hover:text-white hover:border-zinc-700 cursor-pointer select-none shrink-0 outline-none focus:outline-none"
                    title={isExpanded ? 'Zwiń cykl' : 'Rozwiń cykl'}
                    aria-label={isExpanded ? 'Zwiń cykl' : 'Rozwiń cykl'}
                  >
                    <ChevronDown
                      className={`h-4 w-4 transition-transform duration-200 ${
                        isExpanded ? 'rotate-0 text-red-500' : '-rotate-90 text-zinc-300'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Potwierdzenie usunięcia */}
              {isConfirmingDelete && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 p-2.5 bg-black/80 border border-red-900/70"
                >
                  <span className="text-xs font-medium text-zinc-200">
                    Usunąć cykl <strong className="text-white uppercase">{cycle.name}</strong>?
                  </span>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => handleDeleteCycle(cycle.id!)}
                      className="rounded-none bg-red-700 hover:bg-red-600 px-2.5 py-1 text-xs font-bold text-white uppercase cursor-pointer"
                    >
                      Tak, usuń
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-none bg-black border border-zinc-800 px-2.5 py-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
                    >
                      Anuluj
                    </button>
                  </div>
                </div>
              )}

              {/* Alert w dniu zakończenia cyklu (widoczny od razu jeśli brak danych końcowych) */}
              {isEndReached && !hasEndData && (
                <div className="mt-3 p-3 bg-gradient-to-r from-emerald-950/60 via-zinc-950 to-black border border-emerald-600/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="text-xs text-emerald-200">
                    <span className="font-bold uppercase tracking-wider block text-emerald-300">
                      Koniec cyklu ({formatShortDatePL(cycle.end_date)})
                    </span>
                    <span className="text-[11px] text-zinc-300">
                      Wprowadź dane końcowe, aby zobaczyć porównanie i progres z całego cyklu.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEndDataModalCycle(cycle);
                      setExpandedCycleIds((prev) => new Set(prev).add(cycle.id!));
                    }}
                    style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
                    className="shrink-0 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider px-3.5 py-2 text-[11px] cursor-pointer text-center"
                  >
                    Wprowadź dane końcowe
                  </button>
                </div>
              )}

              {/* Rozwinięta zawartość cyklu */}
              {isExpanded && (
                <div className="mt-3 space-y-3.5">
                  <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800/90 to-transparent" />

                  {/* Pasek postępu czasu trwania cyklu */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      <span>
                        Pozostało: {remainingDays} {remainingDays === 1 ? 'dzień' : 'dni'}
                      </span>
                      <span className="text-zinc-300 tabular-nums">{progressPct}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-black border border-zinc-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          hasEndData || isEndReached
                            ? 'bg-emerald-500'
                            : 'bg-gradient-to-r from-red-700 to-red-500'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Notatka do cyklu */}
                  {cycle.notes && (
                    <div className="bg-black/50 border border-zinc-800/80 p-2.5 flex items-start gap-2">
                      <FileText className="h-3.5 w-3.5 text-zinc-500 shrink-0 mt-0.5" />
                      <p className="text-xs text-zinc-300 whitespace-pre-wrap leading-relaxed">
                        {cycle.notes}
                      </p>
                    </div>
                  )}

                  {/* WIDOK PORÓWNANIA (GDY DANE KOŃCOWE SĄ JUŻ ZAPISANE) */}
                  {hasEndData && cycle.end_data ? (
                    <CycleComparisonBlock
                      cycle={cycle}
                      endData={cycle.end_data}
                      onEditEndData={() => setEndDataModalCycle(cycle)}
                    />
                  ) : (
                    /* WIDOK DANYCH POCZĄTKOWYCH (PRZED ZAKOŃCZENIEM) */
                    <div className="space-y-3">
                      <div className="relative -mx-2 sm:-mx-2.5 px-4 sm:px-5 py-3 bg-black/40 space-y-3">
                        <div className="text-[11px] font-bold text-red-400 uppercase tracking-wider">
                          Dane początkowe ({formatShortDatePL(cycle.start_data.date)})
                        </div>

                        {/* Masa początkowa */}
                        <div className="flex items-center justify-between py-1.5 border-b border-zinc-800/70">
                          <span className="flex items-center gap-1.5 text-xs text-zinc-400">
                            <Scale className="h-3.5 w-3.5 text-zinc-500" />
                            <span>Masa ciała</span>
                          </span>
                          <span className="text-sm font-bold text-white tabular-nums">
                            {cycle.start_data.body_weight !== undefined
                              ? `${cycle.start_data.body_weight} kg`
                              : '—'}
                          </span>
                        </div>

                        {/* Obwody początkowe */}
                        {cycle.start_data.measurements.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="flex items-center gap-1.5 text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
                              <Ruler className="h-3.5 w-3.5 text-zinc-500" />
                              <span>Obwody</span>
                            </span>
                            <div className="grid grid-cols-2 gap-1.5">
                              {cycle.start_data.measurements.map((m, i) => (
                                <div
                                  key={`${m.name}-${i}`}
                                  className="flex items-center justify-between bg-black/70 border border-zinc-800/80 px-2.5 py-1.5 text-xs"
                                >
                                  <span className="text-zinc-300 truncate pr-2">{m.name}</span>
                                  <span className="font-bold text-white tabular-nums shrink-0">
                                    {m.value} {m.unit}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Wyniki siłowe początkowe */}
                        {cycle.start_data.strength_results.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="flex items-center gap-1.5 text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
                              <Dumbbell className="h-3.5 w-3.5 text-zinc-500" />
                              <span>Wyniki siłowe</span>
                            </span>
                            <div className="space-y-1">
                              {cycle.start_data.strength_results.map((sr, i) => (
                                <div
                                  key={`${sr.exercise_name}-${i}`}
                                  className="flex items-center justify-between bg-black/70 border border-zinc-800/80 px-2.5 py-1.5 text-xs"
                                >
                                  <span className="text-zinc-200 font-semibold uppercase truncate pr-2">
                                    {sr.exercise_name}
                                  </span>
                                  <span className="font-bold text-white tabular-nums shrink-0">
                                    {sr.weight} kg
                                    {sr.reps && sr.reps > 1 ? ` × ${sr.reps}` : ''}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setEndDataModalCycle(cycle)}
                        className="flex w-full items-center justify-center gap-2 rounded-none border border-dashed border-zinc-700 bg-black/50 hover:bg-black/80 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:border-red-700 hover:text-white transition-colors cursor-pointer"
                      >
                        <Flag className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Wprowadź dane końcowe i porównaj</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}

      {/* MODAL TWORZENIA / EDYCJI CYKLU */}
      {isFormModalOpen && (
        <TrainingCycleFormModal
          isOpen={isFormModalOpen}
          initialCycle={editingCycle}
          exercises={exercises}
          measurementTypes={measurementTypes}
          latestWeight={latestBodyWeight?.weight}
          onClose={() => {
            setIsFormModalOpen(false);
            setEditingCycle(null);
          }}
          onSaved={(savedId) => {
            setExpandedCycleIds((prev) => new Set(prev).add(savedId));
            setIsFormModalOpen(false);
            setEditingCycle(null);
          }}
        />
      )}

      {/* MODAL WPROWADZANIA DANYCH KOŃCOWYCH CYKLU */}
      {endDataModalCycle && (
        <TrainingCycleEndDataModal
          cycle={endDataModalCycle}
          exercises={exercises}
          measurementTypes={measurementTypes}
          latestWeight={latestBodyWeight?.weight}
          onClose={() => setEndDataModalCycle(null)}
          onSaved={() => {
            if (endDataModalCycle.id) {
              setExpandedCycleIds((prev) => new Set(prev).add(endDataModalCycle.id!));
            }
            setEndDataModalCycle(null);
          }}
        />
      )}
    </div>
  );
};

// --- WIDOK PORÓWNANIA POCZĄTEK VS KONIEC CYKLU ---
interface CycleComparisonBlockProps {
  cycle: TrainingCycle;
  endData: TrainingCycleSnapshot;
  onEditEndData: () => void;
}

const CycleComparisonBlock: React.FC<CycleComparisonBlockProps> = ({
  cycle,
  endData,
  onEditEndData,
}) => {
  const start = cycle.start_data;

  // 1. Porównanie masy ciała
  const startW = start.body_weight;
  const endW = endData.body_weight;
  const weightDelta =
    startW !== undefined && endW !== undefined ? Math.round((endW - startW) * 10) / 10 : null;
  const weightPct =
    weightDelta !== null && startW && startW > 0
      ? Math.round((weightDelta / startW) * 1000) / 10
      : null;

  // 2. Zestawienie obwodów (dopasowanie po nazwie)
  const measurementComparisons = useMemo(() => {
    const endMap = new Map<string, TrainingCycleMeasurementSnapshot>();
    for (const m of endData.measurements) {
      endMap.set(m.name.trim().toLowerCase(), m);
    }

    const usedKeys = new Set<string>();
    const rows: Array<{
      name: string;
      unit: string;
      startVal?: number;
      endVal?: number;
      delta: number | null;
    }> = [];

    for (const sm of start.measurements) {
      const key = sm.name.trim().toLowerCase();
      usedKeys.add(key);
      const em = endMap.get(key);
      const delta = em !== undefined ? Math.round((em.value - sm.value) * 10) / 10 : null;
      rows.push({
        name: sm.name,
        unit: em?.unit || sm.unit || 'cm',
        startVal: sm.value,
        endVal: em?.value,
        delta,
      });
    }

    for (const em of endData.measurements) {
      const key = em.name.trim().toLowerCase();
      if (usedKeys.has(key)) continue;
      rows.push({
        name: em.name,
        unit: em.unit || 'cm',
        startVal: undefined,
        endVal: em.value,
        delta: null,
      });
    }

    return rows;
  }, [start.measurements, endData.measurements]);

  // 3. Zestawienie wyników siłowych (dopasowanie po exercise_id lub nazwie)
  const strengthComparisons = useMemo(() => {
    const getKey = (sr: TrainingCycleStrengthSnapshot) =>
      sr.exercise_id ? `id:${sr.exercise_id}` : `name:${sr.exercise_name.trim().toLowerCase()}`;

    const endMap = new Map<string, TrainingCycleStrengthSnapshot>();
    for (const sr of endData.strength_results) {
      endMap.set(getKey(sr), sr);
    }

    const usedKeys = new Set<string>();
    const rows: Array<{
      name: string;
      startItem?: TrainingCycleStrengthSnapshot;
      endItem?: TrainingCycleStrengthSnapshot;
      weightDelta: number | null;
      pctChange: number | null;
      e1rmStart?: number;
      e1rmEnd?: number;
      e1rmDelta: number | null;
    }> = [];

    const buildRow = (
      s?: TrainingCycleStrengthSnapshot,
      e?: TrainingCycleStrengthSnapshot
    ) => {
      const weightDelta =
        s && e ? Math.round((e.weight - s.weight) * 10) / 10 : null;
      const pctChange =
        weightDelta !== null && s && s.weight > 0
          ? Math.round((weightDelta / s.weight) * 1000) / 10
          : null;
      const sReps = s?.reps && s.reps > 1 ? s.reps : 1;
      const eReps = e?.reps && e.reps > 1 ? e.reps : 1;
      const e1rmStart = s ? calculateEpley1RM(s.weight, sReps) : undefined;
      const e1rmEnd = e ? calculateEpley1RM(e.weight, eReps) : undefined;
      const e1rmDelta =
        e1rmStart !== undefined && e1rmEnd !== undefined
          ? Math.round((e1rmEnd - e1rmStart) * 10) / 10
          : null;

      return {
        name: e?.exercise_name || s?.exercise_name || 'Ćwiczenie',
        startItem: s,
        endItem: e,
        weightDelta,
        pctChange,
        e1rmStart,
        e1rmEnd,
        e1rmDelta,
      };
    };

    for (const ss of start.strength_results) {
      const key = getKey(ss);
      usedKeys.add(key);
      const es = endMap.get(key);
      rows.push(buildRow(ss, es));
    }

    for (const es of endData.strength_results) {
      const key = getKey(es);
      if (usedKeys.has(key)) continue;
      rows.push(buildRow(undefined, es));
    }

    return rows;
  }, [start.strength_results, endData.strength_results]);

  return (
    <div className="space-y-3">
      <div className="relative -mx-2 sm:-mx-2.5 px-4 sm:px-5 py-3 bg-black/40 space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider">
            Porównanie: Początek vs Koniec
          </span>
        </div>

        {/* MASA CIAŁA */}
        <div className="bg-black/65 border border-zinc-800/90 p-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
              <Scale className="h-3.5 w-3.5 text-red-500" />
              <span>Masa ciała</span>
            </span>
            {weightDelta !== null && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums ${
                  weightDelta > 0
                    ? 'text-emerald-400'
                    : weightDelta < 0
                    ? 'text-sky-400'
                    : 'text-zinc-400'
                }`}
              >
                {weightDelta > 0 ? (
                  <TrendingUp className="h-3.5 w-3.5" />
                ) : weightDelta < 0 ? (
                  <TrendingDown className="h-3.5 w-3.5" />
                ) : (
                  <Minus className="h-3.5 w-3.5" />
                )}
                <span>{formatSignedDelta(weightDelta, 'kg')}</span>
                {weightPct !== null && (
                  <span className="text-[10px] opacity-80">
                    ({weightPct > 0 ? `+${weightPct}` : weightPct}%)
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 text-xs tabular-nums">
            <div className="bg-zinc-950/90 border border-zinc-800/70 px-2.5 py-1.5">
              <span className="block text-[10px] text-zinc-500 uppercase">Początek</span>
              <span className="font-bold text-zinc-200">
                {startW !== undefined ? `${startW} kg` : '—'}
              </span>
            </div>
            <div className="bg-zinc-950/90 border border-zinc-800/70 px-2.5 py-1.5">
              <span className="block text-[10px] text-zinc-500 uppercase">Koniec</span>
              <span className="font-bold text-white">
                {endW !== undefined ? `${endW} kg` : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* PROGRES OBWODÓW */}
        {measurementComparisons.length > 0 && (
          <div className="space-y-1.5">
            <span className="flex items-center gap-1.5 text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
              <Ruler className="h-3.5 w-3.5 text-red-500" />
              <span>Progres obwodów</span>
            </span>

            <div className="border border-zinc-800/90 divide-y divide-zinc-800/70 bg-black/65">
              {measurementComparisons.map((row, idx) => (
                <div
                  key={`${row.name}-${idx}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-bold text-zinc-200 uppercase block truncate">
                      {row.name}
                    </span>
                    <span className="text-[11px] text-zinc-400 tabular-nums">
                      {row.startVal !== undefined ? `${row.startVal} ${row.unit}` : '—'} →{' '}
                      <strong className="text-zinc-100">
                        {row.endVal !== undefined ? `${row.endVal} ${row.unit}` : '—'}
                      </strong>
                    </span>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    {row.delta !== null ? (
                      <span
                        className={`inline-flex items-center gap-1 font-bold text-xs px-1.5 py-0.5 border ${
                          row.delta > 0
                            ? 'text-emerald-300 bg-emerald-950/60 border-emerald-800/80'
                            : row.delta < 0
                            ? 'text-sky-300 bg-sky-950/60 border-sky-800/80'
                            : 'text-zinc-400 bg-zinc-900 border-zinc-800'
                        }`}
                      >
                        {row.delta > 0 ? '▲' : row.delta < 0 ? '▼' : '■'}{' '}
                        {formatSignedDelta(row.delta, row.unit)}
                      </span>
                    ) : (
                      <span className="text-[11px] text-zinc-500">Nowy wpis</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* PROGRES WYNIKÓW SIŁOWYCH */}
        {strengthComparisons.length > 0 && (
          <div className="space-y-1.5">
            <span className="flex items-center gap-1.5 text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
              <Dumbbell className="h-3.5 w-3.5 text-red-500" />
              <span>Progres wyników siłowych</span>
            </span>

            <div className="border border-zinc-800/90 divide-y divide-zinc-800/70 bg-black/65">
              {strengthComparisons.map((row, idx) => {
                const startReps = row.startItem?.reps;
                const endReps = row.endItem?.reps;
                const repsChanged =
                  row.startItem &&
                  row.endItem &&
                  (startReps || 1) !== (endReps || 1);

                const primaryDelta = repsChanged ? row.e1rmDelta : row.weightDelta;
                const deltaUp = primaryDelta !== null && primaryDelta > 0;
                const deltaDown = primaryDelta !== null && primaryDelta < 0;

                return (
                  <div
                    key={`${row.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-bold text-white uppercase block truncate">
                        {row.name}
                      </span>
                      <span className="text-[11px] text-zinc-400 tabular-nums">
                        {row.startItem
                          ? `${row.startItem.weight} kg${
                              row.startItem.reps && row.startItem.reps > 1
                                ? ` × ${row.startItem.reps}`
                                : ''
                            }`
                          : '—'}{' '}
                        →{' '}
                        <strong className="text-zinc-100">
                          {row.endItem
                            ? `${row.endItem.weight} kg${
                                row.endItem.reps && row.endItem.reps > 1
                                  ? ` × ${row.endItem.reps}`
                                  : ''
                              }`
                            : '—'}
                        </strong>
                      </span>
                    </div>

                    <div className="shrink-0 text-right tabular-nums">
                      {row.weightDelta !== null ? (
                        <div className="flex flex-col items-end gap-0.5">
                          <span
                            className={`inline-flex items-center gap-1 font-bold text-xs px-1.5 py-0.5 border ${
                              deltaUp
                                ? 'text-emerald-300 bg-emerald-950/60 border-emerald-800/80'
                                : deltaDown
                                ? 'text-rose-300 bg-rose-950/60 border-rose-800/80'
                                : 'text-zinc-300 bg-zinc-900 border-zinc-800'
                            }`}
                          >
                            {deltaUp ? '▲' : deltaDown ? '▼' : '■'}{' '}
                            {repsChanged && row.e1rmDelta !== null
                              ? `${formatSignedDelta(row.e1rmDelta, 'kg')} (1RM)`
                              : formatSignedDelta(row.weightDelta, 'kg')}
                          </span>
                          {!repsChanged && row.pctChange !== null && (
                            <span className="text-[10px] text-zinc-400">
                              {row.pctChange > 0 ? `+${row.pctChange}%` : `${row.pctChange}%`}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-zinc-500">Nowy wynik</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={onEditEndData}
        className="flex w-full items-center justify-center gap-2 rounded-none border border-zinc-800 bg-black/50 hover:bg-black/80 py-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:border-zinc-600 hover:text-white transition-colors cursor-pointer"
      >
        <Edit2 className="h-3.5 w-3.5 text-zinc-400" />
        <span>Edytuj dane końcowe</span>
      </button>
    </div>
  );
};

// --- MODAL TWORZENIA / EDYCJI CYKLU ---
interface TrainingCycleFormModalProps {
  isOpen: boolean;
  initialCycle: TrainingCycle | null;
  exercises: Array<{ id?: number; name: string; muscle_group: string }>;
  measurementTypes: Array<{ id?: number; name: string; unit: string }>;
  latestWeight?: number;
  onClose: () => void;
  onSaved: (cycleId: number) => void;
}

const TrainingCycleFormModal: React.FC<TrainingCycleFormModalProps> = ({
  isOpen,
  initialCycle,
  exercises,
  measurementTypes,
  latestWeight,
  onClose,
  onSaved,
}) => {
  const todayISO = getTodayISO();

  const [name, setName] = useState<string>(() => initialCycle?.name ?? '');
  const [startDate, setStartDate] = useState<string>(() => initialCycle?.start_date ?? todayISO);
  const [endDate, setEndDate] = useState<string>(() => {
    if (initialCycle?.end_date) return initialCycle.end_date;
    const d = parseISODate(todayISO);
    d.setDate(d.getDate() + 56);
    return formatDateToISO(d);
  });
  const [weightStr, setWeightStr] = useState<string>(() =>
    initialCycle?.start_data.body_weight !== undefined
      ? String(initialCycle.start_data.body_weight)
      : ''
  );
  const [notes, setNotes] = useState<string>(() => initialCycle?.notes ?? '');

  const [measurements, setMeasurements] = useState<MeasurementDraftRow[]>(() => {
    if (initialCycle) {
      return initialCycle.start_data.measurements.map((m, i) => ({
        key: `init-m-${i}`,
        type_id: m.type_id,
        name: m.name,
        unit: m.unit || 'cm',
        valueStr: String(m.value),
      }));
    }
    return measurementTypes.map((mt, i) => ({
      key: `mt-${mt.id ?? i}`,
      type_id: mt.id,
      name: mt.name,
      unit: mt.unit || 'cm',
      valueStr: '',
    }));
  });

  const [strengthResults, setStrengthResults] = useState<StrengthDraftRow[]>(() => {
    if (initialCycle) {
      return initialCycle.start_data.strength_results.map((sr, i) => ({
        key: `init-s-${i}`,
        exercise_id: sr.exercise_id,
        exercise_name: sr.exercise_name,
        weightStr: String(sr.weight),
        repsStr: sr.reps && sr.reps > 1 ? String(sr.reps) : '',
      }));
    }
    return [];
  });

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleAddMeasurementRow = () => {
    setMeasurements((prev) => [
      ...prev,
      {
        key: `custom-m-${Date.now()}-${Math.random()}`,
        name: '',
        unit: 'cm',
        valueStr: '',
      },
    ]);
  };

  const handleAddStrengthRow = () => {
    const firstEx = exercises[0];
    setStrengthResults((prev) => [
      ...prev,
      {
        key: `sr-${Date.now()}-${Math.random()}`,
        exercise_id: firstEx?.id,
        exercise_name: firstEx?.name || '',
        weightStr: '',
        repsStr: '',
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('Podaj nazwę cyklu (np. Masa, Redukcja, Rekompozycja).');
      return;
    }
    if (!startDate || !endDate) {
      setErrorMsg('Wybierz datę rozpoczęcia oraz zakończenia cyklu.');
      return;
    }
    if (endDate < startDate) {
      setErrorMsg('Data zakończenia nie może być wcześniejsza niż data rozpoczęcia.');
      return;
    }

    const parsedWeight = parseDecimalInput(weightStr);

    const cleanMeasurements: TrainingCycleMeasurementSnapshot[] = [];
    for (const row of measurements) {
      const mName = row.name.trim();
      const val = parseDecimalInput(row.valueStr);
      if (mName && val !== undefined) {
        cleanMeasurements.push({
          type_id: row.type_id,
          name: mName,
          unit: row.unit.trim() || 'cm',
          value: val,
        });
      }
    }

    const cleanStrength: TrainingCycleStrengthSnapshot[] = [];
    for (const row of strengthResults) {
      const exName = row.exercise_name.trim();
      const wVal = parseDecimalInput(row.weightStr);
      const rVal = parseDecimalInput(row.repsStr);
      if (exName && wVal !== undefined) {
        cleanStrength.push({
          exercise_id: row.exercise_id,
          exercise_name: exName,
          weight: wVal,
          reps: rVal && rVal >= 1 ? Math.round(rVal) : undefined,
        });
      }
    }

    setIsSaving(true);
    setErrorMsg(null);

    try {
      const startSnapshot: TrainingCycleSnapshot = {
        date: startDate,
        body_weight: parsedWeight,
        measurements: cleanMeasurements,
        strength_results: cleanStrength,
        recorded_at: initialCycle?.start_data.recorded_at || new Date().toISOString(),
      };

      if (initialCycle?.id) {
        await updateTrainingCycle(initialCycle.id, {
          name: trimmedName,
          start_date: startDate,
          end_date: endDate,
          notes: notes.trim() || undefined,
          start_data: startSnapshot,
        });
        onSaved(initialCycle.id);
      } else {
        const newId = await createTrainingCycle({
          name: trimmedName,
          start_date: startDate,
          end_date: endDate,
          notes: notes.trim() || undefined,
          start_data: startSnapshot,
        });
        onSaved(newId);
      }
    } catch (err) {
      console.error('Błąd zapisu cyklu:', err);
      setErrorMsg('Nie udało się zapisać cyklu. Spróbuj ponownie.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/90 animate-in fade-in duration-150 cursor-pointer"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[82vh] sm:max-h-[86vh] w-full max-w-lg flex-col rounded-none border border-zinc-800 bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 overflow-hidden text-zinc-100 shadow-2xl shadow-black/80 cursor-default"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-2.5 shrink-0">
          <div className="flex items-center gap-2">
            <div className="h-2 w-2 bg-gradient-to-r from-red-600 to-red-800" />
            <span className="text-xs font-semibold text-red-500 uppercase tracking-wider">
              {initialCycle ? 'Edycja cyklu' : 'Nowy cykl treningowy'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-none p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors cursor-pointer"
            aria-label="Zamknij"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent shrink-0" />

        {/* Body */}
        <form id="training-cycle-form" onSubmit={handleSubmit} className="mt-3 flex-1 min-h-0 overflow-y-auto pr-1 space-y-4">
          {/* Nazwa cyklu */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider">
              Nazwa cyklu
            </label>
            <input
              type="text"
              required
              placeholder="np. Masa, Redukcja, Rekompozycja..."
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              className="w-full rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none"
            />
          </div>

          {/* Daty rozpoczęcia i zakończenia */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 bg-red-500 inline-block" />
                  <span>Data rozpoczęcia</span>
                </span>
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setStartDate(val);
                  if (endDate && val > endDate) {
                    setEndDate(val);
                  }
                }}
                className="w-full rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 bg-emerald-500 inline-block" />
                  <span>Data zakończenia</span>
                </span>
              </label>
              <input
                type="date"
                required
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Masa ciała na start */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <Scale className="h-3.5 w-3.5 text-red-500" />
                <span>Masa ciała na start (kg)</span>
              </label>
              {latestWeight !== undefined && !weightStr && (
                <button
                  type="button"
                  onClick={() => setWeightStr(String(latestWeight))}
                  className="text-[10px] font-bold text-red-400 hover:text-red-300 uppercase cursor-pointer"
                >
                  Użyj ostatniej: {latestWeight} kg
                </button>
              )}
            </div>
            <input
              type="text"
              inputMode="decimal"
              placeholder="np. 82.5"
              value={weightStr}
              onChange={(e) => setWeightStr(e.target.value)}
              className="w-full rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none tabular-nums"
            />
          </div>

          <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800 to-transparent" />

          {/* Obwody (opcjonalnie) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <Ruler className="h-3.5 w-3.5 text-red-500" />
                <span>Obwody (opcjonalnie)</span>
              </span>
              <button
                type="button"
                onClick={handleAddMeasurementRow}
                className="px-2 py-1 border border-zinc-700 bg-black hover:border-red-700 text-[10px] font-bold uppercase tracking-wider text-zinc-300 hover:text-white cursor-pointer flex items-center gap-1"
              >
                <Plus className="h-3 w-3 text-red-500" />
                <span>Dodaj obwód</span>
              </button>
            </div>

            {measurements.length > 0 && (
              <div className="space-y-1.5">
                {measurements.map((row, idx) => (
                  <div key={row.key} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="np. Pas, Biceps"
                      value={row.name}
                      onChange={(e) =>
                        setMeasurements((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                        )
                      }
                      className="flex-1 min-w-0 rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none"
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="Wartość"
                      value={row.valueStr}
                      onChange={(e) =>
                        setMeasurements((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, valueStr: e.target.value } : r))
                        )
                      }
                      className="w-20 rounded-none border border-zinc-700 bg-black px-2 py-1.5 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none tabular-nums"
                    />
                    <input
                      type="text"
                      value={row.unit}
                      onChange={(e) =>
                        setMeasurements((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, unit: e.target.value } : r))
                        )
                      }
                      className="w-12 rounded-none border border-zinc-800 bg-black px-1.5 py-1.5 text-xs text-zinc-400 text-center focus:border-red-600 focus:outline-none"
                      title="Jednostka"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setMeasurements((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 text-zinc-500 hover:text-rose-400 cursor-pointer shrink-0"
                      title="Usuń wiersz"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800 to-transparent" />

          {/* Wyniki siłowe (opcjonalnie) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <Dumbbell className="h-3.5 w-3.5 text-red-500" />
                <span>Wyniki siłowe (opcjonalnie)</span>
              </span>
              <button
                type="button"
                onClick={handleAddStrengthRow}
                className="px-2 py-1 border border-zinc-700 bg-black hover:border-red-700 text-[10px] font-bold uppercase tracking-wider text-zinc-300 hover:text-white cursor-pointer flex items-center gap-1"
              >
                <Plus className="h-3 w-3 text-red-500" />
                <span>Dodaj wynik</span>
              </button>
            </div>

            {strengthResults.length > 0 && (
              <div className="space-y-2">
                {strengthResults.map((row, idx) => (
                  <div
                    key={row.key}
                    className="p-2 bg-black/50 border border-zinc-800 space-y-1.5"
                  >
                    <div className="flex items-center gap-1.5">
                      {exercises.length > 0 ? (
                        <select
                          value={row.exercise_id ? String(row.exercise_id) : '__custom__'}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '__custom__') {
                              setStrengthResults((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, exercise_id: undefined, exercise_name: '' } : r
                                )
                              );
                            } else {
                              const found = exercises.find((ex) => String(ex.id) === val);
                              if (found) {
                                setStrengthResults((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? { ...r, exercise_id: found.id, exercise_name: found.name }
                                      : r
                                  )
                                );
                              }
                            }
                          }}
                          className="flex-1 min-w-0 rounded-none border border-zinc-700 bg-black px-2 py-1.5 text-xs text-white focus:border-red-600 focus:outline-none"
                        >
                          {exercises.map((ex) => (
                            <option key={ex.id} value={ex.id}>
                              {ex.name}
                            </option>
                          ))}
                          <option value="__custom__">Inne ćwiczenie (własna nazwa)...</option>
                        </select>
                      ) : (
                        <input
                          type="text"
                          placeholder="Nazwa ćwiczenia"
                          value={row.exercise_name}
                          onChange={(e) =>
                            setStrengthResults((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, exercise_name: e.target.value } : r
                              )
                            )
                          }
                          className="flex-1 min-w-0 rounded-none border border-zinc-700 bg-black px-2 py-1.5 text-xs text-white focus:border-red-600 focus:outline-none"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setStrengthResults((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer shrink-0"
                        title="Usuń wynik"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {exercises.length > 0 && row.exercise_id === undefined && (
                      <input
                        type="text"
                        placeholder="Wpisz nazwę ćwiczenia..."
                        value={row.exercise_name}
                        onChange={(e) =>
                          setStrengthResults((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, exercise_name: e.target.value } : r
                            )
                          )
                        }
                        className="w-full rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white focus:border-red-600 focus:outline-none"
                      />
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="Ciężar (kg)"
                        value={row.weightStr}
                        onChange={(e) =>
                          setStrengthResults((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, weightStr: e.target.value } : r
                            )
                          )
                        }
                        className="rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none tabular-nums"
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="Powt. (opcj. 1)"
                        value={row.repsStr}
                        onChange={(e) =>
                          setStrengthResults((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, repsStr: e.target.value } : r
                            )
                          )
                        }
                        className="rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none tabular-nums"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800 to-transparent" />

          {/* Notatka (opcjonalnie) */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block">
              Notatka (opcjonalnie)
            </label>
            <textarea
              rows={2}
              placeholder="Krótka notatka do cyklu (np. cel kaloryczny, priorytety)..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none resize-none"
            />
          </div>

          {errorMsg && (
            <div className="p-2.5 bg-red-950/70 border border-red-700 text-xs font-semibold text-red-300">
              {errorMsg}
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="mt-3 pt-2.5 border-t border-zinc-800/80 flex justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="rounded-none border border-zinc-800 bg-black px-3 py-2 text-xs font-bold uppercase text-zinc-400 hover:text-white cursor-pointer disabled:opacity-50"
          >
            Anuluj
          </button>
          <button
            type="submit"
            form="training-cycle-form"
            disabled={isSaving}
            style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
            className="rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 disabled:opacity-50 text-white font-bold uppercase tracking-wider px-4 py-2 text-xs transition-colors cursor-pointer"
          >
            {isSaving ? 'Zapisywanie...' : initialCycle ? 'Zapisz zmiany' : 'Utwórz cykl'}
          </button>
        </div>
      </div>
    </div>
  );
};

// --- MODAL WPROWADZANIA DANYCH KOŃCOWYCH ---
interface TrainingCycleEndDataModalProps {
  cycle: TrainingCycle;
  exercises: Array<{ id?: number; name: string; muscle_group: string }>;
  measurementTypes: Array<{ id?: number; name: string; unit: string }>;
  latestWeight?: number;
  onClose: () => void;
  onSaved: () => void;
}

const TrainingCycleEndDataModal: React.FC<TrainingCycleEndDataModalProps> = ({
  cycle,
  exercises,
  latestWeight,
  onClose,
  onSaved,
}) => {
  const [endDate, setEndDate] = useState<string>(
    () => cycle.end_data?.date || cycle.end_date || getTodayISO()
  );
  const [weightStr, setWeightStr] = useState<string>(() =>
    cycle.end_data?.body_weight !== undefined ? String(cycle.end_data.body_weight) : ''
  );

  // Pre-fill obwody matching start_data + any already saved end_data
  const [measurements, setMeasurements] = useState<MeasurementDraftRow[]>(() => {
    const existingEndMap = new Map<string, TrainingCycleMeasurementSnapshot>();
    for (const em of cycle.end_data?.measurements || []) {
      existingEndMap.set(em.name.trim().toLowerCase(), em);
    }

    const usedKeys = new Set<string>();
    const rows: MeasurementDraftRow[] = cycle.start_data.measurements.map((sm, idx) => {
      const key = sm.name.trim().toLowerCase();
      usedKeys.add(key);
      const endMatch = existingEndMap.get(key);
      return {
        key: `end-m-${idx}`,
        type_id: sm.type_id,
        name: sm.name,
        unit: sm.unit || 'cm',
        valueStr: endMatch !== undefined ? String(endMatch.value) : '',
        startValue: sm.value,
      };
    });

    for (const em of cycle.end_data?.measurements || []) {
      const key = em.name.trim().toLowerCase();
      if (usedKeys.has(key)) continue;
      rows.push({
        key: `end-extra-m-${rows.length}`,
        type_id: em.type_id,
        name: em.name,
        unit: em.unit || 'cm',
        valueStr: String(em.value),
      });
    }

    return rows;
  });

  // Pre-fill wyniki siłowe matching start_data + any already saved end_data
  const [strengthResults, setStrengthResults] = useState<StrengthDraftRow[]>(() => {
    const getKey = (sr: TrainingCycleStrengthSnapshot) =>
      sr.exercise_id ? `id:${sr.exercise_id}` : `name:${sr.exercise_name.trim().toLowerCase()}`;

    const existingEndMap = new Map<string, TrainingCycleStrengthSnapshot>();
    for (const es of cycle.end_data?.strength_results || []) {
      existingEndMap.set(getKey(es), es);
    }

    const usedKeys = new Set<string>();
    const rows: StrengthDraftRow[] = cycle.start_data.strength_results.map((ss, idx) => {
      const key = getKey(ss);
      usedKeys.add(key);
      const endMatch = existingEndMap.get(key);
      return {
        key: `end-s-${idx}`,
        exercise_id: ss.exercise_id,
        exercise_name: ss.exercise_name,
        weightStr: endMatch !== undefined ? String(endMatch.weight) : '',
        repsStr:
          endMatch?.reps && endMatch.reps > 1
            ? String(endMatch.reps)
            : ss.reps && ss.reps > 1
            ? String(ss.reps)
            : '',
        startWeight: ss.weight,
        startReps: ss.reps,
      };
    });

    for (const es of cycle.end_data?.strength_results || []) {
      const key = getKey(es);
      if (usedKeys.has(key)) continue;
      rows.push({
        key: `end-extra-s-${rows.length}`,
        exercise_id: es.exercise_id,
        exercise_name: es.exercise_name,
        weightStr: String(es.weight),
        repsStr: es.reps && es.reps > 1 ? String(es.reps) : '',
      });
    }

    return rows;
  });

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const parsedWeightPreview = parseDecimalInput(weightStr);
  const liveWeightDelta =
    parsedWeightPreview !== undefined && cycle.start_data.body_weight !== undefined
      ? Math.round((parsedWeightPreview - cycle.start_data.body_weight) * 10) / 10
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cycle.id || isSaving) return;

    const parsedWeight = parseDecimalInput(weightStr);
    const cleanMeasurements: TrainingCycleMeasurementSnapshot[] = [];
    for (const row of measurements) {
      const mName = row.name.trim();
      const val = parseDecimalInput(row.valueStr);
      if (mName && val !== undefined) {
        cleanMeasurements.push({
          type_id: row.type_id,
          name: mName,
          unit: row.unit.trim() || 'cm',
          value: val,
        });
      }
    }

    const cleanStrength: TrainingCycleStrengthSnapshot[] = [];
    for (const row of strengthResults) {
      const exName = row.exercise_name.trim();
      const wVal = parseDecimalInput(row.weightStr);
      const rVal = parseDecimalInput(row.repsStr);
      if (exName && wVal !== undefined) {
        cleanStrength.push({
          exercise_id: row.exercise_id,
          exercise_name: exName,
          weight: wVal,
          reps: rVal && rVal >= 1 ? Math.round(rVal) : undefined,
        });
      }
    }

    if (
      parsedWeight === undefined &&
      cleanMeasurements.length === 0 &&
      cleanStrength.length === 0
    ) {
      setErrorMsg('Wprowadź przynajmniej jedną wartość końcową (masę, obwód lub wynik siłowy).');
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      await saveTrainingCycleEndData(cycle.id, {
        date: endDate || cycle.end_date,
        body_weight: parsedWeight,
        measurements: cleanMeasurements,
        strength_results: cleanStrength,
      });
      onSaved();
    } catch (err) {
      console.error('Błąd zapisu danych końcowych cyklu:', err);
      setErrorMsg('Nie udało się zapisać danych końcowych.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/90 animate-in fade-in duration-150 cursor-pointer"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[82vh] sm:max-h-[86vh] w-full max-w-lg flex-col rounded-none border border-zinc-800 bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 overflow-hidden text-zinc-100 shadow-2xl shadow-black/80 cursor-default"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-2.5 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <div className="h-2 w-2 bg-emerald-500" />
              <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">
                Zakończenie cyklu: {cycle.name}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums">
              {formatShortDatePL(cycle.start_date)} → {formatShortDatePL(cycle.end_date)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-none p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors cursor-pointer"
            aria-label="Zamknij"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent shrink-0" />

        {/* Form Body */}
        <form id="cycle-end-data-form" onSubmit={handleSubmit} className="mt-3 flex-1 min-h-0 overflow-y-auto pr-1 space-y-4">
          {/* Data pomiaru końcowego */}
          <div>
            <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">
              <span className="inline-flex items-center gap-1">
                <CalendarIcon className="h-3 w-3 text-emerald-400" />
                <span>Data pomiaru końcowego</span>
              </span>
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
            />
          </div>

          {/* Masa ciała końcowa */}
          <div className="space-y-1">
            <div className="flex items-center justify-between flex-wrap gap-1">
              <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <Scale className="h-3.5 w-3.5 text-red-500" />
                <span>Masa ciała na koniec (kg)</span>
              </label>
              <div className="flex items-center gap-2 text-[10px]">
                {cycle.start_data.body_weight !== undefined && (
                  <span className="text-zinc-400 tabular-nums">
                    Start: <strong className="text-zinc-200">{cycle.start_data.body_weight} kg</strong>
                  </span>
                )}
                {latestWeight !== undefined && !weightStr && (
                  <button
                    type="button"
                    onClick={() => setWeightStr(String(latestWeight))}
                    className="font-bold text-red-400 hover:text-red-300 uppercase cursor-pointer"
                  >
                    Ostatnia: {latestWeight} kg
                  </button>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="decimal"
                placeholder="np. 84.5"
                value={weightStr}
                onChange={(e) => {
                  setWeightStr(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                className="flex-1 rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none tabular-nums"
              />
              {liveWeightDelta !== null && (
                <span
                  className={`px-2 py-2 text-xs font-bold border tabular-nums shrink-0 ${
                    liveWeightDelta > 0
                      ? 'border-emerald-800 bg-emerald-950/60 text-emerald-300'
                      : liveWeightDelta < 0
                      ? 'border-sky-800 bg-sky-950/60 text-sky-300'
                      : 'border-zinc-800 bg-black text-zinc-400'
                  }`}
                >
                  {formatSignedDelta(liveWeightDelta, 'kg')}
                </span>
              )}
            </div>
          </div>

          <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800 to-transparent" />

          {/* Obwody końcowe */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <Ruler className="h-3.5 w-3.5 text-red-500" />
                <span>Obwody na koniec</span>
              </span>
              <button
                type="button"
                onClick={() =>
                  setMeasurements((prev) => [
                    ...prev,
                    {
                      key: `end-add-m-${Date.now()}-${Math.random()}`,
                      name: '',
                      unit: 'cm',
                      valueStr: '',
                    },
                  ])
                }
                className="px-2 py-1 border border-zinc-700 bg-black hover:border-red-700 text-[10px] font-bold uppercase tracking-wider text-zinc-300 hover:text-white cursor-pointer flex items-center gap-1"
              >
                <Plus className="h-3 w-3 text-red-500" />
                <span>Dodaj obwód</span>
              </button>
            </div>

            {measurements.length > 0 && (
              <div className="space-y-2">
                {measurements.map((row, idx) => {
                  const endVal = parseDecimalInput(row.valueStr);
                  const delta =
                    endVal !== undefined && row.startValue !== undefined
                      ? Math.round((endVal - row.startValue) * 10) / 10
                      : null;

                  return (
                    <div
                      key={row.key}
                      className="p-2 bg-black/50 border border-zinc-800 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        {row.startValue !== undefined ? (
                          <span className="text-xs font-bold text-zinc-200 uppercase">
                            {row.name}
                          </span>
                        ) : (
                          <input
                            type="text"
                            placeholder="Nazwa obwodu"
                            value={row.name}
                            onChange={(e) =>
                              setMeasurements((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                              )
                            }
                            className="flex-1 min-w-0 rounded-none border border-zinc-700 bg-black px-2 py-1 text-xs text-white focus:border-red-600 focus:outline-none"
                          />
                        )}
                        <div className="flex items-center gap-2">
                          {row.startValue !== undefined && (
                            <span className="text-[10px] text-zinc-400 tabular-nums">
                              Start: <strong className="text-zinc-200">{row.startValue} {row.unit}</strong>
                            </span>
                          )}
                          {row.startValue === undefined && (
                            <button
                              type="button"
                              onClick={() =>
                                setMeasurements((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder={`Koniec (${row.unit})`}
                          value={row.valueStr}
                          onChange={(e) => {
                            setMeasurements((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, valueStr: e.target.value } : r
                              )
                            );
                            if (errorMsg) setErrorMsg(null);
                          }}
                          className="flex-1 rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none tabular-nums"
                        />
                        {delta !== null && (
                          <span
                            className={`px-2 py-1.5 text-xs font-bold border tabular-nums shrink-0 ${
                              delta > 0
                                ? 'border-emerald-800 bg-emerald-950/60 text-emerald-300'
                                : delta < 0
                                ? 'border-sky-800 bg-sky-950/60 text-sky-300'
                                : 'border-zinc-800 bg-black text-zinc-400'
                            }`}
                          >
                            {formatSignedDelta(delta, row.unit)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800 to-transparent" />

          {/* Wyniki siłowe końcowe */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                <Dumbbell className="h-3.5 w-3.5 text-red-500" />
                <span>Wyniki siłowe na koniec</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  const firstEx = exercises[0];
                  setStrengthResults((prev) => [
                    ...prev,
                    {
                      key: `end-add-s-${Date.now()}-${Math.random()}`,
                      exercise_id: firstEx?.id,
                      exercise_name: firstEx?.name || '',
                      weightStr: '',
                      repsStr: '',
                    },
                  ]);
                }}
                className="px-2 py-1 border border-zinc-700 bg-black hover:border-red-700 text-[10px] font-bold uppercase tracking-wider text-zinc-300 hover:text-white cursor-pointer flex items-center gap-1"
              >
                <Plus className="h-3 w-3 text-red-500" />
                <span>Dodaj wynik</span>
              </button>
            </div>

            {strengthResults.length > 0 && (
              <div className="space-y-2">
                {strengthResults.map((row, idx) => {
                  const endW = parseDecimalInput(row.weightStr);
                  const wDelta =
                    endW !== undefined && row.startWeight !== undefined
                      ? Math.round((endW - row.startWeight) * 10) / 10
                      : null;

                  return (
                    <div
                      key={row.key}
                      className="p-2 bg-black/50 border border-zinc-800 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        {row.startWeight !== undefined ? (
                          <span className="text-xs font-bold text-white uppercase truncate">
                            {row.exercise_name}
                          </span>
                        ) : exercises.length > 0 ? (
                          <select
                            value={row.exercise_id ? String(row.exercise_id) : ''}
                            onChange={(e) => {
                              const found = exercises.find((ex) => String(ex.id) === e.target.value);
                              if (found) {
                                setStrengthResults((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? { ...r, exercise_id: found.id, exercise_name: found.name }
                                      : r
                                  )
                                );
                              }
                            }}
                            className="flex-1 min-w-0 rounded-none border border-zinc-700 bg-black px-2 py-1 text-xs text-white focus:border-red-600 focus:outline-none"
                          >
                            {exercises.map((ex) => (
                              <option key={ex.id} value={ex.id}>
                                {ex.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            placeholder="Nazwa ćwiczenia"
                            value={row.exercise_name}
                            onChange={(e) =>
                              setStrengthResults((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, exercise_name: e.target.value } : r
                                )
                              )
                            }
                            className="flex-1 min-w-0 rounded-none border border-zinc-700 bg-black px-2 py-1 text-xs text-white focus:border-red-600 focus:outline-none"
                          />
                        )}

                        <div className="flex items-center gap-2 shrink-0">
                          {row.startWeight !== undefined && (
                            <span className="text-[10px] text-zinc-400 tabular-nums">
                              Start:{' '}
                              <strong className="text-zinc-200">
                                {row.startWeight} kg
                                {row.startReps && row.startReps > 1 ? ` × ${row.startReps}` : ''}
                              </strong>
                            </span>
                          )}
                          {row.startWeight === undefined && (
                            <button
                              type="button"
                              onClick={() =>
                                setStrengthResults((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="Ciężar (kg)"
                          value={row.weightStr}
                          onChange={(e) => {
                            setStrengthResults((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, weightStr: e.target.value } : r
                              )
                            );
                            if (errorMsg) setErrorMsg(null);
                          }}
                          className="flex-1 min-w-0 rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none tabular-nums"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="Powt."
                          value={row.repsStr}
                          onChange={(e) =>
                            setStrengthResults((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, repsStr: e.target.value } : r
                              )
                            )
                          }
                          className="w-16 rounded-none border border-zinc-700 bg-black px-2 py-1.5 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none tabular-nums"
                        />
                        {wDelta !== null && (
                          <span
                            className={`px-2 py-1.5 text-xs font-bold border tabular-nums shrink-0 ${
                              wDelta > 0
                                ? 'border-emerald-800 bg-emerald-950/60 text-emerald-300'
                                : wDelta < 0
                                ? 'border-rose-800 bg-rose-950/60 text-rose-300'
                                : 'border-zinc-800 bg-black text-zinc-400'
                            }`}
                          >
                            {formatSignedDelta(wDelta, 'kg')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-2.5 bg-red-950/70 border border-red-700 text-xs font-semibold text-red-300">
              {errorMsg}
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="mt-3 pt-2.5 border-t border-zinc-800/80 flex justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="rounded-none border border-zinc-800 bg-black px-3 py-2 text-xs font-bold uppercase text-zinc-400 hover:text-white cursor-pointer disabled:opacity-50"
          >
            Anuluj
          </button>
          <button
            type="submit"
            form="cycle-end-data-form"
            disabled={isSaving}
            style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
            className="rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 disabled:opacity-50 text-white font-bold uppercase tracking-wider px-4 py-2 text-xs transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{isSaving ? 'Zapisywanie...' : 'Zapisz i porównaj'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
