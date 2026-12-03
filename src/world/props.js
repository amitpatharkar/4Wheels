import * as THREE from 'three'
import { makeRng } from '../daily.js'
import { assets } from '../assets.js'
import { toon, sharedUniforms } from '../render/toon.js'
import { instanced } from '../render/environment.js'
import { groups, GROUP_GROUND, GROUP_PROPS } from '../physics/vehicle.js'

// World dressing: physics crates to smash, tyre walls, lamp posts, campsites,
// ponds, logs, stumps, mushrooms and pumpkins. Models: Kenney (CC0).

const toonCache = new Map()
function toonOf(m)
{
    if(!toonCache.has(m.uuid)) toonCache.set(m.uuid, toon({ map: m.map || null, color: m.color ? m.color.clone() : 0xffffff }))
    return toonCache.get(m.uuid)
}
function cloneModel(name, dir = 'car')
{
    const src = assets[dir][name]
    if(!src) return null
    const m = src.clone(true)
    m.traverse((o) => { if(o.isMesh) { o.material = toonOf(o.material); o.castShadow = true; o.receiveShadow = true } })
    return m
}

export function buildProps(world, scene, seed, activities)
{
    const rng = makeRng('props-' + seed)
    const R = world.RAPIER
    const clear = (x, z, margin) =>
    {
        for(const e of world.exclusions) if(Math.hypot(x - e.x, z - e.z) < e.r + margin) return false
        for(const [ox, oz] of [[0, 0], [margin, 0], [-margin, 0], [0, margin], [0, -margin]])
            if(world.surfaceAt(x + ox, z + oz).id !== 'grass') return false
        for(const a of activities) if(Math.hypot(x - a.padPos.x, z - a.padPos.z) < 14 + margin) return false
        return true
    }
    world.grassBlockers = world.grassBlockers || []

    // ---------- Smashable crate pyramids ----------
    const crate = (x, y, z, size, rot) =>
    {
        const body = world.physics.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y, z)
            .setRotation({ x: 0, y: Math.sin(rot / 2), z: 0, w: Math.cos(rot / 2) }).setLinearDamping(0.2).setAngularDamping(0.4))
        const col = world.physics.createCollider(R.ColliderDesc.cuboid(size / 2, size / 2, size / 2).setDensity(28).setFriction(0.7).setRestitution(0.1)
            .setCollisionGroups(groups(GROUP_PROPS, 0xffff)), body)
        const group = new THREE.Group()
        const m = cloneModel('box')
        if(m) { m.scale.setScalar(size / 0.72); m.position.y = - size / 2; group.add(m) }
        else group.add(new THREE.Mesh(new THREE.BoxGeometry(size, size, size), toon({ color: 0xc8955a })))
        scene.add(group)
        const prop = { body, collider: col, mesh: group, home: { x, y, z }, tag: 'crate' }
        world.props.push(prop)
        world.syncProp(prop)
        return prop
    }
    const pyramid = (cx, cz, levels, size, rot) =>
    {
        const ux = Math.cos(rot), uz = - Math.sin(rot)
        for(let lv = 0; lv < levels; lv++)
            for(let i = 0; i < levels - lv; i++)
            {
                const off = (i - (levels - lv - 1) / 2) * size * 1.02
                crate(cx + ux * off, size / 2 + lv * size * 1.001, cz + uz * off, size, rot)
            }
    }
    pyramid(-18, 22, 4, 1.1, 0.3)
    pyramid(20, 24, 3, 1.1, -0.4)
    let placed = 0
    for(let k = 0; k < 120 && placed < 10; k++)
    {
        const x = rng.range(-500, 500), z = rng.range(-500, 400)
        if(!clear(x, z, 8)) continue
        pyramid(x, z, rng.int(3, 4), rng.range(1.0, 1.3), rng.range(0, Math.PI))
        world.exclude(x, z, 6)
        placed++
    }

    // ---------- Tyre walls on the outside of the circuit's tight corners ----------
    const circuit = activities.find((a) => a.meta.id === 'circuit')
    const tyreItems = []
    if(circuit)
    {
        const p = circuit.path
        const step = 4
        for(let s = 0; s < p.length; s += step)
        {
            const a = p.pointAt(s - 6), b = p.pointAt(s), c = p.pointAt(s + 6)
            const cross = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
            const curv = 2 * cross / (12 * 12 * 1.0)
            if(Math.abs(curv) < 0.025) continue
            // outside of the corner = opposite side of the curvature
            const side = curv > 0 ? -1 : 1
            const off = circuit.cfg.width / 2 + 4.5
            const x = b.x - b.tz * off * side, z = b.z + b.tx * off * side
            if(world.surfaceAt(x, z).id !== 'grass') continue
            for(let h = 0; h < 2; h++) tyreItems.push({ x, z, y: 0.17 + h * 0.34 })
            world.addCylinderCollider(x, z, 0.62, 0.7)
        }
    }
    const tyreModel = assets.car['debris-tire']
    if(tyreModel && tyreItems.length)
    {
        const geo = []
        tyreModel.updateMatrixWorld(true)
        tyreModel.traverse((o) => { if(o.isMesh) geo.push(o) })
        const src = geo[0]
        const g = src.geometry.clone().applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2))
        const mesh = new THREE.InstancedMesh(g, toonOf(src.material), tyreItems.length)
        const d = new THREE.Object3D()
        const colors = [0xffffff, 0xff6a5a, 0xffffff, 0x7ab8ff]
        tyreItems.forEach((t, i) =>
        {
            d.position.set(t.x, t.y, t.z); d.rotation.set(0, i * 0.7, 0); d.scale.setScalar(2.1); d.updateMatrix()
            mesh.setMatrixAt(i, d.matrix)
            mesh.setColorAt(i, new THREE.Color(colors[Math.floor(i / 2) % colors.length]))
        })
        mesh.castShadow = mesh.receiveShadow = true
        scene.add(mesh)
    }

    // ---------- Lamp posts around the hub and along service roads ----------
    const lamps = []
    for(let a = 0; a < Math.PI * 2; a += Math.PI / 6) lamps.push({ x: Math.cos(a) * 33, z: Math.sin(a) * 33 })
    for(const p of world.paths)
    {
        if(p.width > 9) continue // service roads only
        for(let s = 15; s < p.length - 10; s += 32)
        {
            const q = p.pointAt(s)
            const side = Math.floor(s / 32) % 2 ? 1 : -1
            const off = p.width / 2 + 1.6
            lamps.push({ x: q.x - q.tz * off * side, z: q.z + q.tx * off * side })
        }
    }
    const lampOk = lamps.filter((l) => world.surfaceAt(l.x, l.z).id === 'grass' || Math.hypot(l.x, l.z) > 31)
    if(lampOk.length)
    {
        const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 4.2, 8); poleGeo.translate(0, 2.1, 0)
        const armGeo = new THREE.BoxGeometry(0.08, 0.08, 0.7); armGeo.translate(0, 4.1, 0.3)
        const lanternGeo = new THREE.IcosahedronGeometry(0.32, 1); lanternGeo.translate(0, 3.85, 0.62)
        const poles = new THREE.InstancedMesh(poleGeo, toon({ color: 0x3b3f4a }), lampOk.length)
        const arms = new THREE.InstancedMesh(armGeo, toon({ color: 0x3b3f4a }), lampOk.length)
        const lanterns = new THREE.InstancedMesh(lanternGeo, new THREE.MeshBasicMaterial({ color: 0xffe7a8, toneMapped: false }), lampOk.length)
        const d = new THREE.Object3D()
        lampOk.forEach((l, i) =>
        {
            d.position.set(l.x, 0, l.z); d.rotation.set(0, Math.atan2(- l.x, - l.z), 0); d.updateMatrix()
            poles.setMatrixAt(i, d.matrix); arms.setMatrixAt(i, d.matrix); lanterns.setMatrixAt(i, d.matrix)
            world.addCylinderCollider(l.x, l.z, 0.15, 4)
        })
        poles.castShadow = arms.castShadow = true
        scene.add(poles, arms, lanterns)
    }

    // ---------- Campsites, ponds and field clutter ----------
    const water = toon({ color: 0x5fb8d8, transparent: true, opacity: 0.88 })
    water.onBeforeCompile = (sh) =>
    {
        sh.uniforms.uTime = sharedUniforms.uTime
        sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float uTime;')
            .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );
                float rip = sin(vViewPosition.x * 0.8 + uTime * 1.5) * sin(vViewPosition.y * 0.9 - uTime * 1.2);
                diffuseColor.rgb += smoothstep(0.75, 1.0, rip) * 0.18;`)
    }
    water.customProgramCacheKey = () => 'pond-water'
    const lilies = [], pondRocks = []
    let ponds = 0
    for(let k = 0; k < 200 && ponds < 7; k++)
    {
        const x = rng.range(-650, 650), z = rng.range(-650, 650), r = rng.range(9, 18)
        if(!clear(x, z, r + 6)) continue
        const shape = new THREE.Shape()
        for(let i = 0; i <= 24; i++)
        {
            const a = i / 24 * Math.PI * 2
            const rr = r * (1 + Math.sin(a * 3 + x) * 0.12 + Math.cos(a * 2 + z) * 0.08)
            i ? shape.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : shape.moveTo(Math.cos(a) * rr, Math.sin(a) * rr)
        }
        const shore = new THREE.Mesh(new THREE.ShapeGeometry(shape).scale(1.18, 1.18, 1).rotateX(- Math.PI / 2), toon({ color: 0xd9c48f, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }))
        shore.position.set(x, 0.03, z)
        const pond = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(- Math.PI / 2), water)
        pond.position.set(x, 0.07, z)
        pond.receiveShadow = shore.receiveShadow = true
        scene.add(shore, pond)
        world.grassBlockers.push({ x, z, w: r * 2.5, l: r * 2.5 })
        world.exclude(x, z, r * 1.3)
        for(let i = 0; i < rng.int(4, 9); i++)
        {
            const a = rng.range(0, Math.PI * 2), d = rng.range(0, r * 0.75)
            lilies.push({ x: x + Math.cos(a) * d, z: z + Math.sin(a) * d, y: 0.05, s: rng.range(4, 7), rot: rng.range(0, 6) })
        }
        for(let i = 0; i < rng.int(5, 9); i++)
        {
            const a = rng.range(0, Math.PI * 2)
            pondRocks.push({ x: x + Math.cos(a) * r * 1.12, z: z + Math.sin(a) * r * 1.12, s: rng.range(2.5, 4.5), rot: rng.range(0, 6) })
        }
        ponds++
    }
    instanced(scene, 'lily_large', lilies.filter((_, i) => i % 2 === 0))
    instanced(scene, 'lily_small', lilies.filter((_, i) => i % 2 === 1))
    instanced(scene, 'rock_smallA', pondRocks)

    const sets = { tent_detailedOpen: [], tent_smallClosed: [], campfire_logs: [], campfire_stones: [], log_stack: [], log: [], log_large: [], stump_round: [], stump_roundDetailed: [], stump_old: [], mushroom_redGroup: [], mushroom_tanGroup: [], crop_pumpkin: [], pot_large: [] }
    let camps = 0
    for(let k = 0; k < 160 && camps < 9; k++)
    {
        const x = rng.range(-650, 650), z = rng.range(-650, 650)
        if(!clear(x, z, 12)) continue
        const rot = rng.range(0, 6)
        sets.campfire_stones.push({ x, z, s: 3.2, rot })
        sets.campfire_logs.push({ x, z, s: 3.2, rot })
        sets.tent_detailedOpen.push({ x: x + Math.cos(rot) * 6, z: z + Math.sin(rot) * 6, s: 6.5, rot: - rot + Math.PI / 2 })
        sets.tent_smallClosed.push({ x: x + Math.cos(rot + 2) * 6, z: z + Math.sin(rot + 2) * 6, s: 5.5, rot: - rot - 0.5 })
        sets.log_stack.push({ x: x + Math.cos(rot - 2) * 5, z: z + Math.sin(rot - 2) * 5, s: 3.5, rot: rot })
        world.grassBlockers.push({ x, z, w: 6, l: 6 })
        world.addCylinderCollider(x + Math.cos(rot) * 6, z + Math.sin(rot) * 6, 2.2, 3)
        world.exclude(x, z, 10)
        camps++
    }
    const scatter = [['log', 70, 3.5, 5], ['log_large', 40, 4, 6], ['stump_round', 90, 3, 5], ['stump_roundDetailed', 60, 3, 5], ['stump_old', 50, 3, 5],
        ['mushroom_redGroup', 160, 3, 5], ['mushroom_tanGroup', 140, 3, 5], ['crop_pumpkin', 70, 3, 4.5]]
    for(const [name, n, s0, s1] of scatter)
        for(let i = 0; i < n; i++)
        {
            const x = rng.range(-780, 780), z = rng.range(-780, 780)
            if(clear(x, z, 2)) sets[name].push({ x, z, s: rng.range(s0, s1), rot: rng.range(0, 6) })
        }
    // flower pots ring the hub
    for(let a = Math.PI / 12; a < Math.PI * 2; a += Math.PI / 6) sets.pot_large.push({ x: Math.cos(a) * 29, z: Math.sin(a) * 29, s: 3.2, rot: a })
    for(const [name, items] of Object.entries(sets)) instanced(scene, name, items, { sway: name.startsWith('mushroom') ? 0.02 : 0 })
}
