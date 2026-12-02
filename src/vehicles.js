// Vehicle database. All values are in SI units (kg, m, N·m, N/m, N·s/m, rad).
// The numbers are modelled on real vehicle classes so the simulation behaves
// like the real thing: torque curves, gear ratios, weight distribution, CoG height,
// ride frequency, aero coefficients and differential types all matter.

export const VEHICLES = [
    {
        id: 'hatch',
        model: 'hatchback-sports',
        name: 'Sparrow GTi',
        category: 'Hot hatch',
        body: 'hatch',
        color: 0x3fbf74,
        accent: 0x1d1d22,
        layout: 'FWD',
        mass: 1290,
        wheelbase: 2.62,
        trackF: 1.55, trackR: 1.52,
        cgHeight: 0.52,
        frontWeight: 0.61,
        dims: { length: 4.25, width: 1.80, height: 1.45 },
        engine: {
            type: 'ice', label: '2.0 L turbo I4', cylinders: 4,
            idle: 900, redline: 6600, limiter: 6800, launch: 3200,
            curve: [[800, 180], [1600, 330], [2000, 370], [4800, 370], [5600, 345], [6400, 300], [6800, 275]],
            inertia: 0.16, friction: 28, turbo: { lag: 0.55, base: 0.62, spool: 1900 }
        },
        gearbox: { ratios: [3.46, 2.13, 1.52, 1.16, 0.95, 0.80], reverse: 3.2, final: 3.9, shiftTime: 0.18, efficiency: 0.91 },
        diff: { front: 'open', rear: 'open', centerSplit: 1 },
        tire: { radius: 0.32, width: 0.235, mu: 1.0, inertia: 1.1 },
        suspension: { rest: 0.34, freqF: 1.75, freqR: 1.95, zeta: 0.42, arbF: 18000, arbR: 22000 },
        brakes: { torque: 9000, bias: 0.68, handbrake: 2600 },
        aero: { Cd: 0.33, area: 2.2, ClF: 0.02, ClR: 0.04 },
        steer: { lock: 0.62, speedFalloff: 24 },
        description: 'Light, eager and front-driven. Strong under braking, but heavy throttle in tight corners lifts the inside wheel and causes understeer.'
    },
    {
        id: 'roadster',
        model: 'race',
        name: 'Kestrel F4',
        category: 'Open-wheel racer',
        body: 'roadster',
        color: 0xe8513b,
        accent: 0xf2f2ee,
        layout: 'RWD',
        mass: 640,
        wheelbase: 2.7,
        trackF: 1.52, trackR: 1.46,
        cgHeight: 0.3,
        frontWeight: 0.42,
        dims: { length: 4.1, width: 1.8, height: 1.0 },
        engine: {
            type: 'ice', label: '2.0 L NA I4', cylinders: 4,
            idle: 850, redline: 7300, limiter: 7500, launch: 3400,
            curve: [[800, 130], [2000, 170], [3500, 192], [4600, 203], [6000, 205], [7000, 188], [7500, 172]],
            inertia: 0.13, friction: 22
        },
        gearbox: { ratios: [3.76, 2.27, 1.65, 1.26, 1.00, 0.84], reverse: 3.6, final: 3.91, shiftTime: 0.15, efficiency: 0.92 },
        diff: { front: 'open', rear: 'lsd', centerSplit: 0, lsd: 40 },
        tire: { radius: 0.3, width: 0.26, mu: 1.12, inertia: 0.8 },
        suspension: { rest: 0.16, freqF: 2.8, freqR: 3.0, zeta: 0.5, arbF: 16000, arbR: 9000 },
        brakes: { torque: 5400, bias: 0.58, handbrake: 1800 },
        aero: { Cd: 0.75, area: 1.15, ClF: 0.75, ClR: 1.05 },
        steer: { lock: 0.42, speedFalloff: 36 },
        description: 'A 640 kg open-wheeler: a modest 2.0 L engine, but huge power-to-weight, wings and grippy tyres. Grip grows with speed as the downforce builds; at low speed it is light and twitchy.'
    },
    {
        id: 'rally',
        model: 'sedan-sports',
        name: 'Gravel Fox',
        category: 'AWD rally car',
        body: 'rally',
        color: 0xf0603e,
        accent: 0x1a3a8f,
        layout: 'AWD',
        mass: 1390,
        wheelbase: 2.57,
        trackF: 1.53, trackR: 1.53,
        cgHeight: 0.53,
        frontWeight: 0.58,
        dims: { length: 4.12, width: 1.80, height: 1.46 },
        engine: {
            type: 'ice', label: '2.0 L turbo flat-4', cylinders: 4,
            idle: 1000, redline: 7000, limiter: 7200, launch: 4200,
            curve: [[900, 190], [2200, 380], [3000, 430], [5200, 430], [6200, 380], [7000, 320], [7300, 300]],
            inertia: 0.15, friction: 30, turbo: { lag: 0.7, base: 0.55, spool: 2600 }
        },
        gearbox: { ratios: [3.30, 2.12, 1.55, 1.21, 0.98, 0.80], reverse: 3.4, final: 4.1, shiftTime: 0.12, efficiency: 0.89 },
        diff: { front: 'lsd', rear: 'lsd', centerSplit: 0.42, lsd: 45, center: 25 },
        tire: { radius: 0.33, width: 0.225, mu: 1.02, inertia: 1.15 },
        suspension: { rest: 0.40, freqF: 1.5, freqR: 1.6, zeta: 0.38, arbF: 14000, arbR: 12000 },
        brakes: { torque: 9400, bias: 0.62, handbrake: 3200 },
        aero: { Cd: 0.36, area: 2.2, ClF: 0.06, ClR: 0.10 },
        steer: { lock: 0.66, speedFalloff: 26 },
        description: 'All-wheel drive with a rear-biased centre split and two limited-slip diffs. Unbeatable traction off the line, flicks into drifts on lift-off.'
    },
    {
        id: 'muscle',
        model: 'sedan',
        name: 'Bullhorn V8',
        category: 'American muscle',
        body: 'muscle',
        color: 0xea6a45,
        accent: 0xf4f1e6,
        layout: 'RWD',
        mass: 1720,
        wheelbase: 2.72,
        trackF: 1.58, trackR: 1.60,
        cgHeight: 0.55,
        frontWeight: 0.55,
        dims: { length: 4.80, width: 1.92, height: 1.38 },
        engine: {
            type: 'ice', label: '6.2 L NA V8', cylinders: 8,
            idle: 700, redline: 6200, limiter: 6400, launch: 2600,
            curve: [[600, 360], [1500, 470], [2500, 540], [4000, 590], [5000, 575], [5800, 520], [6400, 460]],
            inertia: 0.24, friction: 40
        },
        gearbox: { ratios: [2.97, 2.07, 1.43, 1.00, 0.84], reverse: 2.9, final: 3.55, shiftTime: 0.24, efficiency: 0.90 },
        diff: { front: 'open', rear: 'open', centerSplit: 0 },
        tire: { radius: 0.34, width: 0.275, mu: 0.98, inertia: 1.4 },
        suspension: { rest: 0.33, freqF: 1.5, freqR: 1.6, zeta: 0.33, arbF: 16000, arbR: 9000 },
        brakes: { torque: 10500, bias: 0.64, handbrake: 2600 },
        aero: { Cd: 0.38, area: 2.3, ClF: 0.0, ClR: 0.03 },
        steer: { lock: 0.58, speedFalloff: 22 },
        description: 'Huge torque, an open differential and a nose-heavy chassis. Feed the throttle in gently or the inside rear tyre turns into smoke.'
    },
    {
        id: 'pickup',
        model: 'truck',
        name: 'Mule 4x4',
        category: 'Diesel pickup',
        body: 'pickup',
        color: 0x3fae6c,
        accent: 0x2b2b2b,
        layout: 'AWD',
        mass: 2150,
        wheelbase: 3.22,
        trackF: 1.68, trackR: 1.68,
        cgHeight: 0.78,
        frontWeight: 0.56,
        dims: { length: 5.35, width: 1.95, height: 1.85 },
        engine: {
            type: 'ice', label: '3.0 L turbo-diesel I6', cylinders: 6,
            idle: 750, redline: 4200, limiter: 4400, launch: 1800,
            curve: [[700, 380], [1300, 640], [1600, 720], [2800, 720], [3500, 590], [4000, 500], [4400, 430]],
            inertia: 0.32, friction: 45, turbo: { lag: 0.85, base: 0.6, spool: 1400 }
        },
        gearbox: { ratios: [4.70, 2.99, 2.15, 1.68, 1.27, 1.00], reverse: 4.2, final: 3.73, shiftTime: 0.3, efficiency: 0.88 },
        diff: { front: 'open', rear: 'locked', centerSplit: 0.5, center: 60 },
        tire: { radius: 0.39, width: 0.265, mu: 0.92, inertia: 2.4 },
        suspension: { rest: 0.46, freqF: 1.3, freqR: 1.45, zeta: 0.32, arbF: 15000, arbR: 6000 },
        brakes: { torque: 13500, bias: 0.66, handbrake: 3600 },
        aero: { Cd: 0.45, area: 3.3, ClF: -0.02, ClR: -0.02 },
        steer: { lock: 0.6, speedFalloff: 20 },
        description: 'Two tonnes, a tall centre of gravity and a locked rear axle. Diesel torque pulls up any hill, but weight transfer makes it roll and push in fast corners.'
    },
    {
        id: 'ev',
        model: 'suv-luxury',
        name: 'Volt Arrow',
        category: 'Dual-motor EV',
        body: 'sedan',
        color: 0xf6b83c,
        accent: 0x18a0b8,
        layout: 'AWD',
        mass: 2060,
        wheelbase: 2.88,
        trackF: 1.60, trackR: 1.60,
        cgHeight: 0.46,
        frontWeight: 0.48,
        dims: { length: 4.70, width: 1.88, height: 1.44 },
        engine: {
            type: 'ev', label: 'Dual PMSM motors', cylinders: 0,
            idle: 0, redline: 17000, limiter: 17500, launch: 0,
            peakTorque: 640, power: 330000,
            inertia: 0.06, friction: 6, regen: 0.18
        },
        gearbox: { ratios: [1.0], reverse: 1.0, final: 9.0, shiftTime: 0, efficiency: 0.96 },
        diff: { front: 'open', rear: 'open', centerSplit: 0.45, center: 40 },
        tire: { radius: 0.34, width: 0.245, mu: 1.0, inertia: 1.3 },
        suspension: { rest: 0.34, freqF: 1.55, freqR: 1.7, zeta: 0.38, arbF: 18000, arbR: 14000 },
        brakes: { torque: 12500, bias: 0.62, handbrake: 3000 },
        aero: { Cd: 0.23, area: 2.3, ClF: 0.02, ClR: 0.03 },
        steer: { lock: 0.6, speedFalloff: 24 },
        description: 'Instant motor torque, a single-speed reduction gear and a battery slung low in the floor. Brutal off the line, heavy in the corners.'
    },
    {
        id: 'super',
        model: 'race-future',
        name: 'Apex Mid',
        category: 'Mid-engine supercar',
        body: 'super',
        color: 0x4c6fe0,
        accent: 0x141416,
        layout: 'RWD',
        mass: 1480,
        wheelbase: 2.65,
        trackF: 1.66, trackR: 1.62,
        cgHeight: 0.44,
        frontWeight: 0.42,
        dims: { length: 4.55, width: 1.95, height: 1.18 },
        engine: {
            type: 'ice', label: '4.0 L twin-turbo V8', cylinders: 8,
            idle: 1000, redline: 8000, limiter: 8200, launch: 4000,
            curve: [[900, 330], [2000, 560], [3000, 740], [6000, 760], [7000, 690], [7800, 610], [8200, 570]],
            inertia: 0.18, friction: 35, turbo: { lag: 0.45, base: 0.6, spool: 2400 }
        },
        gearbox: { ratios: [3.40, 2.38, 1.80, 1.40, 1.12, 0.92, 0.75], reverse: 3.2, final: 3.7, shiftTime: 0.08, efficiency: 0.92 },
        diff: { front: 'open', rear: 'lsd', centerSplit: 0, lsd: 50 },
        tire: { radius: 0.345, width: 0.305, mu: 1.1, inertia: 1.35 },
        suspension: { rest: 0.28, freqF: 2.3, freqR: 2.5, zeta: 0.45, arbF: 26000, arbR: 18000 },
        brakes: { torque: 13000, bias: 0.6, handbrake: 2600 },
        aero: { Cd: 0.34, area: 1.95, ClF: 0.32, ClR: 0.55 },
        steer: { lock: 0.58, speedFalloff: 30 },
        description: 'Rear-mid engine, rear-wheel drive, real downforce. Grip rises with speed. Too much throttle out of a slow corner and the rear will step out.'
    }
]

export const TIRES = [
    { id: 'eco', name: 'Eco touring', mu: 0.88, wetMu: 0.82, note: 'Hard compound, low rolling resistance, modest grip.' },
    { id: 'street', name: 'Street all-season', mu: 1.0, wetMu: 0.86, note: 'Balanced dry and wet grip.' },
    { id: 'sport', name: 'Sport summer', mu: 1.1, wetMu: 0.84, note: 'Softer compound, more dry grip.' },
    { id: 'semi', name: 'Semi-slick', mu: 1.22, wetMu: 0.7, note: 'Track rubber: huge dry grip, poor when wet.' }
]

export const WEATHERS = [
    { id: 'sunny', name: 'Sunny', icon: '☀️', grip: 1.0, wet: false, fog: 0.0012, rain: 0 },
    { id: 'cloudy', name: 'Overcast', icon: '☁️', grip: 0.98, wet: false, fog: 0.0018, rain: 0 },
    { id: 'rain', name: 'Rain', icon: '🌧️', grip: 0.78, wet: true, fog: 0.003, rain: 1 },
    { id: 'drizzle', name: 'Drizzle', icon: '🌦️', grip: 0.88, wet: true, fog: 0.0024, rain: 0.4 },
    { id: 'hot', name: 'Heatwave', icon: '🔥', grip: 0.95, wet: false, fog: 0.001, rain: 0 }
]

export const SURFACES = {
    asphalt: { id: 'asphalt', name: 'Asphalt', mu: 1.0, crr: 0.013, dust: 0 },
    concrete: { id: 'concrete', name: 'Concrete', mu: 0.97, crr: 0.012, dust: 0 },
    gravel: { id: 'gravel', name: 'Gravel', mu: 0.68, crr: 0.03, dust: 1 },
    grass: { id: 'grass', name: 'Grass', mu: 0.55, crr: 0.06, dust: 0.6 },
    dirt: { id: 'dirt', name: 'Dirt', mu: 0.62, crr: 0.04, dust: 1 }
}

export function getVehicle(id)
{
    return VEHICLES.find((v) => v.id === id) || VEHICLES[0]
}

// Peak power and torque from the torque curve (or EV params)
export function vehicleStats(spec)
{
    const e = spec.engine
    if(e.type === 'ev')
    {
        return { power: e.power, torque: e.peakTorque, powerRpm: Math.round(e.power / e.peakTorque * 60 / (2 * Math.PI)) }
    }
    let best = { power: 0, torque: 0, powerRpm: 0, torqueRpm: 0 }
    for(let rpm = e.idle; rpm <= e.limiter; rpm += 50)
    {
        const t = torqueAt(e, rpm)
        const p = t * rpm * 2 * Math.PI / 60
        if(p > best.power) { best.power = p; best.powerRpm = rpm }
        if(t > best.torque) { best.torque = t; best.torqueRpm = rpm }
    }
    return best
}

// Full-load torque at an engine speed (linear interpolation of the curve)
export function torqueAt(engine, rpm)
{
    if(engine.type === 'ev')
    {
        const w = Math.max(1, rpm * 2 * Math.PI / 60)
        if(rpm > engine.limiter) return 0
        return Math.min(engine.peakTorque, engine.power / w)
    }
    const c = engine.curve
    if(rpm <= c[0][0]) return c[0][1] * Math.max(0, rpm / c[0][0])
    for(let i = 1; i < c.length; i++)
    {
        if(rpm <= c[i][0])
        {
            const t = (rpm - c[i - 1][0]) / (c[i][0] - c[i - 1][0])
            return c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t
        }
    }
    return c[c.length - 1][1]
}
