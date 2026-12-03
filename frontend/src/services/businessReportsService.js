import { reportPeriodRequest } from '../reports/reportPeriod.js';
import { apiClient } from './apiClient.js';

export function businessReportRequest({ day = '', fromDate, toDate, startTime, endTime, recipient, sender, dataContext = 'UNVERIFIED', useGemini } = {}) {
  const request = { data_context: dataContext };
  if (typeof useGemini === 'boolean') request.use_gemini = useGemini;
  if (recipient?.trim()) request.recipient = recipient.trim();
  if (sender?.trim()) request.sender = sender.trim();
  if (fromDate !== undefined || toDate !== undefined) {
    Object.assign(request, reportPeriodRequest({ fromDate, toDate, startTime, endTime }));
  } else if (day) {
    Object.assign(request, reportPeriodRequest({ fromDate: day, toDate: day }));
  }
  return request;
}

export function createBusinessReportsService(client = apiClient) {
  const path = (id) => {
    if (!id) throw new TypeError('Select a business report.');
    return `/reports/business/${encodeURIComponent(id)}`;
  };
  return Object.freeze({
    list: (options = {}) => client.get('/reports/business', options),
    create: (input, options = {}) => client.post('/reports/business', businessReportRequest(input), { ...options, query: { ...options.query, view: 'summary' } }),
    get: (id, options = {}) => client.get(path(id), { ...options, query: { ...options.query, view: 'summary' } }),
    download: (id, format = 'html', options = {}) => {
      if (!['html', 'xlsx', 'pdf'].includes(format)) throw new TypeError('Unsupported report format.');
      return client.getFile(`${path(id)}/download`, { ...options, query: { format } });
    },
  });
}

export const businessReportsService = createBusinessReportsService();
