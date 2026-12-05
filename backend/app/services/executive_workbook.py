"""Six-sheet executive Excel report, independent of the approved PDF renderer."""
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from io import BytesIO
from math import ceil

from openpyxl import Workbook
from openpyxl.chart import BarChart, DoughnutChart, LineChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.layout import Layout, ManualLayout
from openpyxl.chart.series import DataPoint
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.chart.text import RichText
from openpyxl.drawing.line import LineProperties
from openpyxl.drawing.text import Paragraph, ParagraphProperties, CharacterProperties, Font as DrawingFont
from openpyxl.formatting.rule import CellIsRule, DataBarRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

from app.services.report_periods import RIYADH
from app.services.executive_report import (significant, review_rows, distributions, label,
    case_reference, overdue, date_label, review_status, employee_performance,
    team_performance, short_reference)

SHEETS = ['Dashboard', 'Risk Analysis', 'Transactions', 'Alerts & Reviews', 'Team Performance', 'Cases']
NAVY, TEAL, GREEN, AMBER, RED = '172B46', '087F83', '218658', 'D99B24', 'C74352'
BACKGROUND, WHITE, PALE, MUTED, BORDER = 'F1F4F8', 'FFFFFF', 'EDF4F7', '62748B', 'E0E7EF'
RISK_COLORS = {'High': RED, 'Medium': AMBER, 'Low': GREEN, 'Not rated': '8A99AD',
    'Reviewed': GREEN, 'In review': TEAL, 'Awaiting review': AMBER, 'Unassigned': '8A99AD',
    'Open': AMBER, 'Closed': GREEN, 'Resolved': GREEN, 'Investigating': TEAL}
BODY_FONT = Font(name='Aptos', size=10, color=NAVY)
BODY_ALIGN = Alignment(vertical='center', wrap_text=True)
NUM_ALIGN = Alignment(vertical='center', horizontal='right')
_FILLS = {color: PatternFill('solid', fgColor=color) for color in (BACKGROUND, WHITE, PALE, MUTED, BORDER, NAVY, TEAL, 'F0F5F8')}
MONEY_FORMAT = '#,##0.00;[Red](#,##0.00);–'
DATE_FORMAT = 'dd mmm yyyy hh:mm'


def excel_date(value):
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00')).astimezone(RIYADH).replace(tzinfo=None)
    except ValueError:
        return str(value)


def _amount(value):
    """Use numbers only inside Excel's reliable precision; retain longer decimals."""
    if value is None:
        return None
    decimal = Decimal(str(value))
    return float(decimal) if len(decimal.as_tuple().digits) <= 15 else str(value)


def _money(value):
    """Stored totals rounded to minor units for display; the exact text is kept beside it."""
    if value is None:
        return None
    return _amount(Decimal(str(value)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP))


def _period(document):
    start, end = excel_date(document.get('period_start')), excel_date(document.get('period_end'))
    if start is None or end is None:
        return 'All authorized arrivals • Asia/Riyadh'
    if isinstance(start, datetime) and isinstance(end, datetime) and start.time() == end.time() == datetime.min.time():
        last = end - timedelta(microseconds=1)
        return (start.strftime('%d %b %Y') if start.date() == last.date() else start.strftime('%d %b')+' – '+last.strftime('%d %b %Y'))+' • Full days • Riyadh'
    return f'{date_label(document["period_start"])} → {date_label(document["period_end"])} (end exclusive)'


def _join(values):
    return '\n'.join(dict.fromkeys(str(value) for value in values if value is not None and value != '')) or None


def _failed(transaction):
    return ', '.join(r.get('rule_name') or label(r.get('rule_key')) for r in transaction.get('rule_results', []) if r.get('status') == 'FAILED') or 'None recorded'


def _rich(size=10, *, bold=False, color=NAVY):
    return RichText(p=[Paragraph(pPr=ParagraphProperties(defRPr=CharacterProperties(
        latin=DrawingFont(typeface='Aptos'), sz=int(size*100), b=bold, solidFill=color)), endParaRPr=CharacterProperties(lang='en-US'))])


class _Design:
    def __init__(self, book, document):
        self.book, self.d = book, document
        self.table_number, self.chart_row = 0, 2
        self.tables = {}
        self.chart_regions = []

    def text(self, ws, row, col, value, *, font=None, fill=None, align=None, fmt=None):
        if isinstance(value, str) and len(value) > 32767:
            raise ValueError('Report text exceeds Excel cell capacity; select a smaller period.')
        cell = ws.cell(row, col, value)
        if isinstance(value, str):
            cell.data_type = 's'
        cell.font, cell.alignment = font or BODY_FONT, align or BODY_ALIGN
        if fill:
            cell.fill = _FILLS.get(fill) or PatternFill('solid', fgColor=fill)
        if fmt:
            cell.number_format = fmt
        return cell

    def band(self, ws, row, left, right, value, *, height=24, fill=NAVY, color=WHITE, size=11):
        ws.merge_cells(start_row=row, start_column=left, end_row=row, end_column=right)
        for col in range(left, right+1):
            ws.cell(row, col).fill = PatternFill('solid', fgColor=fill)
        self.text(ws, row, left, value, font=Font(name='Aptos', size=size, bold=True, color=color), align=Alignment(vertical='center', wrap_text=True))
        ws.row_dimensions[row].height = height

    def page(self, name, description, widths):
        ws = self.book[name]
        for col, width in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(col)].width = width
        end = max(8, min(len(widths), 8))
        self.band(ws, 1, 1, end, name.upper(), height=34, size=22)
        self.band(ws, 2, 1, end, _period(self.d), height=23, fill=NAVY, color='C7DBE7', size=10)
        self.band(ws, 3, 1, end, description, height=33, fill=BACKGROUND, color=MUTED, size=10)
        ws.row_dimensions[4].height = 9
        ws.freeze_panes = 'B11'
        return ws

    def cards(self, ws, cards):
        for index, (title, value, fmt, color) in enumerate(cards[:4]):
            col = 1+index*2
            for row in range(5, 8):
                for c in range(col, col+2):
                    ws.cell(row, c).fill = PatternFill('solid', fgColor=PALE)
            ws.merge_cells(start_row=5, start_column=col, end_row=5, end_column=col+1)
            self.text(ws, 5, col, title, font=Font(name='Aptos', size=9, color=MUTED))
            ws.merge_cells(start_row=6, start_column=col, end_row=7, end_column=col+1)
            self.text(ws, 6, col, value if value is not None else 'N/A', font=Font(name='Aptos Display', size=23, bold=True, color=color or TEAL), fmt=fmt or '#,##0')
        for row, height in [(5, 20), (6, 21), (7, 15), (8, 9)]:
            ws.row_dimensions[row].height = height

    def table(self, ws, row, title, headers, values, *, key, formats=None, start=1):
        self.band(ws, row, start, start+len(headers)-1, title)
        header = row+1
        for index, name in enumerate(headers, start):
            self.text(ws, header, index, name, font=Font(name='Aptos', size=9, bold=True, color=WHITE), fill=TEAL)
        ws.row_dimensions[header].height = 34
        end = header
        formats = formats or {}
        for end, values_row in enumerate(values, header+1):
            if end > 1048576:
                raise ValueError('Report exceeds Excel row capacity; select a smaller period.')
            height = 30
            for offset, value in enumerate(values_row):
                col = start+offset
                name = headers[offset]
                number_format = formats.get(name) or (DATE_FORMAT if isinstance(value, datetime) else MONEY_FORMAT if name in ('Amount', 'Recorded value', 'Rule-flagged value') else '#,##0' if isinstance(value, int) else None)
                self.text(ws, end, col, value, fill=WHITE if (end-header)%2 else 'F0F5F8', fmt=number_format,
                          align=NUM_ALIGN if isinstance(value, (int, float, Decimal)) and not isinstance(value, bool) else BODY_ALIGN)
                if isinstance(value, str):
                    width = ws.column_dimensions[get_column_letter(col)].width or 18
                    height = max(height, 13*sum(max(1, ceil(len(line)/max(8, width-2))) for line in value.split('\n'))+8)
            ws.row_dimensions[end].height = min(409, height)
        self.table_number += 1
        if end > header:
            table = Table(displayName=f'AuditSchedule{self.table_number}', ref=f'{get_column_letter(start)}{header}:{get_column_letter(start+len(headers)-1)}{end}')
            table.tableStyleInfo = TableStyleInfo(name='TableStyleMedium2', showRowStripes=True)
            ws.add_table(table)
            for offset, name in enumerate(headers):
                col = get_column_letter(start+offset)
                if name in ('Risk', 'Risk level', 'Severity', 'Priority'):
                    for level, fill, color in [('High', 'FBE9EC', RED), ('Medium', 'FFF2D8', '966510'), ('Low', 'E4F3EB', GREEN)]:
                        ws.conditional_formatting.add(f'{col}{header+1}:{col}{end}', CellIsRule(operator='equal', formula=[f'"{level}"'], fill=PatternFill('solid', fgColor=fill), font=Font(color=color, bold=True)))
                if name == 'Completion %':
                    ws.conditional_formatting.add(f'{col}{header+1}:{col}{end}', DataBarRule(start_type='num', start_value=0, end_type='num', end_value=1, color='56B7AF', showValue=True))
        else:
            self.text(ws, header+1, start, 'No records in the authorized snapshot.', font=Font(name='Aptos', size=10, italic=True, color=MUTED))
            ws.row_dimensions[header+1].height = 26
        self.tables[key] = (ws.title, header, end, start, headers)
        return max(end, header+1)+3

    def series(self, values, *, percent_labels=False, percentages=False):
        """Collapsed editable chart data, without adding a seventh worksheet."""
        ws = self.book['Risk Analysis']
        row = self.chart_row
        for offset, (name, value) in enumerate(values):
            caption = name if not percent_labels else f'{name} · {value:,} ({value/sum(v for _,v in values):.1%})'
            self.text(ws, row+offset, 27, caption)
            self.text(ws, row+offset, 28, value, fmt='0%' if percentages else '#,##0')
        self.chart_row += len(values)+2
        return ws, row, row+len(values)-1

    def chart(self, ws, anchor, title, values, *, kind='bar', width=12, height=5.7, percentages=False):
        values = [(str(name), value) for name, value in values if value is not None]
        if not values or not any(value for _, value in values):
            return None
        if kind == 'donut':
            values = [(name, value) for name, value in values if value]
        source, first, last = self.series(values, percent_labels=kind=='donut', percentages=percentages)
        chart = DoughnutChart() if kind == 'donut' else LineChart() if kind == 'line' else BarChart()
        chart.title, chart.width, chart.height = title, width, height
        chart.txPr = _rich(9)
        chart.title.txPr = _rich(12, bold=True)
        chart.roundedCorners = False
        chart.graphical_properties = GraphicalProperties(solidFill=WHITE, ln=LineProperties(noFill=True))
        chart.plot_area.spPr = GraphicalProperties(solidFill=WHITE, ln=LineProperties(noFill=True))
        chart.visible_cells_only = False
        chart.add_data(Reference(source, min_col=28, min_row=first, max_row=last))
        chart.set_categories(Reference(source, min_col=27, min_row=first, max_row=last))
        if kind == 'donut':
            chart.holeSize = 72
            chart.firstSliceAng = 270
            chart.dataLabels = None
            chart.layout = Layout(manualLayout=ManualLayout(x=.02, y=.24, w=.45, h=.66))
            chart.legend.position = 'r'
            chart.legend.txPr = _rich(9)
            chart.legend.layout = Layout(manualLayout=ManualLayout(x=.62, y=.28, w=.35, h=.55))
            chart.series[0].data_points = [DataPoint(idx=i, spPr=GraphicalProperties(solidFill=RISK_COLORS.get(name, TEAL), ln=LineProperties(noFill=True))) for i, (name, _) in enumerate(values)]
        elif kind == 'line':
            chart.legend = None
            chart.layout = Layout(manualLayout=ManualLayout(x=.13, y=.22, w=.80, h=.62))
            chart.y_axis.scaling.min, chart.y_axis.scaling.max = 0, 100
            chart.y_axis.title = 'Stored score / 100'
            chart.x_axis.delete = chart.y_axis.delete = False
            chart.x_axis.axPos, chart.y_axis.axPos = 'b', 'l'
            chart.x_axis.tickLblPos = chart.y_axis.tickLblPos = 'low'
            chart.y_axis.majorUnit = 25
            chart.y_axis.numFmt = '0'
            chart.y_axis.majorGridlines = None
            chart.x_axis.tickLblSkip = max(1, len(values)//5)
            chart.x_axis.txPr = _rich(8)
            chart.y_axis.txPr = _rich(9)
            chart.series[0].graphicalProperties.line.solidFill = TEAL
            chart.series[0].graphicalProperties.line.width = 25000
            chart.series[0].smooth = False
            chart.dataLabels = None
        else:
            chart.type, chart.grouping, chart.legend = 'bar', 'clustered', None
            chart.varyColors = False
            chart.layout = Layout(manualLayout=ManualLayout(x=.39, y=.22, w=.50, h=.65))
            chart.x_axis.axPos, chart.y_axis.axPos = 'l', 'b'
            chart.x_axis.tickLblPos = chart.y_axis.tickLblPos = 'low'
            chart.x_axis.delete = chart.y_axis.delete = False
            chart.x_axis.scaling.orientation = 'maxMin'
            chart.y_axis.crosses = 'max'
            chart.y_axis.scaling.min = 0
            chart.y_axis.scaling.max = 1.25 if percentages else max(v for _,v in values)*1.25
            chart.y_axis.majorGridlines = None
            chart.x_axis.txPr = chart.y_axis.txPr = _rich(9)
            chart.dataLabels = DataLabelList(showVal=True, showCatName=False, showSerName=False, showLegendKey=False, numFmt='0%' if percentages else '#,##0', dLblPos='outEnd', txPr=_rich(9, bold=True))
            if percentages:
                chart.y_axis.numFmt = '0%'
                chart.y_axis.majorUnit = .5
            chart.series[0].data_points = [DataPoint(idx=i, spPr=GraphicalProperties(solidFill=RISK_COLORS.get(name, TEAL), ln=LineProperties(noFill=True))) for i, (name, _) in enumerate(values)]
        ws.add_chart(chart, anchor)
        self.chart_regions.append((ws.title, anchor, width, height))
        return chart


def build_executive_workbook(report, *, source_report=None):
    d = report['document']; m = d['metrics']
    book = Workbook(); book.active.title = SHEETS[0]
    for name in SHEETS[1:]:book.create_sheet(name)
    ui = _Design(book, d)
    transactions = d['evidence']['transactions']; alerts = review_rows(d); cases = d['evidence']['cases']
    by_tx = {t['id']:t for t in transactions}
    tx_alerts, tx_cases = defaultdict(list), defaultdict(list)
    for a in alerts:tx_alerts[a['transaction_id']].append(a)
    for c in cases:tx_cases[c['transaction_id']].append(c)
    groups = distributions(d); people = employee_performance(d); teams = team_performance(d)
    done = sum(review_status(a)=='Reviewed' for a in alerts)
    priority_ids = {t['id'] for t in significant(d)}
    risk_values = [(label(k),m['risk_distribution'][k]) for k in ('HIGH','MEDIUM','LOW')]
    not_rated = m['total_transactions']-sum(m['risk_distribution'].values())
    if not_rated:risk_values.append(('Not rated',not_rated))
    controls = [(r['name'],r['failed']) for r in d['rules']]
    case_available = d.get('case_data_available',True)

    # The supporting analysis retains every former schedule inside one sheet.
    risk = ui.page('Risk Analysis','Control results, financial breakdowns and complete supporting evidence.',[30,27,15,34,45,22,15,15])
    ui.cards(risk,[('CONTROL FAILURES',m['rule_failure_occurrences'],None,RED),('EXCEPTION TRANSACTIONS',m['unique_exception_transactions'],None,AMBER),('EVALUATION COVERAGE',float(m['coverage_percent'])/100 if m['coverage_percent'] is not None else None,'0.0%',TEAL),('UNSCORED',m['unscored_transactions'],None,MUTED)])
    row = ui.table(risk,9,'Accounting control results',['Accounting control','Violations','Evaluated','Not evaluated','Failure %'],
        ([r['name'],r['failed'],r['evaluated'],r['not_evaluated'],r['failed']/r['evaluated'] if r['evaluated'] else None] for r in d['rules']),key='controls',formats={'Failure %':'0.0%'})
    chart_row = max(20,row)
    ui.chart(risk,f'A{chart_row}','Control violations',[(name.replace('Segregation of Duties','Duty segregation'),value) for name,value in controls],width=13.0,height=6.4)
    trend = [(datetime.fromisoformat(r['date']).strftime('%d %b'),float(r['average_risk_score'])) for r in d.get('risk_trend',[])]
    if len(trend)>=2:ui.chart(risk,f'E{chart_row}','Risk trend by transaction date',trend,kind='line',width=13.0,height=6.4)
    row=chart_row+15
    row=ui.table(risk,row,'Risk distribution',['Risk level','Transactions','Share of population'],[[k,v,v/m['total_transactions'] if m['total_transactions'] else None] for k,v in risk_values],key='risk_distribution',formats={'Share of population':'0.0%'})
    row=ui.table(risk,row,'Stored risk trend by Riyadh transaction date',['Transaction date','Average risk score','Scored transactions'],[[r['date'],float(r['average_risk_score']),r.get('transactions')] for r in d.get('risk_trend',[])],key='risk_trend',formats={'Average risk score':'0.00'})
    currency_headers=['Currency','Transactions','Amounts recorded','Recorded value','Rule-flagged value']
    if source_report:
        currency_headers+=['Recorded value (exact)','Rule-flagged value (exact)']
        currency_rows=[[r.get('currency') or 'Unspecified',r.get('transactions'),r.get('amounts_recorded'),_money(r.get('recorded_amount')),_money(r.get('failed_recorded_amount')),
            str(r['recorded_amount']) if r.get('recorded_amount') is not None else None,str(r['failed_recorded_amount']) if r.get('failed_recorded_amount') is not None else None] for r in source_report['currencies']]
    else:
        currency_rows=[[r['currency'],r['transactions'],r['transactions'],_amount(r['amount']),None] for r in m['amount_totals']]
    row=ui.table(risk,row,'Financial totals • currencies remain separate',currency_headers,currency_rows,key='currencies',formats={'Recorded value':MONEY_FORMAT,'Rule-flagged value':MONEY_FORMAT})
    from app.services.daily_business_presentation import supplier_rows
    if source_report is None:
        row=ui.table(risk,row,'Supplier analysis',['Supplier','Currency','Transactions','Recorded value','High-risk transactions','Missing values'],[[r['supplier'],r['currency'],r['count'],_amount(r['amount']) if r['missing']<r['count'] else None,r['high'],r['missing']] for r in supplier_rows(d)],key='suppliers')
    else:
        row=ui.table(risk,row,'Source processing counts',['Measure','Recorded count'],[[label(k),v] for k,v in source_report['counts'].items()],key='source_counts')
        row=ui.table(risk,row,'Evaluation clocks',['Time basis','Transactions'],[[label(r['time_basis']),r['transactions']] for r in source_report.get('clocks',[])],key='source_clocks')
        row=ui.table(risk,row,'Source control outcome detail',['Accounting control','Passed','Failed','Not evaluated','Unavailable'],[[label(r['rule_key']),r.get('passed'),r.get('failed'),r.get('not_evaluated'),r.get('missing_or_unknown')] for r in source_report.get('rules',[])],key='source_rules')
        if 'departments' in source_report:
            row=ui.table(risk,row,f"Departments • {len(source_report['departments'])} of {source_report['departments_group_count']} department/currency groups",['Department / category','Currency','Transactions','Processed','Flagged by rules','Recorded value','Rule-flagged value'],[[r.get(k) for k in ('category','currency','transactions','completed','failed_transactions','recorded_amount','failed_recorded_amount')] for r in source_report['departments']],key='departments')
    row=ui.table(risk,row,'Workflow distributions',['Workflow','Status','Count'],[[label(kind),name,count] for kind,values in groups.items() for name,count in values.items()],key='workflow')
    row=ui.table(risk,row,'Control evidence • failed and unexecuted checks',['Transaction','Accounting control','Result','Recorded observation','Full transaction ID'],
        ([short_reference(t.get('display_reference') or t['id']),r.get('rule_name') or label(r.get('rule_key')),label(r.get('status')),r.get('detail'),t['id']] for t in transactions for r in t['rule_results'] if r.get('status')!='PASSED'),key='control_evidence')
    commentary=[]
    for r in d['rules']:
        action=next((v['action'] for v in d['recommendations'] if v.get('finding_id')==r['key'] or any(f['id']==v.get('finding_id') and f['title']==r['name'] for f in d['findings'])), 'Confirm eligibility and supporting evidence.')
        commentary.append([r['name']+' • review action',action])
    for finding in d['findings']:
        commentary.append([finding['title'],finding['text']])
        commentary.extend([[finding['title']+' • '+label(key)+' (advisory)',value] for key,value in (finding.get('analysis') or {}).items()])
    commentary.append(['Conclusion',d['conclusion']])
    commentary.extend([['Recommendation • '+label(r['priority']),r['action']] for r in d['recommendations']])
    ui.band(risk,row,1,8,'Findings, commentary and recommended actions')
    for title, content in commentary:
        row+=1
        risk.merge_cells(start_row=row,start_column=1,end_row=row,end_column=2)
        risk.merge_cells(start_row=row,start_column=3,end_row=row,end_column=8)
        ui.text(risk,row,1,title,font=Font(name='Aptos',size=10,bold=True,color=TEAL),fill=PALE)
        ui.text(risk,row,3,content,fill=WHITE)
        risk.row_dimensions[row].height=min(409,max(35,13*ceil(len(str(content))/108)+14))
    risk.row_dimensions[4].height=20
    for col,title,target in [(1,'Control evidence ↓',ui.tables['control_evidence'][1]),(5,'Findings and actions ↓',row-len(commentary)),(7,'Financial totals ↓',ui.tables['currencies'][1])]:
        cell=ui.text(risk,4,col,title,font=Font(name='Aptos',size=9,bold=True,color=TEAL))
        cell.hyperlink=f"#'Risk Analysis'!A{target}"

    tx = ui.page('Transactions','Every authorized transaction in this snapshot. Filter Risk to isolate Medium and High records.' if not source_report else 'Complete eligible source detail; full source population remains aggregated on Dashboard.',[18,22,30,17,11,13,12,25,40,26,26,36,25,30,24,42])
    ui.cards(tx,[('EXPORTED TRANSACTIONS',len(transactions),None,TEAL),('MEDIUM + HIGH',sum(t.get('risk_level') in ('MEDIUM','HIGH') for t in transactions),None,RED),('SIGNIFICANT RECORDS',len(priority_ids),None,AMBER),('SOURCE POPULATION',m['total_transactions'],None,NAVY)])
    source_by_id = {r['id']:r for r in source_report['schedule']} if source_report else {}
    def transaction_rows():
        for t in transactions:
            linked=tx_alerts[t['id']]; source=source_by_id.get(t['id'],{})
            values = [short_reference(t.get('display_reference') or t['id']),excel_date(t.get('timestamp')),t.get('vendor_name'),_amount(t.get('amount')),t.get('currency'),label(t.get('risk_level')),t.get('risk_score'),_join(review_status(a) for a in linked) or ('Awaiting review — no linked alert' if t.get('risk_level') in ('HIGH','MEDIUM') else 'No linked alert'),_failed(t),_join(a.get('assigned_auditor') or 'Unassigned' for a in linked) or ('Unassigned' if t.get('risk_level') in ('HIGH','MEDIUM') else None),_join(a.get('reviewer_name') for a in linked),_join(a.get('review_outcome') for a in linked),_join(date_label(a.get('reviewed_at')) for a in linked if a.get('reviewed_at')),_join(case_reference(c) for c in tx_cases[t['id']]),t['id'] in priority_ids,t['id'],source.get('record_id'),source.get('category') or ('Uncategorized' if source_report else None),excel_date(source.get('received_at')),label(source.get('job_status')) if source_report else None,str(t['amount']) if t.get('amount') is not None else None]
            yield values if source_report else values[:16]+[values[-1]]
    tx_headers=['Transaction','Date (Riyadh)','Vendor','Amount','Currency','Risk','Risk score','Review status','Failed controls','Assigned auditor','Actual reviewer','Review outcome','Completion dates (Riyadh)','Linked cases','Significant finding','Full transaction ID','Source record','Department / category','Arrival (Riyadh)','Processing','Recorded amount (exact)']
    if source_report is None:tx_headers=tx_headers[:16]+[tx_headers[-1]]
    for col in range(17,len(tx_headers)+1):tx.column_dimensions[get_column_letter(col)].width=26
    ui.table(tx,9,'Transaction register • full eligible detail',tx_headers,transaction_rows(),key='transactions')

    reviews=ui.page('Alerts & Reviews','One row per alert, with recorded ownership, reviewer and outcome. Activity may post-date the transaction period.',[18,29,17,11,13,12,22,29,29,32,30,24,23,24,44,40,24,24])
    ui.cards(reviews,[('TOTAL ALERTS',len(alerts),None,NAVY),('REVIEWED',done,None,GREEN),('PENDING',len(alerts)-done,None,AMBER),('REVIEW COMPLETION',done/len(alerts) if alerts else None,'0.0%',TEAL)])
    def alert_rows():
        for a in alerts:
            t=by_tx.get(a['transaction_id'],{})
            yield [short_reference(t.get('display_reference') or a['transaction_id']),t.get('vendor_name'),_amount(t.get('amount')),t.get('currency'),label(t.get('risk_level')),t.get('risk_score'),review_status(a),a.get('assigned_auditor') or 'Unassigned',a.get('reviewer_name'),_failed(t),a.get('review_outcome'),excel_date(a.get('reviewed_at')),_join(case_reference(c) for c in tx_cases[a['transaction_id']]),label(a.get('severity')),a['review_activity'],a['transaction_id'],a.get('id'),a.get('team_name'),label(a.get('status'))]
    reviews.column_dimensions['S'].width=24
    ui.table(reviews,9,'Alert and review register',['Transaction','Vendor','Amount','Currency','Risk','Risk score','Review status','Assigned auditor','Actual reviewer','Failed controls','Review outcome','Completion (Riyadh)','Linked cases','Severity','Activity context','Full transaction ID','Full alert ID','Assigned team','Recorded alert status'],alert_rows(),key='alerts_reviews')

    team=ui.page('Team Performance','Assigned queue completion and reviews actually performed are distinct. Only authorized recorded activity is included.',[29,20,22,22,16,16,18,21,23,29,29])
    ui.cards(team,[('EMPLOYEE GROUPS',len(people),None,NAVY),('ASSIGNED REVIEWS',sum(p['assigned'] for p in people),None,TEAL),('REVIEWS PERFORMED',sum(p['performed'] for p in people),None,GREEN),('REMAINING ASSIGNED',sum(p['remaining'] for p in people),None,AMBER)])
    row=ui.table(team,9,'Employee performance • current scoped workload',['Employee','Assigned reviews','Completed assigned','Actually performed','Remaining','Completion %','Cases assigned','Cases completed','Role','Work team','Supervisor'],[[p['name'],p['assigned'],p['completed'],p['performed'],p['remaining'],p['completion'],p['cases'] if case_available else None,p['cases_completed'] if case_available else None,p['role'],p['team'],p['supervisor']] for p in people],key='employees',formats={'Completion %':'0.0%'})
    for first in range(0,len(people),8):
        chunk=people[first:first+8]
        metric='assigned' if any(p['assigned'] for p in chunk) else 'performed'
        names=[]
        for i,p in enumerate(chunk):
            name=p['name']
            if len(name)>16:
                parts=name.split()
                name=(parts[0][0]+'. '+' '.join(parts[1:])) if len(parts)>1 else name
            names.append((name if len(name)<=16 else name[:15]+'…')+f' [{first+i+1}]')
        ui.chart(team,f'A{row}','Assigned review workload' if metric=='assigned' else 'Actual reviews performed',[(names[i],p[metric]) for i,p in enumerate(chunk)],width=13.5,height=6.4)
        ui.chart(team,f'E{row}','Assigned review completion',[(names[i],p['completion']) for i,p in enumerate(chunk) if p['completion'] is not None],width=13.5,height=6.4,percentages=True)
        row+=16
    row=ui.table(team,row,'Team and supervisor summary',['Team','Supervisor','Scoped reviews','Reviewed','Remaining','Cases','Cases completed'],[[g['team'],g['supervisor'],g['assigned'],g['completed'],g['assigned']-g['completed'],g['cases'] if case_available else None,g['cases_completed'] if case_available else None] for g in teams],key='teams')
    ui.band(team,row,1,8,'Demonstration workflow is not a financial investigation. Names without saved IDs are unverified groups. Charts group employees in sets of eight; full names remain in the table.',height=40,fill=BACKGROUND,color=MUTED,size=9)

    case=ui.page('Cases','Current investigation states linked to the selected transaction cohort; later closures are shown as recorded.' if case_available else 'Linked case data is unavailable in this uploaded-source workflow; no case totals are inferred.',[20,20,29,13,21,30,15,24,24,42,42])
    ui.cards(case,[('RELATED CASES',len(cases) if case_available else None,None,NAVY),('OPEN / ACTIVE',sum(c['status'] not in ('CLOSED','RESOLVED') for c in cases) if case_available else None,None,AMBER),('COMPLETED',sum(c['status'] in ('CLOSED','RESOLVED') for c in cases) if case_available else None,None,GREEN),('OVERDUE',sum(overdue(c,d['as_of']) for c in cases) if case_available else None,None,RED)])
    ui.table(case,9,'Case register',['Case','Transaction','Assigned auditor','Priority','Status','Resolution','Overdue','Closed (Riyadh)','Due (Riyadh)','Full case ID','Full transaction ID'],[[case_reference(c),short_reference(c['transaction_id']),c.get('assigned_auditor') or 'Unassigned',label(c.get('priority')),label(c['status']),label(c.get('resolution_outcome')),overdue(c,d['as_of']),excel_date(c.get('closed_at')),excel_date(c.get('sla_due_at')),c.get('id'),c['transaction_id']] for c in cases],key='cases')

    dashboard=book['Dashboard']
    for col in range(1,22):dashboard.column_dimensions[get_column_letter(col)].width=6.5 if 2<=col<=20 else 3
    for row in range(1,74):
        dashboard.row_dimensions[row].height=16
        for col in range(1,22):dashboard.cell(row,col).fill=PatternFill('solid',fgColor=BACKGROUND)
    ui.band(dashboard,2,2,20,'FINANCIAL AUDIT  /  EXECUTIVE DASHBOARD',height=32,size=21)
    ui.band(dashboard,3,2,20,_period(d),height=23,fill=NAVY,color='C7DBE7',size=10)
    ui.band(dashboard,4,2,20,f"{d['organization_name']}  •  {d.get('team_name') or label(d['scope'])}  •  {label(d['data_context'])}",height=25,fill=BACKGROUND,color=MUTED,size=10)
    dashboard_metrics=[('TRANSACTIONS',m['total_transactions'],'#,##0',NAVY),('EVALUATED',m['evaluated_transactions'],'#,##0',TEAL),('EVALUATION COVERAGE',float(m['coverage_percent'])/100 if m['coverage_percent'] is not None else None,'0.0%',TEAL),('HIGH RISK',m['risk_distribution']['HIGH'],'#,##0',RED),('MEDIUM RISK',m['risk_distribution']['MEDIUM'],'#,##0',AMBER),('LOW RISK',m['risk_distribution']['LOW'],'#,##0',GREEN),('ACTIVE ALERTS',len(alerts)-done,'#,##0',AMBER),('COMPLETED REVIEWS',done,'#,##0',GREEN),('PENDING REVIEWS',len(alerts)-done,'#,##0',AMBER),('CASES NEED ATTENTION',sum(c['status'] not in ('CLOSED','RESOLVED') for c in cases) if case_available else None,'#,##0',NAVY),('UNSCORED',m['unscored_transactions'],'#,##0',MUTED),('AVERAGE RISK SCORE',float(m['average_risk_score']) if m['average_risk_score'] is not None else None,'0.0',TEAL)]
    for i,(name,value,fmt,color) in enumerate(dashboard_metrics):
        row,col=6+i//4*4,2+i%4*5
        for rr in range(row,row+3):
            for cc in range(col,col+4):dashboard.cell(rr,cc).fill=PatternFill('solid',fgColor=WHITE)
        dashboard.merge_cells(start_row=row,start_column=col,end_row=row,end_column=col+3)
        ui.text(dashboard,row,col,name,font=Font(name='Aptos',size=9,bold=True,color=MUTED))
        dashboard.merge_cells(start_row=row+1,start_column=col,end_row=row+2,end_column=col+3)
        ui.text(dashboard,row+1,col,value if value is not None else 'N/A',font=Font(name='Aptos Display',size=23,bold=True,color=color),fmt=fmt)
        dashboard.row_dimensions[row].height=19
        dashboard.row_dimensions[row+1].height=20
        dashboard.row_dimensions[row+2].height=13
    ui.band(dashboard,18,2,20,'RISK, REVIEW & FINANCIAL POSITION',height=23,fill=BACKGROUND,color=NAVY,size=11)
    panels=[('Risk distribution',risk_values,'donut'),('Alert severity',list(groups['severity'].items()),'bar'),('Audit review progress',list(groups['reviews'].items()),'bar'),('Control violations',[(k,v) for k,v in controls if v],'bar'),('Case status',list(groups['cases'].items()),'bar')]
    for i,(title,values,kind) in enumerate(panels):
        row,col=20+i//2*12,2+i%2*10
        for rr in range(row,row+11):
            for cc in range(col,col+9):dashboard.cell(rr,cc).fill=PatternFill('solid',fgColor=WHITE)
        chart=ui.chart(dashboard,f'{get_column_letter(col)}{row}',title,values,kind=kind,width=11.7,height=5.8)
        if chart is None:
            ui.band(dashboard,row,col,col+8,title,height=25,fill=WHITE,color=NAVY)
            ui.band(dashboard,row+3,col,col+8,'No recorded observations in this authorized period.',height=40,fill=WHITE,color=MUTED,size=10)
    for rr in range(44,55):
        for cc in range(12,21):dashboard.cell(rr,cc).fill=PatternFill('solid',fgColor=WHITE)
    ui.band(dashboard,44,12,20,'FINANCIAL TOTALS BY CURRENCY',height=25,fill=WHITE,color=NAVY)
    financial_row=46
    for currency in m['amount_totals']:
        ui.band(dashboard,financial_row,12,14,currency['currency'],height=23,fill=WHITE,color=TEAL,size=11)
        amount=_amount(currency['amount'])
        ui.band(dashboard,financial_row,15,20,amount if isinstance(amount,float) else f"{Decimal(str(currency['amount'])):,.2f}",height=23,fill=WHITE,color=NAVY,size=14)
        dashboard.cell(financial_row,15).number_format=MONEY_FORMAT
        dashboard.cell(financial_row,15).alignment=NUM_ALIGN
        financial_row+=2
    if not m['amount_totals']:ui.band(dashboard,46,12,20,'No recorded amounts in scope.',fill=WHITE,color=MUTED)
    note_row=max(57,financial_row+2)
    ui.band(dashboard,note_row,2,20,'INTERPRETATION & REPORT COVERAGE',fill=NAVY,size=10)
    notes=[f"Source: {(d.get('dataset') or {}).get('label') or 'Connected data'} • Evidence as of {date_label(d['as_of'])}. Stored snapshot; no rules or scores were rerun.",
        'Transactions follow the selected period. Reviews and cases describe states at extraction and may have occurred later.',
        'Assigned queue completion differs from reviews actually performed. Missing ownership, dates and outcomes are not inferred.',
        'Currencies are kept separate. Recorded transaction values are not confirmed losses. Unscored records are not Low risk.',
        'Coverage means at least one executed control. Failed and unexecuted control observations are retained; passed checks remain aggregated.',
        'Demonstration activity is not a financial investigation; EXPO demonstration overlays are excluded. Draft • human review required.',
        'Six worksheets retain full transactions, eligible control observations, supplier/currency analysis, narratives and workflow detail. Full IDs are in the detail columns.']
    if d.get('source_limitations'):notes.append(d['source_limitations'])
    if (d.get('dataset') or {}).get('source_schema')=='PAYMENTS_SIMULATION_WORKBOOK':notes.append('Simulation-enriched source: actors, limits and vendor references are simulated. AI scores are pattern ranks, not fraud probabilities.')
    for offset,note in enumerate(notes,1):ui.band(dashboard,note_row+offset,2,20,note,height=27,fill=BACKGROUND,color=MUTED,size=9)
    dashboard.freeze_panes='B5'

    # Consistent view, print and navigation settings. Chart helper columns remain
    # editable through Excel's outline control, and charts include hidden data.
    for ws in book:
        ws.sheet_view.showGridLines=False
        ws.sheet_view.zoomScale=100
        ws.sheet_properties.pageSetUpPr.fitToPage=True
        ws.sheet_properties.tabColor=TEAL if ws.title=='Dashboard' else NAVY
        ws.page_setup.orientation='landscape';ws.page_setup.paperSize=ws.PAPERSIZE_A4
        ws.page_setup.fitToWidth=1;ws.page_setup.fitToHeight=0
        ws.print_title_rows='1:3'
        ws.oddFooter.left.text='Continuous Auditing | '+label(d['data_context'])+' | Draft'
        ws.oddFooter.right.text='Page &P of &N'
        ws.sheet_view.selection[0].activeCell='A1';ws.sheet_view.selection[0].sqref='A1'
        ws.print_area=f'A1:{get_column_letter(min(ws.max_column,21))}{ws.max_row}'
    risk.column_dimensions.group('AA','AB',outline_level=1,hidden=True)
    risk.sheet_properties.outlinePr.summaryRight=False
    dashboard.print_area=f'A1:U{note_row+len(notes)+1}'
    book.active=0
    stream=BytesIO();book.save(stream)
    return stream.getvalue()
