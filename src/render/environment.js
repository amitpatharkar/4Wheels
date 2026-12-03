import * as THREE from 'three'
import { makeRng } from '../daily.js'
import { assets, bakeByMaterial } from '../assets.js'
import { toon, sharedUniforms } from './toon.js'

// Warm, soft, toy-like lighting presets
const TIMES = {
    morning:   { elev: 28, azim: 70, top: 0x86b9e8, horizon: 0xf8e6cc, sun: 0xfff0dc, sunI: 2.4, hemi: 1.35, ground: 0x6f7a52 },
    noon:      { elev: 58, azim: 150, top: 0x72b2ea, horizon: 0xf0ecdc, sun: 0xfffaf0, sunI: 2.6, hemi: 1.4, ground: 0x6f7a52 },
    afternoon: { elev: 40, azim: 230, top: 0x7eb2e4, horizon: 0xf5e6cc, sun: 0xfff1d8, sunI: 2.5, hemi: 1.35, ground: 0x707a50 },
    sunset:    { elev: 14, azim: 285, top: 0x6a74b8, horizon: 0xffb98a, sun: 0xffc08a, sunI: 2.2, hemi: 1.2, ground: 0x7a5e4a }
}

export class Environment
{
    constructor(scene, renderer, daily)
    {
        this.scene = scene
        const t = { ...TIMES[daily.timeOfDay] }
        const wet = daily.weather.wet
        const cloudy = daily.weather.id === 'cloudy' || wet
        const top = new THREE.Color(t.top), horizon = new THREE.Color(t.horizon)
        if(cloudy)
        {
            const grey = new THREE.Color(wet ? 0x7f8794 : 0x9aa4b0)
            top.lerp(grey, wet ? 0.85 : 0.6)
            horizon.lerp(new THREE.Color(0xc9ced4), 0.7)
            t.sunI *= wet ? 0.35 : 0.55
            t.hemi *= 1.15
        }
        if(daily.weather.id === 'hot') { horizon.lerp(new THREE.Color(0xffeccc), 0.25); t.sunI *= 1.05 }
        this.horizon = horizon

        // Sky dome with a vertical gradient + sun glow
        const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - t.elev), THREE.MathUtils.degToRad(t.azim))
        this.sunDir = sunDir
        const skyMat = new THREE.ShaderMaterial({
            side: THREE.BackSide,
            depthWrite: false,
            fog: false,
            uniforms: {
                uTop: { value: top },
                uHorizon: { value: horizon },
                uSun: { value: new THREE.Color(t.sun) },
                uSunDir: { value: sunDir },
                uSunStrength: { value: cloudy ? 0.15 : 1 }
            },
            vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
            fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSun; uniform vec3 uSunDir; uniform float uSunStrength; varying vec3 vDir;
                void main(){
                    float h = clamp(vDir.y, 0.0, 1.0);
                    vec3 col = mix(uHorizon, uTop, pow(h, 0.55));
                    float s = max(dot(normalize(vDir), uSunDir), 0.0);
                    col += uSun * (pow(s, 800.0) * 2.0 + pow(s, 12.0) * 0.25) * uSunStrength;
                    if(vDir.y < 0.0) col = uHorizon;
                    gl_FragColor = vec4(col, 1.0);
                    #include <colorspace_fragment>
                }`
        })
        this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), skyMat)
        this.sky.scale.setScalar(2500)
        this.sky.renderOrder = -1
        scene.add(this.sky)

        scene.fog = new THREE.FogExp2(horizon.clone(), daily.weather.fog * (daily.timeOfDay === 'sunset' ? 0.8 : 1))
        scene.background = horizon.clone()

        this.hemi = new THREE.HemisphereLight(top.clone().lerp(new THREE.Color(0xffffff), 0.4), new THREE.Color(t.ground), t.hemi)
        scene.add(this.hemi)

        this.sun = new THREE.DirectionalLight(t.sun, t.sunI)
        this.sun.castShadow = true
        this.sun.shadow.mapSize.set(2048, 2048)
        const sc = this.sun.shadow.camera
        sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 400
        this.sun.shadow.bias = -0.0004
        this.sun.shadow.normalBias = 0.04
        scene.add(this.sun)
        scene.add(this.sun.target)

        renderer.toneMapping = THREE.NeutralToneMapping
        renderer.toneMappingExposure = 1.0
    }

    update(focus, cameraPos)
    {
        // Keep the shadow frustum centred on the player
        this.sun.position.copy(focus).addScaledVector(this.sunDir, 200)
        this.sun.target.position.copy(focus)
        this.sky.position.copy(cameraPos)
    }
}

// ---------- Scenery: Kenney Nature Kit trees, bushes, rocks, flowers + mountains, clouds ----------
const RECOLOR = {
    leafsGreen: 0x86bd45, leafsDark: 0x5f9e3c, leafsFall: 0xe8a33d,
    woodBark: 0x8f5d3b, woodBarkDark: 0x7a4e33,
    grass: 0x8cc24e, dirt: 0xb48058, stone: 0xc9bfae,
    colorRed: 0xf0645a, colorYellow: 0xffd35a, colorPurple: 0xb68cf0
}

// Toon material with a gentle wind sway applied above `pivotY` (model units × instance scale)
function swayMaterial(color, strength)
{
    const m = toon({ color })
    if(strength > 0)
    {
        m.customProgramCacheKey = () => 'sway-' + strength
        m.onBeforeCompile = (shader) =>
        {
            shader.uniforms.uTime = sharedUniforms.uTime
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', '#include <common>\nuniform float uTime;')
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    #ifdef USE_INSTANCING
                    vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
                    float ph = ip.x * 0.11 + ip.z * 0.07;
                    float k = max(0.0, transformed.y - 0.25) * ${strength.toFixed(3)};
                    transformed.x += (sin(uTime * 1.6 + ph) * 0.6 + sin(uTime * 3.7 + ph * 2.0) * 0.25) * k;
                    transformed.z += cos(uTime * 1.3 + ph) * 0.35 * k;
                    #endif`)
        }
    }
    return m
}

export function instanced(scene, modelName, items, { sway = 0, shadow = true } = {})
{
    const src = assets.nature[modelName]
    if(!src || !items.length) return
    const parts = bakeByMaterial(src)
    const d = new THREE.Object3D()
    const tint = new THREE.Color()
    for(const part of parts)
    {
        const leafy = /leaf|grass/i.test(part.name)
        const color = RECOLOR[part.name] ?? (part.material.color ? part.material.color.getHex() : 0xffffff)
        const mesh = new THREE.InstancedMesh(part.geometry, swayMaterial(color, leafy ? sway : sway * 0.25), items.length)
        items.forEach((t, i) =>
        {
            d.position.set(t.x, t.y || 0, t.z)
            d.rotation.set(0, t.rot, 0)
            d.scale.setScalar(t.s)
            d.updateMatrix()
            mesh.setMatrixAt(i, d.matrix)
            const v = t.tint ?? 1
            mesh.setColorAt(i, tint.setRGB(v, v * (leafy ? 1.02 : 1), v * (leafy ? 0.94 : 1)))
        })
        mesh.castShadow = shadow
        mesh.receiveShadow = true
        scene.add(mesh)
    }
}

export function buildScenery(world, scene, seed)
{
    const rng = makeRng('scenery-' + seed)
    const isClear = (x, z, margin) =>
    {
        for(const e of world.exclusions) if(Math.hypot(x - e.x, z - e.z) < e.r + margin) return false
        for(const [ox, oz] of [[0, 0], [margin, 0], [-margin, 0], [0, margin], [0, -margin]])
            if(world.surfaceAt(x + ox, z + oz).id !== 'grass') return false
        return true
    }

    const ROUND = ['tree_oak', 'tree_default', 'tree_fat', 'tree_detailed', 'tree_simple']
    const PINE = ['tree_pineRoundA', 'tree_pineRoundC', 'tree_pineTallA']
    const trees = Object.fromEntries([...ROUND, ...PINE].map((n) => [n, []]))
    let count = 0, attempts = 0
    while(count < 950 && attempts < 9000)
    {
        attempts++
        const cx = rng.range(-800, 800), cz = rng.range(-800, 800)
        const pineForest = rng.chance(0.4)
        const clusterSize = rng.int(1, 9)
        for(let k = 0; k < clusterSize; k++)
        {
            const x = cx + rng.range(-20, 20), z = cz + rng.range(-20, 20)
            if(Math.abs(x) > 815 || Math.abs(z) > 815 || !isClear(x, z, 6)) continue
            const name = pineForest ? rng.pick(PINE) : rng.pick(ROUND)
            const s = rng.range(4.2, 6.8)
            trees[name].push({ x, z, s, rot: rng.range(0, Math.PI * 2), tint: rng.range(0.88, 1.1) })
            world.addCylinderCollider(x, z, 0.22 * s * 0.5, 4)
            count++
        }
    }
    // Ring of trees along the boundary
    for(let a = 0; a < Math.PI * 2; a += 0.014)
    {
        const rr = 845 + rng.range(0, 70)
        const name = rng.chance(0.6) ? rng.pick(PINE) : rng.pick(ROUND)
        trees[name].push({ x: Math.cos(a) * rr, z: Math.sin(a) * rr, s: rng.range(6, 9), rot: rng.range(0, 6), tint: rng.range(0.85, 1.05) })
    }
    for(const [name, items] of Object.entries(trees)) instanced(scene, name, items, { sway: 0.035 })

    // Bushes hug the roads and dot the fields (no collision: you can plough through them)
    const BUSH = ['plant_bushLarge', 'plant_bushDetailed', 'plant_bush']
    const bushes = Object.fromEntries(BUSH.map((n) => [n, []]))
    for(let i = 0; i < 2600; i++)
    {
        let x, z
        if(i < 1600 && world.paths.length)
        {
            const p = rng.pick(world.paths)
            const q = p.pointAt(rng.range(0, p.length))
            const side = rng.chance(0.5) ? 1 : -1
            const off = p.width / 2 + rng.range(2.5, 7)
            x = q.x - q.tz * off * side
            z = q.z + q.tx * off * side
        }
        else { x = rng.range(-800, 800); z = rng.range(-800, 800) }
        if(!isClear(x, z, 1.5)) continue
        bushes[rng.pick(BUSH)].push({ x, z, s: rng.range(3.5, 6.5), rot: rng.range(0, 6), tint: rng.range(0.85, 1.1) })
    }
    for(const [name, items] of Object.entries(bushes)) instanced(scene, name, items, { sway: 0.05, shadow: true })

    // Flowers: little colourful patches
    const FLOWERS = ['flower_redA', 'flower_yellowA', 'flower_purpleA']
    const flowers = Object.fromEntries(FLOWERS.map((n) => [n, []]))
    for(let p = 0; p < 420; p++)
    {
        const cx = rng.range(-760, 760), cz = rng.range(-760, 760)
        const name = rng.pick(FLOWERS)
        for(let k = 0; k < rng.int(4, 12); k++)
        {
            const x = cx + rng.range(-4, 4), z = cz + rng.range(-4, 4)
            if(isClear(x, z, 0.5)) flowers[name].push({ x, z, s: rng.range(2.5, 3.8), rot: rng.range(0, 6) })
        }
    }
    for(const [name, items] of Object.entries(flowers)) instanced(scene, name, items, { sway: 0.08, shadow: false })

    // Rocks
    const ROCKS = ['rock_largeA', 'rock_largeC', 'rock_largeE', 'rock_smallA', 'rock_smallC']
    const rocks = Object.fromEntries(ROCKS.map((n) => [n, []]))
    for(let i = 0; i < 320; i++)
    {
        const x = rng.range(-800, 800), z = rng.range(-800, 800)
        if(!isClear(x, z, 4)) continue
        const name = rng.pick(ROCKS)
        const big = name.includes('large')
        const s = big ? rng.range(4, 8) : rng.range(3, 6)
        rocks[name].push({ x, z, s, rot: rng.range(0, 6), tint: rng.range(0.9, 1.08) })
        if(big) world.addCylinderCollider(x, z, 0.35 * s, 0.25 * s)
    }
    for(const [name, items] of Object.entries(rocks)) instanced(scene, name, items, { sway: 0 })

    // Distant mountains
    const mountainMat = toon({ color: 0x8ea88a })
    const snowMat = toon({ color: 0xf6f4ef })
    for(let i = 0; i < 46; i++)
    {
        const a = i / 46 * Math.PI * 2 + rng.range(-0.05, 0.05)
        const dist = rng.range(1250, 1650)
        const h = rng.range(140, 380)
        const rad = rng.range(180, 320)
        const geo = new THREE.ConeGeometry(rad, h, rng.int(5, 8), 1)
        const m = new THREE.Mesh(geo, mountainMat)
        m.position.set(Math.cos(a) * dist, h / 2 - 10, Math.sin(a) * dist)
        m.rotation.y = rng.range(0, 6)
        scene.add(m)
        if(h > 250)
        {
            const capH = h * 0.25
            const cap = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.25 * 1.02, capH, geo.parameters.radialSegments, 1), snowMat)
            cap.position.set(m.position.x, h - capH / 2 - 10 + 0.5, m.position.z)
            cap.rotation.y = m.rotation.y
            scene.add(cap)
        }
    }

    // Clouds
    const cloudMat = toon({ color: 0xffffff, transparent: true, opacity: 0.95 })
    const clouds = new THREE.Group()
    for(let i = 0; i < 30; i++)
    {
        const g = new THREE.Group()
        const puffs = rng.int(3, 6)
        for(let k = 0; k < puffs; k++)
        {
            const p = new THREE.Mesh(new THREE.IcosahedronGeometry(rng.range(8, 16), 1), cloudMat)
            p.position.set(k * 12 - puffs * 6, rng.range(-3, 3), rng.range(-6, 6))
            p.scale.y = 0.6
            g.add(p)
        }
        g.position.set(rng.range(-1100, 1100), rng.range(140, 240), rng.range(-1100, 1100))
        clouds.add(g)
    }
    scene.add(clouds)
    return { clouds }
}
