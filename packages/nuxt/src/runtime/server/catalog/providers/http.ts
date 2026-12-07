import type { ProviderFetchResult } from '@avatio/core/catalog'
import type { PublisherSourceId, PublisherSourceSnapshot } from '@avatio/core/publishers'

export interface ProviderHttpResponse<T> {
    status: number
    ok: boolean
    data: T | null
}

export interface ProviderHttpClient {
    get<T>(url: string): Promise<ProviderHttpResponse<T>>
}

export type ResolvePublisherSource = (
    snapshot: PublisherSourceSnapshot,
) => Promise<PublisherSourceId>

export const isConfirmedWithdrawalStatus = (status: number) => status === 404 || status === 410

export const withdrawalErrorKind = (status: number) =>
    status === 410 ? 'provider-gone' : 'provider-not-found'

export const fetchProviderJson = async <T>(
    http: ProviderHttpClient,
    url: string,
): Promise<
    | { ok: true; data: T }
    | { ok: false; failure: Exclude<ProviderFetchResult, { status: 'available' }> }
> => {
    let response: ProviderHttpResponse<T>
    try {
        response = await http.get<T>(url)
    } catch {
        return {
            ok: false,
            failure: { status: 'transient_error', errorKind: 'provider-network-error' },
        }
    }
    if (isConfirmedWithdrawalStatus(response.status))
        return {
            ok: false,
            failure: { status: 'withdrawn', errorKind: withdrawalErrorKind(response.status) },
        }
    if (!response.ok)
        return {
            ok: false,
            failure: { status: 'transient_error', errorKind: `provider-http-${response.status}` },
        }
    if (!response.data)
        return {
            ok: false,
            failure: { status: 'transient_error', errorKind: 'provider-invalid-success-response' },
        }
    return { ok: true, data: response.data }
}
