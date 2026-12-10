export default adminEventHandler(({ db }) =>
    queryAdminReports((opts) =>
        db.query.userReports.findMany({
            ...opts,
            columns: adminReportFlagColumns,
            with: {
                reportee: { columns: { ...adminReportUserColumns, banned: true } },
                reporter: { columns: adminReportUserColumns },
            },
        }),
    ),
)
