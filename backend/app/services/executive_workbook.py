"""Editable financial workbook from the same immutable PDF/HTML snapshot."""
from datetime import datetime, timezone
from io import BytesIO

from openpyxl import Workbook
from openpyxl.chart import BarChart, DoughnutChart, LineChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.series import DataPoint
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.utils import get_column_letter

from app.services.report_periods import RIYADH
from app.services.executive_report import (significant, review_rows, distributions, label,
    case_reference, overdue, date_label)
from app.services.report_workbook import _table_header, _table_row, _metric

TEAL = '087F79'
NAVY = '172536'


def excel_date(value):
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00')).astimezone(RIYADH).replace(tzinfo=None)
    except ValueError:
        return str(value)


def build_executive_workbook(report):
    d = report['document']
    m = d['metrics']
    book = Workbook()
    summary = book.active
    summary.title = 'Executive Summary'
    summary.merge_cells('A1:L2')
    summary['A1'] = 'Continuous Auditing | Executive Report'
    summary['A1'].font = Font(name='Aptos Display',size=24,bold=True,color=TEAL)
    summary.row_dimensions[1].height = 28
    summary.merge_cells('A3:L3')
    summary['A3'] = f"{date_label(d['period_start'])} to {date_label(d['period_end'])} (exclusive)"
    summary['A3'].font = Font(name='Aptos',size=10,color=NAVY)
    summary.merge_cells('A4:L4')
    summary['A4'] = f"{d['organization_name']} | {d.get('team_name') or label(d['scope'])} | {label(d['data_context'])}"
    alerts = review_rows(d)
    cases = d['evidence']['cases']
    done = sum(a['status']=='REVIEWED' for a in alerts)
    metrics = [('Transactions analyzed',m['total_transactions']),('Coverage (at least one rule)',f"{m['coverage_percent']}%" if m['coverage_percent'] is not None else 'Not applicable'),('High / Medium / Low',' / '.join(str(m['risk_distribution'][k]) for k in ('HIGH','MEDIUM','LOW'))),('Total alerts',len(alerts)),('Reviews completed (demo)' if d['data_context']=='DEMONSTRATION' else 'Reviews completed',done),('Reviews remaining',len(alerts)-done),('Cases requiring attention',sum(c['status'] != 'CLOSED' for c in cases)),('Unscored transactions',m['unscored_transactions'])]
    for i,(name,value) in enumerate(metrics):
        row,col=6+(i//4)*5,1+(i%4)*3
        _metric(summary,row,col,name,value)
        summary.cell(row+1,col).alignment=Alignment(horizontal='left',vertical='center')
        summary.cell(row+1,col).number_format='#,##0' if isinstance(value,int) else 'General'
    for col in range(1,13):
        summary.column_dimensions[get_column_letter(col)].width=14
    summary.row_dimensions[6].height=30
    summary.row_dimensions[11].height=30
    for row in (6,11):
        for col in (1,4,7,10):
            summary.cell(row,col).alignment=Alignment(wrap_text=True,vertical='center')
    counter=0
    wrapped=Alignment(wrap_text=True,vertical='top')
    def sheet(name, headers, rows, widths=None):
        nonlocal counter
        counter+=1
        ws=book.create_sheet(name)
        _table_header(ws,1,headers)
        for index,values in enumerate(rows,2):
            if index>1048576:
                raise ValueError('Report exceeds Excel row capacity; select a smaller period.')
            for value in values:
                if isinstance(value,str) and len(value)>32767:
                    raise ValueError('Report text exceeds Excel cell capacity; select a smaller period.')
            _table_row(ws,index,values)
            # Explicit bounds avoid openpyxl scanning every existing cell to
            # infer max_column for each row (quadratic on large exports).
            for cells in ws.iter_rows(min_row=index,max_row=index,max_col=len(headers)):
                for cell in cells:
                    if isinstance(cell.value,str):
                        cell.data_type='s' # =, +, -, @, tabs and whitespace cannot become formulas.
                    cell.alignment=wrapped
                    if isinstance(cell.value,datetime):
                        cell.number_format='dd mmm yyyy hh:mm'
            ws.row_dimensions[index].height=44
        for col,header in enumerate(headers,1):
            ws.column_dimensions[get_column_letter(col)].width=(widths or {}).get(header,28)
            if 'amount' in header.lower() or header=='Recorded value':
                for cells in ws.iter_cols(min_col=col,max_col=col,min_row=2):
                    for cell in cells: cell.number_format='#,##0.00;[Red](#,##0.00)'
            if header in ('Risk level','Severity','Priority'):
                for level,color in [('High','FCE4E6'),('Medium','FFF2CC'),('Low','DDF2E6')]:
                    ws.conditional_formatting.add(f'{get_column_letter(col)}2:{get_column_letter(col)}{max(2,ws.max_row)}',CellIsRule(operator='equal',formula=[f'"{level}"'],fill=PatternFill('solid',fgColor=color)))
        if ws.max_row>1:
            table=Table(displayName=f'AuditTable{counter}',ref=ws.dimensions)
            table.tableStyleInfo=TableStyleInfo(name='TableStyleMedium2',showRowStripes=True)
            ws.add_table(table)
        else:
            ws.auto_filter.ref=ws.dimensions
        ws.freeze_panes='A2'
        return ws
    risks=[(label(k),v,v/m['total_transactions'] if m['total_transactions'] else None) for k,v in m['risk_distribution'].items()]
    remainder=m['total_transactions']-sum(m['risk_distribution'].values())
    risks.append(('Not rated',remainder,remainder/m['total_transactions'] if m['total_transactions'] else None))
    risk=sheet('Risk Analysis',['Risk level','Transactions','Share of population'],risks)
    for row in range(2,6): risk.cell(row,3).number_format='0.00%'
    risk['E1']='Evaluation coverage';risk['E2']='At least one executed rule';risk['F2']=m['evaluated_transactions'];risk['E3']='Population';risk['F3']=m['total_transactions'];risk['E5']='Historical risk trend';risk['F5']='At least two scored dates required'
    risk.column_dimensions['E'].width=32;risk.column_dimensions['F'].width=45
    trend=d.get('risk_trend') or []
    if len(trend)>=2:
        risk['F5']='Average stored score by Riyadh transaction date'
        _table_header(risk,1,['Transaction date (Riyadh)','Average risk score'],start=8)
        for row,point in enumerate(trend,2):
            _table_row(risk,row,[point['date'],float(point['average_risk_score'])],start=8)
        line=LineChart();line.title='Risk trend by transaction date';line.style=13;line.width=22;line.height=9
        line.x_axis.tickLblSkip=max(1,len(trend)//6)
        line.y_axis.title='Average stored score / 100';line.y_axis.scaling.min=0;line.y_axis.scaling.max=100
        line.add_data(Reference(risk,min_col=9,min_row=1,max_row=len(trend)+1),titles_from_data=True)
        line.set_categories(Reference(risk,min_col=8,min_row=2,max_row=len(trend)+1))
        risk.add_chart(line,'D9')
        risk.column_dimensions['H'].width=29;risk.column_dimensions['I'].width=25
    by_tx={t['id']:t for t in d['evidence']['transactions']}
    failed=lambda t:', '.join(r.get('rule_name') or label(r.get('rule_key')) for r in t.get('rule_results',[]) if r.get('status')=='FAILED')
    eligible=significant(d)
    sheet('Alerts',['Alert reference','Transaction reference','Vendor','Amount','Currency','Severity','Risk score','Failed controls','Review status','Assigned auditor'],[[a['id'],a['transaction_id'],by_tx.get(a['transaction_id'],{}).get('vendor_name'),by_tx.get(a['transaction_id'],{}).get('amount'),by_tx.get(a['transaction_id'],{}).get('currency'),label(a.get('severity')),by_tx.get(a['transaction_id'],{}).get('risk_score'),failed(by_tx.get(a['transaction_id'],{})),label(a['status']),a.get('assigned_auditor')] for a in alerts],{'Failed controls':55})
    sheet('Audit Reviews',['Alert reference','Transaction reference','Assigned auditor','Review status','Reviewer','Review outcome','Completion date (Riyadh)','Activity context'],[[a['id'],a['transaction_id'],a.get('assigned_auditor'),label(a['status']),a.get('reviewer_name'),a.get('review_outcome'),excel_date(a.get('reviewed_at')),a['review_activity']] for a in alerts],{'Activity context':50})
    sheet('Cases',['Case reference','Linked transaction','Assigned auditor','Priority','Status','Resolution','Overdue','Due date (Riyadh)','Completion date (Riyadh)'],[[case_reference(c),c['transaction_id'],c.get('assigned_auditor'),label(c.get('priority')),label(c['status']),label(c.get('resolution_outcome')),overdue(c,d['as_of']),excel_date(c.get('sla_due_at')),excel_date(c.get('closed_at'))] for c in cases])
    controls=sheet('Control Violations',['Accounting control','Violations','Evaluated','Not evaluated','Recommended action'],[[r['name'],r['failed'],r['evaluated'],r['not_evaluated'],next((v['action'] for v in d['recommendations'] if any(f['id']==v['finding_id'] and f['title']==r['name'] for f in d['findings'])), 'Confirm eligibility and supporting evidence.')] for r in d['rules']],{'Accounting control':32,'Recommended action':65})
    sheet('Control Detail',['Transaction reference','Accounting control','Result','Recorded observation'],[[t['id'],r.get('rule_name') or label(r.get('rule_key')),label(r.get('status')),r.get('detail')] for t in d['evidence']['transactions'] for r in t['rule_results'] if r.get('status') != 'PASSED'],{'Recorded observation':80})
    sheet('Significant Findings',['Transaction reference','Date (Riyadh)','Vendor','Amount','Currency','Risk level','Risk score','Failed controls'],[[t['id'],excel_date(t.get('timestamp')),t.get('vendor_name'),t.get('amount'),t.get('currency'),label(t.get('risk_level')),t.get('risk_score'),failed(t)] for t in eligible],{'Failed controls':65})
    # Preserve the existing full transaction export, using business fields only.
    sheet('Transactions',['Transaction reference','Date (Riyadh)','Vendor','Amount','Currency','Risk level','Risk score'],[[t['id'],excel_date(t.get('timestamp')),t.get('vendor_name'),t.get('amount'),t.get('currency'),label(t.get('risk_level')),t.get('risk_score')] for t in d['evidence']['transactions']])
    sheet('Currency Summary',['Currency','Recorded amount','Transactions'],[[r['currency'],float(r['amount']),r['transactions']] for r in m['amount_totals']])
    from app.services.daily_business_presentation import supplier_rows
    sheet('Supplier Summary',['Supplier','Currency','Transactions','Recorded value','High-risk transactions','Missing values'],[[r['supplier'],r['currency'],r['count'],float(r['amount']) if r['missing']<r['count'] else None,r['high'],r['missing']] for r in supplier_rows(d)])
    commentary=[]
    for finding in d['findings']:
        commentary.append([finding['title'],finding['text']])
        commentary.extend([[f"{finding['title']} — {label(key)} (advisory)",value] for key,value in (finding.get('analysis') or {}).items()])
    commentary.append(['Conclusion',d['conclusion']])
    commentary.extend([[f"Recommendation — {label(r['priority'])}",r['action']] for r in d['recommendations']])
    notes_sheet=sheet('Findings and Actions',['Section','Content'],commentary,{'Section':40,'Content':100})
    from math import ceil
    for row in range(2,notes_sheet.max_row+1):
        notes_sheet.row_dimensions[row].height=min(409,max(44,15*ceil(len(str(notes_sheet.cell(row,2).value or ''))/85)))
    groups=distributions(d)
    workflow=sheet('Workflow Analysis',['Measure','Status','Count'],[[kind,label_,count] for kind,values in groups.items() for label_,count in values.items()])
    def chart(source,first,last,name,anchor,kind='bar',col=2,cat=1):
        if last<first or not any(source.cell(row,col).value for row in range(first,last+1)):
            return
        c=DoughnutChart() if kind=='donut' else BarChart()
        c.title=name;c.style=10;c.width=15;c.height=7
        c.add_data(Reference(source,min_col=col,min_row=first,max_row=last))
        c.set_categories(Reference(source,min_col=cat,min_row=first,max_row=last))
        if kind=='donut':
            c.holeSize=65
            c.series[0].data_points=[DataPoint(idx=i,spPr=GraphicalProperties(solidFill=color)) for i,color in enumerate(['16844A','D49A26','C73545','728395'])]
        else:
            c.type='bar';c.legend=None
            c.y_axis.majorGridlines=None
            c.dataLabels=DataLabelList(showVal=True,showCatName=True,showSerName=False,showLegendKey=False,separator=': ',dLblPos='outEnd')
        summary.add_chart(c,anchor)
    chart(risk,2,5,'Risk distribution','A17','donut')
    start=2
    for kind,title,anchor in [('severity','Alert severity','G17'),('reviews','Review progress','A33'),('cases','Case status','G33')]:
        size=len(groups[kind]);chart(workflow,start,start+size-1,title,anchor,col=3,cat=2);start+=size
    c=BarChart();c.title='Accounting control violations';c.type='bar';c.width=20;c.height=9;c.legend=None
    c.y_axis.majorGridlines=None
    c.dataLabels=DataLabelList(showVal=True,showCatName=True,showSerName=False,showLegendKey=False,separator=': ',dLblPos='outEnd')
    if any(r['failed'] for r in d['rules']):
        c.add_data(Reference(controls,min_col=2,min_row=1,max_row=controls.max_row),titles_from_data=True);c.set_categories(Reference(controls,min_col=1,min_row=2,max_row=controls.max_row));controls.add_chart(c,'G2')
    notes=[f"Showing all {len(eligible)} eligible significant transactions in Significant Findings; PDF prioritizes at most 8.",f"Source: {(d.get('dataset') or {}).get('label') or 'Connected data'}. Evidence as of {date_label(d['as_of'])}.", 'Amounts are transaction values, not confirmed losses. Currencies are never added together.', 'Reviewed alert status does not prove resolution. Missing owners and outcomes remain blank.', 'EXPO demonstration overlays are excluded. Demonstration-context reviews are not financial investigations.', 'Control Detail lists failed and unexecuted checks; passed checks are summarized in Control Violations. All transactions remain in Transactions.', 'Draft — human review required. Scope: '+label(d['scope'])]
    if (d.get('dataset') or {}).get('source_schema') == 'PAYMENTS_SIMULATION_WORKBOOK':
        notes.append('Simulation-enriched source: actors, limits and vendor references are simulated. AI scores are pattern ranks, not fraud probabilities.')
    for index,note in enumerate(notes,51):
        summary.merge_cells(start_row=index,start_column=1,end_row=index,end_column=12);summary.cell(index,1,note);summary.cell(index,1).alignment=Alignment(wrap_text=True,vertical='top');summary.row_dimensions[index].height=30
    for ws in book:
        ws.sheet_view.showGridLines=False
        ws.sheet_properties.pageSetUpPr.fitToPage=True
        ws.page_setup.orientation='landscape';ws.page_setup.paperSize=ws.PAPERSIZE_A4;ws.page_setup.fitToWidth=1;ws.page_setup.fitToHeight=0
        ws.print_title_rows='1:1';ws.oddFooter.center.text='Page &P of &N';ws.oddFooter.left.text='Continuous Auditing | Draft'
        if ws is summary:
            for row in ws:
                for cell in row:
                    if isinstance(cell.value,str):cell.data_type='s'
                    if cell.font.name=='Calibri':cell.font=Font(name='Aptos',size=10,color=NAVY)
        ws.sheet_view.zoomScale=85
    summary.freeze_panes='A5'
    stream=BytesIO();book.save(stream);return stream.getvalue()
