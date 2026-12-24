import { ApiError } from './api'

export type OwnerQueueItem = { id: string; label: string; status: 'pending' | 'running' | 'failed'; error: string; attempts: number }

type Task = OwnerQueueItem & { run: () => Promise<unknown> }

let tasks: Task[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let delay = 5000
let snapshot: OwnerQueueItem[] = []
const listeners = new Set<() => void>()

function publish() {
  snapshot = tasks.map(({ id, label, status, error, attempts }) => ({ id, label, status, error, attempts }))
  for (const listener of listeners) listener()
}

function schedule() {
  if (typeof window === 'undefined' || timer !== null) return
  timer = setTimeout(() => { timer = null; void flush() }, delay)
  delay = Math.min(delay * 2, 60000)
}

async function flush() {
  for (const task of [...tasks]) {
    if (task.status === 'running') continue
    task.status = 'running'
    task.attempts += 1
    publish()
    try {
      await task.run()
      tasks = tasks.filter(item => item.id !== task.id)
      delay = 5000
      publish()
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === 'network') {
        task.status = 'pending'
        publish()
        schedule()
        return
      }
      task.status = 'failed'
      task.error = cause instanceof Error ? cause.message : 'Request failed'
      publish()
    }
  }
}

export const ownerQueue = {
  enqueue(label: string, run: () => Promise<unknown>) {
    tasks = [...tasks, { id: crypto.randomUUID(), label, run, status: 'pending', error: '', attempts: 0 }]
    publish()
    schedule()
  },
  retry(id: string) {
    const task = tasks.find(item => item.id === id)
    if (!task) return
    task.status = 'pending'
    task.error = ''
    publish()
    schedule()
  },
  dismiss(id: string) {
    tasks = tasks.filter(item => item.id !== id)
    publish()
  },
  flush() {
    return flush()
  },
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  getSnapshot() {
    return snapshot
  },
}
