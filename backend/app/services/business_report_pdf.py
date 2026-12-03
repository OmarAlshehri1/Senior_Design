"""Offline PDF entry point and bundled fonts shared by report renderers."""
from pathlib import Path
from threading import Lock
import reportlab
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

_FONT_LOCK = Lock()


def _register_fonts():
    # ReportLab ships these redistributable fonts; no host font installation.
    with _FONT_LOCK:
        if 'MemoVera' not in pdfmetrics.getRegisteredFontNames():
            directory = Path(reportlab.__file__).parent / 'fonts'
            pdfmetrics.registerFont(TTFont('MemoVera', str(directory / 'Vera.ttf')))
            pdfmetrics.registerFont(TTFont('MemoVeraBold', str(directory / 'VeraBd.ttf')))


def build_business_pdf(report: dict) -> bytes:
    from app.services.professional_report_pdf import build_professional_pdf
    return build_professional_pdf(report)
