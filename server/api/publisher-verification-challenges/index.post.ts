import { createPublisherVerificationChallenge } from '@avatio/core/publishers'
import { z } from 'zod'

const bodySchema = z.object({ url: httpUrlSchema })

export default authedSessionEventHandler(async ({ event, session }) => {
    await enforceRateLimit({
        binding: 'RATE_LIMIT_USER_ACTION',
        key: `publisher-verification-challenge:${session.user.id}`,
        event,
    })
    const { url } = await validateBody(bodySchema)
    try {
        return await createPublisherVerificationChallenge({
            userId: session.user.id,
            url: new URL(url),
            repository: getPublisherRepository(),
            providers: getPublisherVerificationProviderRegistry(),
        })
    } catch (error) {
        throwPublisherVerificationHttpError(error)
    }
})
