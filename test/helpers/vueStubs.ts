export const slotStub = (tag = 'div') => ({ template: `<${tag}><slot /></${tag}>` })

export const tooltipStub = slotStub('span')

export const masonryWallStub = {
    props: ['items'],
    template: '<div><slot v-for="(item, index) in items" :item="item" :index="index" /></div>',
}

export const splitterStub = {
    template: '<div><slot name="left" /><slot name="right" /></div>',
}

export const paginationMeta = (page: number, limit: number, total: number) => ({
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
    hasPrev: page > 1,
    hasNext: page * limit < total,
})
