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

const run = async <T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>) => {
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
}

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

export const matchesSetupDraftRecovery = (
    record: Pick<SetupDraftRecoveryRecord, 'content' | 'setupId'>,
    snapshot: Pick<SetupDraftRecoveryRecord, 'content' | 'setupId'>,
) =>
    record.setupId === snapshot.setupId &&
    JSON.stringify(record.content) === JSON.stringify(snapshot.content)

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
