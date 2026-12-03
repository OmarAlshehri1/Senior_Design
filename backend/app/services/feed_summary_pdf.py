"""Compact aggregate snapshot and complete bounded transaction schedule."""
from html import escape
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, LongTable, TableStyle, CondPageBreak
from reportlab.graphics.shapes import Drawing, Rect, String

from app.services.business_report_pdf import _register_fonts
from app.services.feed_exception_pdf import display, label
from app.services.executive_report import date_label as timestamp


def build_summary_pdf(report):
    _register_fonts()
    output = BytesIO()
    size = landscape(A4)
    navy, muted, border = [colors.HexColor(c) for c in ('#173651', '#536779', '#dce4eb')]
    doc = SimpleDocTemplate(output, pagesize=size, leftMargin=36, rightMargin=36,
                            topMargin=43, bottomMargin=36, title='Feed audit summary',
                            author='Continuous Auditing System')
    styles = {
        'body': ParagraphStyle('SummaryBody', fontName='MemoVera', fontSize=7.5, leading=10,
                               textColor=navy, splitLongWords=True),
        'bold': ParagraphStyle('SummaryBold', fontName='MemoVeraBold', fontSize=7.5, leading=10,
                               textColor=navy),
        'title': ParagraphStyle('SummaryTitle', fontName='MemoVeraBold', fontSize=22, leading=27,
                                textColor=navy, spaceAfter=7),
        'section': ParagraphStyle('SummarySection', fontName='MemoVeraBold', fontSize=11, leading=15,
                                  textColor=navy, spaceBefore=8, spaceAfter=5, keepWithNext=True),
        'note': ParagraphStyle('SummaryNote', fontName='MemoVera', fontSize=7.5, leading=10,
                               textColor=muted, spaceAfter=5),
    }
    story = []

    def p(value, style='body'):
        return Paragraph(escape(display(value)).replace('\n', '<br/>'), styles[style])

    def section(text):
        story.append(p(text, 'section'))

    def table(rows, widths, header=True):
        cells = [[p(value, 'bold' if header and i == 0 else 'body') for value in row]
                 for i, row in enumerate(rows)]
        result = LongTable(cells, colWidths=widths, repeatRows=int(header), splitInRow=1, hAlign='LEFT')
        commands = [('VALIGN', (0, 0), (-1, -1), 'TOP'),
                    ('LEFTPADDING', (0, 0), (-1, -1), 7), ('RIGHTPADDING', (0, 0), (-1, -1), 7),
                    ('TOPPADDING', (0, 0), (-1, -1), 4), ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
                    ('LINEBELOW', (0, 0), (-1, -1), .4, border),
                    ('ROWBACKGROUNDS', (0, int(header)), (-1, -1),
                     [colors.white, colors.HexColor('#f5f8fb')])]
        if header:
            commands.append(('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#e8eff5')))
        result.setStyle(TableStyle(commands))
        story.append(result)

    story.extend([p('Feed audit summary', 'title'),
                  p(f"Saved-outcome snapshot | As of {timestamp(report['as_of'])}", 'note'),
                  p('Each transaction uses its latest completed assessment. Earlier results remain in assessment history.', 'note'),
                  p(f"Source: {report['source_id']} | Scope: {label(report['scope'])} | Team filter: {display(report.get('team_id'))}", 'note'),
                  p(f"Arrival period (Riyadh): {timestamp(report.get('period_start'))} (inclusive) to {timestamp(report.get('period_end'))} (exclusive)" if report.get('period_start') else 'Arrival period: Whole source', 'note'),
                  p(f"Period basis: {label(report['period_basis'])}", 'note')])
    section('01  Processing and review')
    counts = list(report['counts'].items())
    count_rows = [['Measure', 'Count', 'Measure', 'Count']]
    for index in range(0, len(counts), 2):
        pair = counts[index:index+2]
        row = []
        for key, value in pair:
            row.extend([label(key), value])
        count_rows.append(row + (['—', '—'] if len(pair) == 1 else []))
    table(count_rows, [doc.width*.39, doc.width*.11, doc.width*.39, doc.width*.11])
    # Vector charts use complete scoped aggregate counts, never the detail sample.
    chart_values=[('Outstanding',report['counts'].get('open_exceptions',0)),
                  ('In review',report['counts'].get('in_review',0)),
                  ('Closed',report['counts'].get('closed_exceptions',0))]
    if any(value for _,value in chart_values):
        section('Review progress')
        drawing=Drawing(doc.width,60)
        maximum=max(value for _,value in chart_values)
        for index,(name,value) in enumerate(chart_values):
            y=42-index*18
            drawing.add(String(0,y,f'{name}: {value}',fontName='MemoVera',fontSize=8))
            drawing.add(Rect(140,y-2,(doc.width-155)*value/maximum,10,fillColor=colors.HexColor('#087f79'),strokeColor=None))
        story.append(drawing)
    section('02  Amounts by currency')
    table([['Currency', 'Transactions', 'Amounts recorded', 'Recorded amount (exact)', 'Rule-failed amount (exact)']] + [
        [c.get('currency') or 'Unspecified', c.get('transactions'), c.get('amounts_recorded'),
         c.get('recorded_amount'), c.get('failed_recorded_amount')] for c in report['currencies']],
        [65, 85, 100, (doc.width-250)/2, (doc.width-250)/2])
    if 'departments' in report:
        section('03  Department / category breakdown')
        story.append(p(f"{min(10,len(report['departments']))} of {report['departments_group_count']} department/currency groups; "
                       f"largest {report['departments_limit']} maximum. Missing classifications are Uncategorized. "
                       'Currency amounts remain separate; flagged payments are not confirmed losses.', 'note'))
        table([['Department / category', 'Currency', 'Transactions', 'Processed', 'Flagged by rules',
                'Recorded amount (exact)', 'Rule-flagged amount (exact)']] + [
            [d['category'], d.get('currency') or 'Unspecified', d['transactions'], d['completed'],
             d['failed_transactions'], d.get('recorded_amount'), d.get('failed_recorded_amount')]
            for d in report['departments'][:10]], [doc.width*fraction for fraction in (.22, .08, .10, .10, .10, .20, .20)])
    section('04  Rule outcomes')
    table([['Rule', 'Passed', 'Failed', 'Not evaluated', 'Missing / unknown']] + [
        [label(r['rule_key']), r.get('passed'), r.get('failed'), r.get('not_evaluated'),
         r.get('missing_or_unknown')] for r in report['rules']],
        [doc.width-360, 80, 80, 100, 100])
    story.append(p('Evaluation clocks: ' + '; '.join(
        f"{label(c['time_basis'])}: {c['transactions']} transactions" for c in report['clocks']), 'note'))
    story.append(p('Scope: source reports include canonical transactions; team and Supervisor reports include only visible '
                   'rule-failed transactions. Pending validation receipts are excluded. Recorded amounts are not losses. '
                   'Currency totals remain separate; no currency conversion is applied. Rule failures and review decisions '
                   'are not confirmed fraud. Simulation inputs remain simulated. This is not an approved management memorandum.', 'note'))
    story.append(CondPageBreak(250))
    section('05  Significant findings')
    eligible=[tx for tx in report['schedule'] if tx.get('failed')]
    selected=sorted(eligible,key=lambda tx:(tx.get('review_status')=='CLOSED',str(tx['id'])))[:8]
    available=report.get('eligible_findings',len(eligible))
    story.append(p(f"Showing {len(selected)} of {available} eligible findings available in Excel. "
                   f"Population: {report['counts']['transactions']} transactions. Normal transactions are aggregated. "
                   'Review outcomes are recorded decisions, not proof of fraud.', 'note'))
    rows = [['Transaction ID / record / department', 'Amount / currency', 'Arrival (Riyadh)', 'Processing / risk',
             'Review / outcome', 'Assigned team']]
    for tx in selected:
        review = tx.get('review_status') or ('OPEN' if tx.get('failed') else None)
        decision = label(tx['resolution']) if tx.get('resolution') else '—'
        rows.append([
            f"{tx['id']}\n{display(tx.get('record_id'))}\nVendor: {display(tx.get('vendor_name'))}\nControls: {str(tx.get('failed_controls') or 'Not recorded')[:100]}",
            f"{display(tx.get('amount'))}\n{display(tx.get('currency'))}",
            timestamp(tx.get('received_at')),
            label(tx.get('job_status') or 'Not recorded')+'\n'+(label(tx.get('risk_level'))+' / '+str(tx.get('risk_score')) if tx.get('risk_score') is not None else 'Not scored'),
            f"{label(review) if review else '—'}\n{decision}",
            tx.get('assigned_team') or '—',
        ])
    table(rows, [214, 104, 112, 78, 155, doc.width-663])

    def frame(canvas, document):
        canvas.saveState()
        canvas.setFont('MemoVeraBold', 8)
        canvas.setFillColor(navy)
        canvas.drawString(36, size[1]-24, 'CONTINUOUS AUDITING  /  FEED SUMMARY')
        canvas.setStrokeColor(border)
        canvas.line(36, 28, size[0]-36, 28)
        canvas.setFont('MemoVera', 7)
        canvas.setFillColor(muted)
        canvas.drawString(36, 17, 'Current saved snapshot | Review indicators are not confirmed fraud')
        canvas.drawRightString(size[0]-36, 17, f'Page {document.page}')
        canvas.restoreState()

    doc.build(story, onFirstPage=frame, onLaterPages=frame)
    return output.getvalue()
