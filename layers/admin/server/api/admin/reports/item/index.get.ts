export default adminEventHandler(({ db }) =>
    queryAdminReports(
        (opts) =>
            db.query.itemReports.findMany({
                ...opts,
                columns: {
                    id: true,
                    revision: true,
                    createdAt: true,
                    nameError: true,
                    irrelevant: true,
                    other: true,
                    comment: true,
                    state: true,
                },
                with: {
                    item: { with: catalogItemRelations },
                    reporter: { columns: adminReportUserColumns },
                },
            }),
        (rows) => rows.map((row) => ({ ...row, item: projectCatalogItem(row.item) })),
    ),
)
