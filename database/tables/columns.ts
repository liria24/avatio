import { sql } from 'drizzle-orm'
import {
    type AnySQLiteColumn,
    foreignKey,
    integer,
    text,
    type UpdateDeleteAction,
} from 'drizzle-orm/sqlite-core'

export const now = sql`(unixepoch() * 1000)`
export const timestamp = () => integer({ mode: 'timestamp_ms' })
export const boolean = () => integer({ mode: 'boolean' })
export const identity = () => integer().primaryKey({ autoIncrement: true })
export const uuid = () => text().$defaultFn(() => crypto.randomUUID())

export const timestamps = () => ({
    createdAt: timestamp().default(now).notNull(),
    updatedAt: timestamp()
        .default(now)
        .$onUpdate(() => new Date())
        .notNull(),
})

export const fk = (
    name: string,
    column: AnySQLiteColumn,
    foreignColumn: AnySQLiteColumn,
    onDelete: UpdateDeleteAction = 'cascade',
    onUpdate: UpdateDeleteAction = 'cascade',
) =>
    foreignKey({ name, columns: [column], foreignColumns: [foreignColumn] })
        .onDelete(onDelete)
        .onUpdate(onUpdate)
