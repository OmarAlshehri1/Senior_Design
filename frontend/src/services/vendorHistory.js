// Descriptive history from the authorized, complete vendor bundle. Never a risk input override.
export function vendorHistory(transactions, currency) {
  const values = (transactions ?? []).filter(tx => tx.currency === currency && tx.amount != null && String(tx.amount).trim() !== '' && Number.isFinite(Number(tx.amount))).map(tx => Number(tx.amount)).sort((a,b) => a-b);
  if (!values.length) return null;
  const quantile = p => { const at = (values.length - 1) * p, lower = Math.floor(at); return values[lower] + (values[Math.ceil(at)] - values[lower]) * (at - lower); };
  return { count: values.length, currency, average: values.reduce((a,b)=>a+b,0) / values.length, min: values[0], max: values.at(-1), normalMin: quantile(.1), normalMax: quantile(.9) };
}
