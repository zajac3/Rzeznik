import React, { useState, useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Trash2,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Edit2,
  Check,
  X,
  Repeat,
} from 'lucide-react';
import {
  db,
  createRoutineDay,
  deleteRoutineDay,
  updateRoutineDayName,
  addExerciseToRoutineDay,
  removeExerciseFromRoutineDay,
  updateRoutineExerciseTargetSets,
  reorderRoutineExercises,
  assignRoutineDayToDate,
  unassignRoutineDayFromDate,
  type RoutineExercise,
  type TrainingCycle,
} from '../db/db';
import {
  getMonthCalendarCells,
  POLISH_MONTHS_NOMINATIVE,
  POLISH_DAYS_SHORT,
  formatPolishFriendlyDate,
  getTodayISO,
} from '../utils/dateUtils';
import { AddExerciseModal } from './AddExerciseModal';
import { RecurringWorkoutModal } from './RecurringWorkoutModal';
import {
  TrainingCyclesSection,
  formatCalendarCycleLabel,
} from './TrainingCyclesSection';
import { CategoryIcon } from '../utils/categoryIcons';

function formatCalendarRoutineLabel(name?: string): string {
  if (!name) return '';
  let cleaned = name.trim();
  if (!cleaned) return '';

  // Jeśli nazwa ma prefiks "Dzień N - ..." lub "Dzień N: ...", użyj części właściwej po nim
  const dayPrefixWithRest = cleaned.match(/^dzie[nń]\s*\d+\s*[-–:]\s*(.+)$/i);
  if (dayPrefixWithRest && dayPrefixWithRest[1].trim()) {
    cleaned = dayPrefixWithRest[1].trim();
  } else {
    const onlyDayMatch = cleaned.match(/^dzie[nń]\s*(\d+)$/i);
    if (onlyDayMatch) {
      return `D${onlyDayMatch[1]}`;
    }
  }

  const tokens = cleaned
    .split(/[\s+\-/&:,()]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return cleaned.slice(0, 2).toUpperCase();

  if (tokens.length === 1) {
    const single = tokens[0].toUpperCase();
    return single.length <= 3 ? single : single.slice(0, 2);
  }

  return tokens
    .slice(0, 3)
    .map((token) => (/^\d+$/.test(token) ? token : token[0]))
    .join('')
    .toUpperCase();
}

export interface PlanViewProps {
  onGoToActiveWorkout?: () => void;
}

export const PlanView: React.FC<PlanViewProps> = ({ onGoToActiveWorkout }) => {
  // Calendar month state
  const [calendarDate, setCalendarDate] = useState<Date>(() => new Date());
  const [selectedCalendarDateISO, setSelectedCalendarDateISO] = useState<string | null>(null);
  const [isConfirmDeleteCalendarSession, setIsConfirmDeleteCalendarSession] = useState(false);

  // New day creation state
  const [isCreatingDay, setIsCreatingDay] = useState(false);
  const [newDayName, setNewDayName] = useState('');

  // Exercise modal target day
  const [activeRoutineDayForExercise, setActiveRoutineDayForExercise] = useState<number | null>(null);

  // Editing day name inline
  const [editingDayId, setEditingDayId] = useState<number | null>(null);
  const [editingDayName, setEditingDayName] = useState('');

  // Potwierdzenie usunięcia szablonu
  const [confirmDeleteDayId, setConfirmDeleteDayId] = useState<number | null>(null);

  // Rozwinięte szablony dni treningowych (domyślnie wszystkie zwinięte)
  const [expandedDayIds, setExpandedDayIds] = useState<Set<number>>(new Set());

  // Recurring workout modal state
  const [isRecurringModalOpen, setIsRecurringModalOpen] = useState(false);
  const [recurringModalInitialDate, setRecurringModalInitialDate] = useState<string | null>(null);
  const [recurringModalInitialRoutineId, setRecurringModalInitialRoutineId] = useState<number | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [openEndModalCycleId, setOpenEndModalCycleId] = useState<number | null>(null);

  // Stany przeciągania / zmiany kolejności ćwiczeń w szablonach (Desktop + Touch)
  const [dragState, setDragState] = useState<{
    dayId: number;
    draggedIndex: number;
    dragOverIndex: number | null;
  } | null>(null);
  const touchDragRef = useRef<{
    dayId: number;
    startIndex: number;
    currentOverIndex: number;
    startX: number;
    startY: number;
    isDragging: boolean;
  } | null>(null);
  const [activeQuickMove, setActiveQuickMove] = useState<{
    dayId: number;
    index: number;
  } | null>(null);

  useEffect(() => {
    if (!selectedCalendarDateISO) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedCalendarDateISO(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedCalendarDateISO]);

  useEffect(() => {
    if (!activeQuickMove) return;
    const handleDocumentClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-routine-quick-move-menu="true"]')) return;
      if (
        target?.closest(
          `[data-routine-quick-move-wrapper="${activeQuickMove.dayId}-${activeQuickMove.index}"]`
        )
      ) {
        return;
      }
      setActiveQuickMove(null);
    };
    document.addEventListener('pointerdown', handleDocumentClick);
    return () => {
      document.removeEventListener('pointerdown', handleDocumentClick);
    };
  }, [activeQuickMove]);

  const toggleDayCollapse = (dayId: number) => {
    setActiveQuickMove((prev) => (prev?.dayId === dayId ? null : prev));
    setExpandedDayIds((prev) => {
      const next = new Set(prev);
      if (next.has(dayId)) {
        next.delete(dayId);
      } else {
        next.add(dayId);
      }
      return next;
    });
  };

  const handleReorderTemplateExercises = async (
    dayId: number,
    dayExercisesList: RoutineExercise[],
    fromIndex: number,
    toIndex: number
  ) => {
    if (fromIndex === toIndex) return;
    if (
      fromIndex < 0 ||
      fromIndex >= dayExercisesList.length ||
      toIndex < 0 ||
      toIndex >= dayExercisesList.length
    ) {
      return;
    }

    const next = [...dayExercisesList];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);

    const orderedIds = next
      .map((item) => item.id)
      .filter((id): id is number => id !== undefined);
    await reorderRoutineExercises(dayId, orderedIds);
  };

  const handleExerciseTouchStart = (e: React.TouchEvent, dayId: number, index: number) => {
    if (e.touches.length === 0) return;
    const touch = e.touches[0];
    setActiveQuickMove(null);
    touchDragRef.current = {
      dayId,
      startIndex: index,
      currentOverIndex: index,
      startX: touch.clientX,
      startY: touch.clientY,
      isDragging: false,
    };
  };

  const handleExerciseTouchMove = (e: React.TouchEvent) => {
    const current = touchDragRef.current;
    if (!current || e.touches.length === 0) return;
    const touch = e.touches[0];
    const deltaY = Math.abs(touch.clientY - current.startY);

    if (deltaY > 6 || current.isDragging) {
      if (!current.isDragging) {
        current.isDragging = true;
        setDragState({
          dayId: current.dayId,
          draggedIndex: current.startIndex,
          dragOverIndex: current.startIndex,
        });
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try {
            navigator.vibrate(20);
          } catch {}
        }
      }
      if (e.cancelable) {
        e.preventDefault();
      }

      const element = document.elementFromPoint(touch.clientX, touch.clientY);
      const rowEl = element?.closest('[data-routine-exercise-index]');
      if (rowEl) {
        const rawDayId = rowEl.getAttribute('data-routine-exercise-day');
        const rawIdx = rowEl.getAttribute('data-routine-exercise-index');
        if (rawDayId !== null && rawIdx !== null) {
          const targetDayId = parseInt(rawDayId, 10);
          const targetIdx = parseInt(rawIdx, 10);
          if (
            targetDayId === current.dayId &&
            !isNaN(targetIdx) &&
            targetIdx !== current.currentOverIndex
          ) {
            current.currentOverIndex = targetIdx;
            setDragState({
              dayId: current.dayId,
              draggedIndex: current.startIndex,
              dragOverIndex: targetIdx,
            });
          }
        }
      }
    }
  };

  const handleExerciseTouchEnd = (dayId: number, dayExercisesList: RoutineExercise[]) => {
    const current = touchDragRef.current;
    if (
      current &&
      current.dayId === dayId &&
      current.isDragging &&
      current.startIndex !== current.currentOverIndex
    ) {
      handleReorderTemplateExercises(
        dayId,
        dayExercisesList,
        current.startIndex,
        current.currentOverIndex
      );
    }
    touchDragRef.current = null;
    setDragState(null);
  };

  // Live queries
  const daysList = useLiveQuery(async () => {
    return await db.routineDays.orderBy('day_number').toArray();
  }, []) ?? [];

  const routineExercises = useLiveQuery(async () => {
    return await db.routineExercises.toArray();
  }, []) ?? [];

  const exercises = useLiveQuery(async () => {
    return await db.exercises.toArray();
  }, []) ?? [];

  const workoutDays = useLiveQuery(async () => {
    return await db.workoutDays.toArray();
  }, []) ?? [];

  const trainingCycles = useLiveQuery(async () => {
    return await db.trainingCycles.orderBy('start_date').reverse().toArray();
  }, []) ?? [];

  const exerciseMap = new Map(exercises.map((e) => [e.id, e]));
  const workoutDayMap = new Map(workoutDays.map((d) => [d.date, d]));

  const cycleStartsByDate = new Map<string, TrainingCycle[]>();
  const cycleEndsByDate = new Map<string, TrainingCycle[]>();
  for (const tc of trainingCycles) {
    const starts = cycleStartsByDate.get(tc.start_date) || [];
    starts.push(tc);
    cycleStartsByDate.set(tc.start_date, starts);

    const ends = cycleEndsByDate.get(tc.end_date) || [];
    ends.push(tc);
    cycleEndsByDate.set(tc.end_date, ends);
  }

  // Month navigation
  const currentYear = calendarDate.getFullYear();
  const currentMonth = calendarDate.getMonth();
  const monthName = POLISH_MONTHS_NOMINATIVE[currentMonth];
  const calendarCells = getMonthCalendarCells(currentYear, currentMonth);

  const handlePrevMonth = () => {
    setCalendarDate(new Date(currentYear, currentMonth - 1, 1, 12, 0, 0));
  };

  const handleNextMonth = () => {
    setCalendarDate(new Date(currentYear, currentMonth + 1, 1, 12, 0, 0));
  };

  const handleCurrentMonth = () => {
    setCalendarDate(new Date());
  };

  // Day creation
  const handleCreateDay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDayName.trim()) return;
    const name = newDayName.trim();
    setNewDayName('');
    setIsCreatingDay(false);

    try {
      const newId = await createRoutineDay(name);
      if (newId) {
        setExpandedDayIds((prev) => new Set(prev).add(newId));
      }
    } catch (err) {
      console.error('Błąd tworzenia dnia:', err);
    }
  };

  // Trwałe usuwanie dnia (po potwierdzeniu)
  const handleDeleteRoutineDay = async (dayId: number) => {
    try {
      await deleteRoutineDay(dayId);
      setConfirmDeleteDayId(null);
    } catch (err) {
      console.error('Błąd usuwania dnia z bazy:', err);
    }
  };

  const handleSaveEditedName = async (dayId: number) => {
    if (editingDayName.trim()) {
      const trimmed = editingDayName.trim();
      await updateRoutineDayName(dayId, trimmed);
    }
    setEditingDayId(null);
  };

  // Stepper target sets
  const handleAdjustTargetSets = async (reId: number, currentSets: number, delta: number) => {
    const next = Math.max(1, Math.min(10, currentSets + delta));
    await updateRoutineExerciseTargetSets(reId, next);
  };

  // Assign routine to calendar date
  const handleAssignToDate = async (routineDayId: number) => {
    if (!selectedCalendarDateISO) return;
    await assignRoutineDayToDate(selectedCalendarDateISO, routineDayId);
    setSelectedCalendarDateISO(null);
  };

  const handleUnassignFromDate = async () => {
    if (!selectedCalendarDateISO) return;
    await unassignRoutineDayFromDate(selectedCalendarDateISO);
  };

  const selectedDateRecord = selectedCalendarDateISO ? workoutDayMap.get(selectedCalendarDateISO) : undefined;

  return (
    <div className="space-y-4 max-w-xl mx-auto text-zinc-100 font-sans">
      {/* Powiadomienie o zaplanowaniu cyklu */}
      {bannerNotice && (
        <div className="flex items-center justify-between p-3 bg-gradient-to-r from-red-950 via-zinc-950 to-black border-2 border-red-600 text-white text-xs font-bold shadow-lg animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <Check className="h-4 w-4 text-red-400 shrink-0" />
            <span>{bannerNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerNotice(null)}
            className="text-zinc-400 hover:text-white p-0.5 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 1. INTERAKTYWNY WIDOK KALENDARZA (WIDOK MIESIĄCA) */}
      <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border-2 border-zinc-700/80 shadow-lg shadow-black/60 space-y-3.5">
        {/* Month Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarIcon className="h-4 w-4 text-red-500" />
            <h2 className="text-sm font-bold text-zinc-100 tracking-wider uppercase">
              {monthName} {currentYear}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                setRecurringModalInitialDate(selectedCalendarDateISO || getTodayISO());
                setRecurringModalInitialRoutineId(null);
                setIsRecurringModalOpen(true);
              }}
              className="h-7 w-7 flex items-center justify-center rounded-none border border-red-800/80 bg-gradient-to-r from-red-950/80 to-black text-red-400 hover:text-white hover:border-red-600 transition-colors cursor-pointer outline-none focus:outline-none select-none"
              title="Zaplanuj treningi"
              aria-label="Zaplanuj treningi"
            >
              <Repeat className="h-3.5 w-3.5 text-red-500" />
            </button>
            <button
              type="button"
              onClick={handleCurrentMonth}
              className="h-7 px-2.5 flex items-center justify-center rounded-none border border-zinc-700 bg-gradient-to-b from-zinc-900 to-black text-xs font-bold text-red-500 hover:text-red-400 hover:border-red-600/80 transition-colors cursor-pointer uppercase tracking-wider outline-none focus:outline-none select-none"
            >
              Dziś
            </button>
            <button
              type="button"
              onClick={handlePrevMonth}
              className="h-7 w-7 flex items-center justify-center rounded-none border border-zinc-700 bg-gradient-to-b from-zinc-900 to-black text-zinc-400 hover:text-zinc-100 hover:border-zinc-500 transition-colors cursor-pointer outline-none focus:outline-none select-none"
              aria-label="Poprzedni miesiąc"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleNextMonth}
              className="h-7 w-7 flex items-center justify-center rounded-none border border-zinc-700 bg-gradient-to-b from-zinc-900 to-black text-zinc-400 hover:text-zinc-100 hover:border-zinc-500 transition-colors cursor-pointer outline-none focus:outline-none select-none"
              aria-label="Następny miesiąc"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Days of week header (Pn - Nd) */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center pb-2 border-b border-zinc-800">
          {POLISH_DAYS_SHORT.map((day) => (
            <span key={day} className="text-[10px] font-bold text-zinc-400 py-1 uppercase tracking-wider">
              {day}
            </span>
          ))}
        </div>

        {/* Month Grid Cells */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {calendarCells.map((cell) => {
            const dayRecord = workoutDayMap.get(cell.dateISO);
            const hasAssigned = Boolean(dayRecord?.routine_day_name);
            const isSelected = selectedCalendarDateISO === cell.dateISO;
            const startCycles = cycleStartsByDate.get(cell.dateISO) || [];
            const endCycles = cycleEndsByDate.get(cell.dateISO) || [];

            return (
              <button
                key={cell.dateISO}
                type="button"
                onClick={() => setSelectedCalendarDateISO(cell.dateISO)}
                className={`relative flex flex-col items-center justify-start min-h-[54px] rounded-none p-1 sm:p-1.5 transition-colors text-center cursor-pointer outline-none focus:outline-none select-none ${
                  isSelected
                    ? 'bg-gradient-to-b from-red-950 via-zinc-950 to-black text-white font-bold border-2 border-red-600 shadow-[0_0_12px_rgba(220,38,38,0.35)]'
                    : cell.isToday
                    ? 'bg-gradient-to-b from-zinc-900 to-black text-red-500 font-bold border-2 border-red-800'
                    : cell.isCurrentMonth
                    ? 'bg-gradient-to-b from-zinc-900/60 to-black text-zinc-200 border border-zinc-800 hover:border-zinc-600'
                    : 'bg-black text-zinc-600 border border-zinc-900/60 opacity-40'
                }`}
              >
                <span
                  className={`text-xs font-bold ${
                    isSelected
                      ? 'text-white'
                      : cell.isToday
                      ? 'text-red-500'
                      : cell.isCurrentMonth
                      ? 'text-zinc-200'
                      : 'text-zinc-600'
                  }`}
                >
                  {cell.dayNumber}
                </span>

                {/* Plakietka przypisanego dnia (inicjały nazwy szablonu) */}
                {hasAssigned && (
                  <span
                    className="mt-1 w-full rounded-none bg-gradient-to-r from-red-900 to-red-950 border border-red-700 px-0.5 py-0.5 text-[9px] sm:text-[10px] font-bold text-red-200 text-center uppercase tracking-normal leading-tight whitespace-nowrap overflow-hidden"
                    title={dayRecord?.routine_day_name}
                  >
                    {formatCalendarRoutineLabel(dayRecord?.routine_day_name)}
                  </span>
                )}

                {/* Osobne plakietki startu i końca cyklu */}
                {startCycles.map((tc) => (
                  <span
                    key={`start-${tc.id}`}
                    className="mt-1 w-full rounded-none bg-red-950/90 border border-red-500/90 px-0.5 py-0.5 text-[9px] sm:text-[10px] font-bold text-red-300 text-center uppercase tracking-normal leading-tight whitespace-nowrap overflow-hidden"
                    title={`Początek cyklu: ${tc.name}`}
                  >
                    {formatCalendarCycleLabel(tc.name)}
                  </span>
                ))}

                {endCycles.map((tc) => (
                  <span
                    key={`end-${tc.id}`}
                    className="mt-1 w-full rounded-none bg-emerald-950/90 border border-emerald-500/80 px-0.5 py-0.5 text-[9px] sm:text-[10px] font-bold text-emerald-300 text-center uppercase tracking-normal leading-tight whitespace-nowrap overflow-hidden"
                    title={`Koniec cyklu: ${tc.name}`}
                  >
                    {formatCalendarCycleLabel(tc.name)}
                  </span>
                ))}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. ZESTAWY TRENINGOWE (LISTA DNI + PRZYCISK DODAJ DZIEŃ) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <div>
            <h3 className="text-base sm:text-lg font-bold text-white tracking-wider uppercase whitespace-nowrap">
              Szablony treningowe
            </h3>
          </div>

          <button
            type="button"
            onClick={() => setIsCreatingDay(true)}
            style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
            className="flex items-center gap-1.5 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider rounded-none px-3.5 sm:px-4 py-2 text-xs shadow-none cursor-pointer shrink-0 ml-2"
          >
            <span className="text-base font-bold leading-none">+</span>
            <span>Dodaj</span>
          </button>
        </div>

        {/* Formularz tworzenia nowego dnia */}
        {isCreatingDay && (
          <form
            onSubmit={handleCreateDay}
            className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 border-2 border-zinc-700 space-y-3 shadow-lg"
          >
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
              <h4 className="text-xs font-bold text-zinc-100 uppercase tracking-wider">Nowy dzień treningowy</h4>
              <button
                type="button"
                onClick={() => setIsCreatingDay(false)}
                className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Anuluj
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                Nazwa dnia (np. Dzień 1 - Push A)
              </label>
              <input
                type="text"
                required
                autoFocus
                placeholder="np. Dzień 1 - Push A"
                value={newDayName}
                onChange={(e) => setNewDayName(e.target.value)}
                className="w-full rounded-none border border-zinc-700 bg-black px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsCreatingDay(false)}
                className="rounded-none border border-zinc-800 bg-black px-3 py-1.5 text-xs font-bold text-zinc-400 hover:text-white cursor-pointer"
              >
                Anuluj
              </button>
              <button
                type="submit"
                style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
                className="rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider px-4 py-2 text-xs transition-colors cursor-pointer"
              >
                Zatwierdź
              </button>
            </div>
          </form>
        )}

        {/* Lista stworzonych dni */}
        {daysList.length === 0 ? (
          <div className="rounded-none bg-gradient-to-b from-zinc-900 to-zinc-950 p-6 text-center border-2 border-zinc-800 shadow-none">
            <p className="text-sm font-semibold text-zinc-300">
              Brak zdefiniowanych dni treningowych
            </p>
          </div>
        ) : (
          daysList.map((day) => {
            const dayExercises = routineExercises
              .filter((re) => re.routine_day_id === day.id)
              .sort((a, b) => a.sort_order - b.sort_order);

            const isEditing = editingDayId === day.id;
            const isExpanded = expandedDayIds.has(day.id!);
            const isConfirmingDelete = confirmDeleteDayId === day.id;

            return (
              <div
                key={day.id}
                className="rounded-none bg-gradient-to-b from-[#141417] via-[#0e0e11] to-[#08080a] p-4 sm:p-5 border-2 border-zinc-700/80 shadow-lg shadow-black/50"
              >
                {/* Header szablonu w stylu widoku Trening */}
                <div
                  onClick={() => !isEditing && toggleDayCollapse(day.id!)}
                  className={`flex items-center justify-between gap-2 select-none group outline-none focus:outline-none ${
                    !isEditing ? 'cursor-pointer' : ''
                  }`}
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleSaveEditedName(day.id!);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-2 w-full min-w-0 py-0.5"
                    >
                      <div className="flex items-center justify-center h-7 w-7 rounded-none bg-black border border-zinc-800 text-red-500 shrink-0">
                        <Edit2 className="h-3.5 w-3.5" />
                      </div>
                      <input
                        type="text"
                        autoFocus
                        value={editingDayName}
                        onChange={(e) => setEditingDayName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation();
                            setEditingDayId(null);
                          }
                        }}
                        placeholder="Nazwa szablonu..."
                        className="flex-1 min-w-0 rounded-none border-2 border-red-600 bg-black px-2.5 py-1 text-xs font-bold text-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="flex items-center gap-1 shrink-0 rounded-none bg-red-700 hover:bg-red-600 px-2.5 py-1 text-xs font-bold text-white cursor-pointer"
                        title="Zapisz nazwę"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span className="text-[11px] uppercase tracking-wider">Zapisz</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditingDayId(null);
                        }}
                        className="flex items-center gap-1 shrink-0 rounded-none border border-zinc-700 bg-black hover:bg-zinc-800 px-2.5 py-1 text-xs font-bold text-zinc-400 hover:text-white cursor-pointer"
                        title="Anuluj edycję"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span className="text-[11px] uppercase tracking-wider">Anuluj</span>
                      </button>
                    </form>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <h4 className="text-sm sm:text-base font-bold text-white tracking-wider uppercase truncate group-hover:text-red-400">
                          {day.name}
                        </h4>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingDayId(day.id!);
                            setEditingDayName(day.name);
                          }}
                          className="text-zinc-500 hover:text-zinc-200 p-1 rounded-none cursor-pointer shrink-0"
                          title="Zmień nazwę"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* Prawa strona nagłówka jak w zakładce Trening */}
                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setRecurringModalInitialDate(selectedCalendarDateISO || getTodayISO());
                            setRecurringModalInitialRoutineId(day.id!);
                            setIsRecurringModalOpen(true);
                          }}
                          className="flex items-center justify-center rounded-none border border-zinc-800 bg-black px-2 py-1 text-xs text-red-400 hover:border-red-700 hover:text-white cursor-pointer"
                          title={`Zaplanuj ${day.name} w kalendarzu`}
                          aria-label={`Zaplanuj ${day.name}`}
                        >
                          <Repeat className="h-3.5 w-3.5 text-red-500" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setConfirmDeleteDayId((prev) => (prev === day.id ? null : day.id!));
                          }}
                          className={`flex items-center gap-1 rounded-none border px-2 py-1 text-xs cursor-pointer ${
                            isConfirmingDelete
                              ? 'border-red-700 bg-red-950/60 text-rose-300'
                              : 'border-zinc-800 bg-black text-zinc-400 hover:border-red-900 hover:text-rose-400'
                          }`}
                          title="Usuń ten dzień z planu"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span className="text-[11px] font-bold uppercase tracking-wider hidden sm:inline">Usuń</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleDayCollapse(day.id!);
                          }}
                          className="flex items-center justify-center h-7 w-7 rounded-none border border-zinc-800 bg-black text-zinc-400 hover:text-white hover:border-zinc-700 cursor-pointer select-none shrink-0 outline-none focus:outline-none"
                          title={isExpanded ? 'Zwiń szablon' : 'Rozwiń szablon'}
                          aria-label={isExpanded ? 'Zwiń szablon' : 'Rozwiń szablon'}
                        >
                          <ChevronDown
                            className={`h-4 w-4 transition-transform duration-200 ${
                              isExpanded ? 'rotate-0 text-red-500' : '-rotate-90 text-zinc-300'
                            }`}
                          />
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Potwierdzenie usunięcia szablonu */}
                {isConfirmingDelete && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-3 flex flex-wrap items-center justify-between gap-2 p-2.5 bg-black/80 border border-red-900/70"
                  >
                    <span className="text-xs font-medium text-zinc-200">
                      Usunąć szablon <strong className="text-white uppercase">{day.name}</strong>?
                    </span>
                    <div className="flex items-center gap-2 ml-auto">
                      <button
                        type="button"
                        onClick={() => handleDeleteRoutineDay(day.id!)}
                        className="rounded-none bg-red-700 hover:bg-red-600 px-2.5 py-1 text-xs font-bold text-white uppercase cursor-pointer"
                      >
                        Tak, usuń
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDayId(null)}
                        className="rounded-none bg-black border border-zinc-800 px-2.5 py-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
                      >
                        Anuluj
                      </button>
                    </div>
                  </div>
                )}

                {/* Rozwijana zawartość szablonu - układ jak w zakładce Trening (utrzymywana w DOM przez hidden bez migotania ikon) */}
                <div className={isExpanded ? 'mt-3 space-y-3' : 'hidden'}>
                  <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800/90 to-transparent" />

                  {/* Lista ćwiczeń w zestawie */}
                  {dayExercises.length === 0 ? (
                    <div className="relative -mx-2 sm:-mx-2.5 px-4 sm:px-5 py-3 text-center">
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-black/40"
                        style={{
                          maskImage:
                            'linear-gradient(to bottom, transparent, black 14px, black calc(100% - 14px), transparent), linear-gradient(to right, transparent, black 16px, black calc(100% - 16px), transparent)',
                          WebkitMaskImage:
                            'linear-gradient(to bottom, transparent, black 14px, black calc(100% - 14px), transparent), linear-gradient(to right, transparent, black 16px, black calc(100% - 16px), transparent)',
                          maskComposite: 'intersect',
                          WebkitMaskComposite: 'source-in',
                        }}
                      />
                      <p className="relative text-xs text-zinc-400">
                        Brak ćwiczeń w tym dniu. Dodaj pierwsze ćwiczenie poniżej.
                      </p>
                    </div>
                  ) : (
                    <div className="relative -mx-2 sm:-mx-2.5 px-4 sm:px-5 py-0.5">
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-black/40"
                        style={{
                          maskImage:
                            'linear-gradient(to bottom, transparent, black 20px, black calc(100% - 20px), transparent), linear-gradient(to right, transparent, black 16px, black calc(100% - 16px), transparent)',
                          WebkitMaskImage:
                            'linear-gradient(to bottom, transparent, black 20px, black calc(100% - 20px), transparent), linear-gradient(to right, transparent, black 16px, black calc(100% - 16px), transparent)',
                          maskComposite: 'intersect',
                          WebkitMaskComposite: 'source-in',
                        }}
                      />
                      <div className="relative">
                        {dayExercises.map((re, idx) => {
                          const ex = exerciseMap.get(re.exercise_id);
                          const isDraggingThis =
                            dragState !== null &&
                            dragState.dayId === day.id &&
                            dragState.draggedIndex === idx;
                          const isDragOverThis =
                            dragState !== null &&
                            dragState.dayId === day.id &&
                            dragState.dragOverIndex === idx;
                          const isQuickMoveOpen =
                            activeQuickMove !== null &&
                            activeQuickMove.dayId === day.id &&
                            activeQuickMove.index === idx;
                          const canReorder = dayExercises.length > 1;
                          const openMenuUpwards =
                            dayExercises.length >= 2 && idx === dayExercises.length - 1;

                          return (
                            <React.Fragment key={re.id}>
                              {idx > 0 && (
                                <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800/90 to-transparent" />
                              )}
                              <div
                                data-routine-exercise-day={day.id}
                                data-routine-exercise-index={idx}
                                onDragOver={(e) => {
                                  if (dragState && dragState.dayId === day.id) {
                                    e.preventDefault();
                                    if (dragState.dragOverIndex !== idx) {
                                      setDragState({ ...dragState, dragOverIndex: idx });
                                    }
                                  }
                                }}
                                onDrop={(e) => {
                                  if (dragState && dragState.dayId === day.id) {
                                    e.preventDefault();
                                    if (dragState.draggedIndex !== idx) {
                                      handleReorderTemplateExercises(
                                        day.id!,
                                        dayExercises,
                                        dragState.draggedIndex,
                                        idx
                                      );
                                    }
                                    setDragState(null);
                                  }
                                }}
                                className={`relative flex items-center justify-between gap-2 py-3 ${
                                  isDraggingThis
                                    ? 'opacity-40 scale-[0.99]'
                                    : isDragOverThis
                                    ? 'bg-red-950/20 outline outline-1 outline-red-500/70'
                                    : ''
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <div className="flex h-9 w-9 items-center justify-center rounded-none bg-black/90 border border-zinc-800/90 shrink-0 overflow-hidden">
                                    <CategoryIcon
                                      muscleGroup={ex?.muscle_group}
                                      className="w-6 h-6 object-contain opacity-90"
                                    />
                                  </div>

                                  {/* Uchwyt 3 kropek (przeciąganie góra/dół + menu szybkiego przesuwania) */}
                                  <div
                                    className="relative shrink-0"
                                    data-routine-quick-move-wrapper={`${day.id}-${idx}`}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div
                                      role="button"
                                      tabIndex={0}
                                      draggable={canReorder}
                                      onDragStart={() => {
                                        if (!canReorder) return;
                                        setActiveQuickMove(null);
                                        setDragState({
                                          dayId: day.id!,
                                          draggedIndex: idx,
                                          dragOverIndex: idx,
                                        });
                                      }}
                                      onDragEnd={() => setDragState(null)}
                                      onTouchStart={(e) => {
                                        if (canReorder) {
                                          handleExerciseTouchStart(e, day.id!, idx);
                                        }
                                      }}
                                      onTouchMove={(e) => {
                                        if (canReorder) {
                                          handleExerciseTouchMove(e);
                                        }
                                      }}
                                      onTouchEnd={() => {
                                        if (canReorder) {
                                          handleExerciseTouchEnd(day.id!, dayExercises);
                                        }
                                      }}
                                      onTouchCancel={() => {
                                        if (canReorder) {
                                          handleExerciseTouchEnd(day.id!, dayExercises);
                                        }
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveQuickMove((prev) =>
                                          prev !== null && prev.dayId === day.id && prev.index === idx
                                            ? null
                                            : { dayId: day.id!, index: idx }
                                        );
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          setActiveQuickMove((prev) =>
                                            prev !== null && prev.dayId === day.id && prev.index === idx
                                              ? null
                                              : { dayId: day.id!, index: idx }
                                          );
                                        }
                                      }}
                                      className={`flex items-center justify-center h-8 w-5 rounded-none transition-colors select-none shrink-0 outline-none focus:outline-none ${
                                        canReorder
                                          ? 'cursor-grab active:cursor-grabbing'
                                          : 'cursor-pointer'
                                      } ${
                                        isDraggingThis
                                          ? 'text-red-400'
                                          : 'text-zinc-500 hover:text-white'
                                      }`}
                                      style={canReorder ? { touchAction: 'none' } : undefined}
                                      title={
                                        canReorder
                                          ? 'Opcje ćwiczenia / przytrzymaj i przeciągnij, aby zmienić kolejność'
                                          : 'Opcje ćwiczenia'
                                      }
                                      aria-label="Opcje ćwiczenia"
                                    >
                                      <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
                                        <circle cx="12" cy="5" r="2.2" />
                                        <circle cx="12" cy="12" r="2.2" />
                                        <circle cx="12" cy="19" r="2.2" />
                                      </svg>
                                    </div>

                                    {isQuickMoveOpen && (
                                      <div
                                        data-routine-quick-move-menu="true"
                                        onClick={(e) => e.stopPropagation()}
                                        className={`absolute left-0 ${
                                          openMenuUpwards ? 'bottom-8' : 'top-8'
                                        } z-30 min-w-[165px] bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 border-2 border-zinc-700 p-1.5 shadow-2xl space-y-1 animate-in fade-in zoom-in-95 duration-100`}
                                      >
                                        {canReorder && (
                                          <>
                                            <div className="text-[9px] font-bold text-zinc-500 uppercase tracking-wider px-2 py-1 border-b border-zinc-800">
                                              Przesuń ćwiczenie
                                            </div>
                                            {idx > 0 && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  handleReorderTemplateExercises(
                                                    day.id!,
                                                    dayExercises,
                                                    idx,
                                                    idx - 1
                                                  );
                                                  setActiveQuickMove(null);
                                                }}
                                                className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs font-bold text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                                              >
                                                <span>↑</span>
                                                <span>W górę</span>
                                              </button>
                                            )}
                                            {idx < dayExercises.length - 1 && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  handleReorderTemplateExercises(
                                                    day.id!,
                                                    dayExercises,
                                                    idx,
                                                    idx + 1
                                                  );
                                                  setActiveQuickMove(null);
                                                }}
                                                className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs font-bold text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                                              >
                                                <span>↓</span>
                                                <span>W dół</span>
                                              </button>
                                            )}
                                            {idx > 1 && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  handleReorderTemplateExercises(
                                                    day.id!,
                                                    dayExercises,
                                                    idx,
                                                    0
                                                  );
                                                  setActiveQuickMove(null);
                                                }}
                                                className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs font-bold text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                                              >
                                                <span>⇈</span>
                                                <span>Na samą górę</span>
                                              </button>
                                            )}
                                            {idx < dayExercises.length - 2 && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  handleReorderTemplateExercises(
                                                    day.id!,
                                                    dayExercises,
                                                    idx,
                                                    dayExercises.length - 1
                                                  );
                                                  setActiveQuickMove(null);
                                                }}
                                                className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs font-bold text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                                              >
                                                <span>⇊</span>
                                                <span>Na sam dół</span>
                                              </button>
                                            )}
                                            <div className="border-t border-zinc-800 my-1" />
                                          </>
                                        )}

                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveQuickMove(null);
                                            removeExerciseFromRoutineDay(re.id!);
                                          }}
                                          className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs font-bold text-rose-400 hover:text-rose-300 hover:bg-red-950/50 transition-colors cursor-pointer"
                                          title="Usuń ćwiczenie"
                                        >
                                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                          <span>Usuń</span>
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  <div className="min-w-0 flex-1">
                                    <span className="text-xs sm:text-sm font-bold text-white tracking-wide uppercase block break-words leading-snug">
                                      {ex?.name ?? 'Ćwiczenie'}
                                    </span>
                                  </div>
                                </div>

                                {/* Stepper liczby serii + usuń ćwiczenie */}
                                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                                  <div className="flex items-center h-7 bg-black/80 rounded-none border border-zinc-800 px-1">
                                    <button
                                      type="button"
                                      onClick={() => handleAdjustTargetSets(re.id!, re.target_sets, -1)}
                                      className="h-5 w-5 rounded-none text-xs font-bold text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                                    >
                                      -
                                    </button>
                                    <span className="px-2 text-xs font-bold text-zinc-200 tabular-nums whitespace-nowrap">
                                      {re.target_sets} {re.target_sets === 1 ? 'seria' : 'serie'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleAdjustTargetSets(re.id!, re.target_sets, 1)}
                                      className="h-5 w-5 rounded-none text-xs font-bold text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                                    >
                                      +
                                    </button>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => removeExerciseFromRoutineDay(re.id!)}
                                    className="text-zinc-500 hover:text-rose-400 p-1 cursor-pointer rounded-none"
                                    title="Usuń ćwiczenie"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            </React.Fragment>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Przycisk dodaj ćwiczenie */}
                  <button
                    type="button"
                    onClick={() => setActiveRoutineDayForExercise(day.id!)}
                    className="flex w-full items-center justify-center gap-2 rounded-none border border-dashed border-zinc-800/90 bg-black/50 hover:bg-black/80 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:border-red-800/70 hover:text-zinc-200 transition-colors cursor-pointer"
                  >
                    <span className="text-sm font-bold text-red-500/85 leading-none">+</span>
                    <span>Dodaj ćwiczenie do {day.name}</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 2.5. CYKLE TRENINGOWE (NA SAMYM DOLE ZAKŁADKI PLAN) */}
      <TrainingCyclesSection
        cycles={trainingCycles}
        openEndModalCycleId={openEndModalCycleId}
        onClearOpenEndModalCycleId={() => setOpenEndModalCycleId(null)}
      />

      {/* 3. MODAL PRZYPISANIA DO KALENDARZA */}
      {selectedCalendarDateISO && (
        <div
          onClick={() => setSelectedCalendarDateISO(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/90 animate-in fade-in duration-150 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md max-h-[82vh] overflow-y-auto rounded-none border-2 border-zinc-700 bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-5 space-y-4 shadow-2xl cursor-default"
          >
            <div className="flex items-center justify-between pb-3 border-b-2 border-zinc-800">
              <div>
                <span className="text-xs font-semibold text-red-500 uppercase tracking-wider">
                  Szablony treningowe
                </span>
                <h3 className="text-sm font-bold text-zinc-100 tracking-wider uppercase">
                  {formatPolishFriendlyDate(selectedCalendarDateISO)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCalendarDateISO(null)}
                className="rounded-none border border-zinc-800 bg-black p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Informacje o początkach i końcach cykli w tym dniu */}
            {((cycleStartsByDate.get(selectedCalendarDateISO)?.length ?? 0) > 0 ||
              (cycleEndsByDate.get(selectedCalendarDateISO)?.length ?? 0) > 0) && (
              <div className="space-y-2">
                {cycleStartsByDate.get(selectedCalendarDateISO)?.map((tc) => (
                  <div
                    key={`modal-start-${tc.id}`}
                    className="p-2.5 bg-red-950/40 border border-red-700/80 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="h-2 w-2 bg-red-500 shrink-0" />
                      <span className="text-red-300 font-bold uppercase truncate">
                        Początek cyklu: {tc.name}
                      </span>
                    </div>
                  </div>
                ))}

                {cycleEndsByDate.get(selectedCalendarDateISO)?.map((tc) => (
                  <div
                    key={`modal-end-${tc.id}`}
                    className="p-2.5 bg-emerald-950/40 border border-emerald-700/80 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="h-2 w-2 bg-emerald-500 shrink-0" />
                      <span className="text-emerald-300 font-bold uppercase truncate">
                        Koniec cyklu: {tc.name}
                      </span>
                    </div>
                    {tc.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenEndModalCycleId(tc.id!);
                          setSelectedCalendarDateISO(null);
                        }}
                        className="shrink-0 px-2 py-1 bg-emerald-600/20 hover:bg-emerald-600/40 border border-emerald-500/70 text-emerald-200 text-[10px] font-bold uppercase tracking-wider cursor-pointer"
                      >
                        {tc.end_data ? 'Edytuj koniec' : 'Wpisz dane'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {selectedDateRecord?.routine_day_name ? (
              <div className="rounded-none bg-black p-3.5 border border-zinc-800 space-y-2">
                <span className="text-xs text-zinc-400 block">Przypisany dzień treningowy:</span>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-bold text-zinc-100 uppercase">
                      {selectedDateRecord.routine_day_name}
                    </span>
                    {isConfirmDeleteCalendarSession ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-zinc-300">Usunąć trening?</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await handleUnassignFromDate();
                            setIsConfirmDeleteCalendarSession(false);
                          }}
                          className="rounded-none bg-red-700 hover:bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white uppercase cursor-pointer"
                        >
                          Tak, usuń
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsConfirmDeleteCalendarSession(false)}
                          className="rounded-none bg-black border border-zinc-800 px-2 py-0.5 text-xs text-zinc-400 hover:text-white cursor-pointer"
                        >
                          Anuluj
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setIsConfirmDeleteCalendarSession(true)}
                        className="text-red-500 hover:text-red-400 font-bold uppercase text-xs border-b border-red-900 pb-0.5 cursor-pointer tracking-wider"
                      >
                        Usuń trening
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-zinc-400">
                Wybierz dzień treningowy do przypisania:
              </p>
            )}

            {/* Przycisk przejścia do planowania zestawu */}
            <button
              type="button"
              onClick={() => {
                setRecurringModalInitialDate(selectedCalendarDateISO);
                setRecurringModalInitialRoutineId(selectedDateRecord?.routine_day_id || null);
                setIsRecurringModalOpen(true);
                setSelectedCalendarDateISO(null);
              }}
              className="flex w-full items-center justify-center gap-2 py-2 px-3 rounded-none border border-red-800/80 bg-gradient-to-r from-red-950/70 to-black hover:from-red-900/80 hover:to-black text-red-300 hover:text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
            >
              <Repeat className="h-3.5 w-3.5 text-red-500" />
              <span>Zaplanuj od tej daty...</span>
            </button>

            {/* Lista zestawów do przypisania */}
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {daysList.length === 0 ? (
                <p className="text-xs text-zinc-400 py-4 text-center">
                  Brak utworzonych dni treningowych. Utwórz najpierw dzień w szablonach treningowych.
                </p>
              ) : (
                daysList.map((rd) => {
                  const isCurrent = selectedDateRecord?.routine_day_id === rd.id;
                  return (
                    <button
                      key={rd.id}
                      type="button"
                      onClick={() => handleAssignToDate(rd.id!)}
                      className={`flex w-full items-center justify-between p-3 rounded-none border text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? 'border-2 border-red-600 bg-gradient-to-r from-red-950 to-black text-white font-bold'
                          : 'border border-zinc-800 bg-black hover:border-zinc-600 text-zinc-200'
                      }`}
                    >
                      <div>
                        <span className="text-xs font-bold block uppercase">{rd.name}</span>
                        <span className="text-[10px] text-zinc-400">
                          {routineExercises.filter((re) => re.routine_day_id === rd.id).length} ĆWICZEŃ
                        </span>
                      </div>

                      <span className="text-xs font-bold text-red-500 uppercase">
                        {isCurrent ? 'PRZYPISANO' : 'WYBIERZ'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setSelectedCalendarDateISO(null)}
                className="w-full rounded-none border border-zinc-800 bg-black py-2.5 text-xs font-bold uppercase tracking-wider text-zinc-300 hover:bg-zinc-900 transition-colors cursor-pointer"
              >
                Zamknij
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal wyboru ćwiczenia */}
      <AddExerciseModal
        isOpen={activeRoutineDayForExercise !== null}
        onClose={() => setActiveRoutineDayForExercise(null)}
        onSelectExercise={async (exerciseId) => {
          if (activeRoutineDayForExercise) {
            await addExerciseToRoutineDay(activeRoutineDayForExercise, exerciseId, 3);
            setExpandedDayIds((prev) => new Set(prev).add(activeRoutineDayForExercise));
            setActiveRoutineDayForExercise(null);
          }
        }}
        existingExerciseIds={
          activeRoutineDayForExercise
            ? routineExercises
                .filter((re) => re.routine_day_id === activeRoutineDayForExercise)
                .map((re) => re.exercise_id)
            : []
        }
      />

      {/* Modal planowania treningów cyklicznych */}
      <RecurringWorkoutModal
        isOpen={isRecurringModalOpen}
        onClose={() => setIsRecurringModalOpen(false)}
        routineDays={daysList}
        routineExercises={routineExercises}
        workoutDays={workoutDays}
        initialDateISO={recurringModalInitialDate}
        initialRoutineDayId={recurringModalInitialRoutineId}
        onSuccess={(msg, targetDate) => {
          setBannerNotice(msg);
          if (targetDate) {
            setCalendarDate(new Date(targetDate.getFullYear(), targetDate.getMonth(), 1, 12, 0, 0));
          }
          setTimeout(() => {
            setBannerNotice((prev) => (prev === msg ? null : prev));
          }, 6000);
        }}
      />
    </div>
  );
};
