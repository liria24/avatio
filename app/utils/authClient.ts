export type AppAuthClient = NonNullable<ReturnType<typeof useAuthClient>>

export const callAuth = async <T>(
    client: ReturnType<typeof useAuthClient>,
    run: (
        c: AppAuthClient,
    ) => Promise<{ data?: T | null; error?: { message?: string | null } | null }>,
    fallback = 'Request failed.',
): Promise<T> => {
    if (!client) throw new Error('This action is only available in the browser.')
    const res = await run(client)
    if (res.error) throw new Error(res.error.message || fallback)
    if (res.data == null) throw new Error(fallback)
    return res.data
}
