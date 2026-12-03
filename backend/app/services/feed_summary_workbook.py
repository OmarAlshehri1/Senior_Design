"""Source-scoped workbook; preserves exact imported decimal text."""
from io import BytesIO

from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

from app.services.executive_report import date_label, label
from app.services.executive_workbook import excel_date


def build_feed_workbook(report):
    book=Workbook();summary=book.active;summary.title='Executive Summary'
    summary.append(['Uploaded-source audit report','Saved assessments and review decisions'])
    summary.append(['Source',report['source_id']]);summary.append(['Scope',label(report['scope'])])
    summary.append(['Period (Riyadh)',f"{date_label(report.get('period_start'))} to {date_label(report.get('period_end'))}" if report.get('period_start') else 'Whole source'])
    summary.append(['Evidence as of',date_label(report['as_of'])])
    for key,value in report['counts'].items():summary.append([label(key),value])
    eligible=report.get('eligible_findings',sum(bool(t.get('failed')) for t in report['schedule']))
    summary.append(['Detailed findings',f"{len(report['schedule'])} exported; {eligible} eligible findings. Population: {report['counts']['transactions']}."])
    summary.append(['Interpretation','Rule failures and review decisions are not confirmed fraud or losses. Missing scores remain unavailable.'])
    summary.append(['Financial precision','Amounts remain exact decimal text to preserve source precision. Currencies are kept separate.'])
    summary.append(['Workflow scope','Cases and individual reviewer identity are unavailable in this source summary. No completion or ownership is inferred.'])
    sheets=0
    def table(name,headers,rows):
        nonlocal sheets
        sheets+=1;ws=book.create_sheet(name);ws.append(headers)
        for row in rows:ws.append(row)
        if ws.max_row>1:
            t=Table(displayName=f'FeedReport{sheets}',ref=ws.dimensions);t.tableStyleInfo=TableStyleInfo(name='TableStyleMedium2',showRowStripes=True);ws.add_table(t)
        ws.freeze_panes='A2'
        # The native table owns its filter. Overlapping worksheet filters make
        # Excel repair a file even when generic XML readers accept it.
        if ws.max_row == 1:ws.auto_filter.ref=ws.dimensions
        return ws
    currency=table('Currency Summary',['Currency','Transactions','Amounts recorded','Recorded amount (exact)','Rule-flagged amount (exact)'],[[r.get(k) for k in ('currency','transactions','amounts_recorded','recorded_amount','failed_recorded_amount')] for r in report['currencies']])
    rules=table('Control Violations',['Accounting control','Passed','Failed','Not evaluated','Unavailable'],[[label(r['rule_key']),*[r.get(k) for k in ('passed','failed','not_evaluated','missing_or_unknown')]] for r in report['rules']])
    table('Alerts',['Transaction reference','Record','Vendor','Amount (exact)','Currency','Risk level','Risk score','Failed controls','Review status','Assigned team'],[[t['id'],t.get('record_id'),t.get('vendor_name'),t.get('amount'),t.get('currency'),label(t.get('risk_level')),t.get('risk_score'),t.get('failed_controls'),label(t.get('review_status') or 'OPEN'),t.get('assigned_team')] for t in report['schedule'] if t.get('failed')])
    table('Audit Reviews',['Transaction reference','Assigned team','Review status','Recorded outcome'],[[t['id'],t.get('assigned_team'),label(t.get('review_status') or 'OPEN'),label(t.get('resolution'))] for t in report['schedule'] if t.get('failed')])
    table('Transactions',['Transaction ID','Record','Department / category','Amount (exact)','Currency','Arrival (Riyadh)','Processing'],[[t['id'],t.get('record_id'),t.get('category') or 'Uncategorized',t.get('amount'),t.get('currency'),excel_date(t.get('received_at')),label(t.get('job_status'))] for t in report['schedule']])
    if 'departments' in report:
        table('Departments',['Department / category','Currency','Transactions','Processed','Flagged by rules','Recorded amount (exact)','Rule-flagged amount (exact)'],[[r.get(k) for k in ('category','currency','transactions','completed','failed_transactions','recorded_amount','failed_recorded_amount')] for r in report['departments']])
        summary.append(['Department coverage',f"{len(report['departments'])} of {report['departments_group_count']} groups; remaining groups are not included in the department table."])
    workflow=table('Review Progress',['Review status','Count'],[[name,report['counts'].get(key,0)] for name,key in [('Outstanding','open_exceptions'),('In review','in_review'),('Closed','closed_exceptions')]])
    for ws,col,title,anchor in [(rules,3,'Accounting control failures','D2'),(workflow,2,'Review progress','D20')]:
        if not any(ws.cell(row,col).value for row in range(2,ws.max_row+1)):continue
        chart=BarChart();chart.title=title;chart.type='bar';chart.style=10;chart.width=21;chart.height=9;chart.legend=None
        chart.y_axis.majorGridlines=None
        chart.dataLabels=DataLabelList(showVal=True,showCatName=True,showSerName=False,showLegendKey=False,separator=': ',dLblPos='outEnd')
        chart.add_data(Reference(ws,min_col=col,min_row=1,max_row=ws.max_row),titles_from_data=True);chart.set_categories(Reference(ws,min_col=1,min_row=2,max_row=ws.max_row));summary.add_chart(chart,anchor)
    for ws in book:
        ws.sheet_view.showGridLines=False
        for col in range(1,ws.max_column+1):ws.column_dimensions[get_column_letter(col)].width=32
        for cell in ws[1]:cell.font=Font(name='Aptos',bold=True,color='FFFFFF');cell.fill=PatternFill('solid',fgColor='087F79')
        for row in ws.iter_rows(min_row=2):
            for cell in row:
                if isinstance(cell.value,str):cell.data_type='s'
                cell.font=Font(name='Aptos',size=10,color='172536');cell.alignment=Alignment(wrap_text=True,vertical='top')
                if cell.column%2==0:cell.fill=PatternFill('solid',fgColor='F1F6F7')
                if hasattr(cell.value,'year'):cell.number_format='dd mmm yyyy hh:mm'
            ws.row_dimensions[row[0].row].height=42
        ws.row_dimensions[1].height=32
        ws.freeze_panes='A2';ws.print_title_rows='1:1';ws.sheet_view.zoomScale=85
    summary.column_dimensions['A'].width=35;summary.column_dimensions['B'].width=65
    output=BytesIO();book.save(output);return output.getvalue()
