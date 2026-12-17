<script lang="ts" setup>
import { z } from 'zod'

const { callbackURL } = defineProps<{ callbackURL?: string }>()
const { t } = useI18n()
const signInEmail = useSignIn('email')
const signInSocial = useSignIn('social')
const signUpEmail = useSignUp('email')
const route = useRoute()
const localePath = useLocalePath()
const register = ref(false)
const { public: publicConfig } = useRuntimeConfig()
const targetUrl = computed(() => {
    const homePath = localePath({ path: '/' })
    const queryRedirect =
        typeof route.query.redirect === 'string' ? route.query.redirect : undefined
    const defaultTarget = route.path === localePath({ path: '/login' }) ? homePath : route.fullPath
    const raw = callbackURL || queryRedirect || defaultTarget
    return isSafeInternalRedirect(raw) ? raw : homePath
})

const emailLoginSchema = z.object({
    email: z.email('Invalid email'),
    password: z.string('Password is required').min(8, 'Must be at least 8 characters'),
})
const emailRegistrationSchema = emailLoginSchema.extend({
    name: z.string().trim().min(1, 'Name is required'),
    username: usernameSchema,
})

const authFields = computed(() => [
    ...(register.value
        ? [
              {
                  name: 'name',
                  type: 'text' as const,
                  icon: 'mingcute:user-3-fill',
                  placeholder: t('modal.login.local.name'),
                  required: true,
              },
              {
                  name: 'username',
                  type: 'text' as const,
                  icon: 'mingcute:at-line',
                  placeholder: t('input.username.placeholder'),
                  required: true,
              },
          ]
        : []),
    {
        name: 'email',
        type: 'email' as const,
        icon: 'mingcute:mail-fill',
        placeholder: 'user@example.com',
        required: true,
    },
    {
        name: 'password',
        type: 'password' as const,
        icon: 'mingcute:key-2-fill',
        placeholder: 'password',
        required: true,
    },
])
const submitButton = computed(() => ({
    label: t(register.value ? 'modal.login.local.register' : 'modal.login.local.login'),
    color: 'neutral' as const,
    variant: 'subtle' as const,
}))

const onEmailSubmit = async (data: {
    email: string
    password: string
    name?: string
    username?: string
}) => {
    if (!register.value)
        return signInEmail.execute({
            email: data.email,
            password: data.password,
            callbackURL: targetUrl.value,
        })
    await signUpEmail.execute({
        email: data.email,
        password: data.password,
        name: data.name ?? '',
        username: data.username ?? '',
    })
    if (signUpEmail.status.value === 'success') window.location.assign(targetUrl.value)
}
</script>

<template>
    <div class="flex flex-col gap-2">
        <h1 class="mb-2 text-center text-2xl leading-none font-bold text-nowrap">
            {{ $t('modal.login.title') }}
        </h1>
        <p class="text-muted text-center text-sm">{{ $t('modal.login.description') }}</p>

        <UButton
            v-if="publicConfig.twitterAuthEnabled"
            loading-auto
            :label="$t('modal.login.loginWith', { provider: 'X (Twitter)' })"
            icon="mingcute:social-x-fill"
            block
            size="lg"
            variant="outline"
            color="neutral"
            class="mt-5 mb-6 rounded-xl py-4"
            @click="signInSocial.execute({ provider: 'twitter', callbackURL: targetUrl })"
        />

        <div v-if="publicConfig.emailPasswordAuthEnabled" class="relative">
            <UAuthForm
                :schema="register ? emailRegistrationSchema : emailLoginSchema"
                :fields="authFields"
                :submit="submitButton"
                class="ring-muted mb-4 rounded-xl p-4 ring-1"
                @submit="onEmailSubmit($event.data)"
            />
            <UButton
                :label="
                    $t(
                        register
                            ? 'modal.login.local.switchToLogin'
                            : 'modal.login.local.switchToRegister',
                    )
                "
                variant="link"
                color="neutral"
                block
                @click="register = !register"
            />
            <UBadge
                label="// Test accounts"
                variant="subtle"
                color="neutral"
                class="absolute -top-4 left-4"
            />
        </div>

        <p class="text-muted text-right text-xs">
            {{ $t('modal.login.agreement') }}
            <br class="sm:hidden" />
            <ULink :to="$localePath({ path: '/terms' })" target="_blank" class="ml-2 font-bold">{{
                $t('modal.login.footer.terms')
            }}</ULink>
            <ULink
                :to="$localePath({ path: '/privacy-policy' })"
                target="_blank"
                class="ml-2 font-bold"
                >{{ $t('modal.login.footer.privacy') }}</ULink
            >
        </p>
        <p class="text-muted text-right text-xs">{{ $t('modal.login.firstTimeNotice') }}</p>
    </div>
</template>
