import {
    createDefaultSetupComposeForm,
    setupComposeFormSchema,
    type SetupComposeForm,
} from '@avatio/core/setups'
import { useForm, useSelector } from '@tanstack/vue-form'

export const useSetupComposeForm = (onChange: (values: SetupComposeForm) => void) => {
    const form = useForm({
        defaultValues: createDefaultSetupComposeForm(),
        validators: [{ triggers: ['change'], run: setupComposeFormSchema }],
        onSubmit: () => undefined,
    })
    const values = useSelector(form.atom, (state) => state.values)
    watch(
        () => JSON.stringify(values.value),
        (next) => onChange(JSON.parse(next) as SetupComposeForm),
        { flush: 'sync' },
    )
    return { form, values }
}
