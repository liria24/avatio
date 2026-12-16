import { defineEventHandler, getRequestURL } from 'nitro/h3'

export default defineEventHandler((event) => {
    const path = getRequestURL(event).pathname
    if (import.meta.dev && !path.startsWith('/_ipx') && !path.startsWith('/__nuxt'))
        logger(`API Request ${new Date().toLocaleTimeString()}`).info(
            `${event.req.method.toUpperCase()}: ${path}`,
        )
})
