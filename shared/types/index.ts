type Primitive = string | number | boolean | bigint | symbol | null | undefined

export type Serialized<T> = T extends Date
    ? string
    : T extends Primitive
      ? T
      : T extends readonly (infer U)[]
        ? Serialized<U>[]
        : T extends object
          ? { [K in keyof T]: Serialized<T[K]> }
          : T

export interface PaginationResponse<T> {
    data: T
    pagination: {
        page: number
        limit: number
        total: number
        totalPages: number
        hasNext: boolean
        hasPrev: boolean
    }
}
