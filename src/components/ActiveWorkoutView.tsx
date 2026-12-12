import React, { useState, useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Trash2,
  Check,
  Dumbbell,
  RotateCcw,
  Pencil,
  X,
  Flame,
  Droplet,
  ChevronDown,
  FileText,
  ArrowUp,
  ArrowDown,
  ArrowLeftRight,
} from 'lucide-react';
import {
  db,
  getOrCreateWorkoutDay,
  addExtraExerciseToWorkoutDay,
  addLoggedSet,
  updateLoggedSet,
  deleteLoggedSet,
  removeTaskFromDay,
  movePlannedTask,
  reorderPlannedTasksList,
  getFullDayDetails,
  assignRoutineDayToDate,
  unassignRoutineDayFromDate,
  deleteWorkoutSessionByDate,
  saveWorkoutDayNotesByDate,
  getHistoricalPRs,
  isSetNewPR,
  calculateEpley1RM,
  getExerciseTrend,
  getWorkoutTrend,
  type FullDayDetails,
  type FullTaskDetails,
  type RoutineDay,
  type PreviousWorkoutSummary,
  type LoggedSet,
  type ExerciseHistoricalPR,
  type TrainingCycle,
} from '../db/db';
import {
  getTodayISO,
  formatPolishFriendlyDate,
  POLISH_DAYS_SHORT,
  formatDateToISO,
} from '../utils/dateUtils';
import { AddExerciseModal } from './AddExerciseModal';
import { CategoryIcon } from '../utils/categoryIcons';

const getSetsWord = (count: number) => {
  if (count === 1) return 'seria';
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) {
    return 'serie';
  }
  return 'serii';
};

const formatExerciseWord = (count: number) => {
  if (count === 1) return 'ćwiczenie';
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) {
    return 'ćwiczenia';
  }
  return 'ćwiczeń';
};

export const ActiveWorkoutView: React.FC = () => {
  const todayISO = getTodayISO();
  const [selectedDate, setSelectedDate] = useState<string>(todayISO);
  const [isAddExtraOpen, setIsAddExtraOpen] = useState(false);
  const [isSelectPlanModalOpen, setIsSelectPlanModalOpen] = useState(false);
  const [isConfirmDeleteSession, setIsConfirmDeleteSession] = useState(false);
  const [isWorkoutMenuOpen, setIsWorkoutMenuOpen] = useState(false);
  const [notesInput, setNotesInput] = useState<string>('');
  const [isNotesSaved, setIsNotesSaved] = useState<boolean>(false);
  const [isNotesExpanded, setIsNotesExpanded] = useState<boolean>(false);
  const [isConfirmDeleteNote, setIsConfirmDeleteNote] = useState<boolean>(false);
  const [deleteNotesFeedbackMsg, setDeleteNotesFeedbackMsg] = useState<string | null>(null);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<number>>(new Set());
  const [expandAllTasksOnNextLoad, setExpandAllTasksOnNextLoad] = useState<boolean>(false);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsConfirmDeleteSession(false);
    setIsWorkoutMenuOpen(false);
    setIsConfirmDeleteNote(false);
    setIsNotesExpanded(false);
    setExpandedTaskIds(new Set());
    setExpandAllTasksOnNextLoad(false);
    setDeleteNotesFeedbackMsg(null);
  }, [selectedDate]);

  useEffect(() => {
    if (!isSelectPlanModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSelectPlanModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSelectPlanModalOpen]);

  // Dni treningowe: 30 dni w przeszłość, dzień dzisiejszy w centrum i 30 dni w przyszłość
  const dateRange = React.useMemo(() => {
    const list: { dateISO: string; dayNumber: number; dayShort: string; isToday: boolean }[] = [];
    const base = new Date();
    base.setHours(12, 0, 0, 0);
    // Zakres 30 dni wstecz i 30 dni naprzód (łącznie 61 dni, dzień dzisiejszy dokładnie w centrum)
    for (let offset = -30; offset <= 30; offset++) {
      const d = new Date(base);
      d.setDate(base.getDate() + offset);
      const iso = formatDateToISO(d);
      let dayIndex = d.getDay() - 1;
      if (dayIndex === -1) dayIndex = 6;

      list.push({
        dateISO: iso,
        dayNumber: d.getDate(),
        dayShort: POLISH_DAYS_SHORT[dayIndex],
        isToday: iso === todayISO,
      });
    }
    return list;
  }, [todayISO]);

  // Funkcja wyśrodkowująca dzień dzisiejszy w poziomym pasku
  const centerOnToday = React.useCallback((smooth = false) => {
    if (!scrollRef.current) return;
    const container = scrollRef.current;
    const todayEl = container.querySelector<HTMLElement>('[data-today="true"]');
    if (todayEl) {
      const containerWidth = container.clientWidth;
      const target = todayEl.offsetLeft - (containerWidth / 2) + (todayEl.offsetWidth / 2);
      if (smooth) {
        container.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
      } else {
        container.scrollLeft = Math.max(0, target);
      }
    } else {
      container.scrollLeft = (container.scrollWidth - container.clientWidth) / 2;
    }
  }, []);

  // Przewiń na start tak, aby dzień dzisiejszy był dokładnie po środku
  useEffect(() => {
    centerOnToday(false);
    const timer = setTimeout(() => {
      centerOnToday(false);
    }, 60);
    return () => clearTimeout(timer);
  }, [centerOnToday]);

  // Pobierz szablony dni z planu
  const routineDays: RoutineDay[] = useLiveQuery(async () => {
    return await db.routineDays.orderBy('day_number').toArray();
  }, []) ?? [];

  // Live query wszystkich zaplanowanych dni
  const allWorkoutDays = useLiveQuery(async () => {
    return await db.workoutDays.toArray();
  }, []) ?? [];

  const workoutDaysMap = new Map(allWorkoutDays.map((d) => [d.date, d]));

  const trainingCycles = useLiveQuery(async () => {
    return await db.trainingCycles.toArray();
  }, []) ?? [];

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

  // Live Query szczegółów dnia dla zaznaczonej daty (CZYSTY READ-ONLY BEZ EFEKTÓW UBOCZNYCH)
  const dayData: FullDayDetails | null | undefined = useLiveQuery(
    async () => {
      return await getFullDayDetails(selectedDate);
    },
    [selectedDate]
  );


  const isSavingNotesRef = useRef<boolean>(false);

  // Synchronizacja pola notatki z bazą danych (pozostaje domyślnie zwinięta)
  useEffect(() => {
    const existingNotes = dayData?.notes || '';
    setNotesInput(existingNotes);
    setIsNotesSaved(false);
  }, [dayData?.notes, selectedDate]);

  const handleSaveNotes = async () => {
    if (isSavingNotesRef.current) return;
    isSavingNotesRef.current = true;
    try {
      await saveWorkoutDayNotesByDate(selectedDate, notesInput);
      setIsNotesSaved(true);
      setTimeout(() => setIsNotesSaved(false), 2500);
    } catch (err) {
      console.error('Błąd zapisu notatki:', err);
    } finally {
      isSavingNotesRef.current = false;
    }
  };

  const handleDeleteNotes = async () => {
    if (isSavingNotesRef.current) return;
    isSavingNotesRef.current = true;
    try {
      await saveWorkoutDayNotesByDate(selectedDate, '');
      setNotesInput('');
      setIsConfirmDeleteNote(false);
      setDeleteNotesFeedbackMsg('Usunięto notatkę ✓');
      setTimeout(() => setDeleteNotesFeedbackMsg(null), 2500);
    } catch (err) {
      console.error('Błąd usuwania notatki:', err);
    } finally {
      isSavingNotesRef.current = false;
    }
  };

  // Automatyczne rozwijanie ćwiczeń po dodaniu planu treningowego lub skopiowaniu sesji
  useEffect(() => {
    if (expandAllTasksOnNextLoad && dayData?.tasks && dayData.tasks.length > 0) {
      const allIds = new Set(dayData.tasks.map((t) => t.id!).filter(Boolean));
      setExpandedTaskIds(allIds);
      setExpandAllTasksOnNextLoad(false);
    }
  }, [expandAllTasksOnNextLoad, dayData?.tasks]);

  const toggleTaskExpand = (taskId: number) => {
    setExpandedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const handleSelectPlan = async (routineDayId: number) => {
    await assignRoutineDayToDate(selectedDate, routineDayId);
    setExpandAllTasksOnNextLoad(true);
    setIsSelectPlanModalOpen(false);
  };

  const handleDeleteTask = async (taskId?: number) => {
    if (!taskId) return;
    setExpandedTaskIds((prev) => {
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
    await removeTaskFromDay(taskId);
  };

  const handleAddExtraExercise = async (exerciseId: number) => {
    let dayId = dayData?.id;
    if (!dayId) {
      const newDay = await getOrCreateWorkoutDay(selectedDate, 'in_progress');
      dayId = newDay.id!;
    }
    const newTaskId = await addExtraExerciseToWorkoutDay(dayId, exerciseId, 0);
    if (newTaskId) {
      setExpandedTaskIds((prev) => new Set(prev).add(newTaskId));
    }
    setIsAddExtraOpen(false);
  };

  // Pobierz dotychczasowe rekordy sprzed wybranej daty sesji (lub ogólne w bazie)
  const priorPRs = useLiveQuery(async () => {
    return await getHistoricalPRs(selectedDate);
  }, [selectedDate]) ?? new Map<number, ExerciseHistoricalPR>();

  // Obliczanie rekordów (PR) osiągniętych w bieżącej sesji treningowej
  const sessionPRs = React.useMemo(() => {
    if (!dayData?.tasks) return [];
    const list: Array<{
      exerciseId: number;
      exerciseName: string;
      weight: number;
      reps: number;
      estimated1RM: number;
      priorWeight: number;
    }> = [];

    for (const task of dayData.tasks) {
      if (!task.exercise_id || task.sets.length === 0) continue;
      const prior = priorPRs.get(task.exercise_id);
      let topSet: LoggedSet | null = null;
      let topEst = 0;

      for (const s of task.sets) {
        if (isSetNewPR(s.weight, s.reps, prior)) {
          const est = calculateEpley1RM(s.weight, s.reps);
          if (!topSet || est > topEst || s.weight > topSet.weight) {
            topSet = s;
            topEst = est;
          }
        }
      }

      if (topSet) {
        list.push({
          exerciseId: task.exercise_id,
          exerciseName: task.exercise?.name ?? 'Ćwiczenie',
          weight: topSet.weight,
          reps: topSet.reps,
          estimated1RM: topEst,
          priorWeight: prior?.maxWeight ?? 0,
        });
      }
    }

    return list;
  }, [dayData, priorPRs]);

  const workoutTrend = React.useMemo(() => {
    if (!dayData?.tasks || dayData.tasks.length === 0) return null;
    return getWorkoutTrend(dayData.tasks);
  }, [dayData?.tasks]);

  const hasExercises = Boolean(dayData?.tasks && dayData.tasks.length > 0);
  const hasTemplate = Boolean(dayData?.routine_day_id || (dayData?.routine_day_name && dayData.routine_day_name.trim() !== ''));

  // Zadania zaplanowane w ramach planu (ćwiczenia dodane poza planem nie wpływają na pasek postępu)
  const plannedTasks = React.useMemo(() => {
    return (dayData?.tasks ?? []).filter((t) => !t.is_extra);
  }, [dayData?.tasks]);

  const currentComputedTarget = React.useMemo(() => {
    return plannedTasks.reduce((acc, t) => {
      const planned = t.target_sets && t.target_sets > 0 ? t.target_sets : 3;
      return acc + Math.max(planned, t.sets?.length || 0);
    }, 0);
  }, [plannedTasks]);

  // Stan zwijania / rozwijania całego treningu
  const [isEntireWorkoutCollapsed, setIsEntireWorkoutCollapsed] = useState<boolean>(false);

  // Stany przeciągania / zmiany kolejności ćwiczeń (Desktop + Touch na telefonach)
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const touchStartIndexRef = useRef<number | null>(null);
  const touchCurrentOverIndexRef = useRef<number | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const isTouchDraggingRef = useRef<boolean>(false);

  // Funkcja zmiany kolejności ćwiczeń w bazie danych
  const handleReorderTasks = async (fromIndex: number, toIndex: number) => {
    if (!dayData?.id || !dayData.tasks || fromIndex === toIndex) return;
    if (fromIndex < 0 || fromIndex >= dayData.tasks.length || toIndex < 0 || toIndex >= dayData.tasks.length) return;

    const newTasks = [...dayData.tasks];
    const [movedTask] = newTasks.splice(fromIndex, 1);
    newTasks.splice(toIndex, 0, movedTask);

    const orderedIds = newTasks.map((t) => t.id).filter((id): id is number => id !== undefined);
    await reorderPlannedTasksList(dayData.id, orderedIds);
  };

  const handleTouchStart = (e: React.TouchEvent, index: number) => {
    const touch = e.touches[0];
    touchStartIndexRef.current = index;
    touchCurrentOverIndexRef.current = index;
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    isTouchDraggingRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartIndexRef.current === null || !touchStartPosRef.current) return;
    const touch = e.touches[0];
    const deltaY = Math.abs(touch.clientY - touchStartPosRef.current.y);

    if (deltaY > 6 || isTouchDraggingRef.current) {
      if (!isTouchDraggingRef.current) {
        isTouchDraggingRef.current = true;
        setDraggedIndex(touchStartIndexRef.current);
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try { navigator.vibrate(20); } catch {}
        }
      }
      if (e.cancelable) {
        e.preventDefault();
      }

      const element = document.elementFromPoint(touch.clientX, touch.clientY);
      const cardEl = element?.closest('[data-exercise-index]');
      if (cardEl) {
        const rawIdx = cardEl.getAttribute('data-exercise-index');
        if (rawIdx !== null) {
          const targetIdx = parseInt(rawIdx, 10);
          if (!isNaN(targetIdx) && targetIdx !== touchCurrentOverIndexRef.current) {
            touchCurrentOverIndexRef.current = targetIdx;
            setDragOverIndex(targetIdx);
          }
        }
      }
    }
  };

  const handleTouchEnd = () => {
    if (isTouchDraggingRef.current && touchStartIndexRef.current !== null && touchCurrentOverIndexRef.current !== null) {
      if (touchStartIndexRef.current !== touchCurrentOverIndexRef.current) {
        handleReorderTasks(touchStartIndexRef.current, touchCurrentOverIndexRef.current);
      }
    }
    touchStartIndexRef.current = null;
    touchCurrentOverIndexRef.current = null;
    touchStartPosRef.current = null;
    isTouchDraggingRef.current = false;
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  // Indeks ćwiczenia z aktualnie otwartym popup menu 3 kropek (tylko jedno menu na raz)
  const [activeQuickMoveIndex, setActiveQuickMoveIndex] = useState<number | null>(null);

  // Zamknięcie popup menu 3 kropek po kliknięciu poza nim lub po kliknięciu w 3 kropki innego ćwiczenia
  useEffect(() => {
    if (activeQuickMoveIndex === null) return;
    const handleDocumentClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(`[data-quick-move-wrapper="${activeQuickMoveIndex}"]`)) {
        setActiveQuickMoveIndex(null);
      }
    };
    document.addEventListener('pointerdown', handleDocumentClick);
    return () => {
      document.removeEventListener('pointerdown', handleDocumentClick);
    };
  }, [activeQuickMoveIndex]);

  // Zamknięcie menu kontekstowego treningu po kliknięciu poza nim
  useEffect(() => {
    if (!isWorkoutMenuOpen) return;
    const handleDocumentClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-workout-menu-wrapper="true"]')) {
        setIsWorkoutMenuOpen(false);
        setIsConfirmDeleteSession(false);
      }
    };
    document.addEventListener('pointerdown', handleDocumentClick);
    return () => {
      document.removeEventListener('pointerdown', handleDocumentClick);
    };
  }, [isWorkoutMenuOpen]);

  // Zresetuj otwarte menu przy zmianie daty lub zwinięciu treningu
  useEffect(() => {
    setActiveQuickMoveIndex(null);
    setIsWorkoutMenuOpen(false);
    setIsConfirmDeleteSession(false);
  }, [selectedDate, isEntireWorkoutCollapsed]);
  const totalCompletedSets = plannedTasks.reduce((acc, t) => acc + (t.sets?.length || 0), 0);
  const totalTargetSets = currentComputedTarget;

  const progressPercent = totalTargetSets > 0 && totalCompletedSets > 0
    ? Math.min(100, Math.round((totalCompletedSets / totalTargetSets) * 100))
    : 0;

  return (
    <div className="space-y-4 max-w-xl mx-auto text-zinc-100 font-sans">
      {/* 1. HORYZONTALNIE PRZEWIJANY PASEK DAT (PRZESZŁOŚĆ, DZIŚ W CENTRUM, PRZYSZŁOŚĆ) */}
      <div className="px-0.5">
        <div
          ref={scrollRef}
          className="relative flex items-center gap-1.5 overflow-x-auto scrollbar-none py-1 px-0.5"
        >
          {dateRange.map((item) => {
            const isSelected = selectedDate === item.dateISO;
            const hasWorkout = Boolean(workoutDaysMap.get(item.dateISO)?.routine_day_name);
            const hasCycleStart = (cycleStartsByDate.get(item.dateISO)?.length ?? 0) > 0;
            const hasCycleEnd = (cycleEndsByDate.get(item.dateISO)?.length ?? 0) > 0;

            const hasBorder2 = isSelected || item.isToday;

            return (
              <button
                key={item.dateISO}
                data-today={item.isToday ? 'true' : undefined}
                type="button"
                onClick={() => setSelectedDate(item.dateISO)}
                className={`relative min-w-[52px] h-[66px] p-0 rounded-none transition-all shrink-0 cursor-pointer outline-none focus:outline-none select-none ${
                  isSelected
                    ? 'bg-gradient-to-b from-red-950 via-zinc-950 to-black text-white font-bold border-2 border-red-600 shadow-[0_0_12px_rgba(220,38,38,0.35)]'
                    : item.isToday
                    ? 'bg-gradient-to-b from-zinc-900 to-black text-red-500 font-bold border-2 border-red-800'
                    : 'bg-gradient-to-b from-zinc-900/60 to-black text-zinc-400 hover:text-white border border-zinc-800 hover:border-zinc-600'
                }`}
              >
                <div className="relative w-full h-full flex flex-col items-center justify-start pt-2.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider leading-none">
                    {item.dayShort}
                  </span>
                  <span className="text-base font-bold mt-1.5 leading-none tabular-nums">
                    {item.dayNumber}
                  </span>

                  {/* Osobne wskaźniki: trening (czerwony), start cyklu (czerwony), koniec cyklu (zielony) */}
                  <div
                    className={`absolute left-0 right-0 flex items-center justify-center gap-1 h-1.5 ${
                      hasBorder2 ? 'bottom-[6px]' : 'bottom-[7px]'
                    }`}
                  >
                    {hasWorkout && (
                      <span
                        className={`block h-1.5 w-1.5 shrink-0 rounded-none ${
                          isSelected ? 'bg-red-500' : 'bg-red-600'
                        }`}
                      />
                    )}
                    {hasCycleStart && (
                      <span
                        className="block h-1.5 w-1.5 shrink-0 rounded-none bg-red-500"
                        title="Początek cyklu"
                      />
                    )}
                    {hasCycleEnd && (
                      <span
                        className="block h-1.5 w-1.5 shrink-0 rounded-none bg-emerald-500"
                        title="Koniec cyklu"
                      />
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 1.5. ZBIORNIK KRWI - POSTĘP SESJI TRENINGOWEJ (PŁYNNIE POŁĄCZONY Z TŁEM, BEZ OBRAMOWANIA) */}
      <div className="py-1 px-1 space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <div className="flex items-center gap-2">
            <Droplet
              className={`h-3.5 w-3.5 transition-colors ${
                progressPercent > 0
                  ? 'text-red-500 fill-red-600 animate-pulse'
                  : 'text-zinc-500 fill-zinc-700'
              }`}
            />
            <span className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
              Postęp treningu
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {totalTargetSets > 0 ? (
              <>
                <span className="text-zinc-400 font-mono text-[11px]">
                  {totalCompletedSets}/{totalTargetSets} {getSetsWord(totalTargetSets)}
                </span>
                <span
                  className={`font-bold font-mono tracking-wide ${
                    progressPercent === 100
                      ? 'text-red-400 drop-shadow-[0_0_8px_rgba(239,68,68,0.7)]'
                      : 'text-red-500'
                  }`}
                >
                  {progressPercent}%
                </span>
              </>
            ) : (
              <span className="text-zinc-500 text-[11px]">
                Brak zaplanowanych serii
              </span>
            )}
          </div>
        </div>

        {/* Szklany zbiornik / fiolka napełniająca się krwią */}
        <div className="relative w-full h-3 bg-black/90 border border-zinc-800/90 overflow-hidden shadow-[inset_0_2px_4px_rgba(0,0,0,0.95)]">
          {/* Krew napełniająca zbiornik */}
          <div
            className="h-full bg-gradient-to-r from-red-950 via-red-700 to-red-600 transition-all duration-700 ease-out relative shadow-[0_0_12px_rgba(220,38,38,0.6)]"
            style={{ width: `${progressPercent}%` }}
          >
            {/* Lśniący brzeg płynu (menisk krwi) */}
            {progressPercent > 0 && (
              <div className="absolute right-0 top-0 bottom-0 w-2 bg-gradient-to-r from-transparent to-red-300 opacity-90 shadow-[0_0_10px_rgba(254,202,202,0.9)]" />
            )}
            {/* Połysk światła na szklanej powierzchni cieczy */}
            <div className="absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-white/30 to-transparent" />
          </div>
        </div>
      </div>

      {/* 2. GŁÓWNA RAMKA TRENINGU */}
      <div className="rounded-none bg-gradient-to-b from-[#141417] via-[#0e0e11] to-[#08080a] p-4 sm:p-5 border-2 border-zinc-700/80 shadow-lg shadow-black/50 space-y-3.5">
        <div>
          <div className="flex items-center gap-2">
            <div className="h-2 w-2 bg-gradient-to-r from-red-600 to-red-800"></div>
            <span className="text-xs font-bold text-red-500 tracking-wide">
              {formatPolishFriendlyDate(selectedDate)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 mt-1">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {/* Menu kontekstowe (3 kropki) z lewej strony nazwy szablonu */}
              {(dayData?.routine_day_name || (dayData?.tasks && dayData.tasks.length > 0)) && (
                <div className="relative shrink-0 -ml-1.5 -mr-0.5" data-workout-menu-wrapper="true">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveQuickMoveIndex(null);
                      setIsWorkoutMenuOpen((prev) => {
                        const next = !prev;
                        if (!next) setIsConfirmDeleteSession(false);
                        return next;
                      });
                    }}
                    className="flex items-center justify-center h-7 w-5 rounded-none transition-colors cursor-pointer select-none shrink-0 outline-none focus:outline-none text-zinc-500 hover:text-white"
                    title="Opcje treningu"
                    aria-label="Opcje treningu"
                  >
                    <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                      <circle cx="12" cy="5" r="2.1" />
                      <circle cx="12" cy="12" r="2.1" />
                      <circle cx="12" cy="19" r="2.1" />
                    </svg>
                  </button>

                  {isWorkoutMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute left-0 top-8 z-30 min-w-[180px] bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 border-2 border-zinc-700 p-1.5 shadow-2xl space-y-1 animate-in fade-in zoom-in-95 duration-100"
                    >
                      {isConfirmDeleteSession ? (
                        <div className="p-1.5 space-y-2">
                          <span className="block text-xs font-semibold text-zinc-200">
                            Usunąć cały trening?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteWorkoutSessionByDate(selectedDate);
                                setIsConfirmDeleteSession(false);
                                setIsWorkoutMenuOpen(false);
                              }}
                              className="flex-1 rounded-none bg-red-700 hover:bg-red-600 px-2 py-1 text-[11px] font-bold text-white uppercase cursor-pointer"
                            >
                              Tak, usuń
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsConfirmDeleteSession(false);
                                setIsWorkoutMenuOpen(false);
                              }}
                              className="rounded-none bg-black border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                            >
                              Anuluj
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsConfirmDeleteSession(true)}
                          className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs font-bold text-rose-400 hover:text-rose-300 hover:bg-red-950/50 transition-colors cursor-pointer"
                          title="Usuń ten trening z bazy i historii"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Usuń trening</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <h2 className="text-base sm:text-lg font-bold text-white tracking-wider uppercase truncate">
                {dayData?.routine_day_name || 'Nieprzypisany trening'}
              </h2>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Wskaźnik progresu całego treningu po prawej stronie przy przycisku zwijania */}
              {workoutTrend && (
                <div
                  className={`flex items-center justify-center w-5 h-7 shrink-0 ${
                    workoutTrend.trend === 'up'
                      ? 'text-emerald-400'
                      : workoutTrend.trend === 'down'
                      ? 'text-red-500'
                      : 'text-orange-400'
                  }`}
                  title={
                    workoutTrend.trend === 'up'
                      ? `Trening lepszy niż poprzedni (bilans ćwiczeń: +${workoutTrend.score})`
                      : workoutTrend.trend === 'down'
                      ? `Trening słabszy niż poprzedni (bilans ćwiczeń: ${workoutTrend.score})`
                      : 'Trening na takim samym poziomie jak poprzedni (bilans ćwiczeń: 0)'
                  }
                >
                  {workoutTrend.trend === 'up' ? (
                    <ArrowUp className="h-4 w-4 stroke-[2.5]" />
                  ) : workoutTrend.trend === 'down' ? (
                    <ArrowDown className="h-4 w-4 stroke-[2.5]" />
                  ) : (
                    <ArrowLeftRight className="h-4 w-4 stroke-[2.5]" />
                  )}
                </div>
              )}

              {/* Przycisk zwijania / rozwijania całego treningu - tylko strzałka */}
              {hasExercises && (
                <button
                  type="button"
                  onClick={() => setIsEntireWorkoutCollapsed((prev) => !prev)}
                  className="flex items-center justify-center h-7 w-7 rounded-none border border-zinc-800 bg-black text-zinc-400 hover:text-white hover:border-zinc-700 cursor-pointer select-none shrink-0 outline-none focus:outline-none"
                  title={isEntireWorkoutCollapsed ? 'Rozwiń trening' : 'Zwiń trening'}
                  aria-label={isEntireWorkoutCollapsed ? 'Rozwiń trening' : 'Zwiń trening'}
                >
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-200 ${
                      isEntireWorkoutCollapsed ? '-rotate-90 text-red-500' : 'text-zinc-300'
                    }`}
                  />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Jeśli brak przypisanego planu i brak ćwiczeń na ten dzień */}
        {!hasExercises && (
          <div className="pt-2 border-t border-zinc-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <span className="text-xs text-zinc-400">
              Brak zaplanowanego treningu na ten dzień.
            </span>
            <button
              onClick={() => setIsSelectPlanModalOpen(true)}
              style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
              className="inline-flex items-center justify-center gap-1.5 rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider px-4 py-2 text-xs transition-colors cursor-pointer shadow-none"
            >
              <Dumbbell className="h-3.5 w-3.5" />
              <span>Wybierz plan</span>
            </button>
          </div>
        )}

        {/* ZWINIĘTY TRENING */}
        {isEntireWorkoutCollapsed && hasExercises && (
          <div
            onClick={() => setIsEntireWorkoutCollapsed(false)}
            className="p-3 sm:p-4 bg-black/60 border border-zinc-800 hover:border-zinc-700 cursor-pointer group select-none"
            title="Kliknij, aby rozwinąć trening"
          >
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {/* Box 1: Ćwiczenia */}
              <div className="flex items-center gap-2.5 sm:gap-3 bg-[#0d0d10] border border-zinc-800/90 p-2.5 sm:p-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-none bg-black border border-zinc-800 text-zinc-400 group-hover:text-red-500 shrink-0">
                  <Dumbbell className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block">
                    Ćwiczenia
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-white tracking-wide block truncate">
                    {dayData?.tasks?.length || 0} {formatExerciseWord(dayData?.tasks?.length || 0)}
                  </span>
                </div>
              </div>

              {/* Box 2: Serie */}
              <div className="flex items-center gap-2.5 sm:gap-3 bg-[#0d0d10] border border-zinc-800/90 p-2.5 sm:p-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-none bg-black border border-zinc-800 text-zinc-400 group-hover:text-red-500 shrink-0">
                  <Check className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block">
                    Serie
                  </span>
                  <div className="flex items-baseline justify-between gap-1 font-sans">
                    <span className="text-xs sm:text-sm font-bold text-white tracking-tight">
                      {totalCompletedSets} / {totalTargetSets}
                    </span>
                    <span className={`text-[10px] font-bold ${totalCompletedSets >= totalTargetSets && totalTargetSets > 0 ? 'text-red-400' : 'text-zinc-400'}`}>
                      {progressPercent}%
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Cienki pasek postępu na dole */}
            <div className="mt-2.5 w-full h-1 bg-black border border-zinc-800/80 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-red-900 via-red-600 to-red-500"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {/* LISTA ĆWICZEŃ (utrzymywana w DOM przez hidden przy zwinięciu, aby ikony nie odświeżały się i nie migotały) */}
        {hasExercises && (
          <div className={isEntireWorkoutCollapsed ? 'hidden' : 'relative -mx-2 sm:-mx-2.5 px-4 sm:px-5 py-0.5'}>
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
              {dayData?.tasks.map((task, index) => (
                <React.Fragment key={task.id}>
                  {index > 0 && (
                    <div className="h-px w-full bg-gradient-to-r from-transparent via-zinc-800/90 to-transparent" />
                  )}
                  <div
                    data-exercise-index={index}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (draggedIndex !== null && dragOverIndex !== index) {
                        setDragOverIndex(index);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (draggedIndex !== null && draggedIndex !== index) {
                        handleReorderTasks(draggedIndex, index);
                      }
                      setDraggedIndex(null);
                      setDragOverIndex(null);
                    }}
                    className={`relative ${
                      draggedIndex === index
                        ? 'opacity-40 scale-[0.99]'
                        : dragOverIndex === index
                        ? 'bg-red-950/20 outline outline-1 outline-red-500/70'
                        : ''
                    }`}
                  >
                    <ExerciseSessionCard
                      task={task}
                      index={index}
                      totalTasks={dayData.tasks.length}
                      priorPR={task.exercise_id ? priorPRs.get(task.exercise_id) : undefined}
                      onDeleteExercise={() => handleDeleteTask(task.id)}
                      isExpanded={task.id ? expandedTaskIds.has(task.id) : false}
                      onToggleExpand={() => task.id && toggleTaskExpand(task.id)}
                      isDragging={draggedIndex === index}
                      onDragStartHandle={() => {
                        setActiveQuickMoveIndex(null);
                        setDraggedIndex(index);
                      }}
                      onDragEndHandle={() => {
                        setDraggedIndex(null);
                        setDragOverIndex(null);
                      }}
                      onTouchStartHandle={(e) => {
                        setActiveQuickMoveIndex(null);
                        handleTouchStart(e, index);
                      }}
                      onTouchMoveHandle={handleTouchMove}
                      onTouchEndHandle={handleTouchEnd}
                      onMoveTo={(targetIdx) => {
                        handleReorderTasks(index, targetIdx);
                        setActiveQuickMoveIndex(null);
                      }}
                      isQuickMoveOpen={activeQuickMoveIndex === index}
                      onToggleQuickMove={() => {
                        setActiveQuickMoveIndex((prev) => (prev === index ? null : index));
                      }}
                      onCloseQuickMove={() => setActiveQuickMoveIndex(null)}
                    />
                  </div>
                </React.Fragment>
              ))}
            </div>
          </div>
        )}

        {/* PRZED DOŁEM I NOTATKI: TYLKO GDY TRENING ROZWINIĘTY */}
        {!isEntireWorkoutCollapsed && (
          <>
            {/* PRZED DOŁEM: PRZYCISK DODAWANIA ĆWICZENIA POZA PLANEM */}
            <div className="pt-1">
          <button
            type="button"
            onClick={() => setIsAddExtraOpen(true)}
            className="flex w-full items-center justify-center gap-2 rounded-none border border-dashed border-zinc-800/90 bg-black/50 hover:bg-black/80 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:border-red-800/70 hover:text-zinc-200 transition-colors cursor-pointer"
          >
            <span className="text-sm font-bold text-red-500/85 leading-none">+</span>
            <span>Dodaj ćwiczenie poza planem</span>
          </button>
        </div>

        {/* NA SAMYM DOLE: DODAWANIE NOTATKI */}
        <div className="pt-3 border-t border-zinc-800/90 space-y-2">
          {!isNotesExpanded && (!dayData?.notes || dayData.notes.trim().length === 0) ? (
            <button
              type="button"
              onClick={() => setIsNotesExpanded(true)}
              className="flex w-full items-center justify-center gap-2 rounded-none border border-zinc-800/80 bg-black/50 hover:bg-black/80 py-2.5 text-xs font-bold uppercase tracking-wider text-zinc-400 hover:text-white transition-colors cursor-pointer group"
            >
              <FileText className="h-3.5 w-3.5 text-red-500 group-hover:scale-110 transition-transform" />
              <span>Dodaj notatkę</span>
            </button>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsNotesExpanded((prev) => !prev)}
                  className="flex items-center gap-2 text-left cursor-pointer group"
                >
                  <FileText className="h-4 w-4 text-red-500 shrink-0" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-white font-sans group-hover:text-red-400 transition-colors">
                    {dayData?.notes && dayData.notes.trim().length > 0 ? 'Notatki do treningu' : 'Dodaj notatkę'}
                  </h3>
                  {dayData?.notes && typeof dayData.notes === 'string' && dayData.notes.trim().length > 0 && !isNotesExpanded && (
                    <span className="text-[10px] text-zinc-400 font-sans truncate max-w-[140px] sm:max-w-xs">
                      — {dayData.notes.replace(/\n/g, ' ')}
                    </span>
                  )}
                </button>

                <div className="flex items-center gap-2">
                  {deleteNotesFeedbackMsg && (
                    <span className="text-[10px] font-bold text-rose-400 font-sans animate-in fade-in">
                      {deleteNotesFeedbackMsg}
                    </span>
                  )}
                  {isNotesSaved && (
                    <span className="text-[10px] font-bold text-emerald-400 font-sans animate-in fade-in">
                      Zapisano ✓
                    </span>
                  )}
                  {Boolean((dayData?.notes && dayData.notes.trim().length > 0) || notesInput.trim().length > 0) && !isNotesExpanded && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsNotesExpanded(true);
                        setIsConfirmDeleteNote(true);
                      }}
                      className="flex items-center justify-center h-6 w-6 rounded-none bg-black border border-zinc-800 text-zinc-500 hover:text-rose-400 cursor-pointer transition-colors"
                      title="Usuń notatkę"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsNotesExpanded((prev) => !prev)}
                    className="flex items-center justify-center h-6 w-6 rounded-none bg-black border border-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
                    title={isNotesExpanded ? 'Zwiń notatki' : 'Rozwiń notatki'}
                  >
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-200 ${
                        isNotesExpanded ? 'transform rotate-180 text-red-500' : ''
                      }`}
                    />
                  </button>
                </div>
              </div>

              {isNotesExpanded && (
                <div className="space-y-2 pt-1 animate-in fade-in duration-150">
                  <textarea
                    value={notesInput}
                    onChange={(e) => {
                      setNotesInput(e.target.value);
                      setIsNotesSaved(false);
                    }}
                    onBlur={handleSaveNotes}
                    placeholder="Wpisz uwagi, samopoczucie, ciężary lub wskazówki techniczne do tego treningu..."
                    rows={3}
                    className="w-full rounded-none border border-zinc-700 bg-black/90 p-2.5 text-xs text-white placeholder-zinc-500 focus:border-red-600 focus:outline-none font-sans resize-none transition-colors"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="text-[10px] text-zinc-500 font-sans">
                        {notesInput.trim().length > 0
                          ? `${notesInput.trim().length} znaków`
                          : 'Brak notatek'}
                      </span>

                      {Boolean((dayData?.notes && dayData.notes.trim().length > 0) || notesInput.trim().length > 0) && (
                        isConfirmDeleteNote ? (
                          <div className="flex items-center gap-1.5 animate-in fade-in">
                            <span className="text-[10px] text-zinc-300 font-sans">Usunąć?</span>
                            <button
                              type="button"
                              onClick={handleDeleteNotes}
                              className="rounded-none bg-red-700 hover:bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white uppercase cursor-pointer transition-colors"
                            >
                              Tak, usuń
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsConfirmDeleteNote(false)}
                              className="rounded-none bg-black border border-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:text-white cursor-pointer transition-colors"
                            >
                              Anuluj
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setIsConfirmDeleteNote(true)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-zinc-500 hover:text-rose-400 transition-colors cursor-pointer"
                            title="Usuń tę notatkę"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Usuń notatkę</span>
                          </button>
                        )
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {(!dayData?.notes || dayData.notes.trim().length === 0) && notesInput.trim().length === 0 && (
                        <button
                          type="button"
                          onClick={() => setIsNotesExpanded(false)}
                          className="rounded-none bg-black border border-zinc-800 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-zinc-400 hover:text-white cursor-pointer transition-colors"
                        >
                          Zwiń
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleSaveNotes}
                        style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
                        className="rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-white cursor-pointer transition-colors shadow-none shrink-0"
                      >
                        Zapisz notatkę
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </>
    )}
  </div>

      {/* ROZDZIELENIE POMIĘDZY RAMKĄ TRENINGU A PODSUMOWANIEM */}
      {Boolean(dayData?.tasks && dayData.tasks.some((t) => t.sets && t.sets.length > 0)) && (
        <div className="relative py-2 flex items-center justify-center">
          <div className="w-full border-t border-zinc-800" />
          <div className="absolute px-3 bg-[#09090b] flex items-center text-[10px] font-bold text-zinc-500 uppercase tracking-widest select-none">
            <span>PODSUMOWANIE</span>
          </div>
        </div>
      )}

      {/* 5. PODSUMOWANIE SESJI TRENINGOWEJ (Z LISTĄ NOWYCH REKORDÓW) */}
      {Boolean(dayData?.tasks && dayData.tasks.some((t) => t.sets && t.sets.length > 0)) && (
        <div className="rounded-none bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-4 sm:p-5 border-2 border-zinc-700/80 shadow-lg shadow-black/50 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-center">
              <div className="bg-black/60 border border-zinc-800 p-2.5">
                <span className="block text-[10px] text-zinc-400 uppercase font-bold">Łączna objętość</span>
                <span className="text-base font-bold text-white font-sans">{dayData?.totalTonnage ?? 0} kg</span>
              </div>
              <div className="bg-black/60 border border-zinc-800 p-2.5">
                <span className="block text-[10px] text-zinc-400 uppercase font-bold">Zrobione serie</span>
                <span className="text-base font-bold text-white font-sans">{dayData?.totalSets ?? 0}</span>
              </div>
              <div className="bg-black/60 border border-zinc-800 p-2.5 col-span-2 sm:col-span-1">
                <span className="block text-[10px] text-zinc-400 uppercase font-bold">Nowe PR</span>
                <span className="text-base font-bold text-red-500 font-sans flex items-center justify-center gap-1">
                  <Flame className="h-4 w-4 fill-red-600 text-red-600 inline" />
                  {sessionPRs.length}
                </span>
              </div>
            </div>

            {sessionPRs.length > 0 && (
              <div className="mt-3 pt-3 border-t-2 border-zinc-800 space-y-2">
                <span className="text-xs font-bold text-red-400 uppercase tracking-wider block font-sans">
                  Ustanowione PR w tej sesji:
                </span>
                <div className="space-y-1.5">
                  {sessionPRs.map((sr) => (
                    <div
                      key={sr.exerciseId}
                      className="flex flex-wrap items-center justify-between bg-black/80 border border-red-900/60 p-2.5 gap-2"
                    >
                      <div className="flex items-center gap-2">
                        <Flame className="h-4 w-4 fill-red-600 text-red-600 shrink-0" />
                        <span className="text-xs font-bold text-white uppercase font-sans">
                          {sr.exerciseName}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-red-500 font-sans">
                          {sr.weight} kg × {sr.reps}
                        </span>
                        {sr.estimated1RM > 0 && (
                          <span className="text-[10px] text-zinc-400 font-sans">
                            (1RM: {sr.estimated1RM} kg)
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {dayData?.notes && typeof dayData.notes === 'string' && dayData.notes.trim().length > 0 && (
              <div className="mt-3 pt-3 border-t-2 border-zinc-800 space-y-1 text-left">
                <span className="text-[10px] font-bold text-red-500 uppercase tracking-wider block font-sans">
                  Notatka z treningu:
                </span>
                <p className="text-xs text-zinc-300 font-sans whitespace-pre-wrap bg-black/60 border border-zinc-800 p-2.5">
                  {dayData.notes}
                </p>
              </div>
            )}
          </div>
        )}

      {/* Modal: Wybierz plan z listy */}
      {isSelectPlanModalOpen && (
        <div
          onClick={() => setIsSelectPlanModalOpen(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/90 animate-in fade-in duration-150 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-none border-2 border-zinc-700 bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 p-5 space-y-4 shadow-2xl cursor-default"
          >
            <div className="flex items-center justify-between pb-3 border-b-2 border-zinc-800">
              <div>
                <span className="text-xs font-semibold text-red-500 uppercase tracking-wider">
                  Wybór planu treningowego
                </span>
                <h3 className="text-base font-bold text-white tracking-wider uppercase">
                  Wybierz plan ({formatPolishFriendlyDate(selectedDate)})
                </h3>
              </div>
              <button
                onClick={() => setIsSelectPlanModalOpen(false)}
                className="rounded-none border border-zinc-800 bg-black p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {routineDays.length === 0 ? (
                <p className="text-xs text-zinc-400 py-4 text-center">
                  Brak dni treningowych w bazie. Utwórz najpierw dzień w szablonach treningowych.
                </p>
              ) : (
                routineDays.map((rd) => (
                  <button
                    key={rd.id}
                    type="button"
                    onClick={() => handleSelectPlan(rd.id!)}
                    className="flex w-full items-center justify-between p-3.5 rounded-none border border-zinc-800 bg-black hover:border-red-700 text-left transition-colors cursor-pointer"
                  >
                    <div>
                      <span className="text-xs font-bold text-white uppercase">
                        {rd.name}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>

            <button
              onClick={() => setIsSelectPlanModalOpen(false)}
              className="w-full rounded-none border border-zinc-800 bg-black py-2.5 text-xs font-bold uppercase tracking-wider text-zinc-300 hover:bg-zinc-900 cursor-pointer"
            >
              Anuluj
            </button>
          </div>
        </div>
      )}

      {/* Modal: Dodaj ćwiczenie poza planem */}
      <AddExerciseModal
        isOpen={isAddExtraOpen}
        onClose={() => setIsAddExtraOpen(false)}
        onSelectExercise={handleAddExtraExercise}
        existingExerciseIds={dayData?.tasks ? (dayData.tasks.map((t) => t.exercise_id).filter(Boolean) as number[]) : []}
      />
    </div>
  );
};

// --- Komponent ćwiczenia (UKRYTY 1RM, TYLKO WAGA, POWTÓRZENIA, RIR I CHECKBOX) ---
interface ExerciseSessionCardProps {
  task: FullTaskDetails;
  index: number;
  totalTasks?: number;
  priorPR?: ExerciseHistoricalPR | null;
  onDeleteExercise: () => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  isDragging?: boolean;
  onDragStartHandle?: (e: React.DragEvent) => void;
  onDragEndHandle?: (e: React.DragEvent) => void;
  onTouchStartHandle?: (e: React.TouchEvent) => void;
  onTouchMoveHandle?: (e: React.TouchEvent) => void;
  onTouchEndHandle?: () => void;
  onMoveTo?: (targetIndex: number) => void;
  isQuickMoveOpen?: boolean;
  onToggleQuickMove?: () => void;
  onCloseQuickMove?: () => void;
}

const ExerciseSessionCard: React.FC<ExerciseSessionCardProps> = ({
  task,
  index,
  totalTasks,
  priorPR,
  onDeleteExercise,
  isExpanded: isExpandedProp,
  onToggleExpand,
  isDragging,
  onDragStartHandle,
  onDragEndHandle,
  onTouchStartHandle,
  onTouchMoveHandle,
  onTouchEndHandle,
  onMoveTo,
  isQuickMoveOpen,
  onToggleQuickMove,
  onCloseQuickMove,
}) => {
  const [localExpanded, setLocalExpanded] = useState<boolean>(false);
  const isExpanded = isExpandedProp !== undefined ? isExpandedProp : localExpanded;

  const handleToggle = () => {
    if (onToggleExpand) {
      onToggleExpand();
    } else {
      setLocalExpanded((prev) => !prev);
    }
  };

  const [weightInput, setWeightInput] = useState<string>('60');
  const [repsInput, setRepsInput] = useState<string>('8');
  const [rirInput, setRirInput] = useState<number>(2);

  // Stan chwilowego, nieinwazyjnego powiadomienia o nowym PR pod ćwiczeniem
  const [prCelebration, setPrCelebration] = useState<{
    weight: number;
    reps: number;
    estimated1RM: number;
  } | null>(null);

  useEffect(() => {
    if (prCelebration) {
      const timer = setTimeout(() => {
        setPrCelebration(null);
      }, 3500);
      return () => clearTimeout(timer);
    }
  }, [prCelebration]);

  // Edycja pojedynczej serii
  const [editingSetId, setEditingSetId] = useState<number | null>(null);
  const [editWeight, setEditWeight] = useState<string>('');
  const [editReps, setEditReps] = useState<string>('');
  const [editRir, setEditRir] = useState<number>(2);

  const handleStartEditSet = (set: LoggedSet) => {
    setEditingSetId(set.id ?? null);
    setEditWeight(String(set.weight));
    setEditReps(String(set.reps));
    setEditRir(set.rir);
  };

  const handleSaveEditSet = async (setId: number) => {
    const w = parseFloat(editWeight);
    const r = parseInt(editReps, 10);
    if (isNaN(w) || isNaN(r) || w < 0 || r <= 0) return;
    await updateLoggedSet(setId, { weight: w, reps: r, rir: editRir });
    setEditingSetId(null);
  };

  // Prefill next set with values from previous set if available
  const lastSet = task.sets[task.sets.length - 1];
  const lastSetId = lastSet?.id;

  useEffect(() => {
    if (lastSet) {
      setWeightInput(String(lastSet.weight));
      setRepsInput(String(lastSet.reps));
      setRirInput(lastSet.rir);
    }
  }, [lastSetId]);

  const parsedWeight = parseFloat(weightInput) || 0;
  const parsedReps = parseInt(repsInput, 10) || 0;

  const targetSets = task.target_sets || 0;
  const loggedSetsCount = task.sets.length;
  const remainingSets = Math.max(0, targetSets - loggedSetsCount);

  // Dotychczasowy rekord dla tego ćwiczenia (z historii oraz wcześniejszych serii w tej sesji)
  const currentMaxSession = React.useMemo(() => {
    let maxWeight = priorPR?.maxWeight ?? 0;
    let max1RM = priorPR?.max1RM ?? 0;
    for (const s of task.sets) {
      if (s.weight > maxWeight) maxWeight = s.weight;
      const est = calculateEpley1RM(s.weight, s.reps);
      if (est > max1RM) max1RM = est;
    }
    return { maxWeight, max1RM };
  }, [task.sets, priorPR]);

  // Wyznacz serie, które były rekordem w momencie ich wykonania
  const setPRMap = React.useMemo(() => {
    const isPR = new Set<number>();
    let maxW = priorPR?.maxWeight ?? 0;
    let max1RM = priorPR?.max1RM ?? 0;

    for (const s of task.sets) {
      if (!s.id || s.weight <= 0 || s.exclude_from_1rm) continue;
      const est = calculateEpley1RM(s.weight, s.reps);
      const isRecord =
        (priorPR?.maxWeight === 0 && priorPR?.max1RM === 0 && maxW === 0 && max1RM === 0) ||
        s.weight > maxW ||
        est > max1RM;

      if (isRecord) {
        isPR.add(s.id);
        if (s.weight > maxW) maxW = s.weight;
        if (est > max1RM) max1RM = est;
      }
    }
    return isPR;
  }, [task.sets, priorPR]);

  const typingEst1RM = parsedWeight > 0 && parsedReps > 0 ? calculateEpley1RM(parsedWeight, parsedReps) : 0;
  const isTypingPR =
    parsedWeight > 0 &&
    parsedReps > 0 &&
    (currentMaxSession.maxWeight > 0 || currentMaxSession.max1RM > 0) &&
    (parsedWeight > currentMaxSession.maxWeight || typingEst1RM > currentMaxSession.max1RM);

  const handleAddSet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task.id) return;
    if (parsedWeight < 0 || parsedReps <= 0) return;

    const willBePR =
      (currentMaxSession.maxWeight > 0 || currentMaxSession.max1RM > 0) &&
      (parsedWeight > currentMaxSession.maxWeight || typingEst1RM > currentMaxSession.max1RM);

    await addLoggedSet(task.id, parsedWeight, parsedReps, rirInput);

    if (willBePR) {
      setPrCelebration({
        weight: parsedWeight,
        reps: parsedReps,
        estimated1RM: typingEst1RM,
      });
    }
  };

  const handleDeleteSet = async (setId?: number) => {
    if (!setId) return;
    await deleteLoggedSet(setId);
  };

  const exerciseTrend = getExerciseTrend(task);
  const isCompletedAllSets = targetSets > 0 && loggedSetsCount >= targetSets;

  return (
    <div className={`py-3 ${isExpanded ? 'space-y-3' : ''}`}>
      {/* Nagłówek ćwiczenia w uproszczonym układzie: ikona -> 3 kropki -> nazwa -> strzałka trendu -> X z Y -> > */}
      <div
        onClick={handleToggle}
        className={`flex items-center justify-between gap-2 cursor-pointer select-none group outline-none focus:outline-none ${
          isExpanded ? 'pb-3 border-b border-zinc-800/80' : 'pb-0'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {/* Ikona partii mięśniowej */}
          <div className="flex h-9 w-9 items-center justify-center rounded-none bg-black/90 border border-zinc-800/90 shrink-0 overflow-hidden">
            <CategoryIcon muscleGroup={task.exercise?.muscle_group} className="w-6 h-6 object-contain opacity-90" />
          </div>

          {/* Uchwyt 3 pionowych kropek z menu kontekstowym (między obrazkiem a nazwą ćwiczenia) */}
          <div
            className="relative shrink-0"
            data-quick-move-wrapper={index}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              role="button"
              tabIndex={0}
              draggable={true}
              onDragStart={(e) => {
                onDragStartHandle?.(e);
              }}
              onDragEnd={(e) => {
                onDragEndHandle?.(e);
              }}
              onTouchStart={(e) => {
                onTouchStartHandle?.(e);
              }}
              onTouchMove={(e) => {
                onTouchMoveHandle?.(e);
              }}
              onTouchEnd={() => {
                onTouchEndHandle?.();
              }}
              onTouchCancel={() => {
                onTouchEndHandle?.();
              }}
              onClick={(e) => {
                e.stopPropagation();
                onToggleQuickMove?.();
              }}
              className={`flex items-center justify-center h-7 w-5 rounded-none transition-colors cursor-grab active:cursor-grabbing select-none shrink-0 outline-none focus:outline-none ${
                isDragging
                  ? 'text-red-400'
                  : 'text-zinc-500 hover:text-white'
              }`}
              style={{ touchAction: 'none' }}
              title="Opcje ćwiczenia / przytrzymaj i przeciągnij, aby zmienić kolejność"
              aria-label="Opcje ćwiczenia"
            >
              <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
                <circle cx="12" cy="5" r="2.2" />
                <circle cx="12" cy="12" r="2.2" />
                <circle cx="12" cy="19" r="2.2" />
              </svg>
            </div>

            {/* Menu kontekstowe 3 kropek (zmiana kolejności + Usuń na samym dole) */}
            {isQuickMoveOpen && (
              <div
                data-quick-move-menu="true"
                onClick={(e) => e.stopPropagation()}
                className="absolute left-0 top-8 z-30 min-w-[165px] bg-gradient-to-b from-zinc-900 via-[#121215] to-zinc-950 border-2 border-zinc-700 p-1.5 shadow-2xl space-y-1 animate-in fade-in zoom-in-95 duration-100"
              >
                {totalTasks && totalTasks > 1 && (
                  <>
                    <div className="text-[9px] font-bold text-zinc-500 uppercase tracking-wider px-2 py-1 border-b border-zinc-800">
                      Przesuń ćwiczenie
                    </div>
                    {index > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onMoveTo?.(index - 1);
                          onCloseQuickMove?.();
                        }}
                        className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs font-bold text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                      >
                        <span>↑</span>
                        <span>W górę</span>
                      </button>
                    )}
                    {index < totalTasks - 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          onMoveTo?.(index + 1);
                          onCloseQuickMove?.();
                        }}
                        className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs font-bold text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                      >
                        <span>↓</span>
                        <span>W dół</span>
                      </button>
                    )}
                    {index > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          onMoveTo?.(0);
                          onCloseQuickMove?.();
                        }}
                        className="flex w-full items-center gap-2 px-2 py-1 text-left text-xs font-bold text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                      >
                        <span>⇈</span>
                        <span>Na samą górę</span>
                      </button>
                    )}
                    {index < totalTasks - 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          onMoveTo?.(totalTasks - 1);
                          onCloseQuickMove?.();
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
                    onCloseQuickMove?.();
                    onDeleteExercise();
                  }}
                  className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs font-bold text-rose-400 hover:text-rose-300 hover:bg-red-950/50 transition-colors cursor-pointer"
                  title="Usuń to ćwiczenie z tego dnia treningowego"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Usuń</span>
                </button>
              </div>
            )}
          </div>

          {/* Nazwa ćwiczenia */}
          <div className="min-w-0 flex-1 flex flex-col justify-center">
            <h4 className="text-xs sm:text-sm font-bold text-white tracking-wide uppercase group-hover:text-red-400 transition-colors break-words leading-snug">
              {task.exercise?.name ?? 'Ćwiczenie'}
            </h4>
            {task.is_extra && (
              <span className="mt-0.5 inline-block text-[9px] font-bold text-red-400 uppercase tracking-wider leading-none">
                POZA PLANEM
              </span>
            )}
          </div>
        </div>

        {/* Prawa strona: kolorowa strzałka trendu, skrócona ramka serii (szara -> czerwona), strzałka rozwijania */}
        <div className="flex items-center gap-2 shrink-0">
          {exerciseTrend && (
            <div
              className={`flex items-center justify-center w-5 h-7 shrink-0 ${
                exerciseTrend === 'up'
                  ? 'text-emerald-400'
                  : exerciseTrend === 'down'
                  ? 'text-red-500'
                  : 'text-orange-400'
              }`}
              title={
                exerciseTrend === 'up'
                  ? task.totalTonnage > (task.previousTonnage ?? 0)
                    ? `Większa objętość niż na poprzednim treningu (${task.totalTonnage} kg vs ${task.previousTonnage} kg)`
                    : `Taka sama objętość (${task.totalTonnage} kg), wyższy zapas RIR niż na poprzednim treningu`
                  : exerciseTrend === 'down'
                  ? task.totalTonnage < (task.previousTonnage ?? 0)
                    ? `Mniejsza objętość niż na poprzednim treningu (${task.totalTonnage} kg vs ${task.previousTonnage} kg)`
                    : `Taka sama objętość (${task.totalTonnage} kg), mniejszy zapas RIR niż na poprzednim treningu`
                  : `Taka sama objętość i RIR jak na poprzednim treningu (${task.totalTonnage} kg)`
              }
            >
              {exerciseTrend === 'up' ? (
                <ArrowUp className="h-4 w-4 stroke-[2.5]" />
              ) : exerciseTrend === 'down' ? (
                <ArrowDown className="h-4 w-4 stroke-[2.5]" />
              ) : (
                <ArrowLeftRight className="h-4 w-4 stroke-[2.5]" />
              )}
            </div>
          )}

          {!task.is_extra && targetSets > 0 ? (
            <span
              className={`inline-flex items-center justify-center h-7 min-w-[46px] px-2.5 rounded-none border text-xs font-bold font-sans tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                isCompletedAllSets
                  ? 'bg-red-950/90 border-red-600 text-red-200'
                  : 'bg-black/80 border-zinc-800 text-zinc-300'
              }`}
            >
              {loggedSetsCount} z {targetSets}
            </span>
          ) : task.is_extra && loggedSetsCount > 0 ? (
            <span className="inline-flex items-center justify-center h-7 min-w-[46px] px-2.5 rounded-none border bg-red-950/90 border-red-600 text-red-200 text-xs font-bold font-sans tabular-nums whitespace-nowrap shrink-0">
              {loggedSetsCount} ser.
            </span>
          ) : null}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleToggle();
            }}
            className="flex items-center justify-center h-7 w-5 text-zinc-400 hover:text-white cursor-pointer outline-none focus:outline-none shrink-0"
            title={isExpanded ? 'Zwiń ćwiczenie' : 'Rozwiń ćwiczenie'}
            aria-label={isExpanded ? 'Zwiń ćwiczenie' : 'Rozwiń ćwiczenie'}
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${
                isExpanded ? 'rotate-0 text-red-500' : '-rotate-90 text-zinc-400 group-hover:text-white'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Rozwijana zawartość ćwiczenia: lista serii oraz formularz nowej serii */}
      {isExpanded && (
        <div className="space-y-3 animate-in fade-in duration-150">
          {/* Chwilowe, animowane powiadomienie o nowym PR po zapisaniu serii */}
          {prCelebration && (
            <div className="flex items-center gap-2 p-2.5 bg-gradient-to-r from-red-950/80 via-zinc-950 to-black border border-red-700/80 text-xs font-bold text-red-400 animate-in fade-in slide-in-from-top-1 duration-200 font-sans shadow-md">
              <Flame className="h-4 w-4 fill-red-600 text-red-600 shrink-0 animate-pulse" />
              <span>
                Nowy PR! {prCelebration.weight} kg × {prCelebration.reps} powt.
                {prCelebration.estimated1RM > 0 && (
                  <span className="text-zinc-300 font-normal ml-1">
                    (szac. 1RM: {prCelebration.estimated1RM} kg)
                  </span>
                )}
              </span>
            </div>
          )}

          {/* Tabela zarejestrowanych serii (CZYSTY INTERFEJS: TYLKO WAGA, POWTÓRZENIA, RIR I CHECKBOX) */}
          {task.sets.length > 0 && (
            <div className="mt-3 divide-y-2 divide-zinc-900 text-xs">
          {task.sets.map((set, setIdx) => {
            const isSetPR = set.id ? setPRMap.has(set.id) : false;

            if (editingSetId === set.id) {
              return (
                <div
                  key={set.id}
                  className="flex flex-wrap items-center justify-between py-2 px-2 bg-black border border-red-700/80 rounded-none gap-2 my-1 animate-in fade-in duration-100"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-sans text-[11px] font-bold text-red-500 w-4">
                      #{setIdx + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={editWeight}
                        onChange={(e) => setEditWeight(e.target.value)}
                        className="w-16 rounded-none bg-black border border-zinc-700 px-1.5 py-0.5 text-xs text-white focus:border-red-600 focus:outline-none"
                      />
                      <span className="text-[10px] text-zinc-400">kg</span>
                    </div>
                    <span className="text-zinc-600">×</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min="1"
                        value={editReps}
                        onChange={(e) => setEditReps(e.target.value)}
                        className="w-12 rounded-none bg-black border border-zinc-700 px-1.5 py-0.5 text-xs text-white focus:border-red-600 focus:outline-none"
                      />
                      <span className="text-[10px] text-zinc-400">powt.</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <select
                        value={editRir}
                        onChange={(e) => setEditRir(Number(e.target.value))}
                        className="rounded-none bg-black border border-zinc-700 px-1 py-0.5 text-xs text-white focus:border-red-600 focus:outline-none"
                      >
                        <option value={0}>0</option>
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                        <option value={4}>4</option>
                        <option value={5}>5</option>
                      </select>
                      <span className="text-[10px] text-zinc-400">RIR</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 ml-auto">
                    <button
                      type="button"
                      onClick={() => handleSaveEditSet(set.id!)}
                      className="rounded-none bg-red-700 hover:bg-red-600 p-1 text-white cursor-pointer"
                      title="Zapisz"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSetId(null)}
                      className="rounded-none bg-black border border-zinc-800 p-1 text-zinc-400 hover:text-white cursor-pointer"
                      title="Anuluj"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={set.id}
                className="flex items-center justify-between py-2 px-1 hover:bg-zinc-900/60 rounded-none transition-colors"
              >
                <div className="grid grid-cols-[24px_62px_42px_44px_48px] sm:grid-cols-[28px_68px_46px_46px_52px] items-center gap-1.5 sm:gap-2">
                  <span className="font-sans text-xs font-bold text-zinc-400 tabular-nums truncate">
                    #{setIdx + 1}
                  </span>
                  <span className="font-bold text-white font-sans tabular-nums truncate">
                    {set.weight} kg
                  </span>
                  <span className="text-zinc-400 font-sans tabular-nums truncate">
                    × {set.reps}
                  </span>
                  <div className="flex items-center">
                    {isSetPR && (
                      <span className="inline-flex h-5 w-full items-center justify-center gap-1 rounded-none bg-red-950/80 border border-red-700/80 px-1 text-[10px] font-bold text-red-400 font-sans leading-none shrink-0">
                        <Flame className="h-2.5 w-2.5 fill-red-600 text-red-600 shrink-0" />
                        <span>PR</span>
                      </span>
                    )}
                  </div>
                  <div className="flex items-center">
                    <RirPill rir={set.rir} />
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleStartEditSet(set)}
                    className="text-zinc-500 hover:text-zinc-200 transition-colors p-1 cursor-pointer rounded-none"
                    title="Edytuj serię"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSet(set.id)}
                    className="text-zinc-500 hover:text-rose-400 transition-colors p-1 cursor-pointer rounded-none"
                    title="Usuń serię"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Formularz wprowadzania nowej serii (Ciężar, Powtórzenia, RIR) - w 100% przezroczysty, w jednolitym gradiencie karty */}
      <form
        onSubmit={handleAddSet}
        className="mt-3 space-y-2.5 bg-transparent"
      >
        <div className="grid grid-cols-3 gap-2">
          {/* Ciężar */}
          <div>
            <label className="block text-[10px] font-bold text-zinc-300 uppercase tracking-wider">
              Ciężar (kg)
            </label>
            <input
              type="number"
              step="0.5"
              min="0"
              value={weightInput}
              onChange={(e) => setWeightInput(e.target.value)}
              className="mt-1 w-full rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs font-medium text-white focus:border-red-600 focus:outline-none"
            />
          </div>

          {/* Powtórzenia */}
          <div>
            <label className="block text-[10px] font-bold text-zinc-300 uppercase tracking-wider">
              Powtórzenia
            </label>
            <input
              type="number"
              min="1"
              value={repsInput}
              onChange={(e) => setRepsInput(e.target.value)}
              className="mt-1 w-full rounded-none border border-zinc-700 bg-black px-2.5 py-1.5 text-xs font-medium text-white focus:border-red-600 focus:outline-none"
            />
          </div>

          {/* RIR (0-5) */}
          <div>
            <label className="block text-[10px] font-bold text-zinc-300 uppercase tracking-wider">
              RIR (0-5)
            </label>
            <select
              value={rirInput}
              onChange={(e) => setRirInput(Number(e.target.value))}
              className="mt-1 w-full rounded-none border border-zinc-700 bg-black px-2 py-1.5 text-xs font-medium text-white focus:border-red-600 focus:outline-none"
            >
              <option value={0}>0</option>
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
              <option value={5}>5</option>
            </select>
          </div>
        </div>

        {/* Wykrywanie nowego rekordu w czasie rzeczywistym podczas wpisywania */}
        {isTypingPR && (
          <div className="flex items-center gap-2 p-2 bg-red-950/60 border border-red-700/80 animate-in fade-in duration-150">
            <Flame className="h-4 w-4 fill-red-600 text-red-600 shrink-0 animate-pulse" />
            <div className="text-xs font-bold text-red-400 font-sans tracking-wide">
              <span>Nowy PR! {parsedWeight} kg × {parsedReps} powt.</span>
              {typingEst1RM > 0 && (
                <span className="text-zinc-300 font-normal ml-1">
                  (szac. 1RM: {typingEst1RM} kg)
                </span>
              )}
              {currentMaxSession.maxWeight > 0 && (
                <span className="text-zinc-400 font-normal text-[10px] ml-1.5">
                  Dotychczasowy: {currentMaxSession.maxWeight} kg
                </span>
              )}
            </div>
          </div>
        )}

        {/* Przycisk Zapisz serię */}
        <div className="flex items-center justify-end pt-1">
          <button
            type="submit"
            style={{ clipPath: 'polygon(5% 0, 100% 0, 95% 100%, 0 100%)' }}
            className="rounded-none bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold uppercase tracking-wider px-4 py-1.5 text-xs transition-colors cursor-pointer"
          >
            + Dodaj serię
          </button>
        </div>
      </form>
        </div>
      )}
    </div>
  );
};

const RirPill: React.FC<{ rir: number }> = ({ rir }) => {
  if (rir === 0) {
    return (
      <span className="inline-flex h-5 w-full items-center justify-center rounded-none bg-rose-950/80 border border-rose-600 text-rose-300 px-1 text-[10px] font-bold font-sans leading-none shrink-0">
        RIR 0
      </span>
    );
  }
  if (rir <= 2) {
    return (
      <span className="inline-flex h-5 w-full items-center justify-center rounded-none bg-amber-950/80 border border-amber-600 text-amber-300 px-1 text-[10px] font-bold font-sans leading-none shrink-0">
        RIR {rir}
      </span>
    );
  }
  return (
    <span className="inline-flex h-5 w-full items-center justify-center rounded-none bg-black border border-zinc-700 text-zinc-300 px-1 text-[10px] font-bold font-sans leading-none shrink-0">
      RIR {rir}
    </span>
  );
};
