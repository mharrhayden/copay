import { demoData } from './demo-data.js';
const upperBoundsCents = [0, 500, 1000, 1500, 2000, 2500, 5000, 10000, 20000, 30000, 40000, 50000, 60000, 80000, 100000, 130000];
const boundsByProduct = Object.fromEntries(Object.entries(demoData).map(([id, data]) =>
  [id, Object.freeze([...upperBoundsCents.slice(0, data.brackets.length - 1), Infinity])]));

export function getBrackets(productId = 'product-x') {
  if (!Object.hasOwn(demoData, productId)) throw new RangeError('Unknown product.');
  return demoData[productId].brackets;
}
export const brackets = getBrackets();
export function getCohortUpperBounds(productId) {
  return boundsByProduct[productId];
}

export function getEligibilityCutoffs(productId) {
  const startingCosts = getBrackets(productId).map(bracket => bracket.oopCents);
  const byPatientType = demoData[productId].subfillOopCents ?? {};
  for (const costs of Object.values(byPatientType)) {
    for (const [cohortId, row] of Object.entries(costs)) startingCosts.push(row[cohortId]);
  }
  const topCutoff = Math.ceil(Math.max(170000, ...startingCosts) / 10000) * 10000;
  return [...getCohortUpperBounds(productId).slice(0, -1), topCutoff];
}
export function getDefaultVoucherPolicy(productId = 'product-x') {
  return Object.freeze({ eligibleCohortIds: Object.freeze(getBrackets(productId).map(bracket => bracket.id)) });
}
