import type { H3Event } from 'nitro/h3'

interface CreateNotificationInput {
    userId: string
    type: NotificationType
    payload: NotificationPayload
    actionUrl?: string | null
    banner?: boolean
    idempotencyKey?: string
}

export default async (
    event: H3Event,
    input: CreateNotificationInput,
): Promise<{ id: string } | null> => {
    try {
        const { results } = await serverAuth(event).api.sendNotification({
            headers: event.headers,
            body: {
                recipients: [input.userId],
                idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
                notification: {
                    type: input.type,
                    payload: input.payload,
                    actionUrl: input.actionUrl ?? null,
                    banner: input.banner ?? false,
                },
            },
        })
        const first = results[0]
        if (!first) return null
        if (first.status === 'created' || first.status === 'duplicate')
            return { id: first.notification.id }
        if (first.status === 'failed')
            logger('createNotification').error('Failed to create notification:', first.error)
        return null
    } catch (error) {
        logger('createNotification').error('Failed to create notification:', error)
        return null
    }
}
