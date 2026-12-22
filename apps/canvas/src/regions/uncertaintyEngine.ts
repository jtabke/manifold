/** Compiled Uncertainty & Affine Arithmetic Propagation Engine +
 * Reliability-Based Design Optimization (RBDO) for Manifold.
 *
 * Public facade re-exporting `uncertaintyCore.ts` (FOSM + Affine propagation,
 * high-precision normal CDF/inverse CDF, tolerance annotation parser) and
 * `uncertaintyRbdo.ts` (RBDO solver + Monte Carlo verification). */
export {
  normalCdf,
  normalInvCdf,
  parseToleranceAnnotation,
  propagateUncertainty,
  type GateDominantDriver,
  type InputUncertaintyDistribution,
  type InputUncertaintySpec,
  type ParsedToleranceAnnotation,
  type UncertainGateSummary,
  type UncertainQuantitySummary,
  type UncertaintyPropagationOptions,
  type UncertaintyPropagationResult,
  type VarianceContribution,
} from "./uncertaintyCore.ts";
export {
  solveReliableDesign,
  type RbdoMonteCarloSummary,
  type RbdoRequest,
  type RbdoResult,
  type RbdoVarChange,
} from "./uncertaintyRbdo.ts";
