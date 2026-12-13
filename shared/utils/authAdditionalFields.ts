export const authAdditionalFields = {
    bio: {
        type: 'string',
        required: false,
        input: false,
    },
    links: {
        type: 'string[]',
        required: false,
        input: false,
    },
    lastAgreedToTerms: {
        type: 'date',
        required: false,
        input: false,
        defaultValue: null,
    },
} as const
