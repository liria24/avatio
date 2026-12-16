import 'fake-indexeddb/auto'
import { createDefaultSetupComposeForm } from '@avatio/core/setups'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import {
    acknowledgeSetupDraftRecovery,
    clearAllSetupDraftRecovery,
    clearSetupDraftRecoveryForOwner,
    deleteSetupDraftRecovery,
    loadSetupDraftRecovery,
    saveSetupDraftRecovery,
} from '../../../app/utils/setupDraftRecovery'

const [id, ownerId] = ['00000000-0000-4000-8000-000000000001', 'user-a']
const form = (name?: string) =>
    name ? { ...createDefaultSetupComposeForm(), name } : createDefaultSetupComposeForm()
const rec = (name: string, revision = 3, owner = ownerId, updatedAt = 2) => ({
    ownerId: owner,
    id,
    revision,
    setupId: null,
    content: form(name),
    updatedAt,
})

describe('setup draft local recovery', () => {
    afterEach(async () => {
        await Promise.all([
            deleteSetupDraftRecovery(ownerId, id),
            deleteSetupDraftRecovery('user-b', id),
        ])
    })

    it('round-trips the latest editable snapshot and isolates owners for the same draft ID', async () => {
        const record = rec('offline', 3, ownerId, 1)
        await saveSetupDraftRecovery(record)
        await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toEqual(record)

        const privateRec = rec('private to A', 0, ownerId, 1)
        await saveSetupDraftRecovery(privateRec)
        await expect(loadSetupDraftRecovery('user-b', id)).resolves.toBeNull()
        await deleteSetupDraftRecovery('user-b', id)
        await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toEqual(privateRec)
        await saveSetupDraftRecovery({ ...privateRec, ownerId: 'user-b', content: form('B') })
        await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toEqual(privateRec)
        await expect(loadSetupDraftRecovery('user-b', id)).resolves.toMatchObject({
            ownerId: 'user-b',
            content: { name: 'B' },
        })
    })

    it('retains newer edits on ack, deletes on exact ack, rebases on empty delete, and skips later revisions', async () => {
        const [first, latest] = [form('first'), form('newer offline edit')]
        await saveSetupDraftRecovery({ ...rec('', 3), content: latest })
        await acknowledgeSetupDraftRecovery(ownerId, id, 4, {
            content: first,
            setupId: null,
            expectedRevision: 3,
        })
        await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toMatchObject({
            revision: 4,
            content: latest,
        })
        await acknowledgeSetupDraftRecovery(ownerId, id, 5, {
            content: latest,
            setupId: null,
            expectedRevision: 4,
        })
        await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toBeNull()

        for (const [savedRev, ackRev, expectedRev, label] of [
            [3, 0, 0, 'new edit after clearing'],
            [5, 4, 5, 'another tab'],
        ] as const) {
            const c = form(label)
            await saveSetupDraftRecovery({ ...rec('', savedRev), content: c })
            await acknowledgeSetupDraftRecovery(ownerId, id, ackRev, {
                content: form(),
                setupId: null,
                expectedRevision: 3,
            })
            await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toMatchObject({
                revision: expectedRev,
                content: c,
            })
        }
    })

    it('does not restore an older row with no owner or a mismatched owner field', async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open('avatio-setup-draft-recovery', 1)
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error)
        })
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('setup-draft-recovery', 'readwrite')
            const base = { id, revision: 1, setupId: null, content: form(), updatedAt: 1 }
            tx.objectStore('setup-draft-recovery').put(base, id)
            tx.objectStore('setup-draft-recovery').put({ ...base, ownerId: 'user-b' }, [
                ownerId,
                id,
            ])
            tx.oncomplete = () => resolve()
            tx.onabort = () => reject(tx.error)
        })
        db.close()
        await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toBeNull()
        await expect(loadSetupDraftRecovery('user-b', id)).resolves.toBeNull()
    })

    it('serializes concurrent writes and clears records scoped by owner or globally', async () => {
        const draftA = form('first save')
        await Promise.all([
            saveSetupDraftRecovery({ ...rec('', 0, ownerId), content: draftA }),
            saveSetupDraftRecovery({ ...rec('', 0, 'user-b'), content: form('user B draft') }),
            acknowledgeSetupDraftRecovery(ownerId, id, 1, {
                content: draftA,
                setupId: null,
                expectedRevision: 0,
            }),
        ])
        await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toBeNull()
        await expect(loadSetupDraftRecovery('user-b', id)).resolves.toMatchObject({
            ownerId: 'user-b',
            content: { name: 'user B draft' },
        })

        await saveSetupDraftRecovery(rec('second A', 1, ownerId))
        await clearSetupDraftRecoveryForOwner(ownerId)
        await expect(loadSetupDraftRecovery(ownerId, id)).resolves.toBeNull()
        await expect(loadSetupDraftRecovery('user-b', id)).resolves.not.toBeNull()

        await clearAllSetupDraftRecovery()
        await expect(loadSetupDraftRecovery('user-b', id)).resolves.toBeNull()
    })
})
