import type { Ref } from 'vue'

export const useSetupPointHistory = (
    points: Readonly<Ref<SetupPoint[]>>,
    update: (points: SetupPoint[]) => void,
) => {
    const snapshot = shallowRef(copySetupPoints(points.value))
    const history = useManualRefHistory(snapshot, { clone: copySetupPoints, capacity: 100 })
    watch(
        points,
        (next) => {
            if (JSON.stringify(next) === JSON.stringify(snapshot.value)) return
            snapshot.value = copySetupPoints(next)
            history.commit()
            history.clear()
        },
        { flush: 'sync' },
    )
    const commit = (next: SetupPoint[]) => {
        if (JSON.stringify(next) === JSON.stringify(snapshot.value)) return
        snapshot.value = copySetupPoints(next)
        history.commit()
        update(copySetupPoints(next))
    }
    const step = (can: Readonly<Ref<boolean>>, fn: () => void) => () => {
        if (!can.value) return
        fn()
        update(copySetupPoints(snapshot.value))
    }
    return {
        commit,
        undo: step(history.canUndo, history.undo),
        redo: step(history.canRedo, history.redo),
        canUndo: history.canUndo,
        canRedo: history.canRedo,
    }
}
