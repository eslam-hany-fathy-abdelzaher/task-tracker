import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Task, TaskFilter } from './types';

function formatTimestamp(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [filter, setFilter] = useState<TaskFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [title, setTitle] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const [pendingToggleIds, setPendingToggleIds] = useState<Record<number, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Record<number, boolean>>({});
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);

  const loadTasks = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await fetch('/api/tasks', {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error('Could not load saved tasks.');
      }
      const data = (await response.json()) as { tasks: Task[] };
      setTasks(Array.isArray(data.tasks) ? data.tasks : []);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to reach the task database.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const counts = useMemo(() => {
    let pending = 0;
    let completed = 0;
    for (const task of tasks) {
      if (task.status === 'completed') {
        completed += 1;
      } else {
        pending += 1;
      }
    }
    return {
      total: tasks.length,
      pending,
      completed,
    };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (filter === 'pending' && task.status !== 'pending') {
        return false;
      }
      if (filter === 'completed' && task.status !== 'completed') {
        return false;
      }
      if (query) {
        const matchesTitle = task.title.toLowerCase().includes(query);
        const matchesDesc = task.description.toLowerCase().includes(query);
        return matchesTitle || matchesDesc;
      }
      return true;
    });
  }, [tasks, filter, searchQuery]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId]
  );

  const focusNewTaskInput = () => {
    titleInputRef.current?.focus();
    titleInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();

    if (!trimmedTitle) {
      setFormError('Please enter a task title.');
      titleInputRef.current?.focus();
      return;
    }

    setFormError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: trimmedTitle,
          description: trimmedDescription,
        }),
      });

      const data = (await response.json()) as { task?: Task; error?: string };
      if (!response.ok || !data.task) {
        throw new Error(data.error || 'Failed to save task.');
      }

      setTasks((prev) => [data.task!, ...prev]);
      setTitle('');
      setDescription('');
      if (filter === 'completed') {
        setFilter('all');
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to create task right now.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleTask = async (taskId: number) => {
    if (pendingToggleIds[taskId]) {
      return;
    }
    setPendingToggleIds((prev) => ({ ...prev, [taskId]: true }));
    setErrorMessage(null);

    try {
      const response = await fetch(`/api/tasks/${taskId}/toggle`, {
        method: 'PATCH',
        headers: { Accept: 'application/json' },
      });
      const data = (await response.json()) as { task?: Task; error?: string };
      if (!response.ok || !data.task) {
        throw new Error(data.error || 'Failed to update task status.');
      }
      setTasks((prev) =>
        prev.map((item) => (item.id === taskId ? data.task! : item))
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not update task status.'
      );
    } finally {
      setPendingToggleIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  };

  const handleDeleteTask = async (taskId: number) => {
    if (pendingDeleteIds[taskId]) {
      return;
    }
    setPendingDeleteIds((prev) => ({ ...prev, [taskId]: true }));
    setErrorMessage(null);

    try {
      const response = await fetch(`/api/tasks/${taskId}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
      });
      const data = (await response.json()) as { deletedId?: number; error?: string };
      if (!response.ok) {
        throw new Error(data.error || 'Failed to delete task.');
      }
      setTasks((prev) => prev.filter((item) => item.id !== taskId));
      if (selectedTaskId === taskId) {
        setSelectedTaskId(null);
      }
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not delete task.'
      );
    } finally {
      setPendingDeleteIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setFilter('all');
              setSearchQuery('');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 rounded"
          >
            TaskLedger
          </a>

          <nav
            aria-label="Task views"
            className="hidden sm:flex items-center gap-6 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${
                filter === 'all'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              All Tasks
            </button>
            <button
              type="button"
              onClick={() => setFilter('pending')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${
                filter === 'pending'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Pending
            </button>
            <button
              type="button"
              onClick={() => setFilter('completed')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${
                filter === 'completed'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Completed
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={focusNewTaskInput}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New Task</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        {/* Page Heading & Summary Metadata */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 [text-wrap:balance] sm:text-3xl">
              Task Tracker
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-slate-600 font-mono tabular-nums">
              <span>{counts.total} total</span>
              <span aria-hidden="true">·</span>
              <span>{counts.pending} pending</span>
              <span aria-hidden="true">·</span>
              <span>{counts.completed} completed</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative w-full sm:w-72">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by title or description..."
                aria-label="Filter tasks"
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
          </div>
        </div>

        {/* Mobile Filter Segmented Control */}
        <div className="mb-6 flex sm:hidden items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {(['all', 'pending', 'completed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`flex-1 rounded-md px-3 py-2 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                filter === tab
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => void loadTasks()}
              className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left Column: Task Composer + Task List */}
          <div className="space-y-6 lg:col-span-8">
            {/* Create Task Form */}
            <section
              aria-label="Create new task"
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <h2 className="mb-4 text-base font-semibold text-slate-900">
                Add a Task
              </h2>
              <form onSubmit={handleCreateTask} className="space-y-3">
                <div>
                  <label
                    htmlFor="task-title"
                    className="mb-1.5 block text-xs font-medium text-slate-700"
                  >
                    Title <span className="text-red-600">*</span>
                  </label>
                  <input
                    ref={titleInputRef}
                    id="task-title"
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="What needs to get done?"
                    maxLength={160}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label
                    htmlFor="task-description"
                    className="mb-1.5 block text-xs font-medium text-slate-700"
                  >
                    Description <span className="text-slate-400">(optional)</span>
                  </label>
                  <textarea
                    id="task-description"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        void handleCreateTask(e as unknown as React.FormEvent);
                      }
                    }}
                    placeholder="Add context, links, or acceptance notes..."
                    maxLength={1000}
                    className="w-full resize-y rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                {formError && (
                  <p className="text-xs font-medium text-red-600" role="alert">
                    {formError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-4 pt-1">
                  <span className="text-xs text-slate-500">
                    Saved automatically to SQLite
                  </span>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{isSubmitting ? 'Saving...' : 'Add Task'}</span>
                  </button>
                </div>
              </form>
            </section>

            {/* Task List Table */}
            <section
              aria-label="Task list"
              className="rounded-xl border border-slate-200 bg-white overflow-hidden"
            >
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-slate-900">
                  {filter === 'all'
                    ? 'All Tasks'
                    : filter === 'pending'
                    ? 'Pending Tasks'
                    : 'Completed Tasks'}
                </h2>
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {(['all', 'pending', 'completed'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFilter(tab)}
                      className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                        filter === tab
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>

              {isLoading ? (
                <div className="divide-y divide-slate-200" aria-busy="true">
                  {[1, 2, 3].map((idx) => (
                    <div key={idx} className="flex items-start gap-4 px-5 py-4">
                      <div className="mt-0.5 h-5 w-5 rounded border border-slate-200 bg-slate-100" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 w-2/3 rounded bg-slate-100" />
                        <div className="h-3 w-1/2 rounded bg-slate-100" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredTasks.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-slate-900">
                    {tasks.length === 0
                      ? 'No tasks recorded yet'
                      : 'No tasks match your current view'}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    {tasks.length === 0
                      ? 'Add your first task above to save it in your SQLite database.'
                      : 'Try clearing the search query or switching to All Tasks.'}
                  </p>
                  <div className="mt-5">
                    {tasks.length === 0 ? (
                      <button
                        type="button"
                        onClick={focusNewTaskInput}
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span>Create First Task</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setFilter('all');
                          setSearchQuery('');
                        }}
                        className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Reset Filters
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {filteredTasks.map((task) => {
                    const isCompleted = task.status === 'completed';
                    const isToggling = Boolean(pendingToggleIds[task.id]);
                    const isDeleting = Boolean(pendingDeleteIds[task.id]);
                    const isConfirmingDelete = confirmDeleteId === task.id;
                    const isSelected = selectedTaskId === task.id;

                    return (
                      <li
                        key={task.id}
                        className={`group px-5 py-4 transition-colors ${
                          isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-start gap-3.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleTask(task.id)}
                            disabled={isToggling}
                            aria-label={
                              isCompleted
                                ? `Mark "${task.title}" as pending`
                                : `Mark "${task.title}" as completed`
                            }
                            aria-pressed={isCompleted}
                            className={`mt-0.5 flex h-10 w-10 -ml-2 -my-2 items-center justify-center rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${
                              isToggling ? 'opacity-50' : 'hover:bg-slate-100'
                            }`}
                          >
                            <span
                              className={`flex h-5 w-5 items-center justify-center rounded border transition-colors ${
                                isCompleted
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-slate-300 bg-white text-transparent group-hover:border-slate-400'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
                            </span>
                          </button>

                          <div
                            className="min-w-0 flex-1 cursor-pointer"
                            onClick={() =>
                              setSelectedTaskId((curr) =>
                                curr === task.id ? null : task.id
                              )
                            }
                          >
                            <div className="flex items-baseline justify-between gap-4">
                              <p
                                className={`text-sm font-semibold leading-snug break-words ${
                                  isCompleted
                                    ? 'text-slate-500 line-through'
                                    : 'text-slate-900'
                                }`}
                              >
                                {task.title}
                              </p>
                            </div>

                            {task.description && (
                              <p className="mt-1 text-sm leading-relaxed text-slate-600 line-clamp-2 break-words">
                                {task.description}
                              </p>
                            )}

                            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${
                                  isCompleted
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }`}
                              >
                                {isCompleted ? (
                                  <CheckCircle2
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>{isCompleted ? 'Completed' : 'Pending'}</span>
                              </span>

                              <span aria-hidden="true">·</span>

                              <time
                                dateTime={task.created_at}
                                title={task.created_at}
                                className="font-mono tabular-nums text-slate-500"
                              >
                                {formatTimestamp(task.created_at)}
                              </time>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteTask(task.id)}
                                  disabled={isDeleting}
                                  className="min-h-[40px] rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
                                >
                                  {isDeleting ? 'Deleting...' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  aria-label="Cancel deletion"
                                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                >
                                  <X className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(task.id)}
                                aria-label={`Delete "${task.title}"`}
                                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          {/* Right Column: Selected Task Details & Progress Summary */}
          <aside className="space-y-6 lg:col-span-4">
            <section
              aria-label="Task summary"
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <h2 className="text-sm font-semibold text-slate-900">
                Completion Overview
              </h2>
              <div className="mt-4 grid grid-cols-3 gap-4 border-t border-slate-200 pt-4">
                <div>
                  <div className="text-xs text-slate-500">Total</div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
                    {counts.total}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Pending</div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-amber-700">
                    {counts.pending}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Completed</div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-emerald-700">
                    {counts.completed}
                  </div>
                </div>
              </div>
            </section>

            <section
              aria-label="Task details"
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <h2 className="text-sm font-semibold text-slate-900">
                Task Inspector
              </h2>
              {selectedTask ? (
                <div className="mt-4 space-y-4 border-t border-slate-200 pt-4">
                  <div>
                    <div className="text-xs text-slate-500">Title</div>
                    <p className="mt-1 text-sm font-semibold text-slate-900 break-words">
                      {selectedTask.title}
                    </p>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Description</div>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600 whitespace-pre-wrap break-words">
                      {selectedTask.description || 'No description provided.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-xs text-slate-500">Status</div>
                      <p
                        className={`mt-1 text-sm font-medium ${
                          selectedTask.status === 'completed'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {selectedTask.status === 'completed'
                          ? 'Completed'
                          : 'Pending'}
                      </p>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Task ID</div>
                      <p className="mt-1 font-mono text-sm tabular-nums text-slate-700">
                        #{selectedTask.id}
                      </p>
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Created</div>
                    <p className="mt-1 font-mono text-xs tabular-nums text-slate-600">
                      {formatTimestamp(selectedTask.created_at)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleTask(selectedTask.id)}
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                    >
                      {selectedTask.status === 'completed'
                        ? 'Mark Pending'
                        : 'Mark Completed'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selectedTask.id)}
                      className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 whitespace-nowrap"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-sm leading-relaxed text-slate-500">
                  Select any task row from the list to inspect its full description, status, and creation timestamp.
                </p>
              )}
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
