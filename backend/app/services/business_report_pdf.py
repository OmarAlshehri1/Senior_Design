"""Render the plain-language daily report without external resources."""
from html import escape
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path
from threading import Lock

import reportlab
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate, Frame, LongTable, PageBreak, PageTemplate,
    Paragraph, Spacer, TableStyle,
)
from reportlab.graphics.shapes import Drawing, Rect, String, PolyLine, Circle
from reportlab.graphics.charts.doughnut import Doughnut


_FONT_LOCK = Lock()


def _register_fonts():
    # ReportLab ships these redistributable fonts; no host font installation.
    with _FONT_LOCK:
        if 'MemoVera' not in pdfmetrics.getRegisteredFontNames():
            directory = Path(reportlab.__file__).parent / 'fonts'
            pdfmetrics.registerFont(TTFont('MemoVera', str(directory / 'Vera.ttf')))
            pdfmetrics.registerFont(TTFont('MemoVeraBold', str(directory / 'VeraBd.ttf')))


class _MemorandumBlocks(HTMLParser):
    """Read only the known server-generated report vocabulary, never user markup.

    The HTML renderer escapes all evidence. Decoded text is escaped again before
    ReportLab sees it. CSS and the duplicate HTML bar chart are not PDF content.
    """
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.blocks = []
        self.in_body = False
        self.skip_bars = False
        self.chart_kind = 'risk'
        self.tag = None
        self.text = []
        self.rows = None
        self.row = None
        self.header_label = ''

    def handle_starttag(self, tag, attrs):
        if tag == 'body':
            self.in_body = True
        if not self.in_body:
            return
        if tag == 'div' and dict(attrs).get('class') == 'bars':
            self.skip_bars = True
            self.chart_kind = dict(attrs).get('data-chart', 'risk')
        if self.skip_bars:
            return
        if tag in ('table', 'dl'):
            self.rows = []
        elif tag == 'tr':
            self.row = []
        elif tag in ('h1', 'h2', 'h3', 'h4', 'p', 'li', 'th', 'td', 'dt', 'dd'):
            self.tag, self.text = tag, []

    def handle_data(self, data):
        if self.in_body and not self.skip_bars and self.tag:
            self.text.append(data)

    def handle_endtag(self, tag):
        if not self.in_body:
            return
        if self.skip_bars:
            # Only the following section closes the generated bars container.
            if tag == 'section':
                self.skip_bars = False
                self.blocks.append((self.chart_kind + '_chart', None))
            return
        if tag == self.tag:
            text = ''.join(self.text)
            if tag in ('td', 'th'):
                self.row.append(text)
            elif tag == 'dt':
                self.header_label = text
            elif tag == 'dd':
                self.rows.append([self.header_label, text])
            else:
                self.blocks.append((tag, text))
            self.tag, self.text = None, []
        elif tag == 'tr':
            self.rows.append(self.row)
            self.row = None
        elif tag in ('table', 'dl'):
            self.blocks.append(('table', self.rows))
            self.rows = None
        elif tag == 'body':
            self.in_body = False


def build_business_pdf(report: dict) -> bytes:
    # Preview and PDF share the same summary; detailed evidence stays in Excel.
    from app.services.business_reports import render_business_html

    _register_fonts()
    parsed = _MemorandumBlocks()
    parsed.feed(render_business_html(report))
    parsed.close()
    output = BytesIO()
    margin = 36
    ink = colors.HexColor('#172536')
    blue = colors.HexColor('#087f79')
    body = ParagraphStyle('MemoBody', fontName='MemoVera', fontSize=8.5, leading=12,
                          textColor=ink, spaceAfter=6, splitLongWords=True)
    heading_styles = {
        tag: ParagraphStyle(tag, parent=body, fontName='MemoVeraBold', fontSize=size,
                            leading=size + 4, spaceBefore=8, spaceAfter=6,
                            keepWithNext=True, textColor=blue if tag == 'h2' else ink)
        for tag, size in [('h1', 24), ('h2', 14), ('h3', 11), ('h4', 9)]
    }
    cell = ParagraphStyle('MemoCell', parent=body, fontSize=7.3, leading=10,
                          spaceAfter=0)
    header_cell = ParagraphStyle('MemoHeaderCell', parent=cell, fontName='MemoVeraBold')

    def paragraph(value, style=body):
        return Paragraph(escape(value).replace('\n', '<br/>'), style)

    def footer(canvas, doc):
        canvas.saveState()
        width, _ = canvas._pagesize
        canvas.setFont('MemoVeraBold', 7)
        canvas.setFillColor(blue)
        canvas.drawString(margin, A4[1]-23, 'CONTINUOUS AUDITING  /  EXECUTIVE AUDIT REPORT')
        canvas.setFont('MemoVera', 6)
        canvas.setFillColor(ink)
        canvas.drawString(margin, 19, f"BR-{report['id']} | Draft - please review before sharing")
        canvas.drawRightString(width - margin, 19, f'Page {doc.page}')
        canvas.restoreState()

    doc = BaseDocTemplate(output, pagesize=A4, leftMargin=margin, rightMargin=margin,
                          topMargin=margin, bottomMargin=margin,
                          title=f"Business Audit Report BR-{report['id']}",
                          author='Continuous Auditing System')
    for name, page_size in [('daily', A4)]:
        width, height = page_size
        doc.addPageTemplates(PageTemplate(name, [Frame(margin, margin, width-2*margin,
                            height-2*margin-12, leftPadding=0, rightPadding=0,
                            topPadding=0, bottomPadding=0)], pagesize=page_size, onPage=footer))
    story = []
    width = A4[0] - 2*margin
    for tag, value in parsed.blocks:
        if (tag == 'h2' and report['document']['metrics']['total_transactions']
                and (value == 'Risk analysis and controls' or
                     (value == 'Audit review activity and cases' and report['document']['evidence']['alerts']))):
            story.append(PageBreak())
        if tag in heading_styles:
            story.append(paragraph(value, heading_styles[tag]))
        elif tag in ('p', 'li'):
            story.append(paragraph(('• ' if tag == 'li' else '') + value))
        elif tag == 'table' and value:
            count = len(value[0])
            # Wider identifier/detail columns; wrap all text, including long IDs.
            weights = [max(1, min(2.6, len(label)/12)) for label in value[0]]
            if count == 2:
                weights = [1, 2]
            elif value[0] == ['Issue', 'Affected transactions', 'Recommended action']:
                weights = [1.5, .8, 2.7]
            elif value[0] == ['Supplier', 'Transactions', 'Total value', 'High risk']:
                weights = [2, 1, 1.6, 1]
            widths = [width*w/sum(weights) for w in weights]
            rows = [[paragraph(text, header_cell if index == 0 else cell)
                     for text in row] for index, row in enumerate(value)]
            table = LongTable(rows, colWidths=widths, repeatRows=1, splitInRow=1,
                              hAlign='LEFT', spaceAfter=12)
            table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#edf3f8')),
                ('GRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#cbd5e1')),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('LEFTPADDING', (0, 0), (-1, -1), 5),
                ('RIGHTPADDING', (0, 0), (-1, -1), 5),
                ('TOPPADDING', (0, 0), (-1, -1), 5),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
            ]))
            story.append(table)
        elif tag.endswith('_chart'):
            from app.services.daily_business_presentation import chart_values
            from app.services.executive_report import distributions
            kind = tag.removesuffix('_chart')
            if kind == 'trend':
                series = report['document'].get('risk_trend', [])
                if len(series) < 2:
                    continue
                chart = Drawing(width, 110)
                points = []
                for index, row in enumerate(series):
                    x = 32+(width-60)*index/(len(series)-1)
                    y = 23+float(row['average_risk_score'])*.65
                    points.extend([x,y])
                    chart.add(Circle(x,y,2,fillColor=blue,strokeColor=None))
                chart.add(PolyLine(points,strokeColor=blue,strokeWidth=1.5))
                for value in (0,50,100):
                    chart.add(String(0,23+value*.65,str(value),fontName='MemoVera',fontSize=7))
                chart.add(String(32,5,series[0]['date'],fontName='MemoVera',fontSize=7))
                chart.add(String(width-88,5,series[-1]['date'],fontName='MemoVera',fontSize=7))
                story.extend([chart,Spacer(1,8)])
                continue
            values = chart_values(report['document'], kind) if kind in ('risk','issues') else distributions(report['document'])[kind]
            values = {label: count for label,count in values.items() if count}
            if not values:
                continue
            chart = Drawing(width, 105 if kind == 'risk' else 18*len(values)+8)
            maximum = max(values.values())
            palette = ['#087f79', '#d49a26', '#c73545', '#728395']
            if kind == 'risk':
                donut = Doughnut()
                donut.x, donut.y, donut.width, donut.height = 18, 0, 105, 105
                donut.data = list(values.values())
                donut.innerRadiusFraction = .65
                donut.labels = []
                for index, name in enumerate(values):
                    donut.slices[index].fillColor = colors.HexColor({'Low risk':'#16844a','Medium risk':'#d49a26','High risk':'#c73545'}.get(name,'#728395'))
                    donut.slices[index].strokeColor = colors.white
                chart.add(donut)
            for index, (label, count) in enumerate(values.items()):
                y = (85-18*index) if kind == 'risk' else 18*(len(values)-index-1)+8
                x = 155 if kind == 'risk' else 0
                chart.add(String(x, y, f'{label}: {count:,}', fontName='MemoVera', fontSize=8))
                if kind != 'risk':
                    chart.add(Rect(245, y-2, (width-260)*count/maximum, 10,
                                   fillColor=colors.HexColor({'High':'#c73545','Medium':'#d49a26','Low':'#16844a','Reviewed':'#16844a','In progress':'#087f79','Outstanding':'#d49a26','Closed':'#16844a','Open':'#d49a26','Investigating':'#087f79'}.get(label,palette[index % len(palette)])), strokeColor=None))
            story.extend([chart, Spacer(1, 8)])
    doc.build(story)
    return output.getvalue()
