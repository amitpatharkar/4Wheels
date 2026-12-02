import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { assets } from '../assets.js'
import { toon } from './toon.js'

// Procedural low-poly car models. Body frame matches the physics body:
// +X right, +Y up, -Z forward. groundY = ground height at rest in that frame.
const STYLE = {
    hatch:    { lower: 0.52, cabinH: 0.56, cabinLen: 0.56, cabinZ: 0.06, cabinW: 0.86, hoodSlope: 0.12, tail: 'hatch' },
    roadster: { lower: 0.46, cabinH: 0.34, cabinLen: 0.3, cabinZ: 0.12, cabinW: 0.8, hoodSlope: 0.06, tail: 'sport', open: true },
    rally:    { lower: 0.54, cabinH: 0.55, cabinLen: 0.5, cabinZ: 0.04, cabinW: 0.86, hoodSlope: 0.1, tail: 'wing', rally: true },
    muscle:   { lower: 0.5, cabinH: 0.44, cabinLen: 0.42, cabinZ: 0.08, cabinW: 0.84, hoodSlope: 0.04, tail: 'sedan', scoop: true, stripes: true },
    pickup:   { lower: 0.72, cabinH: 0.62, cabinLen: 0.3, cabinZ: -0.1, cabinW: 0.9, hoodSlope: 0.05, tail: 'bed' },
    sedan:    { lower: 0.5, cabinH: 0.5, cabinLen: 0.52, cabinZ: 0.04, cabinW: 0.86, hoodSlope: 0.08, tail: 'sedan', ev: true },
    super:    { lower: 0.42, cabinH: 0.36, cabinLen: 0.4, cabinZ: -0.04, cabinW: 0.8, hoodSlope: 0.03, tail: 'wing', low: true }
}

// Toy-style cars from Kenney's Car Kit (CC0). The body is scaled to the car's real
// length; the four wheel nodes are re-parented under pivots driven by the physics
// (steer angle, spin, suspension travel). Wheels are drawn a little larger than the
// physical tyre radius for the chunky toy look, sitting on the ground at rest.
const toonCache = new Map()
function toonFrom(m)
{
    if(!toonCache.has(m.uuid)) toonCache.set(m.uuid, toon({ map: m.map || null, color: m.color ? m.color.clone() : 0xffffff }))
    return toonCache.get(m.uuid)
}

const WHEEL_NODES = ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right']

function createGlbCar(spec, sim, source)
{
    const root = new THREE.Group()
    const model = source.clone(true)
    const bodyNode = model.getObjectByName('body') || model
    const bb = new THREE.Box3().setFromObject(bodyNode)
    const s = spec.dims.length / (bb.max.z - bb.min.z)
    const holder = new THREE.Group()
    holder.rotation.y = Math.PI // Kenney models face +Z, the physics body faces -Z
    holder.scale.setScalar(s)
    holder.position.y = sim.groundLocalY
    holder.position.z = - (bb.max.z + bb.min.z) / 2 * s
    holder.add(model)
    root.add(holder)
    model.traverse((o) =>
    {
        if(!o.isMesh) return
        o.castShadow = true
        o.receiveShadow = true
        o.material = toonFrom(o.material)
    })
    const lenRest = - sim.groundLocalY - sim.r
    const wheels = WHEEL_NODES.map((name, i) =>
    {
        const node = model.getObjectByName(name)
        if(!node) return null
        const pivot = new THREE.Group()
        pivot.rotation.order = 'YXZ'
        pivot.position.copy(node.position)
        node.parent.add(pivot)
        pivot.add(node)
        node.position.set(0, 0, 0)
        return { pivot, node, baseY: pivot.position.y, sim: sim.wheels[i] }
    }).filter(Boolean)

    // Brake lights: small emissive pads at the tail
    const tailMat = new THREE.MeshBasicMaterial({ color: 0x5a0a0a })
    for(const side of [-1, 1])
    {
        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.02), tailMat)
        pad.position.set(side * (bb.max.x - 0.12) * s * 0.85, sim.groundLocalY + (bb.max.y * 0.45) * s, (bb.max.z - bb.min.z) / 2 * s + 0.01 + (bb.max.z + bb.min.z) / 2 * s * 0)
        root.add(pad)
    }

    return {
        root,
        body: holder,
        wheels,
        update(alphaPos, alphaQuat)
        {
            root.position.copy(alphaPos)
            root.quaternion.copy(alphaQuat)
            for(const wh of wheels)
            {
                const w = wh.sim
                wh.pivot.position.y = wh.baseY + (lenRest - w.len) / s
                wh.pivot.rotation.y = - w.steer
                wh.node.rotation.x = w.spin
            }
            tailMat.color.setHex(sim.lastBrake > 0.05 ? 0xff2a2a : 0x5a0a0a)
        }
    }
}

export function createCarModel(spec, sim)
{
    if(spec.model && assets.car[spec.model]) return createGlbCar(spec, sim, assets.car[spec.model])
    return createProceduralCar(spec, sim)
}

function createProceduralCar(spec, sim)
{
    const st = STYLE[spec.body] || STYLE.hatch
    const L = spec.dims.length, W = spec.dims.width, H = spec.dims.height
    const groundY = sim.groundLocalY
    const r = spec.tire.radius
    const root = new THREE.Group()
    const body = new THREE.Group()
    root.add(body)

    const paint = new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.35, metalness: 0.25 })
    const accent = new THREE.MeshStandardMaterial({ color: spec.accent, roughness: 0.5, metalness: 0.2 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c1d22, roughness: 0.7 })
    const glass = new THREE.MeshStandardMaterial({ color: 0x223040, roughness: 0.15, metalness: 0.6 })
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dade, roughness: 0.25, metalness: 0.9 })
    const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6df, emissive: 0xfff2cc, emissiveIntensity: 0.6 })
    const tailMat = new THREE.MeshStandardMaterial({ color: 0x8a0f12, emissive: 0xff1a1a, emissiveIntensity: 0.25 })
    const revMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0 })

    const add = (geo, mat, x, y, z, parent = body) =>
    {
        const m = new THREE.Mesh(geo, mat)
        m.position.set(x, y, z)
        m.castShadow = true
        m.receiveShadow = true
        parent.add(m)
        return m
    }

    // Body sits at about wheel-centre height with chunky fenders, so the wheels and
    // their suspension travel stay visible (a deliberately toy-like look).
    const clearance = r * 0.92 + Math.min(0.12, sim.rest * 0.2)
    const lowerH = Math.max(0.32, H * st.lower + r * 0.3 - clearance)
    const lowerY = groundY + clearance + lowerH / 2
    const bodyLen = L * (st.tail === 'bed' ? 0.98 : 1)

    // Lower body
    add(new RoundedBoxGeometry(W * 0.86, lowerH, bodyLen, 3, Math.min(0.18, lowerH * 0.35)), paint, 0, lowerY, 0)
    // Bumpers / sills
    add(new THREE.BoxGeometry(W * 0.88, lowerH * 0.32, 0.16), dark, 0, lowerY - lowerH * 0.32, - bodyLen / 2 + 0.02)
    add(new THREE.BoxGeometry(W * 0.88, lowerH * 0.32, 0.16), dark, 0, lowerY - lowerH * 0.32, bodyLen / 2 - 0.02)
    add(new THREE.BoxGeometry(W * 0.87, lowerH * 0.16, bodyLen * 0.5), dark, 0, lowerY - lowerH * 0.45, 0)

    // Fender flares over each wheel
    for(const w of sim.wheels)
    {
        const track = w.front ? spec.trackF : spec.trackR
        const inner = W * 0.43
        const outer = track / 2 + spec.tire.width / 2 + 0.05
        const fw = Math.max(0.1, outer - inner)
        const fx = (w.left ? -1 : 1) * (inner + fw / 2)
        add(new RoundedBoxGeometry(fw, 0.16, r * 2.4, 2, 0.05), paint, fx, groundY + clearance + 0.06 + r * 0.25, w.local.z)
        add(new THREE.BoxGeometry(fw, 0.05, r * 2.45), dark, fx, groundY + clearance - 0.0 + r * 0.17, w.local.z)
    }

    // Cabin / glasshouse
    const cabinTop = lowerY + lowerH / 2
    const cabinH = H * st.cabinH * (st.low ? 0.95 : 1)
    const cabinLen = L * st.cabinLen
    const cabinZ = L * st.cabinZ
    if(st.open)
    {
        // Roadster: windscreen + roll hoop + seats
        const ws = add(new THREE.BoxGeometry(W * 0.82, cabinH, 0.08), glass, 0, cabinTop + cabinH / 2, cabinZ - cabinLen * 0.6)
        ws.rotation.x = -0.45
        add(new THREE.BoxGeometry(W * 0.8, 0.12, 0.12), dark, 0, cabinTop + cabinH * 0.9, cabinZ + cabinLen * 0.55)
        for(const s of [-1, 1])
        {
            add(new THREE.BoxGeometry(0.12, cabinH * 0.9, 0.12), dark, s * W * 0.34, cabinTop + cabinH * 0.45, cabinZ + cabinLen * 0.55)
            add(new THREE.BoxGeometry(W * 0.28, cabinH * 0.8, 0.5), dark, s * W * 0.2, cabinTop + cabinH * 0.3, cabinZ + cabinLen * 0.15)
        }
        add(new THREE.BoxGeometry(W * 0.7, 0.04, cabinLen * 1.2), dark, 0, cabinTop + 0.01, cabinZ)
    }
    else
    {
        const cabin = add(new RoundedBoxGeometry(W * st.cabinW * 0.92, cabinH, cabinLen, 2, 0.08), glass, 0, cabinTop + cabinH / 2, cabinZ)
        // Roof panel in body colour
        add(new RoundedBoxGeometry(W * st.cabinW * 0.9, 0.08, cabinLen * 0.78, 2, 0.03), paint, 0, cabinTop + cabinH + 0.02, cabinZ + cabinLen * 0.04)
        // A/B/C pillars
        for(const s of [-1, 1])
        {
            add(new THREE.BoxGeometry(0.07, cabinH * 0.95, cabinLen * 0.12), paint, s * W * st.cabinW * 0.455, cabinTop + cabinH / 2, cabinZ)
        }
        cabin.castShadow = true
    }

    // Hood / bonnet detailing
    if(st.scoop) add(new THREE.BoxGeometry(W * 0.3, 0.12, L * 0.18), dark, 0, cabinTop + 0.06, - L * 0.28)
    if(st.stripes)
    {
        for(const s of [-1, 1]) add(new THREE.BoxGeometry(0.2, 0.02, L * 0.995), accent, s * 0.18, cabinTop + (st.open ? 0.01 : 0.012), 0).castShadow = false
    }
    if(st.ev)
    {
        add(new THREE.BoxGeometry(W * 0.7, 0.05, 0.06), new THREE.MeshStandardMaterial({ color: spec.accent, emissive: spec.accent, emissiveIntensity: 0.8 }), 0, lowerY + lowerH * 0.1, - bodyLen / 2 - 0.02)
    }

    // Rear treatment
    if(st.tail === 'wing')
    {
        const wy = cabinTop + (st.low ? 0.32 : 0.42)
        add(new THREE.BoxGeometry(W * 0.92, 0.06, 0.38), st.rally ? accent : dark, 0, wy, bodyLen / 2 - 0.25)
        for(const s of [-1, 1]) add(new THREE.BoxGeometry(0.06, wy - cabinTop, 0.2), dark, s * W * 0.32, cabinTop + (wy - cabinTop) / 2, bodyLen / 2 - 0.25)
    }
    if(st.tail === 'bed')
    {
        const bedZ = L * 0.25
        const bedLen = L * 0.42
        add(new THREE.BoxGeometry(W * 0.84, 0.4, 0.08), paint, 0, cabinTop + 0.2, bedZ + bedLen / 2)
        for(const s of [-1, 1]) add(new THREE.BoxGeometry(0.08, 0.4, bedLen), paint, s * W * 0.41, cabinTop + 0.2, bedZ)
        add(new THREE.BoxGeometry(W * 0.88, 0.05, bedLen), dark, 0, cabinTop + 0.02, bedZ)
        // roll bar
        add(new THREE.BoxGeometry(W * 0.9, 0.08, 0.08), chrome, 0, cabinTop + cabinH * 0.75, bedZ - bedLen / 2 + 0.15)
    }
    if(st.rally)
    {
        // Roof vent, light pod, mud flaps, number panels
        add(new THREE.BoxGeometry(0.3, 0.06, 0.3), dark, 0, cabinTop + cabinH + 0.08, cabinZ - cabinLen * 0.1)
        const pod = add(new THREE.BoxGeometry(W * 0.62, 0.16, 0.12), dark, 0, lowerY + lowerH * 0.55, - bodyLen / 2 - 0.08)
        for(let i = 0; i < 4; i++) add(new THREE.CylinderGeometry(0.07, 0.07, 0.04, 12), headMat, -W * 0.24 + i * W * 0.16, 0, -0.07, pod).rotation.x = Math.PI / 2
        for(const s of [-1, 1])
        {
            add(new THREE.BoxGeometry(0.3, 0.3, 0.02), dark, s * W * 0.38, groundY + 0.25, sim.b + r + 0.1)
            add(new THREE.BoxGeometry(0.02, lowerH * 0.5, 0.6), new THREE.MeshStandardMaterial({ color: 0xffffff }), s * W * 0.433, lowerY, 0.1)
        }
    }

    // Lights
    const lightY = lowerY + lowerH * 0.22
    for(const s of [-1, 1])
    {
        add(new THREE.BoxGeometry(W * 0.2, lowerH * 0.2, 0.05), headMat, s * W * 0.33, lightY, - bodyLen / 2 - 0.005)
    }
    const tails = []
    for(const s of [-1, 1])
    {
        tails.push(add(new THREE.BoxGeometry(W * 0.22, lowerH * 0.18, 0.05), tailMat, s * W * 0.33, lightY, bodyLen / 2 + 0.005))
        add(new THREE.BoxGeometry(W * 0.06, lowerH * 0.14, 0.05), revMat, s * W * 0.18, lightY, bodyLen / 2 + 0.006)
    }
    // Grille / exhaust
    add(new THREE.BoxGeometry(W * 0.36, lowerH * 0.2, 0.04), dark, 0, lightY - 0.02, - bodyLen / 2 - 0.01)
    if(spec.engine.type !== 'ev')
    {
        const pipes = spec.engine.cylinders >= 8 ? [-1, 1] : [1]
        for(const s of pipes)
        {
            const p = add(new THREE.CylinderGeometry(0.05, 0.05, 0.18, 10), chrome, s * W * 0.3, lowerY - lowerH * 0.38, bodyLen / 2 + 0.06)
            p.rotation.x = Math.PI / 2
        }
    }

    // Wheels
    const tireGeo = new THREE.CylinderGeometry(r, r, spec.tire.width, 22, 1)
    tireGeo.rotateZ(Math.PI / 2)
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.92 })
    const rimGeo = new THREE.CylinderGeometry(r * 0.64, r * 0.64, spec.tire.width * 1.02, 18, 1)
    rimGeo.rotateZ(Math.PI / 2)
    const rimMat = new THREE.MeshStandardMaterial({ color: spec.body === 'pickup' ? 0x3a3a3a : 0xbfc3c9, roughness: 0.3, metalness: 0.85 })
    const spokeGeo = new THREE.BoxGeometry(spec.tire.width * 0.3, r * 1.15, r * 0.14)
    const hubGeo = new THREE.CylinderGeometry(r * 0.16, r * 0.16, spec.tire.width * 1.08, 10)
    hubGeo.rotateZ(Math.PI / 2)
    const caliperGeo = new THREE.BoxGeometry(spec.tire.width * 0.5, r * 0.4, r * 0.35)
    const caliperMat = new THREE.MeshStandardMaterial({ color: spec.body === 'super' ? 0xffc21a : 0xd22e2e, roughness: 0.5 })

    const wheels = sim.wheels.map((w) =>
    {
        const pivot = new THREE.Group() // steers
        pivot.rotation.order = 'YXZ'
        const spin = new THREE.Group()  // rotates
        pivot.add(spin)
        const tire = new THREE.Mesh(tireGeo, tireMat)
        tire.castShadow = true
        spin.add(tire)
        const rim = new THREE.Mesh(rimGeo, rimMat)
        spin.add(rim)
        const side = w.left ? -1 : 1
        for(let i = 0; i < 5; i++)
        {
            const sp = new THREE.Mesh(spokeGeo, rimMat)
            sp.position.x = side * spec.tire.width * 0.38
            sp.rotation.x = i / 5 * Math.PI
            spin.add(sp)
        }
        const hub = new THREE.Mesh(hubGeo, dark)
        spin.add(hub)
        const caliper = new THREE.Mesh(caliperGeo, caliperMat)
        caliper.position.set(side * spec.tire.width * 0.15, r * 0.35, w.front ? r * 0.2 : - r * 0.2)
        pivot.add(caliper)
        root.add(pivot)
        return { pivot, spin, sim: w, caliper }
    })

    const _pos = new THREE.Vector3()
    return {
        root,
        body,
        wheels,
        tails,
        update(alphaPos, alphaQuat)
        {
            root.position.copy(alphaPos)
            root.quaternion.copy(alphaQuat)
            for(const wh of wheels)
            {
                const w = wh.sim
                wh.pivot.position.set(w.local.x, - w.len, w.local.z)
                wh.pivot.rotation.y = - w.steer
                wh.spin.rotation.x = - w.spin
            }
            const braking = sim.lastBrake > 0.05
            tailMat.emissiveIntensity = braking ? 2.2 : 0.25
            revMat.emissiveIntensity = sim.drivetrain.gear < 0 ? 1.5 : 0
            // Body roll/pitch is already real (physics). Nothing faked here.
        }
    }
}
