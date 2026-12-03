"""The six-sheet source-scoped Excel report preserves exact imported amounts."""
from app.services.feed_report_document import feed_report_document
from app.services.executive_workbook import build_executive_workbook


def build_feed_workbook(report):
    return build_executive_workbook(feed_report_document(report), source_report=report)
