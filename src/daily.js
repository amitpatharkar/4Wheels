import { VEHICLES, TIRES, WEATHERS } from './vehicles.js'

// ---------- Seeded random ----------
export function hashString(str)
{
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762
    for(let i = 0; i < str.length; i++)
    {
        const k = str.charCodeAt(i)
        h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
        h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
        h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
        h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
    return (h1 ^ h2 ^ h3 ^ h4) >>> 0
}

export function mulberry32(a)
{
    return function()
    {
        a |= 0
        a = a + 0x6D2B79F5 | 0
        let t = Math.imul(a ^ a >>> 15, 1 | a)
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
        return ((t ^ t >>> 14) >>> 0) / 4294967296
    }
}

export function makeRng(seed)
{
    const r = mulberry32(typeof seed === 'number' ? seed : hashString(String(seed)))
    return {
        next: r,
        range: (a, b) => a + (b - a) * r(),
        int: (a, b) => Math.floor(a + (b - a + 1) * r()),
        pick: (arr) => arr[Math.floor(r() * arr.length)],
        chance: (p) => r() < p
    }
}

// ---------- Day numbering (local time, like Wordle) ----------
const EPOCH = new Date(2026, 11, 1) // 1 Dec 2026 = puzzle #1

export function dayKey(date = new Date())
{
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, '0')
    const d = String(date.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
}

export function dayNumber(date = new Date())
{
    const local = new Date(date.getFullYear(), date.getMonth(), date.getDate())
    return Math.round((local - EPOCH) / 86400000) + 1
}

function vehicleForDay(date)
{
    const rng = makeRng('vehicle-' + dayKey(date))
    return Math.floor(rng.next() * VEHICLES.length)
}

// ---------- Track generators ----------
function catmullRom(points, closed, samplesPerSeg)
{
    const out = []
    const n = points.length
    const segs = closed ? n : n - 1
    const get = (i) => closed ? points[(i + n) % n] : points[Math.max(0, Math.min(n - 1, i))]
    for(let i = 0; i < segs; i++)
    {
        const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2)
        for(let j = 0; j < samplesPerSeg; j++)
        {
            const t = j / samplesPerSeg, t2 = t * t, t3 = t2 * t
            const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
            out.push({ x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) })
        }
    }
    if(!closed) out.push({ ...points[n - 1] })
    return out
}

function minRadius(pts, closed)
{
    let minR = Infinity
    const n = pts.length
    for(let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++)
    {
        const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n]
        const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ac = Math.hypot(c.x - a.x, c.z - a.z)
        const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x))
        if(cross > 1e-9) minR = Math.min(minR, ab * bc * ac / (2 * cross))
    }
    return minR
}

function smooth(pts, closed, iterations)
{
    let p = pts
    for(let k = 0; k < iterations; k++)
    {
        const n = p.length
        p = p.map((pt, i) =>
        {
            if(!closed && (i === 0 || i === n - 1)) return pt
            const a = p[(i - 1 + n) % n], b = p[(i + 1) % n]
            return { x: pt.x * 0.5 + (a.x + b.x) * 0.25, z: pt.z * 0.5 + (a.z + b.z) * 0.25 }
        })
    }
    return p
}

export function generateCircuit(rng, center, baseRadius)
{
    const count = rng.int(9, 13)
    const ctrl = []
    for(let i = 0; i < count; i++)
    {
        const a = (i / count) * Math.PI * 2 + rng.range(-0.18, 0.18)
        let r = baseRadius * rng.range(0.62, 1.18)
        if(rng.chance(0.22)) r *= 0.62 // occasional tight hairpin pocket
        ctrl.push({ x: center.x + Math.cos(a) * r * 1.15, z: center.z + Math.sin(a) * r * 0.95 })
    }
    let pts = catmullRom(ctrl, true, 24)
    let it = 0
    while(minRadius(pts, true) < 16 && it < 40) { pts = smooth(pts, true, 3); it++ }
    return pts
}

export function generateDriftCourse(rng, start, heading)
{
    // Alternating left/right arcs joined by short straights: a flowing "touge" section
    const pts = [{ x: start.x, z: start.z }]
    let x = start.x, z = start.z, h = heading
    const step = 3
    const straight = (len) =>
    {
        for(let s = 0; s < len; s += step) { x += Math.sin(h) * step; z += Math.cos(h) * step; pts.push({ x, z }) }
    }
    straight(40)
    let dir = rng.chance(0.5) ? 1 : -1
    const bends = rng.int(4, 6)
    for(let b = 0; b < bends; b++)
    {
        const radius = rng.range(24, 42)
        const angle = rng.range(0.9, 1.7) * (b === 0 ? 0.7 : 1)
        const arcLen = radius * angle
        for(let s = 0; s < arcLen; s += step)
        {
            h += dir * step / radius
            x += Math.sin(h) * step
            z += Math.cos(h) * step
            pts.push({ x, z })
        }
        straight(rng.range(12, 30))
        dir *= -1
        // keep the course heading roughly "down the valley"
        if(Math.abs(h - heading) > 1.2) dir = - Math.sign(h - heading)
    }
    straight(40)
    return pts
}

// ---------- The daily puzzle ----------
export function createDaily({ date = new Date(), seed = null } = {})
{
    const practice = seed !== null
    const key = practice ? 'practice-' + seed : dayKey(date)
    const rng = makeRng('4wheels-' + key)

    let vIndex
    if(practice) vIndex = Math.floor(rng.next() * VEHICLES.length)
    else
    {
        vIndex = vehicleForDay(date)
        const y = new Date(date); y.setDate(y.getDate() - 1)
        if(vIndex === vehicleForDay(y)) vIndex = (vIndex + 1 + Math.floor(makeRng('reroll-' + key).next() * (VEHICLES.length - 1))) % VEHICLES.length
    }
    const vehicle = VEHICLES[vIndex]
    const tire = rng.pick(TIRES)
    const weather = rng.pick(WEATHERS)
    const timeOfDay = rng.pick(['morning', 'noon', 'afternoon', 'sunset'])

    const dragDistance = rng.pick([201, 201, 305, 402])
    const brakeKmh = rng.pick([60, 70, 80, 90, 100, 110])
    const slalom = { cones: rng.int(7, 10), spacing: Math.round(rng.range(14, 21)), offset: +rng.range(0, 2.2).toFixed(1) }
    const skidpad = { radius: Math.round(rng.range(20, 38)) }
    const jump = { angle: +rng.range(11, 19).toFixed(1), height: +rng.range(1.3, 2.4).toFixed(1), runup: Math.round(rng.range(110, 170)) }
    const hill = { gradient: +rng.range(0.16, 0.32).toFixed(2), length: Math.round(rng.range(120, 170)), surface: rng.pick(['gravel', 'asphalt', 'dirt']) }
    const parking = { type: rng.pick(['reverse-bay', 'parallel', 'angled']), gap: +rng.range(0.7, 1.5).toFixed(2), angle: Math.round(rng.range(40, 60)) }

    const circuit = generateCircuit(rng, { x: 0, z: -430 }, rng.range(125, 160))
    const drift = generateDriftCourse(rng, { x: -420, z: -110 }, 0)

    return {
        key,
        practice,
        number: practice ? 0 : dayNumber(date),
        date: dayKey(date),
        vehicleId: vehicle.id,
        tire,
        weather,
        timeOfDay,
        gripMul: (weather.wet ? tire.wetMu : tire.mu) * weather.grip,
        activities: {
            drag: { distance: dragDistance },
            brake: { targetKmh: brakeKmh, margin: +rng.range(6, 16).toFixed(1) },
            slalom,
            skidpad,
            drift: { points: drift, width: 16 },
            jump,
            hill,
            circuit: { points: circuit, width: 13 },
            parking
        }
    }
}
