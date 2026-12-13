type OverlayOptions = Parameters<ReturnType<typeof useOverlay>['create']>[1]

const createLazyOverlay = <T extends Component>(
    component: T,
    defaultProps: Record<string, unknown>,
    options?: OverlayOptions,
) => {
    const overlay = useOverlay()
    const createInstance = (props: Record<string, unknown>) =>
        overlay.create(component, {
            ...options,
            destroyOnClose: true,
            props,
        } as never)
    type Instance = ReturnType<typeof createInstance>
    type OpenArg = Parameters<Instance['open']>[0]
    type CloseArg = Parameters<Instance['close']>[0]
    type PatchArg = Parameters<Instance['patch']>[0]

    let current: Instance | null = null
    const getActive = () =>
        current && overlay.overlays?.some((entry) => entry.id === current!.id) ? current : null

    if (getCurrentScope())
        onScopeDispose(() => {
            getActive()?.close()
            current = null
        })

    const openWith = (props?: Record<string, unknown>) => {
        const mergedProps = {
            ...defaultProps,
            ...((options?.props as Record<string, unknown> | undefined) ?? {}),
            ...(props ?? {}),
        }
        const instance = getActive() ?? createInstance(mergedProps)
        current = instance
        return (instance.open as (p?: Record<string, unknown>) => ReturnType<Instance['open']>)(
            mergedProps,
        )
    }

    return {
        open: (props?: OpenArg) => openWith(props as Record<string, unknown> | undefined),
        openPreset: (props?: Partial<NonNullable<OpenArg>>) =>
            openWith(props as Record<string, unknown> | undefined),
        close: (value?: CloseArg) => getActive()?.close(value),
        patch: (props: PatchArg) =>
            (getActive()?.patch as ((p: PatchArg) => void) | undefined)?.(props),
    }
}

export const defineLazyOverlay =
    <T extends Component>(component: T) =>
    (options?: OverlayOptions) => {
        const { open, close, patch } = createLazyOverlay(component, {}, options)
        return { open, close, patch }
    }

export const definePresetLazyOverlay =
    <T extends Component>(component: T, defaultProps: Record<string, unknown>) =>
    (options?: OverlayOptions) => {
        const {
            openPreset: open,
            close,
            patch,
        } = createLazyOverlay(component, defaultProps, options)
        return { open, close, patch }
    }
