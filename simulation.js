import { DEFAULT_PRODUCT_ID, getProduct } from './products.js';
import { getPersistenceCurve } from './persistence.js';
import { selectStartMonth } from './start-month.js';
import { getSubfillOopCents, getSubfillWeights } from './subfill-distributions.js';

import { brackets, getBrackets, getCohortUpperBounds, getDefaultVoucherPolicy } from './cohorts.js';
import { newPatientShare } from './patient-types.js';
export { brackets, getBrackets, getDefaultVoucherPolicy } from './cohorts.js';

function validateDraw(draw) {
  if (!Number.isFinite(draw) || draw < 0 || draw >= 1) throw new RangeError('Draw must be in [0, 1).');
}

export function selectBracket(draw = Math.random(), productId = DEFAULT_PRODUCT_ID) {
  const brackets = getBrackets(productId);
  const total = brackets.reduce((sum, bracket) => sum + bracket.weight, 0);
  validateDraw(draw);
  const ticket = draw * total;
  let cumulative = 0;
  for (const bracket of brackets) {
    cumulative += bracket.weight;
    if (ticket < cumulative) return bracket;
  }
  throw new Error('Invalid distribution.');
}

export function selectOutcome(bracket, draw = Math.random()) {
  validateDraw(draw);
  return Math.floor(draw * 10000) < bracket.abandonmentBasisPoints ? 'Abandoned' : 'Filled';
}

export const defaultVoucherPolicy = Object.freeze({
  eligibleCohortIds: Object.freeze(brackets.map(bracket => bracket.id)),
});

export function bracketForOop(oopCents, productId = DEFAULT_PRODUCT_ID) {
  const brackets = getBrackets(productId);
  if (!Number.isSafeInteger(oopCents) || oopCents < 0) throw new RangeError('OOP must be nonnegative integer cents.');
  return brackets[getCohortUpperBounds(productId).findIndex(upper => oopCents <= upper)];
}

export function validateVoucherPolicy(policy, productId = DEFAULT_PRODUCT_ID) {
  const brackets = getBrackets(productId);
  if (Object.keys(policy).some(key => key !== 'eligibleCohortIds' && key !== 'minimumCopayCents')) throw new RangeError('Unknown voucher policy setting.');
  if (!Array.isArray(policy.eligibleCohortIds) || policy.eligibleCohortIds.some(id => !brackets.some(bracket => bracket.id === id))) throw new RangeError('Unknown eligible cohort.');
  validateMinimumCopay(policy.minimumCopayCents ?? 0);
}

function validateMinimumCopay(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError('Minimum copay must be nonnegative integer cents.');
}

// Convert cumulative retention to a conditional chance of continuing at this
// fill: S(m) / S(m-1), always using the first fill’s post-eVoucher cohort.
export function continuationProbability(bracket, fill, patientType = 'new') {
  if (!Number.isInteger(fill) || fill < 2 || fill > 12) throw new RangeError('Continuation fill must be 2–12.');
  const curve = getPersistenceCurve(bracket, patientType);
  const previous = curve[fill - 2];
  return previous === 0 ? 0 : curve[fill - 1] / previous;
}

// Both benefits apply only to the amount above the minimum copay.
export function voucherBenefit(oopCents, fill, eligible = true, productId = DEFAULT_PRODUCT_ID, annualRemainingCents = getProduct(productId).annualBuydownCapCents, minimumCopayCents = 0) {
  if (!Number.isSafeInteger(oopCents) || oopCents < 0) throw new RangeError('OOP must be nonnegative integer cents.');
  if (!Number.isInteger(fill) || fill < 1 || fill > 12) throw new RangeError('Fill must be 1–12.');
  validateMinimumCopay(minimumCopayCents);
  const product = getProduct(productId);
  if (![product.standardBuydownCents, product.annualBuydownCapCents, product.expandedBenefitFills].every(Number.isSafeInteger)) throw new Error(`${product.name} eVoucher benefit rules have not been supplied.`);
  if (!Number.isSafeInteger(annualRemainingCents) || annualRemainingCents < 0 || annualRemainingCents > product.annualBuydownCapCents) throw new RangeError('Invalid annual support balance.');
  const benefitType = eligible ? fill <= product.expandedBenefitFills ? 'EB' : 'Standard' : null;
  const amountAboveMinimum = Math.max(0, oopCents - minimumCopayCents);
  const scheduledBuydownCents = eligible ? Math.min(amountAboveMinimum, benefitType === 'EB' ? amountAboveMinimum : product.standardBuydownCents) : 0;
  const buydownCents = Math.min(scheduledBuydownCents, annualRemainingCents);
  return Object.freeze({ benefitType, scheduledBuydownCents, annualCapLimited: buydownCents < scheduledBuydownCents, buydownCents, effectiveOopCents: oopCents - buydownCents });
}

// These are per-fill distributions conditioned on the ORIGINAL cohort, not
// transitions conditioned on the immediately previous fill's sampled cohort.
export function selectSubfill(originalBracket, month, draw = Math.random(), patientType = 'new', productId = originalBracket.productId ?? DEFAULT_PRODUCT_ID) {
  const brackets = getBrackets(productId);
  validateDraw(draw);
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError('Fill must be 1–12.');
  const destinations = getSubfillWeights(patientType, productId)[originalBracket.id];
  if (!destinations) throw new RangeError('Missing original-cohort subfill distribution.');
  const total = Object.values(destinations).reduce((sum, weights) => sum + weights[month - 1], 0);
  let cumulative = 0;
  for (const [id, weights] of Object.entries(destinations)) {
    const weight = weights[month - 1];
    cumulative += weight;
    if (draw * total < cumulative) {
      const preVoucherBracket = brackets.find(bracket => bracket.id === id);
      const initialOopCents = getSubfillOopCents(originalBracket, preVoucherBracket, patientType, productId);
      return Object.freeze({ month, subfillType: patientType, subfillPercentile: draw, preVoucherBracket, initialOopCents, subfillProbability: weight / total, subfillSourcePercent: weight / 100, subfillTotalPercent: total / 100 });
    }
  }
  throw new Error('Invalid subfill weights.');
}

export function createSubfillSchedule(originalBracket, random = Math.random, patientType = 'new', productId = originalBracket.productId ?? DEFAULT_PRODUCT_ID) {
  // The source columns shift toward lower OOP over time. Reusing one percentile
  // couples them into a nonincreasing path while preserving every marginal
  // distribution, unlike independent redraws or clipping higher outcomes.
  const percentile = random();
  validateDraw(percentile);
  // Fill 1 is the already-selected original cohort; no second cohort draw.
  return Object.freeze(Array.from({ length: 12 }, (_, index) => selectSubfill(originalBracket, index + 1, index === 0 ? 0 : percentile, patientType, productId)));
}

export function simulateYear(bracket, policy = null, random = Math.random, schedule = null, startMonth = 1, patientType = 'new', productId = bracket.productId ?? DEFAULT_PRODUCT_ID) {
  policy ??= getDefaultVoucherPolicy(productId);
  validateVoucherPolicy(policy, productId);
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) throw new RangeError('Starting month must be 1–12.');
  schedule ??= createSubfillSchedule(bracket, random, patientType, productId);
  const draw = () => { const value = random(); validateDraw(value); return value; };
  const eligible = policy.eligibleCohortIds.includes(bracket.id);
  const minimumCopayCents = policy.minimumCopayCents ?? 0;
  let annualRemainingCents = getProduct(productId).annualBuydownCapCents;
  const firstBenefit = voucherBenefit(schedule[0].initialOopCents, 1, eligible, productId, annualRemainingCents, minimumCopayCents);
  const behaviorBracket = bracketForOop(firstBenefit.effectiveOopCents, productId);
  const persistenceCurve = getPersistenceCurve(behaviorBracket, patientType);
  const fills = [];
  let stopped = false;
  const continuing = patientType === 'continuing';
  for (const planned of schedule) {
    const { month, initialOopCents } = planned;
    const voucherOffered = eligible && annualRemainingCents > 0;
    const { benefitType, scheduledBuydownCents, annualCapLimited, buydownCents, effectiveOopCents } =
      month === 1 ? firstBenefit : voucherBenefit(initialOopCents, month, eligible, productId, annualRemainingCents, minimumCopayCents);
    const oopBracket = bracketForOop(effectiveOopCents, productId);
    const appliesAbandonment = month === 1 && !continuing;
    const persistenceProbability = month === 1
      ? appliesAbandonment ? 1 - behaviorBracket.abandonmentBasisPoints / 10000 : 1
      : continuationProbability(behaviorBracket, month, patientType);
    // The first modeled fill establishes the copay baseline for returning patients.
    const previousCopayCents = fills.at(-1)?.effectiveOopCents ?? effectiveOopCents;
    const surpriseOopCents = continuing ? Math.max(0, effectiveOopCents - previousCopayCents) : effectiveOopCents;
    const surpriseBracket = continuing ? bracketForOop(surpriseOopCents, productId) : oopBracket;
    const copaySurprise = month > 1 && surpriseOopCents > 0;
    const surpriseDropoffProbability = copaySurprise ? surpriseBracket.surpriseDropoffBasisPoints / 10000 : 0;
    const decisionProbability = persistenceProbability * (1 - surpriseDropoffProbability);
    const inputs = { ...planned, persistenceType: patientType, cohortRetentionPercent: persistenceCurve[month - 1], previousCohortRetentionPercent: month > 1 ? persistenceCurve[month - 2] : null, calendarMonth: startMonth + month - 1, inYear: startMonth + month - 1 <= 12, annualSupportBeforeCents: annualRemainingCents, voucherOffered, benefitType, scheduledBuydownCents, annualCapLimited, buydownCents, effectiveOopCents, oopBracket, behaviorBracket, appliesAbandonment, persistenceProbability, copaySurprise, surpriseOopCents, surpriseBracket, surpriseDropoffProbability, decisionProbability };
    if (!inputs.inYear) {
      fills.push(Object.freeze({ ...inputs, attempted: false, filled: false, status: 'Outside year', annualSupportAfterCents: annualRemainingCents, voucherCostCents: 0, surpriseDraw: null, surpriseDropped: false }));
      continue;
    }
    if (stopped) {
      fills.push(Object.freeze({ ...inputs, attempted: false, filled: false, status: 'Not reached', annualSupportAfterCents: annualRemainingCents, voucherCostCents: 0, surpriseDraw: null, surpriseDropped: false }));
      continue;
    }
    const baseDraw = draw();
    const persisted = appliesAbandonment ? selectOutcome(behaviorBracket, baseDraw) === 'Filled' : baseDraw < persistenceProbability;
    const surpriseDraw = persisted && copaySurprise ? draw() : null;
    const surpriseDropped = surpriseDraw !== null && Math.floor(surpriseDraw * 10000) < surpriseBracket.surpriseDropoffBasisPoints;
    const filled = persisted && !surpriseDropped;
    const status = filled ? 'Filled' : surpriseDropped ? 'Copay surprise' : appliesAbandonment ? 'Abandoned' : 'Stopped';
    annualRemainingCents -= filled ? buydownCents : 0;
    fills.push(Object.freeze({ ...inputs, annualSupportAfterCents: annualRemainingCents, attempted: true, filled, status, surpriseDropped, baseDraw, surpriseDraw, voucherCostCents: filled ? buydownCents : 0 }));
    stopped = !filled;
  }
  return Object.freeze(fills);
}

export function generatePatient(sequence, policy = null, random = Math.random, subfillRandom = random, startMonthRandom = random, patientType = 'new', productId = DEFAULT_PRODUCT_ID) {
  const plan = createPatientPlan(random, subfillRandom, startMonthRandom, patientType, productId);
  return simulatePatientPlan(sequence, plan, policy, random);
}

export function createPatientPlan(random, subfillRandom, startMonthRandom, patientType, productId) {
  if (patientType === 'both') {
    const draw = random();
    validateDraw(draw);
    patientType = draw < newPatientShare ? 'new' : 'continuing';
  }
  const startingMonth = selectStartMonth(startMonthRandom(), patientType, productId);
  const bracket = selectBracket(random(), productId);
  const schedule = createSubfillSchedule(bracket, subfillRandom, patientType, productId);
  return { startingMonth, bracket, schedule, patientType, productId };
}

export function simulatePatientPlan(sequence, plan, policy, random) {
  const { startingMonth, bracket, schedule, patientType, productId } = plan;
  policy ??= getDefaultVoucherPolicy(productId);
  const voucherPolicy = Object.freeze({ ...policy, eligibleCohortIds: Object.freeze([...policy.eligibleCohortIds]) });
  const fills = simulateYear(bracket, voucherPolicy, random, schedule, startingMonth.month, patientType, productId);
  const programSpendCents = fills.reduce((total, fill) => total + fill.voucherCostCents, 0);
  const voucherFillCount = fills.filter(fill => fill.filled && fill.voucherOffered).length;
  const outcome = fills[0].filled ? 'Filled' : 'Abandoned';
  return Object.freeze({ id: `Patient ${String(sequence).padStart(4, '0')}`, bracket, oopCents: schedule[0].initialOopCents, productId, patientType, startMonth: startingMonth.month, startMonthProbability: startingMonth.probability, maxFillsInYear: startingMonth.maxFillsInYear, outcome, fillCount: fills.filter(fill => fill.filled).length, fills, voucherPolicy, programSpendCents, voucherFillCount, annualSupportCapCents: getProduct(productId).annualBuydownCapCents, annualSupportRemainingCents: fills.at(-1).annualSupportAfterCents });
}

export function calculateRevenue(patient, wacCents = getProduct(patient.productId ?? DEFAULT_PRODUCT_ID).wacCents) {
  if (!Number.isSafeInteger(wacCents) || wacCents < 0) throw new RangeError('WAC must be nonnegative integer cents.');
  const revenueCents = wacCents * patient.fillCount;
  const gtnRatePercent = patient.bracket.gtnRatePercent;
  // Round GTN to cents for each completed fill so monthly and annual math agree.
  const gtnPerFillCents = Number((BigInt(wacCents) * BigInt(gtnRatePercent) + 50n) / 100n);
  const gtnDeductionCents = gtnPerFillCents * patient.fillCount;
  const netRevenueCents = revenueCents - gtnDeductionCents - patient.programSpendCents;
  const voucherFillCount = patient.voucherFillCount ?? patient.fills?.filter(fill => fill.filled && fill.voucherOffered).length ?? 0;
  const cogsPerFillCents = Number((BigInt(wacCents) + 50n) / 100n);
  const cogsCents = cogsPerFillCents * patient.fillCount;
  const tfPerVoucherFillCents = 650;
  const tfCents = tfPerVoucherFillCents * voucherFillCount;
  const netRevenueLessCogsTfCents = netRevenueCents - cogsCents - tfCents;
  if (!Number.isSafeInteger(netRevenueLessCogsTfCents)) throw new RangeError('Net revenue exceeds supported precision.');
  if (!Number.isSafeInteger(revenueCents) || !Number.isSafeInteger(netRevenueCents)) throw new RangeError('Revenue exceeds supported precision.');
  return Object.freeze({ wacCents, revenueCents, gtnRatePercent, gtnPerFillCents, gtnDeductionCents, programSpendCents: patient.programSpendCents, netRevenueCents, voucherFillCount, cogsPerFillCents, cogsCents, tfPerVoucherFillCents, tfCents, netRevenueLessCogsTfCents });
}
