import type { H3Event } from 'nitro/h3'

interface CreateNotificationInput {
    userId: string
    type: NotificationType
    title?: string
    body?: string | null
    payload: NotificationPayload
    actionUrl?: string | null
    banner?: boolean
    idempotencyKey?: string
}

const stripUndefinedKeys = (payload: NotificationPayload): NotificationPayload =>
    JSON.parse(JSON.stringify(payload)) as NotificationPayload

export default async (
    event: H3Event,
    input: CreateNotificationInput,
): Promise<{ id: string } | null> => {
    try {
        const payload = stripUndefinedKeys(input.payload)
        const title = input.title?.trim() || payload.content?.trim() || input.type
        const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID()
        const response = await serverAuth(event).api.sendNotification({
            headers: event.headers,
            body: {
                recipients: [input.userId],
                idempotencyKey,
                notification: {
                    type: input.type,
                    title,
                    body: input.body ?? null,
                    actions: [],
                    payload,
                    actionUrl: input.actionUrl ?? null,
                    banner: input.banner ?? false,
                },
            },
        })
        const first = response.results[0]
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
