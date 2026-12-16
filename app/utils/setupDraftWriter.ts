import type { SetupDraftContent } from '@avatio/core/setups'

export type SetupDraftSaveStatus =
    | 'new'
    | 'restoring'
    | 'restored'
    | 'unsaved'
    | 'saving'
    | 'saved'
    | 'offline'
    | 'conflict'
    | 'error'

export interface SetupDraftWriterState {
    id: string
    revision: number
    status: SetupDraftSaveStatus
}

export interface SetupDraftTransport {
    put(input: {
        id: string
        expectedRevision: number
        setupId: string | null
        content: SetupDraftContent
    }): Promise<{ revision: number } | null>
    delete(id: string, expectedRevision?: number): Promise<void>
    isConflict(error: unknown): boolean
    isOffline(): boolean
    isRetryable?(error: unknown): boolean
}

const MAX_RETRIES = 5

interface PendingSave {
    generation: number
    setupId: string | null
    content: SetupDraftContent
}

export class SetupDraftWriter {
    #generation = 0
    #pending: PendingSave | null = null
    #running: Promise<void> | null = null
    #retryTimer: ReturnType<typeof setTimeout> | null = null
    #retryCount = 0
    #attemptedPut = false

    constructor(
        private readonly transport: SetupDraftTransport,
        private readonly onChange: (state: SetupDraftWriterState) => void,
        private readonly retryDelay = (attempt: number) => Math.min(1000 * 2 ** attempt, 30_000),
        private state: SetupDraftWriterState = {
            id: crypto.randomUUID(),
            revision: 0,
            status: 'new',
        },
    ) {}

    get snapshot() {
        return { ...this.state }
    }
    #emit(update: Partial<SetupDraftWriterState>) {
        this.state = { ...this.state, ...update }
        this.onChange(this.snapshot)
    }
    #clearRetry() {
        if (this.#retryTimer) clearTimeout(this.#retryTimer)
        this.#retryTimer = null
    }
    queue(content: SetupDraftContent, setupId: string | null) {
        if (this.state.status === 'conflict') return
        this.#retryCount = 0
        this.#clearRetry()
        this.#pending = { generation: this.#generation, setupId, content }
        this.#emit({ status: 'unsaved' })
        this.#start()
    }
    #start() {
        if (this.#running || !this.#pending) return
        this.#running = this.#drain().finally(() => {
            this.#running = null
            if (this.#pending && !this.#retryTimer) this.#start()
        })
    }
    async #drain() {
        while (this.#pending) {
            const save = this.#pending
            this.#pending = null
            this.#emit({ status: 'saving' })
            try {
                this.#attemptedPut = true
                const result = await this.transport.put({
                    id: this.state.id,
                    expectedRevision: this.state.revision,
                    setupId: save.setupId,
                    content: save.content,
                })
                if (save.generation !== this.#generation) continue
                this.#retryCount = 0
                this.#emit({
                    revision: result?.revision ?? 0,
                    status: this.#pending ? 'unsaved' : result ? 'saved' : 'new',
                })
            } catch (error) {
                if (save.generation !== this.#generation) continue
                if (this.transport.isConflict(error)) return this.#emit({ status: 'conflict' })
                const retryable = this.transport.isRetryable
                    ? this.transport.isRetryable(error)
                    : true
                if (!retryable || this.#retryCount >= MAX_RETRIES) {
                    this.#emit({ status: this.transport.isOffline() ? 'offline' : 'error' })
                    return
                }
                this.#pending ??= save
                this.#emit({ status: this.transport.isOffline() ? 'offline' : 'error' })
                this.#retryTimer = setTimeout(
                    () => {
                        this.#retryTimer = null
                        this.#start()
                    },
                    this.retryDelay(this.#retryCount++),
                )
                return
            }
        }
    }
    async flush() {
        this.#clearRetry()
        while (true) {
            this.#start()
            if (!this.#running) return
            await this.#running
            if (this.#retryTimer) return
        }
    }
    cancel() {
        this.#generation += 1
        this.#pending = null
        this.#clearRetry()
    }
    async switchSession(id: string, revision: number, status: SetupDraftSaveStatus = 'restored') {
        this.cancel()
        await this.#running
        this.#retryCount = 0
        this.#attemptedPut = false
        this.#emit({ id, revision, status })
    }
    async discard() {
        const discardedId = this.state.id
        const discardedRevision = this.state.revision
        const shouldDeleteRemote = discardedRevision > 0 || this.#attemptedPut
        this.cancel()
        await this.#running
        if (shouldDeleteRemote)
            await (discardedRevision > 0
                ? this.transport.delete(discardedId, discardedRevision)
                : this.transport.delete(discardedId))
        this.#retryCount = 0
        this.#attemptedPut = false
        this.#emit({ id: crypto.randomUUID(), revision: 0, status: 'new' })
    }
}
