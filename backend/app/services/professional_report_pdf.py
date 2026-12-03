"""Comprehensive audit deliverable, sized by authorized activity, never a row cap."""
from html import escape
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.graphics.shapes import Drawing, Rect, String, Circle, PolyLine, Line
from reportlab.graphics.charts.doughnut import Doughnut
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, LongTable,
                               Table, TableStyle, KeepTogether)

from app.services.executive_report import (date_label, label, distributions, review_rows,
    review_status, employee_performance, detailed_transactions, case_reference, overdue,
    short_reference, team_performance)
from app.services.daily_business_presentation import money, amount_label, chart_values

NAVY = '#172536'
TEAL = '#087F79'
MUTED = '#536779'
PALETTE = {'High': '#C73545', 'High risk': '#C73545', 'Medium': '#D49A26',
    'Medium risk': '#D49A26', 'Low': '#16844A', 'Low risk': '#16844A',
    'Reviewed': '#16844A', 'In review': TEAL, 'Awaiting review': '#D49A26',
    'Unassigned': '#728395', 'Closed': '#16844A'}


def chart_panel(title, values, width, *, donut=False, trend=False):
    """Vector charts with explicit counts, denominators and readable labels."""
    height = max(177, 50 + len(values)*28) if not trend else 177
    chart = Drawing(width, height)
    chart.add(Rect(0, 0, width, height, rx=7, fillColor=colors.HexColor('#F4F8F9'), strokeColor=colors.HexColor('#DFE9EB')))
    chart.add(String(13, height-22, title, fontName='MemoVeraBold', fontSize=10, fillColor=colors.HexColor(NAVY)))
    total, maximum = sum(values.values()), max(values.values(), default=1) or 1
    if trend:
        points = []
        for i, (day, value) in enumerate(values.items()):
            x, y = 27+(width-48)*i/max(1,len(values)-1), 31+float(value)*.95
            points += [x,y]
            chart.add(Circle(x,y,2.3,fillColor=colors.HexColor(TEAL),strokeColor=None))
        for v in (0,50,100):
            y = 31+v*.95
            chart.add(Line(27,y,width-20,y,strokeColor=colors.HexColor('#DCE5E9'),strokeWidth=.4))
            chart.add(String(7,y-2,str(v),fontName='MemoVera',fontSize=6.5))
        chart.add(PolyLine(points,strokeColor=colors.HexColor(TEAL),strokeWidth=2))
        keys = list(values)
        for x, day in [(27, keys[0]), (width-76, keys[-1])]:
            chart.add(String(x,12,day,fontName='MemoVera',fontSize=7))
        return chart
    if donut:
        ring = Doughnut(); ring.x,ring.y,ring.width,ring.height = 13,height-144,110,110
        ring.data=list(values.values());ring.labels=[];ring.innerRadiusFraction=.72
        for i,name in enumerate(values):
            ring.slices[i].fillColor=colors.HexColor(PALETTE.get(name,'#728395'))
            ring.slices[i].strokeColor=colors.white
        chart.add(ring)
        chart.add(String(68,height-86,f'{total:,}',textAnchor='middle',fontName='MemoVeraBold',fontSize=17,fillColor=colors.HexColor(NAVY)))
        for i,(name,count) in enumerate(values.items()):
            y=height-52-i*25
            chart.add(Circle(140,y+2,3,fillColor=colors.HexColor(PALETTE.get(name,'#728395')),strokeColor=None))
            chart.add(String(149,y+4,name,fontName='MemoVera',fontSize=7.6))
            chart.add(String(149,y-7,f'{count:,}  /  {count/total:.1%}',fontName='MemoVeraBold',fontSize=8))
        return chart
    for i,(name,count) in enumerate(values.items()):
        y=height-48-i*28
        # Control labels fit on their own line above the full-width bars.
        display_name=name
        while stringWidth(display_name,'MemoVera',7.5)>width-110 and len(display_name)>4:
            display_name=display_name[:-2]+'…'
        chart.add(String(13,y,display_name,fontName='MemoVera',fontSize=7.5))
        chart.add(String(width-13,y,f'{count:,} ({count/total:.1%})',textAnchor='end',fontName='MemoVeraBold',fontSize=7.5))
        chart.add(Rect(13,y-13,width-26,6,rx=2,fillColor=colors.HexColor('#DFE9EB'),strokeColor=None))
        chart.add(Rect(13,y-13,(width-26)*count/maximum,6,rx=2,fillColor=colors.HexColor(PALETTE.get(name,TEAL)),strokeColor=None))
    return chart


def build_professional_pdf(report):
    from app.services.business_report_pdf import _register_fonts
    _register_fonts()
    d=report['document'];m=d['metrics'];groups=distributions(d);alerts=review_rows(d)
    output=BytesIO()
    doc=SimpleDocTemplate(output,pagesize=A4,leftMargin=36,rightMargin=36,topMargin=48,bottomMargin=43,
        title='Business Audit Report',author='Continuous Auditing System',allowSplitting=True)
    styles={
        'title':ParagraphStyle('AuditTitle',fontName='MemoVeraBold',fontSize=28,leading=33,textColor=colors.HexColor(NAVY),spaceAfter=6),
        'section':ParagraphStyle('AuditSection',fontName='MemoVeraBold',fontSize=14,leading=19,textColor=colors.HexColor(TEAL),spaceBefore=15,spaceAfter=8,keepWithNext=True),
        'body':ParagraphStyle('AuditBody',fontName='MemoVera',fontSize=8.5,leading=12,textColor=colors.HexColor(NAVY),spaceAfter=6),
        'note':ParagraphStyle('AuditNote',fontName='MemoVera',fontSize=7.5,leading=10.5,textColor=colors.HexColor(MUTED),spaceAfter=7),
        'cell':ParagraphStyle('AuditCell',fontName='MemoVera',fontSize=7.5,leading=10.5,textColor=colors.HexColor(NAVY),splitLongWords=True),
        'head':ParagraphStyle('AuditHead',fontName='MemoVeraBold',fontSize=7,leading=10,textColor=colors.white),
    }
    def p(text, style='body'):
        return Paragraph(escape(str(text if text is not None else 'Not recorded')).replace('\n','<br/>'),styles[style])
    story=[]
    def section(title):story.append(p(title,'section'))
    def note(text):story.append(p(text,'note'))
    def table(headers, rows, weights):
        rows=list(rows)
        if not rows:return
        widths=[doc.width*w/sum(weights) for w in weights]
        def cell(value,width):
            text=str(value if value is not None else 'Not recorded')
            result=p(text,'cell')
            while result.wrap(width-12,doc.height)[1]>doc.height-90 and len(text)>80:
                text=text[:len(text)//2]+'…';result=p(text,'cell')
            return result
        t=LongTable([[p(v,'head') for v in headers]]+[[cell(v,widths[i]) for i,v in enumerate(row)] for row in rows],colWidths=widths,repeatRows=1,hAlign='LEFT',splitInRow=0,spaceAfter=9)
        t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor(NAVY)),('VALIGN',(0,0),(-1,-1),'TOP'),
            ('ROWBACKGROUNDS',(0,1),(-1,-1),[colors.white,colors.HexColor('#F2F7F8')]),
            ('LINEBELOW',(0,0),(-1,-1),.35,colors.HexColor('#DCE5E9')),
            ('LEFTPADDING',(0,0),(-1,-1),6),('RIGHTPADDING',(0,0),(-1,-1),6),
            ('TOPPADDING',(0,0),(-1,-1),7),('BOTTOMPADDING',(0,0),(-1,-1),7)]))
        story.append(t)
    def panels(charts):
        for start in range(0,len(charts),2):
            pair=charts[start:start+2]
            cells=[chart_panel(title,values,(doc.width-12)/2,**options) for title,values,options in pair]
            if len(cells)==1:cells.append('')
            t=Table([cells],colWidths=[doc.width/2]*2,hAlign='LEFT',spaceAfter=10)
            t.setStyle(TableStyle([('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),0),('RIGHTPADDING',(0,0),(-1,-1),6),('TOPPADDING',(0,0),(-1,-1),0),('BOTTOMPADDING',(0,0),(-1,-1),0)]))
            story.append(t)
    demo=d['data_context']=='DEMONSTRATION'
    story.extend([p('Business Audit Report','title'),p(d['organization_name']),
        p(f"{date_label(d['period_start'])} to {date_label(d['period_end'])} (end exclusive)" if d['period_start'] else 'Whole uploaded source — all authorized arrivals','note')])
    note(f"{(d.get('dataset') or {}).get('label') or 'Connected data'}  |  {d.get('team_name') or label(d['scope'])}  |  {label(d['data_context'])}")
    note('Prepared for: '+d['recipient'])
    if d.get('period_basis'):note('Period basis: '+d['period_basis'])
    if demo:note('DEMONSTRATION — test-data workflow only; these reviews are not genuine financial investigations.')
    section('01  Executive Overview')
    done=sum(review_status(a)=='Reviewed' for a in alerts)
    metrics=[('Transactions',f"{m['total_transactions']:,}"),('Evaluated',f"{m['evaluated_transactions']:,}" if d.get('source_aggregate_available',True) else 'Unavailable'),('Coverage',f"{m['coverage_percent']}%" if m['coverage_percent'] is not None else 'N/A'),
        ('High risk',f"{m['risk_distribution']['HIGH']:,}" if d.get('source_aggregate_available',True) else 'Unavailable'),('Medium risk',f"{m['risk_distribution']['MEDIUM']:,}" if d.get('source_aggregate_available',True) else 'Unavailable'),('Low risk',f"{m['risk_distribution']['LOW']:,}" if d.get('source_aggregate_available',True) else 'Unavailable'),
        ('Active alerts',f"{len(alerts)-done:,}"),('Completed reviews',f'{done:,}'),('Pending reviews',f'{len(alerts)-done:,}')]
    cards=[]
    for start in range(0,len(metrics),3):
        row=[]
        for title,value in metrics[start:start+3]:
            accent=PALETTE.get(title,TEAL)
            value_style=ParagraphStyle('Kpi'+title,fontName='MemoVeraBold',fontSize=22,leading=28,textColor=colors.HexColor(accent))
            row.append([p(title,'note'),Paragraph(escape(value),value_style)])
        cards.append(row)
    k=Table(cards,colWidths=[doc.width/3]*3,rowHeights=[64]*3,spaceAfter=10)
    k.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,-1),colors.HexColor('#F0F6F7')),('BOX',(0,0),(-1,-1),.5,colors.white),('INNERGRID',(0,0),(-1,-1),5,colors.white),('LEFTPADDING',(0,0),(-1,-1),13),('TOPPADDING',(0,0),(-1,-1),9),('VALIGN',(0,0),(-1,-1),'TOP')]))
    story.append(k)
    note('Recorded transaction values by currency: '+amount_label(m['amount_totals']))
    if not m['total_transactions']:
        note('No transactions were recorded in this authorized reporting period. Evaluation coverage is not applicable. No assurance conclusion can be drawn.')
        empty_story=list(story)
    else:
        section('02  Risk and Financial Analysis')
        charts=[]
        risks={k:v for k,v in chart_values(d,'risk').items() if v}
        if risks and d.get('source_aggregate_available',True):charts.append(('Risk distribution',risks,{'donut':True}))
        issues={r['name']:r['failed'] for r in d['rules'] if r['failed']}
        if issues:charts.append(('Accounting control violations',issues,{}))
        for kind,title in [('severity','Alert severity'),('reviews','Review progress'),('cases','Case status')]:
            if groups[kind]:charts.append((title,groups[kind],{}))
        if len(d.get('risk_trend',[]))>=2:
            charts.append(('Risk trend / average score',{r['date']:float(r['average_risk_score']) for r in d['risk_trend']},{'trend':True}))
        panels(charts)
        note('Chart percentages use each chart’s observations. A transaction may fail several controls. Risk trend uses stored scores grouped by Riyadh transaction date, not reconstructed period-end scores.')
        note('Coverage counts at least one executed control. Unscored is not low risk. Transaction values are not confirmed losses.')
        if d.get('source_departments'):
            note(f"Department / category: {len(d['source_departments'])} of {d['source_departments_group_count']} department/currency groups.")
            table(['Department / category','Currency','Transactions','Recorded amount (exact)'],[[r['category'],r.get('currency') or 'Unspecified',r['transactions'],r.get('recorded_amount')] for r in d['source_departments']],[1.5,.8,.7,2])
    section('03  Employee Performance')
    people=employee_performance(d)
    if any(r['id'] is None for r in people):note('Name-only groups are recorded ownership labels, not verified individual performance; identity and role were not saved.')
    note(('Demonstration workload. ' if demo else 'Genuine workflow workload. ')+'Assigned/completed measures describe the current assigned queue; performed reviews credit the actual stored reviewer separately. Activity is linked to transactions in the selected period and may have occurred later.')
    if people:
        # Every employee is charted in readable groups; nobody silently omitted.
        for start in range(0,len(people),8):
            subset=people[start:start+8]
            metric='assigned' if any(r['assigned'] for r in subset) else 'performed'
            values={f"{r['name']} [{start+i+1}]":r[metric] for i,r in enumerate(subset)}
            if any(values.values()):
                story.append(chart_panel('Assigned review workload' if metric=='assigned' else 'Actual reviews performed',values,doc.width))
                story.append(Spacer(1,9))
        table(['Employee / role','Work team / supervisor','Assigned / completed','Remaining / completion','Reviews performed','Cases / closed'],[
            [r['name']+'\n'+(r['role'] or 'Role not recorded'),(r['team'] or 'Team not recorded')+'\n'+(r['supervisor'] or 'Supervisor not recorded'),f"{r['assigned']} / {r['completed']}",f"{r['remaining']} / {r['completion']:.0%}" if r['completion'] is not None else '0 / N/A',r['performed'],f"{r['cases']} / {r['cases_completed']}" if d.get('case_data_available',True) else 'Unavailable'] for r in people],[1.25,1.25,1,1,.8,.8])
    else:note('No individually assigned reviews, recorded reviewers or assigned cases in this snapshot. Employee performance cannot be inferred. Older saved reports may lack ownership fields.')
    teams=team_performance(d)
    table(['Team / supervisor','Scoped reviews','Completed / remaining','Cases / closed'],[[r['team']+'\n'+r['supervisor'],r['assigned'],f"{r['completed']} / {r['assigned']-r['completed']}",f"{r['cases']} / {r['cases_completed']}" if d.get('case_data_available',True) else 'Unavailable'] for r in teams],[2,1,1,1])
    section('04  Cases and Investigations')
    cases=sorted(d['evidence']['cases'],key=lambda c:(not overdue(c,d['as_of']),case_reference(c)))
    note(f"{len(cases)} authorized cases; {sum(overdue(c,d['as_of']) for c in cases)} overdue. Current states as of {date_label(d['as_of'])}." if d.get('case_data_available',True) else 'Linked case data is not recorded by this source workflow. Case totals and outcomes are unavailable.')
    table(['Case / transaction','Assigned auditor','Priority / status','Resolution','Closure / overdue'],[
        [case_reference(c)+'\n'+short_reference(c['transaction_id']),c.get('assigned_auditor') or 'Unassigned',label(c['priority'])+'\n'+label(c['status']),label(c.get('resolution_outcome')),date_label(c.get('closed_at'))+'\n'+('Overdue' if overdue(c,d['as_of']) else 'No overdue flag')] for c in cases],[1.1,1,1,1.3,1.2])
    details=detailed_transactions(d)
    section('05  Detailed Medium and High Risk Transactions'+(' / Appendix' if len(details)>25 else ''))
    note(f"All {len(details)} authorized Medium and High risk transactions are included below. Low-risk transactions are summarized separately. Full identifiers, unusually long text and complete control details are in Excel.")
    rows=[]
    for t in details:
        linked=t['alerts']
        controls=', '.join(r.get('rule_name') or label(r.get('rule_key')) for r in t['rule_results'] if r.get('status')=='FAILED') or 'No failed control recorded'
        owners='\n'.join(dict.fromkeys(a.get('assigned_auditor') or 'Unassigned' for a in linked)) or 'Unassigned'
        reviewers='\n'.join(dict.fromkeys(a.get('reviewer_name') or 'Not recorded' for a in linked)) or 'Not recorded'
        workflow='\n'.join(f"{review_status(a)}\nOutcome: {a.get('review_outcome') or 'Not recorded'}\nCompleted: {date_label(a.get('reviewed_at'))}" for a in linked) or 'Awaiting review — no linked alert\nOutcome: Not recorded\nCompleted: Not recorded'
        refs=', '.join(case_reference(c) for c in t['cases']) or 'None recorded'
        rows.append([short_reference(t.get('display_reference') or t['id'])+'\n'+date_label(t.get('timestamp')),str(t.get('vendor_name') or 'Not recorded')+'\n'+f"{t.get('currency') or 'Unspecified'} {money(t['amount']) if t.get('amount') is not None else 'Not recorded'}",label(t.get('risk_level'))+' / '+str(t.get('risk_score') if t.get('risk_score') is not None else 'Not scored')+'\n'+controls,'Assigned: '+owners+'\nReviewer: '+reviewers,workflow+'\nCases: '+refs])
    table(['Transaction / date','Vendor / amount','Risk / score / controls','Review ownership','Review state / outcome / case'],rows,[1,1.1,1.1,1.05,1.65])
    if not details:note('No Medium or High risk transactions were recorded in this authorized period.')
    low=[t for t in d['evidence']['transactions'] if t.get('risk_level')=='LOW' and any(r.get('status')=='FAILED' for r in t['rule_results'])]
    note(f"Low-risk control exceptions: {len(low)} transactions. Complete eligible details are available in Excel; these are review indicators, not confirmed losses.")
    section('06  Findings and Recommendations')
    for recommendation in d['recommendations']:
        story.append(p(f"{label(recommendation['priority'])} priority — {recommendation['action']}"))
    if not d['recommendations']:note('No stored control exceptions or outstanding alerts require a specific recommendation in this period. Confirm coverage before drawing broader conclusions.')
    note(f"Evidence extracted {date_label(d['as_of'])}. Transaction-period selection and current review/case states are distinct. Missing names, dates and outcomes are not inferred. EXPO demonstration overlays are excluded. Draft — human review required.")
    if d.get('source_limitations'):note(d['source_limitations'])
    if (d.get('dataset') or {}).get('source_schema')=='PAYMENTS_SIMULATION_WORKBOOK':note('Simulation-enriched source: actors, limits and vendor references are simulated. Scores are pattern ranks, not fraud probabilities.')
    def frame(canvas, document):
        canvas.saveState();canvas.setFillColor(colors.HexColor(TEAL));canvas.rect(36,A4[1]-26,23,3,fill=1,stroke=0)
        canvas.setFillColor(colors.HexColor(NAVY));canvas.setFont('MemoVeraBold',7.5);canvas.drawString(67,A4[1]-26,'CONTINUOUS AUDITING  /  FINANCIAL AUDIT')
        canvas.setStrokeColor(colors.HexColor('#DCE5E9'));canvas.line(36,31,A4[0]-36,31)
        canvas.setFont('MemoVera',7);canvas.setFillColor(colors.HexColor(MUTED));canvas.drawString(36,19,'Draft | '+('Demonstration' if demo else 'Authorized saved snapshot')+' | Asia/Riyadh')
        canvas.drawRightString(A4[0]-36,19,f'Page {document.page}');canvas.restoreState()
    if not m['total_transactions']:
        story=empty_story+[p('Findings and Recommendations','section'),p('No dated transactions fall within this authorized scope. There is no recorded activity to support employee, case or risk analysis. No assurance conclusion can be drawn.','note'),p('Draft — human review required. Missing data is not inferred. EXPO demonstration overlays are excluded.','note')]
    doc.build(story,onFirstPage=frame,onLaterPages=frame)
    return output.getvalue()
