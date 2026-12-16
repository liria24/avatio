import { canViewerUseSetupItemPoints } from '@avatio/core/setups'
import type { ViewerIdentity } from '@avatio/core/users'
import type { H3Event } from 'nitro/h3'

export const canUseSetupItemPoints = (
    event: H3Event,
    user: { id: string; role?: string | null; banned?: boolean | null } | null,
) =>
    canViewerUseSetupItemPoints(
        user
            ? ({
                  id: user.id,
                  role: user.role ?? null,
                  banned: Boolean(user.banned),
              } satisfies ViewerIdentity)
            : null,
        getFeatureFlags(event),
    )
