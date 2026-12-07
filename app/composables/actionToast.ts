type ToastTone = 'success' | 'error' | 'warning' | 'info' | 'secondary'
type ActionToastOpts = { id?: string; description?: string; icon?: string; progress?: boolean }
const ICONS: Record<ToastTone, string> = {
    success: 'mingcute:check-line',
    error: 'mingcute:close-line',
    warning: 'mingcute:warning-line',
    info: 'mingcute:check-line',
    secondary: 'mingcute:back-line',
}

export const useActionToast = () => {
    const toast = useToast()
    const notify = (color: ToastTone, title: string, opts?: ActionToastOpts) =>
        toast.add({ icon: opts?.icon ?? ICONS[color], title, color, ...opts })
    return {
        raw: toast,
        notify,
        success: (title: string, opts?: ActionToastOpts) => notify('success', title, opts),
        error: (title: string, opts?: ActionToastOpts) => notify('error', title, opts),
        warning: (title: string, opts?: ActionToastOpts) => notify('warning', title, opts),
        info: (title: string, opts?: ActionToastOpts) => notify('info', title, opts),
    }
}
