"""Read business schedules by their native table headers, independent of layout."""
from openpyxl.utils.cell import range_boundaries


def schedule(book, sheet, required):
    ws = book[sheet]
    matches = []
    for table in ws.tables.values():
        left, top, right, bottom = range_boundaries(table.ref)
        headers = [ws.cell(top, col).value for col in range(left, right+1)]
        if set(required) <= set(headers):
            matches.append([dict(zip(headers,[ws.cell(row,col).value for col in range(left,right+1)])) for row in range(top+1,bottom+1)])
    if not matches:
        return []
    if len(matches) != 1:
        raise AssertionError(f'Ambiguous schedule: {sheet} / {required}')
    return matches[0]
