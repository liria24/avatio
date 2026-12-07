import { defineInsightConfig } from 'insight-ts'

import {
    applicationInsightProvider,
    createCloudflareWebAnalyticsProvider,
    googleSearchConsoleProvider,
} from './utils/insightProviders'

export default defineInsightConfig(() => ({
    providers: [
        applicationInsightProvider,
        createCloudflareWebAnalyticsProvider(),
        googleSearchConsoleProvider,
    ] as const,
}))
