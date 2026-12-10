import { getProduct } from './products.js';
import { getBrackets } from './simulation.js';
import { getEligibilityCutoffs } from './cohorts.js';
import { buildRevenueScenarios, cohortRevenue } from './batch.js';
import { patientTypeLabels } from './patient-types.js';
const get = id => document.querySelector(`#${id}`);
const money = cents => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact',
  minimumFractionDigits: Math.abs(cents) >= 100000 ? 1 : 0,
  maximumFractionDigits: Math.abs(cents) >= 100000 ? 1 : 0,
}).format(cents / 100);
const exactMoney = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const count = value => value.toLocaleString('en-US');

function describeRun(run) {
  const patients = run.patientType === 'both' ? 'Both patient types' : `${patientTypeLabels[run.patientType]} patients`;
  return `${getProduct(run.productId).name} · ${patients} · ${count(run.patientCount)} simulated · PALA ${exactMoney(run.policy.minimumCopayCents ?? 0)}.`;
}

export function renderRevenueTab(run, wacCents, productId = run?.productId ?? 'product-x') {
  const brackets = getBrackets(productId);
  const heading = get('cohort-revenue-heading'); heading.replaceChildren();
  for (const label of ['Metric', ...brackets.map(bracket => `${bracket.id}. ${bracket.label}`), 'Total']) {
    const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; heading.append(th);
  }
  const body = get('cohort-revenue-body'); body.replaceChildren();
  const financial = wacCents === null || !run ? null : cohortRevenue(run, wacCents);
  const rows = [
    ['Patients attempting', 'patientCount', false], ['Patients filling', 'patientsFilling', false], ['Fills', 'fillCount', false],
    ['Gross Revenue', 'revenueCents', true], ['GTN', 'gtnDeductionCents', true],
    ['Revenue post GTN', 'revenuePostGtnCents', true], ['Program spend', 'programSpendCents', true],
    ['Net revenue', 'netRevenueCents', true],
    ['Net revenue less COGS and TF', 'netRevenueLessCogsTfCents', true],
  ];
  for (const [label, key, isMoney] of rows) {
    const tr = document.createElement('tr');
    if (key === 'revenueCents') tr.className = 'gross-revenue-row';
    if (key === 'netRevenueLessCogsTfCents') tr.className = 'revenue-net-after-costs';
    if (key === 'netRevenueCents') tr.className = 'revenue-net-total';
    const th = document.createElement('th'); th.scope = 'row'; th.textContent = label; tr.append(th);
    const rawTotal = run ? run.cohorts.reduce((sum, item) => sum + (item[key] ?? 0), 0) : null;
    for (let index = 0; index <= brackets.length; index++) {
      const isTotal = index === brackets.length;
      const raw = run ? isTotal ? rawTotal : run.cohorts[index][key] : null;
      const value = financial ? isTotal ? financial.totals[key] : financial.cohorts[index][key] : key === 'patientCount' || key === 'patientsFilling' || key === 'fillCount' || key === 'programSpendCents' ? raw : null;
      const td = document.createElement('td'); td.textContent = value == null ? '—' : isMoney ? money(value) : count(value);
      if (isMoney && value != null) td.title = exactMoney(value);
      if (isTotal) td.className = 'cohort-total';
      if (key === 'gtnDeductionCents' && !isTotal) td.title = `${brackets[index].gtnRatePercent}% GTN from the starting cohort${value == null ? '' : ` · ${exactMoney(value)}`}`;
      if (key === 'netRevenueLessCogsTfCents' && financial) {
        const detail = isTotal ? financial.totals : financial.cohorts[index];
        td.title = `${exactMoney(value)} after COGS (1% of WAC): ${exactMoney(detail.cogsCents)}, and TF ($6.50 × ${count(detail.voucherFillCount)} eVouchered fills): ${exactMoney(detail.tfCents)}`;
      }
      tr.append(td);
    }
    body.append(tr);
  }
  get('overview-patients').textContent = run ? count(run.patientCount) : '—';
  get('overview-fills').textContent = financial ? count(financial.totals.fillCount) : '—';
  get('overview-net').textContent = financial ? exactMoney(financial.totals.netRevenueLessCogsTfCents) : '—';
  get('revenue-patient').textContent = run
    ? describeRun(run)
    : 'Explore how patient costs, eVoucher support, and completed fills shape annual revenue.';
  get('batch-policy').textContent = run
    ? `Eligibility used for these results: ${run.policy.eligibleCohortIds.length === brackets.length ? 'all starting cohorts' : run.policy.eligibleCohortIds.length ? run.policy.eligibleCohortIds.join(', ') : 'no cohorts'}. WAC is fixed by product.`
    : 'Run the simulation to see results for the selected range.';
}

const comparisonMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
});
const cutoffMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0,
});
const netSalesKey = 'netRevenueLessCogsTfCents';
const comparisonMetrics = [
  ['Patients filling at least once', 'patientsFilling', false],
  ['Scripts filled', 'fillCount', false],
  ['Gross revenue', 'revenueCents', true],
  ['Gross-to-net deductions', 'gtnDeductionCents', true, false],
  ['eVoucher buydown spend', 'programSpendCents', true, false],
  ['Net revenue', 'netRevenueCents', true],
  ['Net sales less COGS and fees', netSalesKey, true],
];

function comparisonScale(values, baseline) {
  return Math.max(0, ...values.filter(value => value != null).map(value => Math.abs(value - baseline)));
}

function tableBody(id, corner, cutoffs) {
  const table = get(id);
  table.replaceChildren();
  const row = table.createTHead().insertRow();
  for (const label of [corner, ...cutoffs]) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    row.append(th);
  }
  return table.createTBody();
}

function appendComparisonRow(body, label, values, { isMoney, baseline, scale, higherIsBetter = true, best = null }) {
  const row = body.insertRow();
  const th = document.createElement('th');
  th.scope = 'row';
  th.textContent = label;
  row.append(th);
  for (const value of values) {
    const cell = row.insertCell();
    cell.textContent = value == null ? '—' : isMoney ? comparisonMoney.format(value / 100) : count(value);
    if (value == null) continue;
    const exactValue = isMoney ? exactMoney(value) : count(value);
    cell.title = exactValue;
    const difference = value - baseline;
    if (difference) {
      const favorable = (difference > 0) === higherIsBetter;
      const amount = isMoney ? exactMoney(Math.abs(difference)) : count(Math.abs(difference));
      const direction = difference > 0 ? 'above' : 'below';
      cell.dataset.comparison = favorable ? 'favorable' : 'unfavorable';
      cell.style.setProperty('--comparison-strength', 0.09 + 0.19 * Math.abs(difference) / scale);
      cell.title = `${exactValue} · ${amount} ${direction} the no-voucher baseline`;
      const marker = document.createElement('span');
      marker.className = 'comparison-arrow';
      marker.textContent = difference > 0 ? '↑' : '↓';
      marker.setAttribute('role', 'img');
      marker.setAttribute('aria-label', `${amount} ${direction} the no-voucher baseline`);
      cell.append(marker);
    }
    if (value === best) cell.classList.add('matrix-best');
  }
  return row;
}

export function renderEligibilityComparison(comparison, productId) {
  const runSummary = get('net-sales-run');
  runSummary.hidden = !comparison;
  runSummary.textContent = comparison ? describeRun(comparison.withVoucher) : '';
  get('net-sales-results').hidden = !comparison;
  const cutoffs = getEligibilityCutoffs(productId).map(cents => cutoffMoney.format(cents / 100));
  const scenarios = comparison ? buildRevenueScenarios(comparison) : null;
  const half = Math.ceil(cutoffs.length / 2);
  const upperIndices = Array.from({ length: half }, (_, index) => cutoffs.length - 1 - index);
  const lowerIndices = Array.from({ length: half }, (_, index) => index);
  const upperBody = tableBody('upper-bound-table', '', upperIndices.map(index => cutoffs[index]));
  const lowerBody = tableBody('lower-bound-table', '', lowerIndices.map(index => cutoffs[index]));
  const matrix = cutoffs.map((_, lower) => cutoffs.map((_, upper) => scenarios?.[lower][upper]?.[netSalesKey]));
  const matrixValues = matrix.flat().filter(value => value != null);
  const netBaseline = scenarios?.[0][0][netSalesKey];
  const matrixScale = comparisonScale(matrixValues, netBaseline);
  for (const [label, key, isMoney, higherIsBetter] of comparisonMetrics) {
    const upper = upperIndices.map(index => scenarios?.[0][index][key]);
    const lower = lowerIndices.map(index => scenarios?.[index].at(-1)[key]);
    const baseline = scenarios?.[0][0][key];
    const scale = key === netSalesKey ? matrixScale : comparisonScale([...upper, ...lower], baseline);
    const options = { isMoney, baseline, scale, higherIsBetter };
    const upperRow = appendComparisonRow(upperBody, label, upper, options);
    const lowerRow = appendComparisonRow(lowerBody, label, lower, options);
    if (key === netSalesKey) {
      upperRow.classList.add('comparison-net');
      lowerRow.classList.add('comparison-net');
    }
  }
  const best = Math.max(...matrixValues);
  const options = { isMoney: true, baseline: netBaseline, scale: matrixScale, best };
  for (const id of ['net-sales-matrix', 'eligibility-matrix']) {
    const body = tableBody(id, 'Lower bound / Upper bound', cutoffs);
    matrix.forEach((values, index) => appendComparisonRow(body, cutoffs[index], values, options));
  }
}
