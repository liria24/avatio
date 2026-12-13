import { and, eq, isNull, ne, or } from 'drizzle-orm'
import { users } from '~~/database/schema'

export const countRemainingActiveAdmins = async (
    db: AppDatabase,
    excludingUserId: string,
): Promise<number> =>
    db.$count(
        users,
        and(
            eq(users.role, 'admin'),
            ne(users.id, excludingUserId),
            or(eq(users.banned, false), isNull(users.banned)),
        ),
    )
