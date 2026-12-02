// Tyre model: Pacejka "Magic Formula" shape with combined slip.
//
//   F = D · sin( C · atan( B · s ) )
//
// We work in *normalised* slip: s = 1 is the peak of the curve. Longitudinal slip
// ratio κ and lateral slip angle α are each normalised by their peak value and
// combined into one resultant slip s = √(sκ² + sα²). The resultant force is then
// split back along the slip direction (the "similarity" combined-slip method).
// This produces the friction-circle behaviour real tyres have: a tyre that is
// spinning or locked has very little lateral grip left, and vice-versa.

export const KAPPA_PEAK = 0.11 // slip ratio at peak longitudinal force (~11 %)
export const ALPHA_PEAK = 0.15 // tan(slip angle) at peak lateral force (~8.5°)

const CX = 1.45
const CY = 1.35
const BX = Math.tan(Math.PI / (2 * CX))
const BY = Math.tan(Math.PI / (2 * CY))

// Initial slope of the normalised longitudinal curve: dF/dκ at κ = 0, per unit μ·Fz
export const TIRE_SLOPE_X = CX * BX / KAPPA_PEAK

export function magicCurve(s, B, C)
{
    return Math.sin(C * Math.atan(B * s))
}

// Normalised force as a function of normalised slip, used by UI graphs too
export function longitudinalCurve(s) { return magicCurve(s, BX, CX) }
export function lateralCurve(s) { return magicCurve(s, BY, CY) }

// Load sensitivity: the friction coefficient falls as vertical load increases.
// This is why weight transfer reduces the total grip of an axle, and why
// anti-roll bars change the handling balance.
export function loadSensitiveMu(mu, Fz, FzNominal)
{
    const ratio = Fz / FzNominal
    return mu * Math.min(1.15, Math.max(0.6, 1.08 - 0.08 * ratio))
}

// Returns forces in the tyre frame: fx forward, fy towards the right.
export function combinedSlip(kappa, tanAlpha, Fz, mu, out)
{
    const sx = kappa / KAPPA_PEAK
    const sy = tanAlpha / ALPHA_PEAK
    const s = Math.hypot(sx, sy)
    if(s < 1e-6 || Fz <= 0)
    {
        out.fx = 0
        out.fy = 0
        out.usage = 0
        return out
    }
    const fx = longitudinalCurve(s)
    const fy = lateralCurve(s)
    out.fx = mu * Fz * fx * (sx / s)
    out.fy = - mu * Fz * fy * (sy / s) // lateral force opposes lateral sliding
    out.usage = s
    return out
}
