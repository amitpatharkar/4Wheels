import * as THREE from 'three'
import { makeRng } from '../daily.js'

const TIMES = {
    morning:   { elev: 16, azim: 70, top: 0x6fa6de, horizon: 0xf6dcb8, sun: 0xffe0b5, sunI: 2.3, hemi: 1.0, ground: 0x5a6a3a },
    noon:      { elev: 62, azim: 160, top: 0x4b8fdc, horizon: 0xcfe5f6, sun: 0xfffaf0, sunI: 2.9, hemi: 1.05, ground: 0x60733e },
    afternoon: { elev: 36, azim: 230, top: 0x5794d6, horizon: 0xf3e2c4, sun: 0xfff0d6, sunI: 2.6, hemi: 1.0, ground: 0x5f6f3b },
    sunset:    { elev: 7, azim: 285, top: 0x3e4f8c, horizon: 0xffa266, sun: 0xffb27a, sunI: 2.0, hemi: 0.8, ground: 0x4a4a36 }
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
        if(daily.weather.id === 'hot') { horizon.lerp(new THREE.Color(0xffe6b0), 0.4); t.sunI *= 1.08 }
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
        sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 1; sc.far = 400
        this.sun.shadow.bias = -0.0004
        this.sun.shadow.normalBias = 0.04
        scene.add(this.sun)
        scene.add(this.sun.target)

        renderer.toneMapping = THREE.ACESFilmicToneMapping
        renderer.toneMappingExposure = daily.timeOfDay === 'sunset' ? 1.05 : 0.95
    }

    update(focus, cameraPos)
    {
        // Keep the shadow frustum centred on the player
        this.sun.position.copy(focus).addScaledVector(this.sunDir, 200)
        this.sun.target.position.copy(focus)
        this.sky.position.copy(cameraPos)
    }
}

// ---------- Scenery: trees, rocks, mountains, clouds ----------
export function buildScenery(world, scene, seed)
{
    const rng = makeRng('scenery-' + seed)
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1.6, 6)
    trunkGeo.translate(0, 0.8, 0)
    const pineGeo = new THREE.ConeGeometry(1.5, 4.2, 7)
    pineGeo.translate(0, 3.6, 0)
    const roundGeo = new THREE.IcosahedronGeometry(1.7, 0)
    roundGeo.translate(0, 3.0, 0)
    const rockGeo = new THREE.DodecahedronGeometry(1, 0)
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a32, roughness: 1, flatShading: true })
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x2f6b3f, roughness: 1, flatShading: true })
    const roundMat = new THREE.MeshStandardMaterial({ color: 0x4f8f3c, roughness: 1, flatShading: true })
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x9a968c, roughness: 1, flatShading: true })

    const trees = []
    const rocks = []
    const isClear = (x, z, margin) =>
    {
        for(const e of world.exclusions) if(Math.hypot(x - e.x, z - e.z) < e.r + margin) return false
        for(const [ox, oz] of [[0, 0], [margin, 0], [-margin, 0], [0, margin], [0, -margin]])
        {
            if(world.surfaceAt(x + ox, z + oz).id !== 'grass') return false
        }
        return true
    }
    let attempts = 0
    while(trees.length < 900 && attempts < 9000)
    {
        attempts++
        // Clustered placement: forests
        const cx = rng.range(-800, 800), cz = rng.range(-800, 800)
        const clusterSize = rng.int(1, 8)
        for(let k = 0; k < clusterSize; k++)
        {
            const x = cx + rng.range(-18, 18), z = cz + rng.range(-18, 18)
            if(Math.abs(x) > 815 || Math.abs(z) > 815) continue
            if(!isClear(x, z, 7)) continue
            trees.push({ x, z, s: rng.range(0.75, 1.45), pine: rng.chance(0.55), rot: rng.range(0, Math.PI * 2) })
        }
    }
    // Ring of trees along the boundary
    for(let a = 0; a < Math.PI * 2; a += 0.012)
    {
        const rr = 840 + rng.range(0, 60)
        const x = Math.cos(a) * rr * 1.0, z = Math.sin(a) * rr
        trees.push({ x: Math.max(-900, Math.min(900, x)), z: Math.max(-900, Math.min(900, z)), s: rng.range(1, 1.8), pine: rng.chance(0.7), rot: rng.range(0, 6) })
    }
    for(let i = 0; i < 260; i++)
    {
        const x = rng.range(-800, 800), z = rng.range(-800, 800)
        if(isClear(x, z, 4)) rocks.push({ x, z, s: rng.range(0.4, 1.8), rot: rng.range(0, 6) })
    }

    const pines = trees.filter((t) => t.pine), rounds = trees.filter((t) => !t.pine)
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length)
    const pineMesh = new THREE.InstancedMesh(pineGeo, pineMat, pines.length)
    const roundMesh = new THREE.InstancedMesh(roundGeo, roundMat, rounds.length)
    const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length)
    const d = new THREE.Object3D()
    const color = new THREE.Color()
    trees.forEach((t, i) =>
    {
        d.position.set(t.x, 0, t.z); d.rotation.set(0, t.rot, 0); d.scale.setScalar(t.s); d.updateMatrix()
        trunkMesh.setMatrixAt(i, d.matrix)
        if(Math.abs(t.x) < 820 && Math.abs(t.z) < 820) world.addCylinderCollider(t.x, t.z, 0.3 * t.s, 4)
    })
    pines.forEach((t, i) =>
    {
        d.position.set(t.x, 0, t.z); d.rotation.set(0, t.rot, 0); d.scale.setScalar(t.s); d.updateMatrix()
        pineMesh.setMatrixAt(i, d.matrix)
        pineMesh.setColorAt(i, color.setHSL(0.36 + rng.range(-0.04, 0.03), 0.42, 0.3 + rng.range(-0.05, 0.06)))
    })
    rounds.forEach((t, i) =>
    {
        d.position.set(t.x, 0, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.s, t.s * rng.range(0.85, 1.15), t.s); d.updateMatrix()
        roundMesh.setMatrixAt(i, d.matrix)
        roundMesh.setColorAt(i, color.setHSL(0.27 + rng.range(-0.05, 0.05), 0.45, 0.38 + rng.range(-0.06, 0.06)))
    })
    rocks.forEach((t, i) =>
    {
        d.position.set(t.x, t.s * 0.3, t.z); d.rotation.set(t.rot, t.rot * 2, 0); d.scale.set(t.s, t.s * 0.7, t.s * 1.1); d.updateMatrix()
        rockMesh.setMatrixAt(i, d.matrix)
        if(t.s > 1) world.addCylinderCollider(t.x, t.z, t.s * 0.8, t.s)
    })
    for(const m of [trunkMesh, pineMesh, roundMesh, rockMesh])
    {
        m.castShadow = true
        m.receiveShadow = true
        scene.add(m)
    }

    // Distant mountains
    const mountainMat = new THREE.MeshStandardMaterial({ color: 0x7d8f86, roughness: 1, flatShading: true })
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 1, flatShading: true })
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
    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, transparent: true, opacity: 0.92 })
    const clouds = new THREE.Group()
    for(let i = 0; i < 26; i++)
    {
        const g = new THREE.Group()
        const puffs = rng.int(3, 6)
        for(let k = 0; k < puffs; k++)
        {
            const p = new THREE.Mesh(new THREE.IcosahedronGeometry(rng.range(8, 16), 0), cloudMat)
            p.position.set(k * 12 - puffs * 6, rng.range(-3, 3), rng.range(-6, 6))
            p.scale.y = 0.55
            g.add(p)
        }
        g.position.set(rng.range(-1100, 1100), rng.range(160, 260), rng.range(-1100, 1100))
        clouds.add(g)
    }
    scene.add(clouds)
    return { clouds }
}
