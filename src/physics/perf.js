// Quasi-steady-state "point mass" performance model - the classic method race
// engineers use for lap-time simulation. Used to compute fair, physics-based
// par times for each day's car, tyres, weather and track.
//
//   • Max cornering speed from curvature:  v² · κ = μ · (g + downforce/m)
//   • Forward pass: accelerate with min(engine force in best gear, traction limit)
//     minus drag, rolling resistance and gravity on grades, inside the friction ellipse.
//   • Backward pass: braking limited by tyre grip.

import { torqueAt } from '../vehicles.js'
import { arcadeParams } from './arcade.js'

const G = 9.81
const RHO = 1.225

export function perfModel(spec, gripMul = 1, surfaceMu = 1, crr = 0.013, mode = 'sim')
{
    if(mode === 'arcade') return arcadePerfModel(spec, gripMul, surfaceMu, crr)
    const m = spec.mass
    const r = spec.tire.radius
    const L = spec.wheelbase
    const h = spec.cgHeight
    const mu = spec.tire.mu * gripMul * surfaceMu * 0.96 // load sensitivity average
    const e = spec.engine
    const gb = spec.gearbox
    const CdA = spec.aero.Cd * spec.aero.area
    const ClA = (spec.aero.ClF + spec.aero.ClR) * spec.aero.area
    const fw = spec.frontWeight

    function engineForce(v)
    {
        let best = 0, bestGear = 1
        const n = gb.ratios.length
        for(let g = 0; g < n; g++)
        {
            const ratio = gb.ratios[g] * gb.final
            let rpm = v / r * ratio * 60 / (2 * Math.PI)
            if(rpm > e.limiter) continue
            let eff = 1
            if(e.type !== 'ev' && rpm < e.launch) { rpm = e.launch; eff = 0.9 }
            const T = torqueAt(e, rpm) * eff
            const F = T * ratio * gb.efficiency / r
            if(F > best) { best = F; bestGear = g }
        }
        return { F: best, gear: bestGear }
    }

    function massEff(gear)
    {
        const ratio = gb.ratios[gear] * gb.final
        return m + (4 * spec.tire.inertia + e.inertia * ratio * ratio) / (r * r)
    }

    function downforce(v) { return 0.5 * RHO * ClA * v * v }

    function tractionLimit(v, gradeCos = 1)
    {
        const W = m * G * gradeCos + downforce(v)
        if(spec.layout === 'AWD') return mu * W
        if(spec.layout === 'RWD') return mu * W * (1 - fw) / Math.max(0.3, 1 - mu * h / L)
        return mu * W * fw / (1 + mu * h / L)
    }

    // Cornering grip is reduced by lateral load transfer (tyre load sensitivity grows with
    // μ·h/track) and by a locked differential, which fights the car's rotation (understeer).
    const track = (spec.trackF + spec.trackR) / 2
    const latFactor = 0.95 * (1 - 0.12 * mu * h / track) * (spec.diff.rear === 'locked' || spec.diff.front === 'locked' ? 0.9 : 1)
    function latLimit(v) { return mu * (G + downforce(v) / m) * latFactor }
    function brakeLimit(v) { return mu * (G + downforce(v) / m) * 0.93 + 0.5 * RHO * CdA * v * v / m }

    function cornerSpeed(kappa)
    {
        const k = Math.abs(kappa)
        if(k < 1e-5) return 999
        const c = 0.5 * RHO * ClA / m
        const den = k - mu * latFactor * c
        if(den <= 0) return 999
        return Math.sqrt(mu * latFactor * G / den)
    }

    // Longitudinal acceleration available at speed v with lateral demand aLat
    function accel(v, aLat = 0, grade = 0)
    {
        const ef = engineForce(Math.max(v, 0.5))
        const cosG = Math.cos(Math.atan(grade)), sinG = Math.sin(Math.atan(grade))
        let F = Math.min(ef.F, tractionLimit(v, cosG))
        const latMax = latLimit(v)
        const ratio = Math.min(1, Math.abs(aLat) / latMax)
        F *= Math.sqrt(Math.max(0, 1 - ratio * ratio))
        const resist = 0.5 * RHO * CdA * v * v + crr * m * G * cosG + m * G * sinG
        return (F - resist) / massEff(ef.gear)
    }

    return { m, mu, engineForce, tractionLimit, latLimit, brakeLimit, cornerSpeed, accel }
}

// Resample a polyline to roughly uniform spacing and compute curvature + grade
export function preparePath(points, { closed = false, step = 2 } = {})
{
    const pts = []
    const n = points.length
    const segs = closed ? n : n - 1
    for(let i = 0; i < segs; i++)
    {
        const a = points[i], b = points[(i + 1) % n]
        const len = Math.hypot(b.x - a.x, b.z - a.z)
        const k = Math.max(1, Math.round(len / step))
        for(let j = 0; j < k; j++)
        {
            const t = j / k
            pts.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t })
        }
    }
    if(!closed) pts.push({ ...points[n - 1], y: points[n - 1].y || 0 })
    const m = pts.length
    const out = []
    for(let i = 0; i < m; i++)
    {
        const p0 = pts[closed ? (i - 1 + m) % m : Math.max(0, i - 1)]
        const p1 = pts[i]
        const p2 = pts[closed ? (i + 1) % m : Math.min(m - 1, i + 1)]
        // Curvature = 1 / circumradius
        const a = Math.hypot(p1.x - p0.x, p1.z - p0.z)
        const b = Math.hypot(p2.x - p1.x, p2.z - p1.z)
        const c = Math.hypot(p2.x - p0.x, p2.z - p0.z)
        const cross = (p1.x - p0.x) * (p2.z - p0.z) - (p1.z - p0.z) * (p2.x - p0.x)
        const kappa = a * b * c > 1e-9 ? 2 * cross / (a * b * c) : 0
        const ds = closed || i < m - 1 ? Math.hypot(p2.x - p1.x, p2.z - p1.z) : 0
        const grade = ds > 1e-6 ? ((p2.y - p1.y) / ds) : 0
        out.push({ x: p1.x, z: p1.z, kappa, ds, grade })
    }
    return out
}

// Ideal time along a path. Returns { time, vMax, vProfile }
export function simulatePath(model, path, { closed = false, vStart = 0, vEndMax = 999, laps = 1 } = {})
{
    const n = path.length
    const vLim = path.map((p) => model.cornerSpeed(p.kappa))
    const v = new Array(n).fill(0)

    const forward = (v0) =>
    {
        v[0] = Math.min(vLim[0], v0)
        for(let i = 0; i < n - 1; i++)
        {
            const p = path[i]
            const aLat = v[i] * v[i] * Math.abs(p.kappa)
            const a = model.accel(v[i], aLat, p.grade)
            const vn = Math.sqrt(Math.max(0, v[i] * v[i] + 2 * a * p.ds))
            v[i + 1] = Math.min(vLim[i + 1], vn)
        }
    }
    const backward = () =>
    {
        if(!closed) v[n - 1] = Math.min(v[n - 1], vEndMax)
        for(let i = n - 2; i >= 0; i--)
        {
            const p = path[i]
            const aLat = v[i + 1] * v[i + 1] * Math.abs(p.kappa)
            const lat = Math.min(1, aLat / model.latLimit(v[i + 1]))
            const aB = model.brakeLimit(v[i + 1]) * Math.sqrt(Math.max(0, 1 - lat * lat))
            const vb = Math.sqrt(v[i + 1] * v[i + 1] + 2 * aB * p.ds)
            if(vb < v[i]) v[i] = vb
        }
    }

    forward(vStart)
    if(closed)
    {
        // flying lap: iterate so the start speed matches the end speed
        for(let k = 0; k < 2; k++) { backward(); forward(v[n - 1]) }
    }
    backward()
    if(!closed) v[0] = Math.min(v[0], Math.max(vStart, 0))
    let time = 0
    let vMax = 0
    for(let i = 0; i < n - 1; i++)
    {
        const vm = Math.max(0.5, (v[i] + v[i + 1]) / 2)
        time += path[i].ds / vm
        vMax = Math.max(vMax, v[i])
    }
    if(closed) time += path[n - 1].ds / Math.max(0.5, (v[n - 1] + v[0]) / 2)
    return { time: time * laps, vMax, vProfile: v }
}

// Straight-line run (drag, approach to a ramp, braking test)
export function straightRun(model, distance, { grade = 0, vStart = 0 } = {})
{
    const pts = [{ x: 0, z: 0, y: 0 }, { x: distance, z: 0, y: distance * grade }]
    const path = preparePath(pts, { step: 1 })
    return simulatePath(model, path, { vStart })
}

// Minimum-curvature racing line: start on the centreline and repeatedly pull each
// point towards the midpoint of its neighbours (which straightens the path), while
// keeping it within ±halfWidth of the centreline. Approximates the classic
// outside-inside-outside line used by lap-time simulators.
export function racingLine(points, halfWidth, { closed = true, iterations = 600 } = {})
{
    const n = points.length
    const normals = points.map((p, i) =>
    {
        const a = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]
        const b = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]
        const tx = b.x - a.x, tz = b.z - a.z
        const l = Math.hypot(tx, tz) || 1
        return { x: - tz / l, z: tx / l }
    })
    const d = new Float64Array(n)
    const P = (i) => ({ x: points[i].x + normals[i].x * d[i], z: points[i].z + normals[i].z * d[i] })
    for(let it = 0; it < iterations; it++)
    {
        for(let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++)
        {
            const a = P((i - 1 + n) % n), b = P((i + 1) % n)
            const mx = (a.x + b.x) / 2 - points[i].x, mz = (a.z + b.z) / 2 - points[i].z
            const target = mx * normals[i].x + mz * normals[i].z
            d[i] = Math.max(- halfWidth, Math.min(halfWidth, d[i] + (target - d[i]) * 0.6))
        }
    }
    return points.map((_, i) => P(i))
}

// Performance envelope of the arcade driving model (same forces as ArcadeVehicle),
// so par times stay fair when that model is active.
export function arcadePerfModel(spec, gripMul = 1, surfaceMu = 1, crr = 0.013)
{
    const m = spec.mass
    const params = arcadeParams(spec)
    const grip = Math.max(0.75, Math.min(1.3, spec.tire.mu * gripMul)) * surfaceMu
    const CdA = spec.aero.Cd * spec.aero.area
    const latG = 1.35 * grip // measured arcade limit ≈ 1.55 g; par leaves room for human lines
    const mu = grip * 0.95
    const engineForce = (v) => ({ F: Math.min(m * params.accel0, params.power * 0.85 / Math.max(1, v)), gear: 0 })
    const latLimit = () => latG * G
    const brakeLimit = (v) => Math.min(1.05, 0.95 * grip) * G + 0.5 * RHO * CdA * v * v / m
    const cornerSpeed = (kappa) => { const k = Math.abs(kappa); return k < 1e-5 ? 999 : Math.sqrt(latG * G / k) }
    const accel = (v, aLat = 0, grade = 0) =>
    {
        const ratio = Math.min(1, Math.abs(aLat) / latLimit())
        const F = engineForce(v).F * Math.sqrt(Math.max(0, 1 - ratio * ratio))
        const sinG = Math.sin(Math.atan(grade)), cosG = Math.cos(Math.atan(grade))
        return (F - 0.5 * RHO * CdA * v * v - (0.012 + crr) * m * G * cosG - m * G * sinG) / m
    }
    return { m, mu, engineForce, tractionLimit: () => Infinity, latLimit, brakeLimit, cornerSpeed, accel }
}
