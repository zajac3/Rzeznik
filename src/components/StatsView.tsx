import React, { useState, useMemo, useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  ReferenceArea,
} from 'recharts';
import {
  ChevronDown,
  Trash2,
  CheckCircle2,
  Flame,
  Pencil,
  Check,
  X,
  Search,
  Plus,
} from 'lucide-react';
import {
  db,
  addOrUpdateBodyWeight,
  updateBodyWeight,
  deleteBodyWeight,
  calculateEpley1RM,
  addManual1RM,
  deleteManual1RM,
  deleteExercise1RMRecords,
  createMeasurementType,
  deleteMeasurementType,
  addOrUpdateMeasurementEntry,
  updateMeasurementEntry,
  deleteMeasurementEntry,
  type BodyWeightEntry,
  type Manual1RMEntry,
  type Exercise,
  type MeasurementType,
  type MeasurementEntry,
  type TrainingCycle,
} from '../db/db';
import { getTodayISO, parseISODate } from '../utils/dateUtils';
import { WorkoutHistoryView } from './WorkoutHistoryView';
import { CategoryIcon } from '../utils/categoryIcons';

interface ChartCycleInfo {
  id?: number;
  name: string;
  isStart: boolean;
  isEnd: boolean;
}

function getPointCycles(dateISO: string, cycles: TrainingCycle[]): ChartCycleInfo[] {
  return cycles
    .filter((tc) => tc.start_date <= dateISO && dateISO <= tc.end_date)
    .map((tc) => ({
      id: tc.id,
      name: tc.name,
      isStart: tc.start_date === dateISO,
      isEnd: tc.end_date === dateISO,
    }));
}

function formatTsShortDate(ts: number | string): string {
  const d = new Date(Number(ts));
  if (isNaN(d.getTime())) return String(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}`;
}

function renderCycleChartOverlays(
  chartData: Array<{ date: string; ts: number }>,
  cycles: TrainingCycle[]
): React.ReactNode[] {
  if (chartData.length === 0 || cycles.length === 0) return [];
  const minDate = chartData[0].date;
  const maxDate = chartData[chartData.length - 1].date;
  const minTs = chartData[0].ts;
  const maxTs = chartData[chartData.length - 1].ts;
  const effectiveMinTs = minTs === maxTs ? minTs - 86400000 : minTs;
  const effectiveMaxTs = minTs === maxTs ? maxTs + 86400000 : maxTs;
  const span = Math.max(1, effectiveMaxTs - effectiveMinTs);

  const sortedCycles = [...cycles].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const visibleCycles = sortedCycles.filter(
    (tc) => tc.end_date >= minDate && tc.start_date <= maxDate
  );
  if (visibleCycles.length === 0) return [];

  const startDatesInRange = new Set(
    visibleCycles
      .filter((tc) => tc.start_date >= minDate && tc.start_date <= maxDate)
      .map((tc) => tc.start_date)
  );

  const areas: React.ReactNode[] = [];
  const endLines: React.ReactNode[] = [];
  const startLines: React.ReactNode[] = [];
  const placedEndDates = new Set<string>();
  const placedStartLabelTs: number[] = [];

  visibleCycles.forEach((tc, idx) => {
    const cycleSig = `${tc.id ?? tc.name}-${tc.name}-${tc.start_date}-${tc.end_date}`;
    const startTs = parseISODate(tc.start_date).getTime();
    const endTs = parseISODate(tc.end_date).getTime();
    const areaStart = Math.max(startTs, effectiveMinTs);
    const areaEnd = Math.min(endTs, effectiveMaxTs);

    if (areaEnd > areaStart) {
      areas.push(
        <ReferenceArea
          key={`cycle-area-${cycleSig}`}
          x1={areaStart}
          x2={areaEnd}
          fill={idx % 2 === 0 ? '#ef4444' : '#a1a1aa'}
          fillOpacity={0.025}
          ifOverflow="hidden"
        />
      );
    }

    const endInRange = tc.end_date >= minDate && tc.end_date <= maxDate;
    if (endInRange && !startDatesInRange.has(tc.end_date) && !placedEndDates.has(tc.end_date)) {
      placedEndDates.add(tc.end_date);
      endLines.push(
        <ReferenceLine
          key={`cycle-end-${cycleSig}`}
          x={endTs}
          stroke="#10b981"
          strokeOpacity={0.4}
          strokeWidth={1}
          strokeDasharray="2 4"
          ifOverflow="extendDomain"
        />
      );
    }

    const startInRange = tc.start_date >= minDate && tc.start_date <= maxDate;
    if (startInRange) {
      const nearRightEdge = startTs > effectiveMaxTs - span * 0.22;
      const closeCount = placedStartLabelTs.filter(
        (prevTs) => Math.abs(startTs - prevTs) < span * 0.22
      ).length;
      placedStartLabelTs.push(startTs);

      startLines.push(
        <ReferenceLine
          key={`cycle-start-${cycleSig}`}
          x={startTs}
          stroke="#ef4444"
          strokeOpacity={0.4}
          strokeWidth={1}
          strokeDasharray="2 4"
          ifOverflow="extendDomain"
          label={{
            value: tc.name.toUpperCase(),
            position: nearRightEdge ? 'insideTopLeft' : 'insideTopRight',
            fill: 'rgba(248, 113, 113, 0.65)',
            fontSize: 8,
            fontWeight: 600,
            dy: closeCount * 11,
          }}
        />
      );
    }
  });

  return [...areas, ...endLines, ...startLines];
}

const getSetsWord = (count: number) => {
  if (count === 1) return 'seria';
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) {
    return 'serie';
  }
  return 'serii';
};

export const StatsView: React.FC = () => {
  // Trzy subzakładki: [Ciężary], [Dane], [Historia] (Segmented Control)
  const [subTab, setSubTab] = useState<'weights' | 'data' | 'history'>('weights');

  // Wewnątrz zakładki Dane: [Maksy], [Masa ciała], [Pomiary]
  const [dataSubTab, setDataSubTab] = useState<'maxes' | 'weight' | 'measurements'>('maxes');

  const [selectedExerciseId, setSelectedExerciseId] = useState<number | null>(() => {
    const saved = localStorage.getItem('pakomat_selected_chart_exercise_id');
    return saved ? Number(saved) : null;
  });

  // Wyszukiwarka ćwiczeń do wykresu progresu
  const [isExerciseSearchModalOpen, setIsExerciseSearchModalOpen] = useState<boolean>(false);
  const [exerciseSearchQuery, setExerciseSearchQuery] = useState<string>('');
  const [exerciseMuscleFilter, setExerciseMuscleFilter] = useState<string>('Wszystkie');

  // Formularz wagi ciała
  const [newWeight, setNewWeight] = useState<string>('80.0');
  const [weightDate, setWeightDate] = useState<string>(() => getTodayISO());

  // Edycja wpisu wagi ciała
  const [editingWeightId, setEditingWeightId] = useState<number | null>(null);
  const [editingWeightVal, setEditingWeightVal] = useState<string>('');

  // Własne pomiary ciała (np. obwód bicepsa w cm, klatka w cm itd.)
  const [selectedMeasurementTypeId, setSelectedMeasurementTypeId] = useState<number | null>(() => {
    const saved = localStorage.getItem('pakomat_selected_measurement_type_id');
    return saved ? Number(saved) : null;
  });
  const [measurementDate, setMeasurementDate] = useState<string>(() => getTodayISO());
  const [measurementValue, setMeasurementValue] = useState<string>('');
  const [editingMeasurementId, setEditingMeasurementId] = useState<number | null>(null);
  const [editingMeasurementVal, setEditingMeasurementVal] = useState<string>('');
  const [confirmDeleteMeasurementTypeId, setConfirmDeleteMeasurementTypeId] = useState<number | null>(null);
  const [isAddMeasurementModalOpen, setIsAddMeasurementModalOpen] = useState<boolean>(false);
  const [newMeasurementName, setNewMeasurementName] = useState<string>('');
  const [newMeasurementUnit, setNewMeasurementUnit] = useState<string>('cm');
  const [measurementTypeError, setMeasurementTypeError] = useState<string | null>(null);

  // Formularz ręcznego wpisu 1RM
  const [selectedMaxExerciseId, setSelectedMaxExerciseId] = useState<number | null>(null);
  const [manualExerciseId, setManualExerciseId] = useState<number | null>(null);
  const [manualWeight, setManualWeight] = useState<string>('100.0');
  const [manualDate, setManualDate] = useState<string>(() => getTodayISO());
  const [manualSuccessMsg, setManualSuccessMsg] = useState<string | null>(null);

  // Potwierdzenie usuwania rekordów i usuwania ćwiczeń ze śledzonych w zakładce Maksy
  const [confirmDeleteExerciseId, setConfirmDeleteExerciseId] = useState<number | null>(null);
  const [confirmDeleteManualId, setConfirmDeleteManualId] = useState<number | null>(null);
  const [confirmRemoveTrackedId, setConfirmRemoveTrackedId] = useState<number | null>(null);

  // Live queries
  const exercises = useLiveQuery(async () => {
    return await db.exercises.toArray();
  }, []) ?? [];

  const bodyWeights: BodyWeightEntry[] = useLiveQuery(async () => {
    return await db.bodyWeights.orderBy('date').toArray();
  }, []) ?? [];

  const manual1RMs: Manual1RMEntry[] = useLiveQuery(async () => {
    return await db.manual1RMs.orderBy('date').toArray();
  }, []) ?? [];

  const measurementTypes: MeasurementType[] = useLiveQuery(async () => {
    return await db.measurementTypes.orderBy('created_at').toArray();
  }, []) ?? [];

  const measurementEntries: MeasurementEntry[] = useLiveQuery(async () => {
    return await db.measurementEntries.orderBy('date').toArray();
  }, []) ?? [];

  const trainingCycles: TrainingCycle[] = useLiveQuery(async () => {
    return await db.trainingCycles.toArray();
  }, []) ?? [];

  const cyclesKey = useMemo(
    () =>
      trainingCycles
        .map((c) => `${c.id ?? ''}:${c.name}:${c.start_date}:${c.end_date}`)
        .join('|'),
    [trainingCycles]
  );

  const workoutData = useLiveQuery(async () => {
    const days = await db.workoutDays.toArray();
    const tasks = await db.plannedTasks.toArray();
    const sets = await db.loggedSets.toArray();

    const dayMap = new Map(days.map((d) => [d.id, d]));
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    return { days, tasks, sets, dayMap, taskMap };
  }, []);

  // Śledzone ćwiczenia w zakładce Maksy (domyślnie pusta lista - użytkownik sam dodaje ćwiczenia)
  const [trackedMaxExerciseIds, setTrackedMaxExerciseIds] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem('pakomat_tracked_max_exercise_ids_v4');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch {}
    return [];
  });

  // Modal wyboru ćwiczenia do dodania do maksów
  const [isAddMaxModalOpen, setIsAddMaxModalOpen] = useState<boolean>(false);
  const [maxSearchQuery, setMaxSearchQuery] = useState<string>('');
  const [maxMuscleFilter, setMaxMuscleFilter] = useState<string>('Wszystkie');

  const compoundExercises = useMemo(() => {
    if (exercises.length === 0 || trackedMaxExerciseIds.length === 0) return [];
    return trackedMaxExerciseIds
      .map((id) => exercises.find((e) => e.id === id))
      .filter((e): e is Exercise => e !== undefined);
  }, [exercises, trackedMaxExerciseIds]);

  const handleAddTrackedMaxExercise = (exerciseId: number) => {
    setTrackedMaxExerciseIds((prev) => {
      if (prev.includes(exerciseId)) return prev;
      const next = [...prev, exerciseId];
      try {
        localStorage.setItem('pakomat_tracked_max_exercise_ids_v4', JSON.stringify(next));
      } catch {}
      return next;
    });
    setSelectedMaxExerciseId(exerciseId);
    setManualExerciseId(exerciseId);
    setIsAddMaxModalOpen(false);
    setMaxSearchQuery('');
  };

  const handleRemoveTrackedMaxExercise = (exerciseId: number) => {
    setTrackedMaxExerciseIds((prev) => {
      const next = prev.filter((id) => id !== exerciseId);
      try {
        localStorage.setItem('pakomat_tracked_max_exercise_ids_v4', JSON.stringify(next));
      } catch {}
      return next;
    });
    if (selectedMaxExerciseId === exerciseId) {
      setSelectedMaxExerciseId(null);
    }
    if (manualExerciseId === exerciseId) {
      setManualExerciseId(null);
    }
  };

  const filteredExercisesForMaxSearch = useMemo(() => {
    const q = maxSearchQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      const matchesSearch =
        !q ||
        ex.name.toLowerCase().includes(q) ||
        ex.muscle_group.toLowerCase().includes(q);
      const matchesMuscle =
        maxMuscleFilter === 'Wszystkie' || ex.muscle_group === maxMuscleFilter;
      return matchesSearch && matchesMuscle;
    });
  }, [exercises, maxSearchQuery, maxMuscleFilter]);

  useEffect(() => {
    if (!isAddMaxModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsAddMaxModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAddMaxModalOpen]);

  // Efektywne ID ćwiczenia do wykresu 1RM w subzakładce Maksy
  const effectiveMaxExerciseId = useMemo(() => {
    if (selectedMaxExerciseId) return selectedMaxExerciseId;
    if (compoundExercises.length > 0) return compoundExercises[0].id!;
    return null;
  }, [selectedMaxExerciseId, compoundExercises]);

  // Efektywne ID ćwiczenia do dodawania wpisu ręcznego
  const effectiveManualExerciseId = manualExerciseId || effectiveMaxExerciseId;

  // --- LOGIKA SUBZAKŁADKI: MAKSY (WYKRES 1RM ŁĄCZĄCY TRENINGI I WPISY RĘCZNE) ---
  const maxProgressionChartData = useMemo(() => {
    if (!effectiveMaxExerciseId) return [];

    const dateRecordsMap = new Map<
      string,
      { oneRepMax: number; source: string; details?: string }
    >();

    // 1. Dodaj dane z zarejestrowanych sesji treningowych (formuła Epleya)
    if (workoutData) {
      const { sets, taskMap, dayMap } = workoutData;
      const relevantSets = sets.filter((s) => {
        if (s.exclude_from_1rm) return false;
        const task = taskMap.get(s.task_id);
        return task && task.exercise_id === effectiveMaxExerciseId;
      });

      for (const set of relevantSets) {
        const task = taskMap.get(set.task_id);
        const day = task?.day_id ? dayMap.get(task.day_id) : undefined;
        const date = day?.date;
        if (!date) continue;

        const est1RM = calculateEpley1RM(set.weight, set.reps);
        const existing = dateRecordsMap.get(date);

        if (!existing || est1RM > existing.oneRepMax) {
          dateRecordsMap.set(date, {
            oneRepMax: est1RM,
            source: 'Trening (Epley)',
            details: `${set.weight} kg × ${set.reps} (RIR ${set.rir})`,
          });
        }
      }
    }

    // 2. Dodaj wpisy ręczne dla tego ćwiczenia
    const relevantManuals = manual1RMs.filter((m) => m.exercise_id === effectiveMaxExerciseId);
    for (const man of relevantManuals) {
      const existing = dateRecordsMap.get(man.date);
      if (!existing || man.weight >= existing.oneRepMax) {
        dateRecordsMap.set(man.date, {
          oneRepMax: man.weight,
          source: 'Wpis ręczny',
          details: 'Wprowadzony rekord',
        });
      }
    }

    const sortedDates = Array.from(dateRecordsMap.keys()).sort((a, b) => a.localeCompare(b));

    return sortedDates.map((date) => {
      const item = dateRecordsMap.get(date)!;
      const parts = date.split('-');
      const shortDate = parts.length === 3 ? `${parts[2]}.${parts[1]}` : date;

      return {
        date,
        ts: parseISODate(date).getTime(),
        shortDate,
        oneRepMax: item.oneRepMax,
        source: item.source,
        details: item.details,
        cycles: getPointCycles(date, trainingCycles),
      };
    });
  }, [effectiveMaxExerciseId, workoutData, manual1RMs, trainingCycles]);

  // Lista podsumowania rekordów 1RM dla wszystkich ćwiczeń wielostawowych
  const maxesSummaryList = useMemo(() => {
    return compoundExercises.map((ex) => {
      let best1RM: number | null = null;
      let bestDate: string | null = null;
      let bestSource = '';
      let bestRecordId: number | null = null;
      let bestRecordType: 'manual' | 'set' | null = null;

      // Z treningów
      if (workoutData) {
        const { sets, taskMap, dayMap } = workoutData;
        const relevantSets = sets.filter((s) => {
          if (s.exclude_from_1rm) return false;
          const task = taskMap.get(s.task_id);
          return task && task.exercise_id === ex.id;
        });

        for (const s of relevantSets) {
          const task = taskMap.get(s.task_id);
          const day = task?.day_id ? dayMap.get(task.day_id) : undefined;
          const d = day?.date;
          if (!d) continue;

          const est = calculateEpley1RM(s.weight, s.reps);
          if (best1RM === null || est > best1RM) {
            best1RM = est;
            bestDate = d;
            bestSource = `Trening: ${s.weight} kg × ${s.reps}`;
            bestRecordId = s.id ?? null;
            bestRecordType = 'set';
          }
        }
      }

      // Z wpisów ręcznych
      const relevantManuals = manual1RMs.filter((m) => m.exercise_id === ex.id);
      for (const man of relevantManuals) {
        if (best1RM === null || man.weight >= best1RM) {
          best1RM = man.weight;
          bestDate = man.date;
          bestSource = 'Wpis ręczny';
          bestRecordId = man.id ?? null;
          bestRecordType = 'manual';
        }
      }

      return {
        exercise: ex,
        best1RM,
        date: bestDate,
        source: bestSource,
        recordId: bestRecordId,
        recordType: bestRecordType,
      };
    });
  }, [compoundExercises, workoutData, manual1RMs]);

  // --- LOGIKA SUBZAKŁADKI: WYKRES CIĘŻARU W TRENINGU ---
  const currentExerciseId = useMemo(() => {
    if (selectedExerciseId && exercises.some((e) => e.id === selectedExerciseId)) {
      return selectedExerciseId;
    }
    const saved = localStorage.getItem('pakomat_selected_chart_exercise_id');
    const savedId = saved ? Number(saved) : null;
    if (savedId && exercises.some((e) => e.id === savedId)) {
      return savedId;
    }
    if (exercises.length > 0) return exercises[0].id!;
    return null;
  }, [selectedExerciseId, exercises]);

  const handleSelectExercise = (id: number) => {
    setSelectedExerciseId(id);
    localStorage.setItem('pakomat_selected_chart_exercise_id', String(id));
    setIsExerciseSearchModalOpen(false);
  };

  const MUSCLE_GROUPS = ['Wszystkie', 'Klatka', 'Plecy', 'Nogi', 'Barki', 'Ramiona', 'Brzuch'];

  const exercisesWithDataIds = useMemo(() => {
    if (!workoutData?.sets || !workoutData?.taskMap) return new Set<number>();
    const ids = new Set<number>();
    for (const s of workoutData.sets) {
      const task = workoutData.taskMap.get(s.task_id);
      if (task?.exercise_id) ids.add(task.exercise_id);
    }
    return ids;
  }, [workoutData]);

  const filteredExercisesForSearch = useMemo(() => {
    const q = exerciseSearchQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      const matchesSearch =
        !q ||
        ex.name.toLowerCase().includes(q) ||
        ex.muscle_group.toLowerCase().includes(q);
      const matchesMuscle =
        exerciseMuscleFilter === 'Wszystkie' || ex.muscle_group === exerciseMuscleFilter;
      return matchesSearch && matchesMuscle;
    });
  }, [exercises, exerciseSearchQuery, exerciseMuscleFilter]);

  useEffect(() => {
    if (!isExerciseSearchModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsExerciseSearchModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isExerciseSearchModalOpen]);

  const exerciseChartData = useMemo(() => {
    if (!workoutData || !currentExerciseId) return [];

    const { sets, taskMap, dayMap } = workoutData;

    const relevantSets = sets.filter((s) => {
      const task = taskMap.get(s.task_id);
      return task && task.exercise_id === currentExerciseId;
    });

    if (relevantSets.length === 0) return [];

    const perDateMap = new Map<
      string,
      { totalVolume: number; totalWeight: number; totalReps: number; setsCount: number; max1RM: number }
    >();

    for (const set of relevantSets) {
      const task = taskMap.get(set.task_id);
      const day = task?.day_id ? dayMap.get(task.day_id) : undefined;
      const date = day?.date;
      if (!date) continue;

      const setVolume = set.weight * set.reps;
      const est1RM = calculateEpley1RM(set.weight, set.reps);
      const existing = perDateMap.get(date);

      if (!existing) {
        perDateMap.set(date, {
          totalVolume: setVolume,
          totalWeight: set.weight,
          totalReps: set.reps,
          setsCount: 1,
          max1RM: est1RM,
        });
      } else {
        existing.totalVolume += setVolume;
        existing.totalWeight += set.weight;
        existing.totalReps += set.reps;
        existing.setsCount += 1;
        if (est1RM > existing.max1RM) {
          existing.max1RM = est1RM;
        }
      }
    }

    const sortedDates = Array.from(perDateMap.keys()).sort((a, b) => a.localeCompare(b));

    return sortedDates.map((date) => {
      const item = perDateMap.get(date)!;
      const parts = date.split('-');
      const formattedDate = parts.length === 3 ? `${parts[2]}.${parts[1]}` : date;
      const avgVolume = Math.round((item.totalVolume / item.setsCount) * 10) / 10;
      const avgWeight = Math.round((item.totalWeight / item.setsCount) * 10) / 10;
      const avgReps = Math.round((item.totalReps / item.setsCount) * 10) / 10;

      return {
        date,
        ts: parseISODate(date).getTime(),
        shortDate: formattedDate,
        volume: avgVolume,
        avgWeight,
        avgReps,
        setsCount: item.setsCount,
        estimated1RM: item.max1RM,
        cycles: getPointCycles(date, trainingCycles),
      };
    });
  }, [workoutData, currentExerciseId, trainingCycles]);

  const weightChartData = useMemo(() => {
    return bodyWeights.map((w) => ({
      date: w.date,
      ts: parseISODate(w.date).getTime(),
      fullDate: w.date,
      weight: w.weight,
      cycles: getPointCycles(w.date, trainingCycles),
    }));
  }, [bodyWeights, trainingCycles]);

  const activeMeasurementType = useMemo(() => {
    if (measurementTypes.length === 0) return null;
    if (selectedMeasurementTypeId) {
      const found = measurementTypes.find((t) => t.id === selectedMeasurementTypeId);
      if (found) return found;
    }
    return measurementTypes[0];
  }, [measurementTypes, selectedMeasurementTypeId]);

  const activeMeasurementEntries = useMemo(() => {
    if (!activeMeasurementType?.id) return [];
    return measurementEntries.filter((e) => e.type_id === activeMeasurementType.id);
  }, [measurementEntries, activeMeasurementType?.id]);

  const measurementChartData = useMemo(() => {
    if (!activeMeasurementType) return [];
    return activeMeasurementEntries.map((m) => ({
      date: m.date,
      ts: parseISODate(m.date).getTime(),
      fullDate: m.date,
      value: m.value,
      unit: activeMeasurementType.unit,
      cycles: getPointCycles(m.date, trainingCycles),
    }));
  }, [activeMeasurementEntries, activeMeasurementType, trainingCycles]);

  const handleSelectMeasurementType = (typeId: number) => {
    setSelectedMeasurementTypeId(typeId);
    setConfirmDeleteMeasurementTypeId(null);
    setEditingMeasurementId(null);
    try {
      localStorage.setItem('pakomat_selected_measurement_type_id', String(typeId));
    } catch {}
  };

  const handleCreateMeasurementType = async (e: React.FormEvent) => {
    e.preventDefault();
    setMeasurementTypeError(null);
    try {
      const createdId = await createMeasurementType(newMeasurementName, newMeasurementUnit);
      handleSelectMeasurementType(createdId);
      setNewMeasurementName('');
      setNewMeasurementUnit('cm');
      setMeasurementValue('');
      setIsAddMeasurementModalOpen(false);
    } catch (err) {
      setMeasurementTypeError(
        err instanceof Error ? err.message : 'Nie udało się dodać pomiaru.'
      );
    }
  };

  const handleDeleteMeasurementType = async (typeId: number) => {
    await deleteMeasurementType(typeId);
    setConfirmDeleteMeasurementTypeId(null);
    setEditingMeasurementId(null);
    if (selectedMeasurementTypeId === typeId) {
      setSelectedMeasurementTypeId(null);
      try {
        localStorage.removeItem('pakomat_selected_measurement_type_id');
      } catch {}
    }
  };

  const handleSaveMeasurementEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMeasurementType?.id) return;
    const val = parseFloat(measurementValue);
    if (!val || val <= 0) return;
    await addOrUpdateMeasurementEntry(activeMeasurementType.id, measurementDate, val);
    setMeasurementValue('');
  };

  const handleSaveEditMeasurementEntry = async (id?: number) => {
    if (!id) return;
    const val = parseFloat(editingMeasurementVal);
    if (!val || val <= 0) return;
    await updateMeasurementEntry(id, val);
    setEditingMeasurementId(null);
  };

  const handleDeleteMeasurementEntry = async (id?: number) => {
    if (!id) return;
    await deleteMeasurementEntry(id);
  };

  useEffect(() => {
    if (!isAddMeasurementModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsAddMeasurementModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAddMeasurementModalOpen]);

  const handleSaveWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(newWeight);
    if (!val || val <= 0) return;
    await addOrUpdateBodyWeight(weightDate, val);
  };

  const handleSaveEditWeight = async (id?: number) => {
    if (!id) return;
    const val = parseFloat(editingWeightVal);
    if (!val || val <= 0) return;
    await updateBodyWeight(id, val);
    setEditingWeightId(null);
  };

  const handleDeleteWeight = async (id?: number) => {
    if (!id) return;
    await deleteBodyWeight(id);
  };

  const handleAddManual1RMRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveManualExerciseId) return;
    const val = parseFloat(manualWeight);
    if (!val || val <= 0) return;

    await addManual1RM(effectiveManualExerciseId, val, manualDate);
    const exName = compoundExercises.find((e) => e.id === effectiveManualExerciseId)?.name || 'ćwiczenia';
    const existingBest = maxesSummaryList.find((m) => m.exercise.id === effectiveManualExerciseId)?.best1RM ?? 0;
    const isNewPR = existingBest > 0 && val > existingBest;

    if (isNewPR) {
      setManualSuccessMsg(`Nowy PR! Zapisano 1RM ${val} kg dla "${exName}"!`);
    } else {
      setManualSuccessMsg(`Zapisano 1RM ${val} kg dla "${exName}".`);
    }
    setTimeout(() => setManualSuccessMsg(null), 3500);
  };

  const handleDeleteManual1RM = async (id?: number) => {
    if (!id) return;
    await deleteManual1RM(id);
  };

  const handleDeleteMaxRecord = async (item: {
    exercise: Exercise;
    recordId: number | null;
    recordType: 'manual' | 'set' | null;
  }) => {
    if (item.exercise.id) {
      // Usuń rekord 1RM dla tego ćwiczenia za jednym zamachem (BEZ usuwania serii z treningu!)
      await deleteExercise1RMRecords(item.exercise.id);
    }
    setConfirmDeleteExerciseId(null);
  };

  const currentExerciseObj = exercises.find((e) => e.id === currentExerciseId);
  const currentMaxExerciseObj = compoundExercises.find((e) => e.id === effectiveMaxExerciseId);

  const currentSelectedManualMaxItem = useMemo(() => {
    return maxesSummaryList.find((m) => m.exercise.id === effectiveManualExerciseId);
  }, [maxesSummaryList, effectiveManualExerciseId]);

  const parsedManualWeightNum = parseFloat(manualWeight) || 0;
  const isManualTypingPR =
    parsedManualWeightNum > 0 &&
    (!currentSelectedManualMaxItem?.best1RM || parsedManualWeightNum > currentSelectedManualMaxItem.best1RM);

  return (
    <div className="space-y-4 max-w-xl mx-auto text-zinc-100 font-sans">
      {/* NATYWNY MOBILNY SEGMENTED CONTROL: [Ciężary], [Dane], [Historia] */}
      <div className="grid grid-cols-3 rounded-none bg-gradient-to-r from-zinc-900 via-[#121215] to-zinc-950 border border-zinc-800/80 p-1 text-[11px] sm:text-xs shadow-md shadow-black/40">
        <button
          type="button"
          onClick={() => setSubTab('weights')}
          className={`rounded-none py-2 font-bold uppercase tracking-wider transition-colors cursor-pointer text-center outline-none focus:outline-none focus:ring-0 active:outline-none select-none border whitespace-nowrap ${
            subTab === 'weights'
              ? 'bg-gradient-to-r from-red-600 to-red-800 text-white border-red-500 shadow-[0_0_10px_rgba(220,38,38,0.3)]'
              : 'text-zinc-400 hover:text-zinc-200 border-transparent'
          }`}
        >
          Ciężary
        </button>
        <button
          type="button"
          onClick={() => setSubTab('data')}
          className={`rounded-none py-2 font-bold uppercase tracking-wider transition-colors cursor-pointer text-center outline-none focus:outline-none focus:ring-0 active:outline-none select-none border whitespace-nowrap ${
            subTab === 'data'
              ? 'bg-gradient-to-r from-red-600 to-red-800 text-white border-red-500 shadow-[0_0_10px_rgba(220,38,38,0.3)]'
              : 'text-zinc-400 hover:text-zinc-200 border-transparent'
          }`}
        >
          Dane
        </button>
        <button
          type="button"
          onClick={() => setSubTab('history')}
          className={`rounded-none py-2 font-bold uppercase tracking-wider transition-colors cursor-pointer text-center outline-none focus:outline-none focus:ring-0 active:outline-none select-none border whitespace-nowrap ${
            subTab === 'history'
              ? 'bg-gradient-to-r from-red-600 to-red-800 text-white border-red-500 shadow-[0_0_10px_rgba(220,38,38,0.3)]'
              : 'text-zinc-400 hover:text-zinc-200 border-transparent'
          }`}
        >
          Historia
        </button>
      </div>

      {/* SUBZAKŁADKA 1: CIĘŻARY (TYLKO WYKRESY PROGRESU CIĘŻARU - ŚREDNIA OBJĘTOŚĆ SERII) */}
      {subTab === 'weights' && (
        <div className="space-y-4">
          <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border border-zinc-800/80 shadow-md shadow-black/40 space-y-4">
            {/* Wybór ćwiczenia */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white tracking-wide uppercase">
                  Wykres progresu ciężaru
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Średnia objętość ze wszystkich wykonanych serii
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsExerciseSearchModalOpen(true)}
                className="w-full sm:w-auto flex items-center justify-between gap-3 rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs font-semibold text-white hover:border-red-600 transition-colors uppercase cursor-pointer"
                title="Wyszukaj ćwiczenie do wykresu"
              >
                <div className="flex items-center gap-2 truncate text-left">
                  <Search className="h-3.5 w-3.5 text-red-500 shrink-0" />
                  <span className="truncate max-w-[180px] sm:max-w-xs font-bold text-white">
                    {currentExerciseObj?.name ?? 'Wybierz ćwiczenie'}
                  </span>
                  {currentExerciseObj && (
                    <span className="text-[10px] text-zinc-400 font-normal shrink-0">
                      ({currentExerciseObj.muscle_group})
                    </span>
                  )}
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-zinc-400 shrink-0 ml-1" />
              </button>
            </div>

            <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />

            {/* Wykres Recharts */}
            <div>
              {exerciseChartData.length === 0 ? (
                <div className="py-10 px-6 text-center rounded-none bg-black/25 flex flex-col items-center justify-center">
                  <p className="text-sm font-semibold text-zinc-300 max-w-sm mx-auto leading-relaxed text-balance">
                    Brak danych treningowych dla{' '}
                    <span className="text-white font-bold">{currentExerciseObj?.name ?? 'wybranego ćwiczenia'}</span>.
                  </p>
                  <p className="mt-2 text-xs text-zinc-500 max-w-xs mx-auto leading-relaxed">
                    Wykonaj serię w zakładce Trening, aby wygenerować wykres.
                  </p>
                </div>
              ) : (
                <div className="w-full h-64 -ml-2 select-none outline-none focus:outline-none">
                  <ResponsiveContainer width="100%" height="100%" className="outline-none focus:outline-none select-none">
                    <LineChart
                      key={`exercise-chart-${currentExerciseId}-${cyclesKey}`}
                      data={exerciseChartData}
                      margin={{ top: 15, right: 15, left: -10, bottom: 5 }}
                      style={{ outline: 'none' }}
                      tabIndex={-1}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                      {renderCycleChartOverlays(exerciseChartData, trainingCycles)}
                      <XAxis
                        type="number"
                        dataKey="ts"
                        scale="time"
                        domain={
                          exerciseChartData.length === 1
                            ? [exerciseChartData[0].ts - 86400000, exerciseChartData[0].ts + 86400000]
                            : ['dataMin', 'dataMax']
                        }
                        padding={{ left: 16, right: 16 }}
                        ticks={
                          exerciseChartData.length <= 7
                            ? exerciseChartData.map((d) => d.ts)
                            : undefined
                        }
                        tickFormatter={formatTsShortDate}
                        tick={{ fontSize: 11, fill: '#a1a1aa' }}
                        stroke="#52525b"
                        tickLine={false}
                      />
                      <YAxis
                        domain={[(dataMin: number) => Math.max(0, Math.floor(dataMin - 20)), (dataMax: number) => Math.ceil(dataMax + 20)]}
                        tick={{ fontSize: 11, fill: '#a1a1aa' }}
                        stroke="#52525b"
                        tickLine={false}
                        unit=" kg"
                      />
                      <Tooltip content={<CustomChartTooltip />} />
                      <Line
                        type="monotone"
                        dataKey="volume"
                        name="Śr. objętość serii"
                        stroke="#dc2626"
                        strokeWidth={2.5}
                        dot={{
                          r: 4.5,
                          fill: '#991b1b',
                          stroke: '#09090b',
                          strokeWidth: 2,
                        }}
                        activeDot={{
                          r: 6.5,
                          fill: '#ef4444',
                          stroke: '#09090b',
                          strokeWidth: 2,
                        }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBZAKŁADKA 2: DANE (MAKSY, MASA CIAŁA, POMIARY) */}
      {subTab === 'data' && (
        <div className="space-y-4">
          {/* Przełącznik wewnątrz Dane: Maksy / Masa ciała / Pomiary */}
          <div className="grid grid-cols-3 rounded-none bg-gradient-to-r from-zinc-900 to-black border border-zinc-800/80 p-1 text-xs shadow-none">
            <button
              type="button"
              onClick={() => setDataSubTab('maxes')}
              className={`rounded-none py-1.5 font-bold uppercase tracking-wider transition-colors cursor-pointer outline-none focus:outline-none focus:ring-0 active:outline-none select-none border whitespace-nowrap ${
                dataSubTab === 'maxes'
                  ? 'bg-gradient-to-r from-zinc-800 to-zinc-900 text-white border-zinc-700 shadow-none'
                  : 'text-zinc-400 hover:text-zinc-200 border-transparent'
              }`}
            >
              Maksy
            </button>
            <button
              type="button"
              onClick={() => setDataSubTab('weight')}
              className={`rounded-none py-1.5 font-bold uppercase tracking-wider transition-colors cursor-pointer outline-none focus:outline-none focus:ring-0 active:outline-none select-none border whitespace-nowrap ${
                dataSubTab === 'weight'
                  ? 'bg-gradient-to-r from-zinc-800 to-zinc-900 text-white border-zinc-700 shadow-none'
                  : 'text-zinc-400 hover:text-zinc-200 border-transparent'
              }`}
            >
              Masa ciała
            </button>
            <button
              type="button"
              onClick={() => setDataSubTab('measurements')}
              className={`rounded-none py-1.5 font-bold uppercase tracking-wider transition-colors cursor-pointer outline-none focus:outline-none focus:ring-0 active:outline-none select-none border whitespace-nowrap ${
                dataSubTab === 'measurements'
                  ? 'bg-gradient-to-r from-zinc-800 to-zinc-900 text-white border-zinc-700 shadow-none'
                  : 'text-zinc-400 hover:text-zinc-200 border-transparent'
              }`}
            >
              Pomiary
            </button>
          </div>

          {/* SEKCJA DANE -> MASA CIAŁA */}
          {dataSubTab === 'weight' && (
            <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border border-zinc-800/80 space-y-4 shadow-md shadow-black/40 w-full max-w-full overflow-hidden box-border">
              <div className="flex items-baseline justify-between">
                <div>
                  <span className="text-xs font-semibold text-red-500 uppercase tracking-wider">
                    Ostatni pomiar masy ciała
                  </span>
                  <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-3xl font-bold text-white">
                      {bodyWeights.length > 0 ? bodyWeights[bodyWeights.length - 1].weight : '—'}
                    </span>
                    <span className="text-sm font-bold text-zinc-400">kg</span>
                  </div>
                </div>
              </div>

              {/* Wykres wagi */}
              {bodyWeights.length < 2 ? (
                <div className="py-8 px-4 text-center text-xs text-zinc-400 rounded-none bg-black/25">
                  Wprowadź co najmniej 2 pomiary wagi, aby zobaczyć wykres trendu.
                </div>
              ) : (
                <div className="w-full h-52 -ml-2 select-none outline-none focus:outline-none">
                  <ResponsiveContainer width="100%" height="100%" className="outline-none focus:outline-none select-none">
                    <LineChart
                      key={`weight-chart-${cyclesKey}`}
                      data={weightChartData}
                      margin={{ top: 15, right: 15, left: -10, bottom: 0 }}
                      style={{ outline: 'none' }}
                      tabIndex={-1}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                      {renderCycleChartOverlays(weightChartData, trainingCycles)}
                      <XAxis
                        type="number"
                        dataKey="ts"
                        scale="time"
                        domain={['dataMin', 'dataMax']}
                        padding={{ left: 16, right: 16 }}
                        ticks={
                          weightChartData.length <= 7
                            ? weightChartData.map((d) => d.ts)
                            : undefined
                        }
                        tickFormatter={formatTsShortDate}
                        tick={{ fontSize: 11, fill: '#a1a1aa' }}
                        stroke="#3f3f46"
                        tickLine={false}
                      />
                      <YAxis
                        domain={['dataMin - 1', 'dataMax + 1']}
                        tick={{ fontSize: 11, fill: '#a1a1aa' }}
                        stroke="#3f3f46"
                        tickLine={false}
                        unit=" kg"
                      />
                      <Tooltip content={<CustomWeightTooltip />} />
                      <Line
                        type="monotone"
                        dataKey="weight"
                        stroke="#dc2626"
                        strokeWidth={2.5}
                        dot={{
                          r: 4.5,
                          fill: '#991b1b',
                          stroke: '#09090b',
                          strokeWidth: 2,
                        }}
                        activeDot={{
                          r: 6.5,
                          fill: '#ef4444',
                          stroke: '#09090b',
                          strokeWidth: 2,
                        }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />
              {/* Formularz wprowadzania wagi - zoptymalizowany dla urządzeń mobilnych */}
              <form onSubmit={handleSaveWeight} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full min-w-0 max-w-full box-border">
                <div className="w-full min-w-0">
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Data pomiaru
                  </label>
                  <input
                    type="date"
                    value={weightDate}
                    onChange={(e) => setWeightDate(e.target.value)}
                    className="w-full max-w-full min-w-0 box-border rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white focus:border-red-600 focus:outline-none [color-scheme:dark] block"
                  />
                </div>
                <div className="w-full min-w-0">
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Waga (kg)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="30"
                    max="300"
                    value={newWeight}
                    onChange={(e) => setNewWeight(e.target.value)}
                    className="w-full max-w-full min-w-0 box-border rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white focus:border-red-600 focus:outline-none block"
                  />
                </div>
                <div className="flex items-end w-full min-w-0">
                  <button
                    type="submit"
                    style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
                    className="w-full rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider py-2 text-xs transition-colors cursor-pointer"
                  >
                    Zapisz pomiar
                  </button>
                </div>
              </form>

              {/* Historia wpisów wagi */}
              {bodyWeights.length > 0 && (
                <div className="divide-y divide-zinc-800/50 text-xs max-h-48 overflow-y-auto pt-1">
                  {bodyWeights
                    .slice()
                    .reverse()
                    .map((entry) => {
                      const isEditing = editingWeightId === entry.id;

                      return (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between py-2 px-1 hover:bg-zinc-900/60 rounded-none transition-colors"
                        >
                          <span className="text-zinc-400 font-sans tabular-nums">{entry.date}</span>
                          <div className="flex items-center gap-2">
                            {isEditing ? (
                              <div className="flex items-center gap-1.5 animate-in fade-in duration-150">
                                <input
                                  type="number"
                                  step="0.1"
                                  min="30"
                                  max="300"
                                  value={editingWeightVal}
                                  onChange={(e) => setEditingWeightVal(e.target.value)}
                                  className="w-20 rounded-none bg-black border border-red-600 px-2 py-0.5 text-xs font-bold text-white focus:outline-none"
                                  autoFocus
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleSaveEditWeight(entry.id);
                                    }
                                    if (e.key === 'Escape') {
                                      setEditingWeightId(null);
                                    }
                                  }}
                                />
                                <span className="text-xs text-zinc-400 font-sans">kg</span>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEditWeight(entry.id)}
                                  className="rounded-none bg-red-700 hover:bg-red-600 p-1 text-white cursor-pointer transition-colors"
                                  title="Zapisz nową wagę"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingWeightId(null)}
                                  className="rounded-none bg-black border border-zinc-800 p-1 text-zinc-400 hover:text-white cursor-pointer transition-colors"
                                  title="Anuluj"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <span className="font-bold text-white font-sans tabular-nums">{entry.weight} kg</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingWeightId(entry.id!);
                                    setEditingWeightVal(String(entry.weight));
                                  }}
                                  className="text-zinc-500 hover:text-zinc-200 p-1 cursor-pointer transition-colors"
                                  title="Edytuj pomiar wagi"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteWeight(entry.id)}
                                  className="text-zinc-500 hover:text-rose-400 p-1 cursor-pointer transition-colors"
                                  title="Usuń pomiar"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          )}

          {/* SEKCJA DANE -> POMIARY (WŁASNE POMIARY DODAWANE PRZEZ UŻYTKOWNIKA) */}
          {dataSubTab === 'measurements' && (
            <div className="space-y-4">
              {measurementTypes.length === 0 ? (
                <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-6 text-center border border-zinc-800/80 shadow-md shadow-black/40 space-y-4">
                  <div className="space-y-1.5">
                    <h3 className="text-base font-bold text-white uppercase tracking-wide">
                      Własne pomiary
                    </h3>
                    <p className="text-xs text-zinc-400 max-w-sm mx-auto leading-relaxed">
                      Dodawaj własne pomiary ciała (np. obwód bicepsa w cm, obwód klatki w cm, obwód pasa w cm) i śledź zmiany na wykresie.
                    </p>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        setMeasurementTypeError(null);
                        setNewMeasurementName('');
                        setNewMeasurementUnit('cm');
                        setIsAddMeasurementModalOpen(true);
                      }}
                      style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
                      className="inline-flex items-center gap-1.5 rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider px-5 py-2.5 text-xs transition-colors cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Dodaj pierwszy pomiar</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Główna karta wybranego pomiaru */}
                  {activeMeasurementType && (
                    <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border border-zinc-800/80 space-y-4 shadow-md shadow-black/40 w-full max-w-full overflow-hidden box-border">
                      {/* Wybór pomiaru + Dodaj nowy typ pomiaru */}
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                        <div className="flex items-center gap-2 w-full">
                          <div className="relative flex-1">
                            <select
                              value={activeMeasurementType.id ?? ''}
                              onChange={(e) => handleSelectMeasurementType(Number(e.target.value))}
                              className="w-full appearance-none rounded-none border border-zinc-700 bg-black px-3 py-2 pr-8 text-xs font-bold text-white focus:border-red-600 focus:outline-none uppercase"
                            >
                              {measurementTypes.map((mt) => (
                                <option key={mt.id} value={mt.id}>
                                  {mt.name} ({mt.unit})
                                </option>
                              ))}
                            </select>
                            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setMeasurementTypeError(null);
                              setNewMeasurementName('');
                              setNewMeasurementUnit('cm');
                              setIsAddMeasurementModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-none border border-red-700 bg-red-950/70 hover:bg-red-900 px-3 py-2 text-xs font-bold text-white uppercase tracking-wider transition-colors shrink-0 cursor-pointer"
                            title="Dodaj nowy własny pomiar"
                          >
                            <Plus className="h-3.5 w-3.5 text-red-400" />
                            <span>Dodaj</span>
                          </button>
                        </div>
                      </div>

                      <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />

                      {/* Ostatni pomiar + usuwanie typu pomiaru */}
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="text-xs font-semibold text-red-500 uppercase tracking-wider">
                            Ostatni pomiar · {activeMeasurementType.name}
                          </span>
                          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                            <span className="text-3xl font-bold text-white">
                              {activeMeasurementEntries.length > 0
                                ? activeMeasurementEntries[activeMeasurementEntries.length - 1].value
                                : '—'}
                            </span>
                            <span className="text-sm font-bold text-zinc-400">
                              {activeMeasurementType.unit}
                            </span>
                            {activeMeasurementEntries.length >= 2 && (() => {
                              const prev = activeMeasurementEntries[activeMeasurementEntries.length - 2].value;
                              const curr = activeMeasurementEntries[activeMeasurementEntries.length - 1].value;
                              const diff = Math.round((curr - prev) * 10) / 10;
                              const sign = diff > 0 ? '+' : '';
                              return (
                                <span
                                  className={`text-xs font-semibold ${
                                    diff > 0
                                      ? 'text-emerald-400'
                                      : diff < 0
                                      ? 'text-rose-400'
                                      : 'text-zinc-400'
                                  }`}
                                >
                                  ({sign}{diff} {activeMeasurementType.unit})
                                </span>
                              );
                            })()}
                          </div>
                        </div>

                        {confirmDeleteMeasurementTypeId !== activeMeasurementType.id && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteMeasurementTypeId(activeMeasurementType.id!)}
                            className="inline-flex items-center gap-1 rounded-none px-2 py-1 text-[11px] font-bold text-zinc-400 hover:bg-zinc-800/50 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                            title="Usuń ten pomiar i jego historię"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Usuń</span>
                          </button>
                        )}
                      </div>

                      {confirmDeleteMeasurementTypeId === activeMeasurementType.id && (
                        <div className="space-y-2 text-xs animate-in fade-in duration-150">
                          <div className="h-px w-full bg-gradient-to-r from-transparent via-red-800/70 to-transparent" />
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-zinc-300">
                              Usunąć pomiar „{activeMeasurementType.name}” i całą jego historię?
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleDeleteMeasurementType(activeMeasurementType.id!)}
                                className="rounded-none bg-red-700 hover:bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white uppercase cursor-pointer"
                              >
                                Tak, usuń
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteMeasurementTypeId(null)}
                                className="rounded-none bg-black border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                              >
                                Anuluj
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Wykres wybranego pomiaru */}
                      {activeMeasurementEntries.length < 2 ? (
                        <div className="py-8 text-center text-xs text-zinc-400 rounded-none bg-black/25 px-4">
                          Wprowadź co najmniej 2 pomiary dla „{activeMeasurementType.name}”, aby zobaczyć wykres trendu.
                        </div>
                      ) : (
                        <div className="w-full h-52 -ml-2 select-none outline-none focus:outline-none">
                          <ResponsiveContainer width="100%" height="100%" className="outline-none focus:outline-none select-none">
                            <LineChart
                              key={`measurement-chart-${activeMeasurementType.id}-${cyclesKey}`}
                              data={measurementChartData}
                              margin={{ top: 15, right: 15, left: -10, bottom: 0 }}
                              style={{ outline: 'none' }}
                              tabIndex={-1}
                            >
                              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                              {renderCycleChartOverlays(measurementChartData, trainingCycles)}
                              <XAxis
                                type="number"
                                dataKey="ts"
                                scale="time"
                                domain={['dataMin', 'dataMax']}
                                padding={{ left: 16, right: 16 }}
                                ticks={
                                  measurementChartData.length <= 7
                                    ? measurementChartData.map((d) => d.ts)
                                    : undefined
                                }
                                tickFormatter={formatTsShortDate}
                                tick={{ fontSize: 11, fill: '#a1a1aa' }}
                                stroke="#3f3f46"
                                tickLine={false}
                              />
                              <YAxis
                                domain={['dataMin - 1', 'dataMax + 1']}
                                tick={{ fontSize: 11, fill: '#a1a1aa' }}
                                stroke="#3f3f46"
                                tickLine={false}
                                unit={` ${activeMeasurementType.unit}`}
                              />
                              <Tooltip content={<CustomMeasurementTooltip />} />
                              <Line
                                type="monotone"
                                dataKey="value"
                                stroke="#dc2626"
                                strokeWidth={2.5}
                                dot={{
                                  r: 4.5,
                                  fill: '#991b1b',
                                  stroke: '#09090b',
                                  strokeWidth: 2,
                                }}
                                activeDot={{
                                  r: 6.5,
                                  fill: '#ef4444',
                                  stroke: '#09090b',
                                  strokeWidth: 2,
                                }}
                              />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      )}

                      <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />
                      {/* Formularz dodawania wpisu pomiaru */}
                      <form onSubmit={handleSaveMeasurementEntry} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full min-w-0 max-w-full box-border">
                        <div className="w-full min-w-0">
                          <label className="block text-xs font-medium text-zinc-300 mb-1">
                            Data pomiaru
                          </label>
                          <input
                            type="date"
                            required
                            value={measurementDate}
                            onChange={(e) => setMeasurementDate(e.target.value)}
                            className="w-full max-w-full min-w-0 box-border rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white focus:border-red-600 focus:outline-none [color-scheme:dark] block"
                          />
                        </div>
                        <div className="w-full min-w-0">
                          <label className="block text-xs font-medium text-zinc-300 mb-1">
                            Wartość ({activeMeasurementType.unit})
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min="0.1"
                            max="500"
                            required
                            placeholder="np. 40.5"
                            value={measurementValue}
                            onChange={(e) => setMeasurementValue(e.target.value)}
                            className="w-full max-w-full min-w-0 box-border rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white placeholder-zinc-600 focus:border-red-600 focus:outline-none block"
                          />
                        </div>
                        <div className="flex items-end w-full min-w-0">
                          <button
                            type="submit"
                            style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
                            className="w-full rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider py-2 text-xs transition-colors cursor-pointer"
                          >
                            Zapisz pomiar
                          </button>
                        </div>
                      </form>

                      {/* Historia wpisów wybranego pomiaru */}
                      {activeMeasurementEntries.length > 0 && (
                        <div className="divide-y divide-zinc-800/50 text-xs max-h-48 overflow-y-auto pt-1">
                          {activeMeasurementEntries
                            .slice()
                            .reverse()
                            .map((entry) => {
                              const isEditing = editingMeasurementId === entry.id;

                              return (
                                <div
                                  key={entry.id}
                                  className="flex items-center justify-between py-2 px-1 hover:bg-zinc-900/60 rounded-none transition-colors"
                                >
                                  <span className="text-zinc-400 font-sans tabular-nums">{entry.date}</span>
                                  <div className="flex items-center gap-2">
                                    {isEditing ? (
                                      <div className="flex items-center gap-1.5 animate-in fade-in duration-150">
                                        <input
                                          type="number"
                                          step="0.1"
                                          min="0.1"
                                          max="500"
                                          value={editingMeasurementVal}
                                          onChange={(e) => setEditingMeasurementVal(e.target.value)}
                                          className="w-20 rounded-none bg-black border border-red-600 px-2 py-0.5 text-xs font-bold text-white focus:outline-none"
                                          autoFocus
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              handleSaveEditMeasurementEntry(entry.id);
                                            }
                                            if (e.key === 'Escape') {
                                              setEditingMeasurementId(null);
                                            }
                                          }}
                                        />
                                        <span className="text-xs text-zinc-400 font-sans">
                                          {activeMeasurementType.unit}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleSaveEditMeasurementEntry(entry.id)}
                                          className="rounded-none bg-red-700 hover:bg-red-600 p-1 text-white cursor-pointer transition-colors"
                                          title="Zapisz nową wartość"
                                        >
                                          <Check className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setEditingMeasurementId(null)}
                                          className="rounded-none bg-black border border-zinc-800 p-1 text-zinc-400 hover:text-white cursor-pointer transition-colors"
                                          title="Anuluj"
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    ) : (
                                      <>
                                        <span className="font-bold text-white font-sans tabular-nums">
                                          {entry.value} {activeMeasurementType.unit}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingMeasurementId(entry.id!);
                                            setEditingMeasurementVal(String(entry.value));
                                          }}
                                          className="text-zinc-500 hover:text-zinc-200 p-1 cursor-pointer transition-colors"
                                          title="Edytuj pomiar"
                                        >
                                          <Pencil className="h-3 w-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteMeasurementEntry(entry.id)}
                                          className="text-zinc-500 hover:text-rose-400 p-1 cursor-pointer transition-colors"
                                          title="Usuń pomiar"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Lista wszystkich dodanych pomiarów (szybkie przełączanie) */}
                  <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border border-zinc-800/80 shadow-md shadow-black/40 space-y-2.5">
                    <h4 className="text-xs font-bold text-zinc-300 uppercase tracking-wider">
                      Twoje pomiary ({measurementTypes.length})
                    </h4>
                    <div className="divide-y divide-zinc-800/60">
                      {measurementTypes.map((mt) => {
                        const entries = measurementEntries.filter((e) => e.type_id === mt.id);
                        const latest = entries.length > 0 ? entries[entries.length - 1] : null;
                        const isSelected = activeMeasurementType?.id === mt.id;

                        return (
                          <button
                            key={mt.id}
                            type="button"
                            onClick={() => mt.id && handleSelectMeasurementType(mt.id)}
                            className={`w-full flex items-center justify-between gap-3 py-2.5 px-2 text-left transition-colors cursor-pointer ${
                              isSelected ? 'bg-red-950/30 text-white' : 'hover:bg-zinc-900/60 text-zinc-300'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold uppercase tracking-wide truncate">
                                {mt.name}
                              </div>
                              <div className="text-[11px] text-zinc-500 tabular-nums mt-0.5">
                                {latest ? `Ostatni: ${latest.date}` : 'Brak wpisów'}
                              </div>
                            </div>
                            <div className="text-sm font-bold tabular-nums shrink-0 text-white">
                              {latest ? `${latest.value} ${mt.unit}` : `— ${mt.unit}`}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* SEKCJA DANE -> MAKSY (WYKRES LINIOWY 1RM, RĘCZNE DODAWANIE I PODSUMOWANIE) */}
          {dataSubTab === 'maxes' && (
            <div className="space-y-4">
          {/* 1. WYKRES LINIOWY PROGRESJI 1RM */}
          <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border border-zinc-800/80 shadow-md shadow-black/40 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white tracking-wide uppercase">
                  Wykres maksów (1RM)
                </h3>
              </div>

              {/* Wybór ćwiczenia + Przycisk Dodaj ćwiczenie */}
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:min-w-[200px]">
                  <select
                    value={effectiveMaxExerciseId ?? ''}
                    disabled={compoundExercises.length === 0}
                    onChange={(e) => setSelectedMaxExerciseId(Number(e.target.value))}
                    className="w-full appearance-none rounded-none border border-zinc-700 bg-black px-3 py-2 pr-8 text-xs font-semibold text-white focus:border-red-600 focus:outline-none uppercase disabled:text-zinc-500"
                  >
                    {compoundExercises.length === 0 ? (
                      <option value="">Brak dodanych ćwiczeń</option>
                    ) : (
                      compoundExercises.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.name}
                        </option>
                      ))
                    )}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                </div>
                <button
                  type="button"
                  onClick={() => setIsAddMaxModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-none border border-red-700 bg-red-950/70 hover:bg-red-900 px-3 py-2 text-xs font-bold text-white uppercase tracking-wider transition-colors shrink-0 cursor-pointer"
                  title="Dodaj własne ćwiczenie z listy do śledzenia w maksach"
                >
                  <Plus className="h-3.5 w-3.5 text-red-400" />
                  <span>Dodaj</span>
                </button>
              </div>
            </div>

            <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />

            {/* Wykres Recharts dla 1RM */}
            <div>
              {maxProgressionChartData.length === 0 ? (
                <div className="py-10 px-6 text-center rounded-none bg-black/25 flex flex-col items-center justify-center">
                  <p className="text-sm font-semibold text-zinc-300 max-w-sm mx-auto leading-relaxed text-balance">
                    {currentMaxExerciseObj ? (
                      <>
                        Brak danych 1RM dla{' '}
                        <span className="text-white font-bold">{currentMaxExerciseObj.name}</span>.
                      </>
                    ) : (
                      'Dodaj ćwiczenie do śledzenia maksów, aby zobaczyć wykres 1RM.'
                    )}
                  </p>
                  <p className="mt-2 text-xs text-zinc-500 max-w-xs mx-auto leading-relaxed">
                    {currentMaxExerciseObj
                      ? 'Wykonaj trening z tym ćwiczeniem lub dodaj własny rekord w formularzu poniżej.'
                      : 'Kliknij przycisk „Dodaj”, aby wybrać ćwiczenie z bazy.'}
                  </p>
                </div>
              ) : (
                <div className="w-full h-60 -ml-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      key={`max-chart-${effectiveMaxExerciseId}-${cyclesKey}`}
                      data={maxProgressionChartData}
                      margin={{ top: 15, right: 15, left: -10, bottom: 5 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                      {renderCycleChartOverlays(maxProgressionChartData, trainingCycles)}
                      <XAxis
                        type="number"
                        dataKey="ts"
                        scale="time"
                        domain={
                          maxProgressionChartData.length === 1
                            ? [
                                maxProgressionChartData[0].ts - 86400000,
                                maxProgressionChartData[0].ts + 86400000,
                              ]
                            : ['dataMin', 'dataMax']
                        }
                        padding={{ left: 16, right: 16 }}
                        ticks={
                          maxProgressionChartData.length <= 7
                            ? maxProgressionChartData.map((d) => d.ts)
                            : undefined
                        }
                        tickFormatter={formatTsShortDate}
                        tick={{ fontSize: 11, fill: '#a1a1aa' }}
                        stroke="#3f3f46"
                        tickLine={false}
                      />
                      <YAxis
                        domain={['dataMin - 5', 'dataMax + 5']}
                        tick={{ fontSize: 11, fill: '#a1a1aa' }}
                        stroke="#3f3f46"
                        tickLine={false}
                        unit=" kg"
                      />
                      <Tooltip content={<CustomMaxTooltip />} />
                      <Line
                        type="monotone"
                        dataKey="oneRepMax"
                        name="Szacowany 1RM"
                        stroke="#dc2626"
                        strokeWidth={2.5}
                        dot={{
                          r: 4.5,
                          fill: '#991b1b',
                          stroke: '#09090b',
                          strokeWidth: 2,
                        }}
                        activeDot={{
                          r: 6.5,
                          fill: '#ef4444',
                          stroke: '#09090b',
                          strokeWidth: 2,
                        }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* 2. FORMULARZ: NOWY REKORD */}
          <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border border-zinc-800/80 space-y-3 shadow-md shadow-black/40">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-red-500 uppercase tracking-wider">
                NOWY REKORD
              </span>
            </div>
            <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />

            {manualSuccessMsg && (
              <div className="flex items-center gap-2 rounded-none bg-emerald-950/70 p-2.5 text-xs font-semibold text-emerald-300 border border-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>{manualSuccessMsg}</span>
              </div>
            )}

            <form onSubmit={handleAddManual1RMRecord} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
              {/* Wybór ćwiczenia */}
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Ćwiczenie
                </label>
                <div className="relative">
                  <select
                    value={effectiveManualExerciseId ?? ''}
                    onChange={(e) => {
                      if (e.target.value === 'ADD_FROM_LIST') {
                        setIsAddMaxModalOpen(true);
                      } else if (e.target.value) {
                        setManualExerciseId(Number(e.target.value));
                      }
                    }}
                    className="w-full appearance-none rounded-none border border-zinc-700 bg-black px-3 py-1.5 pr-8 text-xs text-white focus:border-red-600 focus:outline-none uppercase"
                  >
                    {compoundExercises.length === 0 && (
                      <option value="">Wybierz ćwiczenie...</option>
                    )}
                    {compoundExercises.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.name}
                      </option>
                    ))}
                    <option value="ADD_FROM_LIST">+ Dodaj inne ćwiczenie z listy...</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
                </div>
              </div>

              {/* Ciężar 1RM */}
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Ciężar 1RM (kg)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  max="600"
                  required
                  value={manualWeight}
                  onChange={(e) => setManualWeight(e.target.value)}
                  className="w-full rounded-none border border-zinc-700 bg-black px-3 py-1.5 text-xs text-white focus:border-red-600 focus:outline-none"
                />
              </div>

              {/* Data */}
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Data rekordu
                </label>
                <input
                  type="date"
                  required
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="w-full rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs text-white focus:border-red-600 focus:outline-none"
                />
              </div>

              {/* Wykrywanie nowego rekordu w czasie rzeczywistym */}
              {isManualTypingPR && currentSelectedManualMaxItem?.best1RM && (
                <div className="sm:col-span-4 flex items-center gap-2 p-2.5 bg-red-950/60 border border-red-700/80 animate-in fade-in duration-150">
                  <Flame className="h-4 w-4 fill-red-600 text-red-600 shrink-0 animate-pulse" />
                  <span className="text-xs font-bold text-red-400 font-sans tracking-wide">
                    Nowy PR!
                    <span className="text-zinc-300 ml-1.5 font-normal">
                      Dotychczasowy rekord dla tego boju: {currentSelectedManualMaxItem.best1RM} kg
                    </span>
                  </span>
                </div>
              )}

              {/* Przycisk */}
              <div className="sm:col-span-4 flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={!effectiveManualExerciseId}
                  style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
                  className="inline-flex items-center gap-1.5 rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 disabled:opacity-50 text-white font-bold uppercase tracking-wider px-4 py-2 text-xs transition-colors cursor-pointer"
                >
                  <span className="text-sm font-bold leading-none">+</span>
                  <span>Zapisz rekord 1RM</span>
                </button>
              </div>
            </form>
          </div>

          {/* 3. AKTUALNE MAKSY (PODSUMOWANIE REKORDÓW) */}
          <div className="space-y-3">
            <div className="px-1 flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-zinc-300 uppercase tracking-wider">
                Podsumowanie rekordów
              </h4>
            </div>

            {maxesSummaryList.length === 0 ? (
              <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-6 text-center border border-zinc-800/80 shadow-md shadow-black/40">
                <p className="text-sm font-semibold text-zinc-300">
                  Brak dodanych ćwiczeń
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  Dodaj ćwiczenie przyciskiem „Dodaj” przy wykresie lub w sekcji „Nowy rekord”, aby śledzić rekordy 1RM.
                </p>
              </div>
            ) : (
              <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border border-zinc-800/80 shadow-md shadow-black/40">
                {maxesSummaryList.map((item, idx) => {
                  const hasData = item.best1RM !== null;
                  const isConfirmingDelete = confirmDeleteExerciseId === item.exercise.id;

                  return (
                    <React.Fragment key={item.exercise.id}>
                      {idx > 0 && (
                        <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />
                      )}
                      <div className="py-3.5 first:pt-0 last:pb-0 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <div className="flex h-9 w-9 items-center justify-center rounded-none bg-black/80 border border-zinc-800/90 shrink-0 mt-0.5 overflow-hidden">
                              <CategoryIcon muscleGroup={item.exercise.muscle_group} className="w-6 h-6 object-contain opacity-85" />
                            </div>
                            <div className="min-w-0 flex-1 flex flex-col justify-center gap-1">
                              <h4 className="text-sm font-bold text-white tracking-wide uppercase break-words leading-snug">
                                {item.exercise.name}
                              </h4>
                              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                                {hasData ? (
                                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-400 font-sans tracking-tight shrink-0 tabular-nums">
                                    <Flame className="h-3.5 w-3.5 fill-red-600 text-red-500 shrink-0" />
                                    <span>{item.best1RM} kg 1RM</span>
                                  </span>
                                ) : (
                                  <span className="text-xs font-semibold text-zinc-500 font-sans tracking-tight shrink-0">
                                    Brak wpisów
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteExerciseId(item.exercise.id!)}
                            className="inline-flex items-center gap-1 h-7 rounded-none px-2 text-xs font-bold text-zinc-500 hover:bg-zinc-800/50 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                            title="Usuń ćwiczenie i jego rekordy z listy maksów"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Usuń</span>
                          </button>
                        </div>

                        {hasData && (
                          <div className="text-[11px] text-zinc-400 flex items-center justify-between pl-12">
                            <span>{item.source}</span>
                            <span className="font-mono text-[11px]">{item.date}</span>
                          </div>
                        )}

                        {isConfirmingDelete && (
                          <div className="pt-2 flex items-center justify-between text-xs animate-in fade-in duration-150 pl-12">
                            <span className="text-zinc-300">Usunąć z podsumowania rekordów?</span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  await handleDeleteMaxRecord(item);
                                  handleRemoveTrackedMaxExercise(item.exercise.id!);
                                  setConfirmDeleteExerciseId(null);
                                }}
                                className="rounded-none bg-red-700 hover:bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white uppercase cursor-pointer"
                              >
                                Tak, usuń
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteExerciseId(null)}
                                className="rounded-none bg-black border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                              >
                                Anuluj
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </div>
            </div>
          )}
        </div>
      )}

      {/* SUBZAKŁADKA 3: HISTORIA TRENINGÓW */}
      {subTab === 'history' && <WorkoutHistoryView />}

      {/* MODAL WYSZUKIWANIA ĆWICZENIA DO WYKRESU */}
      {isExerciseSearchModalOpen && (
        <div
          onClick={() => setIsExerciseSearchModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 border border-zinc-800 p-4 sm:p-5 shadow-2xl space-y-3.5 max-h-[85vh] flex flex-col"
          >
            {/* Nagłówek modalu */}
            <div className="flex items-center justify-between pb-1">
              <div className="flex items-center gap-2">
                <Search className="h-4 w-4 text-red-500" />
                <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                  Wybierz ćwiczenie do wykresu
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsExerciseSearchModalOpen(false)}
                className="text-zinc-400 hover:text-white p-1 cursor-pointer transition-colors"
                title="Zamknij"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />

            {/* Pole wyszukiwania */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500 pointer-events-none" />
              <input
                type="text"
                autoFocus
                placeholder="Szukaj po nazwie (np. wyciskanie, przysiad)..."
                value={exerciseSearchQuery}
                onChange={(e) => setExerciseSearchQuery(e.target.value)}
                className="w-full rounded-none border border-zinc-700 bg-black py-2 pl-9 pr-9 text-xs font-medium text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none uppercase"
              />
              {exerciseSearchQuery && (
                <button
                  type="button"
                  onClick={() => setExerciseSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white p-0.5 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Filtry grup mięśniowych */}
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1 shrink-0">
              {MUSCLE_GROUPS.map((group) => {
                const isActive = exerciseMuscleFilter === group;
                return (
                  <button
                    key={group}
                    type="button"
                    onClick={() => setExerciseMuscleFilter(group)}
                    className={`px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0 border ${
                      isActive
                        ? 'bg-red-600 text-white border-red-500'
                        : 'bg-black text-zinc-400 border-zinc-800 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    {group}
                  </button>
                );
              })}
            </div>

            {/* Lista wyników */}
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 divide-y divide-zinc-900 min-h-[220px]">
              {filteredExercisesForSearch.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500">
                  Nie znaleziono ćwiczeń dla zapytania „{exerciseSearchQuery}”.
                </div>
              ) : (
                filteredExercisesForSearch.map((ex) => {
                  const isSelected = ex.id === currentExerciseId;
                  const hasData = ex.id ? exercisesWithDataIds.has(ex.id) : false;

                  return (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => ex.id && handleSelectExercise(ex.id)}
                      className={`w-full text-left p-2.5 rounded-none transition-colors cursor-pointer flex items-center justify-between gap-3 border ${
                        isSelected
                          ? 'bg-gradient-to-r from-red-950 via-zinc-950 to-black border-red-700 text-white'
                          : 'bg-black/50 hover:bg-zinc-900 border-transparent text-zinc-300'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className={`text-xs font-bold uppercase tracking-wide truncate ${isSelected ? 'text-white' : 'text-zinc-200'}`}>
                            {ex.name}
                          </span>
                          {hasData && (
                            <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider bg-red-950/80 text-red-400 border border-red-800 shrink-0">
                              Dane sesji
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-zinc-500 uppercase tracking-wider block mt-0.5">
                          {ex.muscle_group}
                        </span>
                      </div>
                      {isSelected && (
                        <Check className="h-4 w-4 text-red-500 shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {/* Dolna informacja */}
            <div className="pt-2 border-t border-zinc-800 text-[10px] text-zinc-500 flex items-center justify-between shrink-0">
              <span>Wyniki: {filteredExercisesForSearch.length} z {exercises.length}</span>
              <span>Kliknij, aby wybrać do wykresu</span>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DODAJ ĆWICZENIE DO MAKSÓW Z BAZY ĆWICZEŃ */}
      {isAddMaxModalOpen && (
        <div
          onClick={() => setIsAddMaxModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 border border-zinc-800 p-4 sm:p-5 shadow-2xl space-y-3.5 max-h-[85vh] flex flex-col"
          >
            {/* Nagłówek modalu */}
            <div className="flex items-center justify-between pb-1">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-red-500" />
                <div>
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                    Dodaj ćwiczenie do maksów
                  </h3>
                  <span className="text-[10px] text-zinc-400 block">
                    Wybierz ćwiczenie z biblioteki, aby śledzić jego rekordy 1RM
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddMaxModalOpen(false)}
                className="text-zinc-400 hover:text-white p-1 cursor-pointer transition-colors"
                title="Zamknij"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />

            {/* Pole wyszukiwania */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500 pointer-events-none" />
              <input
                type="text"
                autoFocus
                placeholder="Szukaj ćwiczenia (np. hantle, wyciskanie, przysiad)..."
                value={maxSearchQuery}
                onChange={(e) => setMaxSearchQuery(e.target.value)}
                className="w-full rounded-none border border-zinc-700 bg-black py-2 pl-9 pr-9 text-xs font-medium text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none uppercase"
              />
              {maxSearchQuery && (
                <button
                  type="button"
                  onClick={() => setMaxSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white p-0.5 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Filtry partii mięśniowych */}
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1 shrink-0">
              {MUSCLE_GROUPS.map((group) => {
                const isActive = maxMuscleFilter === group;
                return (
                  <button
                    key={group}
                    type="button"
                    onClick={() => setMaxMuscleFilter(group)}
                    className={`px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0 border ${
                      isActive
                        ? 'bg-red-600 text-white border-red-500'
                        : 'bg-black text-zinc-400 border-zinc-800 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    {group}
                  </button>
                );
              })}
            </div>

            {/* Lista wyników */}
            <div className="flex-1 overflow-y-auto pr-1 divide-y divide-zinc-800/60 min-h-[220px]">
              {filteredExercisesForMaxSearch.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500">
                  Nie znaleziono ćwiczeń dla zapytania „{maxSearchQuery}”.
                </div>
              ) : (
                filteredExercisesForMaxSearch.map((ex) => {
                  const isAlreadyTracked = trackedMaxExerciseIds.includes(ex.id!);

                  return (
                    <button
                      key={ex.id}
                      type="button"
                      disabled={isAlreadyTracked}
                      onClick={() => ex.id && handleAddTrackedMaxExercise(ex.id)}
                      className={`w-full text-left py-2.5 px-2 rounded-none transition-colors flex items-center justify-between gap-3 ${
                        isAlreadyTracked
                          ? 'text-zinc-500 cursor-not-allowed opacity-60'
                          : 'hover:bg-zinc-900/60 text-zinc-200 cursor-pointer'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wide truncate text-white">
                            {ex.name}
                          </span>
                          {isAlreadyTracked && (
                            <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider bg-zinc-800 text-zinc-400 border border-zinc-700 shrink-0">
                              Śledzone
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-zinc-500 uppercase tracking-wider block mt-0.5">
                          {ex.muscle_group}
                        </span>
                      </div>

                      <div className="shrink-0">
                        {isAlreadyTracked ? (
                          <Check className="h-4 w-4 text-zinc-500" />
                        ) : (
                          <span className="text-xs font-bold text-red-500 uppercase flex items-center gap-1">
                            <span>Dodaj</span>
                            <span className="text-sm font-bold leading-none">+</span>
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Stopka modalu */}
            <div className="pt-2 border-t border-zinc-800 text-[10px] text-zinc-500 flex items-center justify-between shrink-0">
              <span>Wyniki: {filteredExercisesForMaxSearch.length} z {exercises.length}</span>
              <span>Kliknij ćwiczenie, aby dodać do wykresu 1RM</span>
            </div>
          </div>
        </div>
      )}
      {/* MODAL: DODAJ WŁASNY POMIAR */}
      {isAddMeasurementModalOpen && (
        <div
          onClick={() => setIsAddMeasurementModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 border border-zinc-800 p-4 sm:p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between pb-1">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-red-500" />
                <div>
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                    Dodaj własny pomiar
                  </h3>
                  <span className="text-[10px] text-zinc-400 block">
                    Utwórz kategorię pomiaru do regularnego śledzenia
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddMeasurementModalOpen(false)}
                className="text-zinc-400 hover:text-white p-1 cursor-pointer transition-colors"
                title="Zamknij"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-700/75 to-transparent" />

            <form onSubmit={handleCreateMeasurementType} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Nazwa pomiaru
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  placeholder="np. Obwód bicepsa"
                  value={newMeasurementName}
                  onChange={(e) => {
                    setNewMeasurementName(e.target.value);
                    setMeasurementTypeError(null);
                  }}
                  className="w-full rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs font-medium text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {['Obwód bicepsa', 'Obwód klatki', 'Obwód pasa', 'Obwód uda'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setNewMeasurementName(preset);
                        setNewMeasurementUnit('cm');
                        setMeasurementTypeError(null);
                      }}
                      className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider bg-black border border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-600 cursor-pointer transition-colors"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Jednostka pomiaru
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    maxLength={10}
                    placeholder="cm"
                    value={newMeasurementUnit}
                    onChange={(e) => setNewMeasurementUnit(e.target.value)}
                    className="w-24 rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs font-bold text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5">
                    {['cm', 'mm', '%', 'kg'].map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setNewMeasurementUnit(u)}
                        className={`px-2.5 py-1.5 text-xs font-bold border transition-colors cursor-pointer ${
                          newMeasurementUnit.trim() === u
                            ? 'bg-red-600 text-white border-red-500'
                            : 'bg-black text-zinc-400 border-zinc-800 hover:text-white'
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {measurementTypeError && (
                <div className="p-2 bg-red-950/70 border border-red-700 text-xs font-semibold text-red-300">
                  {measurementTypeError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setIsAddMeasurementModalOpen(false)}
                  className="rounded-none bg-black border border-zinc-800 px-3 py-2 text-xs text-zinc-400 hover:text-white cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
                  className="rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider px-4 py-2 text-xs transition-colors cursor-pointer"
                >
                  Dodaj pomiar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

function TooltipCycleBadges({ cycles }: { cycles?: ChartCycleInfo[] }) {
  if (!cycles || cycles.length === 0) return null;
  return (
    <div className="mt-1.5 pt-1.5 border-t border-zinc-800 space-y-0.5">
      {cycles.map((c, idx) => (
        <div
          key={c.id ?? idx}
          className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5"
        >
          <span
            className={`h-1.5 w-1.5 shrink-0 ${
              c.isEnd && !c.isStart ? 'bg-emerald-500' : 'bg-red-500'
            }`}
          />
          <span>
            W trakcie cyklu:{' '}
            <strong className="text-white uppercase">{c.name}</strong>
            {c.isStart && c.isEnd ? (
              <span className="text-zinc-400 ml-1">(Start/Koniec)</span>
            ) : c.isStart ? (
              <span className="text-red-400 ml-1">(Start)</span>
            ) : c.isEnd ? (
              <span className="text-emerald-400 ml-1">(Koniec)</span>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  );
}

// Custom Tooltip dla wykresu ćwiczeń w Dark Mode
function CustomChartTooltip({ active, payload }: any) {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="rounded-none bg-black p-2.5 border-2 border-zinc-700 text-xs shadow-2xl">
        <div className="font-semibold text-white mb-0.5 tabular-nums">{data.date}</div>
        <div className="text-red-500 font-bold tabular-nums">
          Śr. objętość serii: {data.volume} kg
        </div>
        {data.setsCount > 0 && (
          <div className="text-zinc-400 text-[11px] tabular-nums mt-0.5">
            {data.setsCount} {getSetsWord(data.setsCount)} · śr. {data.avgWeight} kg × {data.avgReps}
          </div>
        )}
        <TooltipCycleBadges cycles={data.cycles} />
      </div>
    );
  }
  return null;
}

// Custom Tooltip dla wykresu 1RM w Dark Mode
function CustomMaxTooltip({ active, payload }: any) {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="rounded-none bg-black p-2.5 border-2 border-zinc-700 text-xs shadow-2xl">
        <div className="font-semibold text-white mb-0.5">{data.date}</div>
        <div className="text-red-500 font-bold text-sm">
          1RM: {data.oneRepMax} kg
        </div>
        <div className="text-zinc-400 text-[11px] mt-0.5">
          Źródło: {data.source}
        </div>
        {data.details && (
          <div className="text-zinc-500 text-[10px] mt-0.5">
            {data.details}
          </div>
        )}
        <TooltipCycleBadges cycles={data.cycles} />
      </div>
    );
  }
  return null;
}

// Custom Tooltip dla wagi ciała w Dark Mode
function CustomWeightTooltip({ active, payload }: any) {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="rounded-none bg-black p-2.5 border-2 border-zinc-700 text-xs shadow-2xl">
        <div className="text-zinc-400 text-[11px]">{data.fullDate}</div>
        <div className="font-bold text-red-500 mt-0.5">{data.weight} kg</div>
        <TooltipCycleBadges cycles={data.cycles} />
      </div>
    );
  }
  return null;
}

// Custom Tooltip dla własnych pomiarów ciała w Dark Mode
function CustomMeasurementTooltip({ active, payload }: any) {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="rounded-none bg-black p-2.5 border-2 border-zinc-700 text-xs shadow-2xl">
        <div className="text-zinc-400 text-[11px] tabular-nums">{data.fullDate}</div>
        <div className="font-bold text-red-500 mt-0.5 tabular-nums">
          {data.value} {data.unit}
        </div>
        <TooltipCycleBadges cycles={data.cycles} />
      </div>
    );
  }
  return null;
}
