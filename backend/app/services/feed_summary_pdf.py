"""Professional uploaded-source report using authoritative scoped aggregates."""
def build_summary_pdf(report):
    from app.services.feed_report_document import feed_report_document
    from app.services.business_report_pdf import build_business_pdf
    return build_business_pdf(feed_report_document(report))
