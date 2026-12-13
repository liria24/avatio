import type { SetupDraftContent } from '@avatio/core/setups'

export interface SetupDraftRecoveryRecord {
    ownerId: string
    id: string
    revision: number
    setupId: string | null
    content: SetupDraftContent
    updatedAt: number
}

const DB_NAME = 'avatio-setup-draft-recovery'
const STORE_NAME = 'setup-draft-recovery'
let cachedDbPromise: Promise<IDBDatabase> | null = null
let idbQueue: Promise<unknown> = Promise.resolve()

const enqueueIdb = <T>(task: () => Promise<T>): Promise<T> => {
    const next = idbQueue.then(task, task)
    idbQueue = next.then(
        () => undefined,
        () => undefined,
    )
    return next
}

const openDb = () =>
    (cachedDbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1)
        req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME)
        req.onsuccess = () => {
            const db = req.result
            db.onclose = () => (cachedDbPromise = null)
            db.onversionchange = () => {
                db.close()
                cachedDbPromise = null
            }
            resolve(db)
        }
        req.onerror = () => {
            cachedDbPromise = null
            reject(req.error)
        }
    }))

const run = <T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>) =>
    enqueueIdb(async () => {
        if (!('indexedDB' in globalThis)) return null
        const db = await openDb()
        return new Promise<T>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, mode)
            const req = op(tx.objectStore(STORE_NAME))
            let result: T
            req.addEventListener('success', () => (result = req.result))
            req.onerror = () => reject(req.error)
            tx.oncomplete = () => resolve(result)
            tx.onabort = () => reject(tx.error)
        })
    })

export const saveSetupDraftRecovery = (record: SetupDraftRecoveryRecord) =>
    run('readwrite', (store) => store.put(record, [record.ownerId, record.id]))

export const loadSetupDraftRecovery = async (ownerId: string, id: string) => {
    const record = await run<SetupDraftRecoveryRecord | undefined>('readonly', (s) =>
        s.get([ownerId, id]),
    )
    return record?.ownerId === ownerId && record.id === id ? record : null
}

export const deleteSetupDraftRecovery = (ownerId: string, id: string) =>
    run('readwrite', (store) => store.delete([ownerId, id]))

export const clearSetupDraftRecoveryForOwner = (ownerId: string) =>
    enqueueIdb(async () => {
        if (!('indexedDB' in globalThis)) return null
        const db = await openDb()
        return new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite')
            const store = tx.objectStore(STORE_NAME)
            const req = store.getAllKeys()
            req.onsuccess = () => {
                for (const key of req.result) {
                    if (Array.isArray(key) && key[0] === ownerId) store.delete(key)
                }
            }
            req.onerror = () => reject(req.error)
            tx.oncomplete = () => resolve()
            tx.onabort = () => reject(tx.error)
        })
    })

export const clearAllSetupDraftRecovery = () => run('readwrite', (store) => store.clear())

const canonicalizeValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonicalizeValue)
    if (value && typeof value === 'object')
        return Object.fromEntries(
            Object.entries(value)
                .filter(([, v]) => v !== undefined)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([k, v]) => [k, canonicalizeValue(v)]),
        )
    return value
}

export const matchesSetupDraftRecovery = (
    record: Pick<SetupDraftRecoveryRecord, 'content' | 'setupId'>,
    snapshot: Pick<SetupDraftRecoveryRecord, 'content' | 'setupId'>,
) =>
    record.setupId === snapshot.setupId &&
    JSON.stringify(canonicalizeValue(record.content)) ===
        JSON.stringify(canonicalizeValue(snapshot.content))

export const acknowledgeSetupDraftRecovery = (
    ownerId: string,
    id: string,
    revision: number,
    snapshot: Pick<SetupDraftRecoveryRecord, 'content' | 'setupId'> & { expectedRevision: number },
) =>
    run('readwrite', (store) => {
        const key = [ownerId, id]
        const req: IDBRequest<SetupDraftRecoveryRecord | undefined> = store.get(key)
        req.addEventListener('success', () => {
            const record = req.result
            if (
                !record ||
                record.ownerId !== ownerId ||
                record.id !== id ||
                record.revision > snapshot.expectedRevision
            )
                return
            if (matchesSetupDraftRecovery(record, snapshot)) store.delete(key)
            else store.put({ ...record, revision }, key)
        })
        return req
    })
