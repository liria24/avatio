export default adminEventHandler(({ db }) =>
    queryAdminReports(
        (opts) =>
            db.query.setupReports.findMany({
                ...opts,
                columns: adminReportFlagColumns,
                with: {
                    setup: {
                        columns: {
                            id: true,
                            createdAt: true,
                            updatedAt: true,
                            name: true,
                            description: true,
                            hidAt: true,
                            hidReason: true,
                        },
                        with: {
                            user: { columns: adminReportUserColumns },
                            images: {
                                orderBy: { position: 'asc' },
                                columns: {
                                    id: true,
                                    stableId: true,
                                    position: true,
                                    objectKey: true,
                                },
                            },
                        },
                    },
                    reporter: { columns: adminReportUserColumns },
                },
            }),
        (rows) =>
            Promise.all(
                rows.map(async (r) => ({
                    ...r,
                    setup: { ...r.setup, images: await withSetupImageUrls(r.setup.images) },
                })),
            ),
    ),
)
