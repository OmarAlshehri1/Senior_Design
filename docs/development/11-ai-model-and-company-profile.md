# AI model evidence and company profile analysis

## My contribution and the model boundary

I added the AI model evidence experience in `a76fd51`, then added company-history analysis in `0620abb` and refined it in `e5d2aab`. My work helps users understand the model, its evidence and company patterns.

The original Isolation Forest integration (`3948c0d`), combined scoring (`a916da3`), Payments source-bound model work and label-validation changes were authored by my teammate. I should not say I designed or trained all of those models because I built the page that explains them.

The final compact upload area and “Company profile analysis” tooltip are local uncommitted follow-up work. They preserve the distinction between descriptive analysis and the active scoring model.

## Why this interface was needed

An AI score is difficult to interpret without context. Different evidence belongs to different datasets, and a model's anomaly score is not automatically a calibrated probability of fraud. A local company-history upload must not imply that the production model was retrained.

The page therefore separates stored model evidence, active model metadata, educational risk arithmetic and local company profile analysis.

## Evidence that can actually be claimed

[`modelEvidence.js`](../../frontend/src/model/modelEvidence.js) records the retail model evidence and separately identifies Payments fitting evidence. Tests compare the retail fields with [`isolation_forest_v1_metrics.json`](../../backend/models/isolation_forest_v1_metrics.json).

| Retail evidence field | Saved value |
|---|---|
| Training / validation / test rows | 7,000 / 1,500 / 1,500 |
| Excluded rows without a label | 1 |
| Threshold | 90.6 |
| Validation detection / false-positive rate | 90.74% / 3.30% |
| Test detection / false-positive rate | 87.04% / 3.45% |

These are repository-saved evaluation results, not a new evaluation performed during documentation. They are not a hosted accuracy guarantee or evidence that every detected anomaly is fraud.

Payments evidence is separate: version `payments-primary-no-calendar-1.0.0`, fit count 199,092, validation count 49,614, threshold 99.51 and 488 candidates. The UI explicitly does not present that as the same labeled retail detection test.

The active metadata service calls `GET /api/v1/system/dataset` and retains model version/status/interpretation/currency fields only. [`modelMetadataService.js`](../../frontend/src/services/modelMetadataService.js) deliberately does not expose dataset totals or transactions as model metadata. Backend access rules still apply.

## Educational risk arithmetic

The backend [`risk_scoring.py`](../../backend/app/services/risk_scoring.py) owns the production combination:

```text
combined score = 0.60 × rule score + 0.40 × AI score
LOW < 50; MEDIUM < 75; HIGH otherwise
```

Both inputs must be valid finite scores in 0–100. Missing either returns no combined score; it is not replaced with zero. The frontend `exampleRisk` is educational arithmetic and must not be used to override a backend result.

The scoring system uses Python, scikit-learn, NumPy, SciPy and joblib. These are shared backend technologies; my individual contribution is the evidence/presentation layer and the verified integration refinements recorded in my commits.

## Local company-history analysis

[`CompanyLearning.jsx`](../../frontend/src/model/CompanyLearning.jsx) presents the upload and analysis. [`companyHistory.js`](../../frontend/src/model/companyHistory.js) parses CSV/XLSX and computes descriptive statistics in the browser.

The parser limits input to 10 MiB, expanded XLSX content to 32 MiB, rows to 50,000 and columns to 128. It supports CSV delimiter/quote handling and reads standard workbook XML with browser APIs, including `TextDecoder`, `DataView`, `DecompressionStream` and `DOMParser`. There is no frontend spreadsheet dependency in the manifest.

For XLSX, the implementation checks ZIP directory/entry bounds, compression methods, duplicate or unsafe paths, declared expanded sizes and CRC checksums. It rejects unsupported encrypted/complex workbooks and XML entity/DOCTYPE declarations. It uses saved cell values rather than executing formulas.

```mermaid
flowchart LR
    File[Local CSV/XLSX] --> Limits[Size and structure validation]
    Limits --> Rows[Header and row parsing]
    Rows --> Groups[Vendor, currency and category grouping]
    Groups --> Profile[Counts, medians and distributions]
    Profile --> UI[Browser-only profile]
    Model[Active scoring model remains unchanged]
```

There is deliberately no data-flow arrow from the local profile into model training or the transaction import API.

## Statistical choices

Vendor names are grouped without case differences and with normalized whitespace. Amounts are grouped by currency. The headline typical amount is the median of the largest currency group, not a median across mixed currencies.

For an even number of sorted values, the code averages the two middle values; for an odd count it uses the middle value. Missing/invalid amounts are counted and excluded from amount statistics rather than treated as zero.

The profile can show vendor activity, amount distribution and a category chart when meaningful. The code avoids a category chart when there is only one category and limits the displayed ranked groups.

Currency may come from a declared column, an explicit amount heading or amount text. Conflicting declarations fail validation. A missing currency remains an explicit unspecified group. This local descriptive parser is separate from the backend canonical mapping fix described in [the import document](09-company-imports-and-workspaces.md).

## Cancellation and truthful presentation

Selecting another file or clearing/cancelling aborts the previous analysis request. A request-identity check prevents an older result from replacing a newer selection. Component cleanup also aborts pending work.

Some progress steps are intentionally paced for presentation, and the UI labels that behavior. The observed 2.761 s company-profile time includes the user-visible flow; it should not be claimed as pure parser CPU time.

The final local cleanup removes the expandable File format section and example instructions. A small label and accessible tooltip explain: the analysis runs in this browser, the active model stays unchanged, and the upload does not retrain it. The tooltip supports hover, focus/tap and Escape.

## Validation and actual-file results

Tests include [`modelEvidence.test.js`](../../frontend/test/modelEvidence.test.js), [`modelEvidenceBrowser.test.js`](../../frontend/test/modelEvidenceBrowser.test.js), [`companyHistory.test.js`](../../frontend/test/companyHistory.test.js) and [`companyLearningBrowser.test.js`](../../frontend/test/companyLearningBrowser.test.js).

The final local acceptance used the actual requested 9,477-record SME workbook. The profile reported 18 vendors and median SAR 9,671.40. Profile output was unchanged by the UI cleanup. The model artifact's SHA-256 matched HEAD in saved acceptance evidence.

The same file's backend import did not have enough verified actor, authority, registry and history context to support full scoring. Controls remained not evaluated and the model reason was `MODEL_CONTEXT_INCOMPLETE`. That is a correct limitation, not a successful fraud-detection demonstration.

## What I learned

I can explain AI integration without overstating model ownership or accuracy. Useful UI work includes showing the right evidence, separating datasets, distinguishing inference from training and preserving missing-context states. I also learned that a small upload feature can require careful parsing, resource limits, cancellation and honest statistical definitions.
