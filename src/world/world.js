import * as THREE from 'three'
import { SURFACES } from '../vehicles.js'
import { groups, GROUP_GROUND, GROUP_PROPS } from '../physics/vehicle.js'
import { Path } from './path.js'
import { toon } from '../render/toon.js'
import { assets } from '../assets.js'

export const SURFACE_COLORS = {
    asphalt: 0x5f5966,
    concrete: 0xd9cdb6,
    gravel: 0xe2b885,
    dirt: 0xb67c4d,
    grass: 0x86b347
}

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()

export class World
{
    constructor(RAPIER, physicsWorld, scene)
    {
        this.RAPIER = RAPIER
        this.physics = physicsWorld
        this.scene = scene
        this.rects = []
        this.rings = []
        this.paths = []
        this.colliderSurface = new Map()
        this.props = []
        this.minimap = { rects: [], rings: [], paths: [], markers: [] }
        this.exclusions = [] // areas where scenery must not spawn: { x, z, r } or rect
        this.materials = {}
        this.groundBody = this.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed())

        for(const [id, color] of Object.entries(SURFACE_COLORS))
            this.materials[id] = toon({ color })

        this.createGround()
    }

    mat(color, opts = {})
    {
        const key = color + JSON.stringify(opts)
        if(!this.materials[key]) this.materials[key] = toon({ color, ...opts })
        return this.materials[key]
    }

    createGround()
    {
        // Physics: one big flat slab
        const R = this.RAPIER
        this.physics.createCollider(
            R.ColliderDesc.cuboid(2000, 2, 2000).setTranslation(0, -2, 0).setFriction(0.9)
                .setCollisionGroups(groups(GROUP_GROUND, 0xffff)),
            this.groundBody
        )
        // Boundary walls (invisible)
        const B = 830
        for(const [x, z, hx, hz] of [[B, 0, 2, B], [-B, 0, 2, B], [0, B, B, 2], [0, -B, B, 2]])
            this.physics.createCollider(R.ColliderDesc.cuboid(hx, 6, hz).setTranslation(x, 6, z).setCollisionGroups(groups(GROUP_GROUND, 0xffff)), this.groundBody)

        // Visual: subdivided plane with colour noise
        const size = 3200, seg = 160
        const geo = new THREE.PlaneGeometry(size, size, seg, seg)
        geo.rotateX(- Math.PI / 2)
        const pos = geo.attributes.position
        const colors = new Float32Array(pos.count * 3)
        const base = new THREE.Color(0x5f9a38)
        const dark = new THREE.Color(0x4a8530)
        const dry = new THREE.Color(0x94b04c)
        const c = new THREE.Color()
        for(let i = 0; i < pos.count; i++)
        {
            const x = pos.getX(i), z = pos.getZ(i)
            const n1 = Math.sin(x * 0.013 + Math.cos(z * 0.011) * 2.1) * 0.5 + 0.5
            const n2 = Math.sin(z * 0.031 + x * 0.007) * Math.cos(x * 0.027) * 0.5 + 0.5
            c.copy(base).lerp(dark, n1 * 0.55).lerp(dry, n2 * 0.35)
            const d = Math.max(Math.abs(x), Math.abs(z))
            if(d > 840)
            {
                // rolling hills beyond the play area (visual only)
                const hgt = (d - 840) * 0.12 * (0.6 + 0.4 * Math.sin(x * 0.01) * Math.cos(z * 0.012)) + Math.sin(x * 0.02 + z * 0.015) * 6
                pos.setY(i, Math.max(0, hgt))
                c.lerp(new THREE.Color(0x6f9a44), Math.min(1, (d - 840) / 300))
            }
            colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
        geo.computeVertexNormals()
        const mesh = new THREE.Mesh(geo, toon({ vertexColors: true }))
        mesh.receiveShadow = true
        this.scene.add(mesh)
        this.ground = mesh
    }

    // ---------- Surfaces ----------
    // Oriented rectangle. rotY rotates the local (width = x, length = z) frame around Y.
    addRect({ x, z, w, l, rotY = 0, surface = 'asphalt', y = 0.02, layer = 1, visual = true, color = null, minimap = true })
    {
        const rect = { x, z, hw: w / 2, hl: l / 2, cos: Math.cos(rotY), sin: Math.sin(rotY), surface: SURFACES[surface], layer }
        this.rects.push(rect)
        this.rects.sort((a, b) => b.layer - a.layer)
        if(minimap) this.minimap.rects.push({ x, z, w, l, rotY, surface })
        if(visual)
        {
            const geo = new THREE.PlaneGeometry(w, l)
            geo.rotateX(- Math.PI / 2)
            const mesh = new THREE.Mesh(geo, color !== null ? this.mat(color, { polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 2 }) : this.surfaceMat(surface, layer))
            mesh.position.set(x, y, z)
            mesh.rotation.y = rotY
            mesh.receiveShadow = true
            this.scene.add(mesh)
            return mesh
        }
        return null
    }

    surfaceMat(surface, layer)
    {
        const key = 'surf-' + surface + '-' + layer
        if(!this.materials[key])
            this.materials[key] = toon({ color: SURFACE_COLORS[surface], polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 2 })
        return this.materials[key]
    }

    addRing({ x, z, r1, r2, surface = 'asphalt', layer = 1 })
    {
        this.rings.push({ x, z, r1, r2, surface: SURFACES[surface], layer })
        this.minimap.rings.push({ x, z, r1, r2, surface })
        const geo = new THREE.RingGeometry(r1, r2, 96, 1)
        geo.rotateX(- Math.PI / 2)
        const mesh = new THREE.Mesh(geo, this.surfaceMat(surface, layer))
        mesh.position.set(x, 0.02, z)
        mesh.receiveShadow = true
        this.scene.add(mesh)
        return mesh
    }

    // Road ribbon along a polyline
    addRoad(points, { closed = false, width = 10, surface = 'asphalt', layer = 2, kerbs = false, centerLine = false, edgeLines = true, minimap = true } = {})
    {
        const path = new Path(points, { closed, width })
        path.surface = SURFACES[surface]
        path.layer = layer
        this.paths.push(path)
        if(minimap) this.minimap.paths.push({ points, closed, width, surface })

        const ribbon = (offA, offB, y, colorFn, mat) =>
        {
            const pts = path.points
            const n = pts.length
            const count = closed ? n + 1 : n
            const positions = [], colors = [], indices = []
            const col = new THREE.Color()
            for(let k = 0; k < count; k++)
            {
                const i = k % n
                const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]
                const next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]
                let tx = next.x - prev.x, tz = next.z - prev.z
                const l = Math.hypot(tx, tz) || 1
                tx /= l; tz /= l
                const rx = - tz, rz = tx
                const p = pts[i]
                positions.push(p.x + rx * offA, y, p.z + rz * offA, p.x + rx * offB, y, p.z + rz * offB)
                if(colorFn)
                {
                    col.set(colorFn(k, path.cum[Math.min(k, path.cum.length - 1)]))
                    colors.push(col.r, col.g, col.b, col.r, col.g, col.b)
                }
                if(k < count - 1)
                {
                    const a = k * 2
                    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
                }
            }
            const geo = new THREE.BufferGeometry()
            geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
            if(colorFn) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
            geo.setIndex(indices)
            geo.computeVertexNormals()
            const mesh = new THREE.Mesh(geo, mat)
            mesh.receiveShadow = true
            this.scene.add(mesh)
            return mesh
        }

        const w = width / 2
        ribbon(- w, w, 0.025, null, this.surfaceMat(surface, layer))
        if(kerbs)
        {
            const kerbMat = toon({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: - layer - 1, polygonOffsetUnits: - layer * 2 - 2 })
            const fn = (k, s) => Math.floor(s / 3) % 2 === 0 ? 0xd93a32 : 0xf4f1ea
            ribbon(- w - 1.2, - w + 0.2, 0.03, fn, kerbMat)
            ribbon(w - 0.2, w + 1.2, 0.03, fn, kerbMat)
        }
        if(edgeLines && !kerbs)
        {
            const lineMat = this.mat(0xf2efe6, { polygonOffset: true, polygonOffsetFactor: - layer - 1, polygonOffsetUnits: - layer * 2 - 2 })
            ribbon(- w + 0.35, - w + 0.6, 0.03, null, lineMat)
            ribbon(w - 0.6, w - 0.35, 0.03, null, lineMat)
        }
        if(centerLine)
        {
            const mat = toon({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: - layer - 1, polygonOffsetUnits: - layer * 2 - 2 })
            const asphalt = SURFACE_COLORS[surface]
            ribbon(- 0.15, 0.15, 0.03, (k, s) => Math.floor(s / 4) % 2 === 0 ? 0xf2d14b : asphalt, mat)
        }
        return path
    }

    surfaceAt(x, z, collider)
    {
        if(collider && this.colliderSurface.has(collider.handle)) return this.colliderSurface.get(collider.handle)
        let best = null, bestLayer = -1
        for(const r of this.rects)
        {
            if(r.layer <= bestLayer) continue
            const dx = x - r.x, dz = z - r.z
            const u = dx * r.cos - dz * r.sin
            const v = dx * r.sin + dz * r.cos
            if(Math.abs(u) <= r.hw && Math.abs(v) <= r.hl) { best = r.surface; bestLayer = r.layer }
        }
        for(const r of this.rings)
        {
            if(r.layer <= bestLayer) continue
            const d = Math.hypot(x - r.x, z - r.z)
            if(d >= r.r1 && d <= r.r2) { best = r.surface; bestLayer = r.layer }
        }
        for(const p of this.paths)
        {
            if(p.layer <= bestLayer) continue
            const n = p.nearest(x, z, p.width / 2 + 0.6)
            if(n) { best = p.surface; bestLayer = p.layer }
        }
        return best || SURFACES.grass
    }

    // ---------- Static geometry ----------
    addBox({ x, y, z, w, h, l, rotX = 0, rotY = 0, rotZ = 0, color = 0xcccccc, surface = null, visible = true, castShadow = true, friction = 0.8, material = null })
    {
        const R = this.RAPIER
        _q.setFromEuler(_e.set(rotX, rotY, rotZ, 'YXZ'))
        const col = this.physics.createCollider(
            R.ColliderDesc.cuboid(w / 2, h / 2, l / 2)
                .setTranslation(x, y, z)
                .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
                .setFriction(friction)
                .setCollisionGroups(groups(GROUP_GROUND, 0xffff)),
            this.groundBody
        )
        if(surface) this.colliderSurface.set(col.handle, SURFACES[surface])
        let mesh = null
        if(visible)
        {
            mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), material || this.mat(color, { flatShading: true }))
            mesh.position.set(x, y, z)
            mesh.quaternion.copy(_q)
            mesh.castShadow = castShadow
            mesh.receiveShadow = true
            this.scene.add(mesh)
        }
        return { collider: col, mesh }
    }

    addCylinderCollider(x, z, radius, height)
    {
        const R = this.RAPIER
        this.physics.createCollider(
            R.ColliderDesc.cylinder(height / 2, radius).setTranslation(x, height / 2, z).setCollisionGroups(groups(GROUP_GROUND, 0xffff)),
            this.groundBody
        )
    }

    // ---------- Dynamic props ----------
    addCone(x, z, { color = 0xff7a1f, tag = null } = {})
    {
        const R = this.RAPIER
        const body = this.physics.createRigidBody(
            R.RigidBodyDesc.dynamic().setTranslation(x, 0.38, z).setLinearDamping(0.3).setAngularDamping(0.5)
        )
        const col = this.physics.createCollider(
            R.ColliderDesc.cone(0.36, 0.24).setDensity(55).setFriction(0.7).setRestitution(0.2)
                .setCollisionGroups(groups(GROUP_PROPS, 0xffff)),
            body
        )
        if(!this.coneGeo)
        {
            this.coneGeo = new THREE.ConeGeometry(0.24, 0.72, 12)
            this.coneGeo.translate(0, 0, 0)
            this.coneBaseGeo = new THREE.BoxGeometry(0.52, 0.05, 0.52)
            this.coneBaseGeo.translate(0, -0.34, 0)
            this.stripeGeo = new THREE.CylinderGeometry(0.115, 0.165, 0.12, 12)
            this.stripeGeo.translate(0, 0.02, 0)
        }
        const group = new THREE.Group()
        if(assets.car.cone)
        {
            const m = assets.car.cone.clone(true)
            m.scale.setScalar(1.2)
            m.position.y = - 0.36
            m.traverse((o) => { if(o.isMesh) { o.castShadow = true; o.material = this.coneMat ||= toon({ map: o.material.map, color: 0xffffff }) } })
            group.add(m)
        }
        else
        {
            const cone = new THREE.Mesh(this.coneGeo, this.mat(color))
            cone.castShadow = true
            const base = new THREE.Mesh(this.coneBaseGeo, this.mat(0x2a2a2a))
            const stripe = new THREE.Mesh(this.stripeGeo, this.mat(0xffffff))
            group.add(cone, base, stripe)
        }
        this.scene.add(group)
        const prop = { body, collider: col, mesh: group, home: { x, y: 0.38, z }, tag, hit: false }
        this.props.push(prop)
        this.syncProp(prop)
        return prop
    }

    resetProp(prop)
    {
        prop.body.setTranslation(prop.home, true)
        prop.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true)
        prop.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
        prop.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
        prop.hit = false
        this.syncProp(prop)
    }

    propDisplaced(prop)
    {
        const t = prop.body.translation()
        const r = prop.body.rotation()
        const tilt = 1 - 2 * (r.x * r.x + r.z * r.z) // up.y
        return Math.hypot(t.x - prop.home.x, t.z - prop.home.z) > 0.25 || tilt < 0.85
    }

    syncProp(prop)
    {
        const t = prop.body.translation()
        const r = prop.body.rotation()
        prop.mesh.position.set(t.x, t.y, t.z)
        prop.mesh.quaternion.set(r.x, r.y, r.z, r.w)
    }

    update()
    {
        for(const p of this.props)
        {
            if(!p.body.isSleeping()) this.syncProp(p)
        }
    }

    // ---------- Decorations ----------
    addPaint({ x, z, w, l, rotY = 0, color = 0xffffff, layer = 4 })
    {
        const geo = new THREE.PlaneGeometry(w, l)
        geo.rotateX(- Math.PI / 2)
        const mesh = new THREE.Mesh(geo, this.mat(color, { polygonOffset: true, polygonOffsetFactor: - layer, polygonOffsetUnits: - layer * 2 }))
        mesh.position.set(x, 0.04, z)
        mesh.rotation.y = rotY
        mesh.receiveShadow = true
        this.scene.add(mesh)
        return mesh
    }

    addCheckerLine({ x, z, w, rotY = 0, depth = 1.6 })
    {
        const canvas = document.createElement('canvas')
        canvas.width = 128; canvas.height = 16
        const ctx = canvas.getContext('2d')
        for(let i = 0; i < 16; i++) for(let j = 0; j < 2; j++)
        {
            ctx.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4'
            ctx.fillRect(i * 8, j * 8, 8, 8)
        }
        const tex = new THREE.CanvasTexture(canvas)
        tex.colorSpace = THREE.SRGBColorSpace
        tex.magFilter = THREE.NearestFilter
        const geo = new THREE.PlaneGeometry(w, depth)
        geo.rotateX(- Math.PI / 2)
        const mesh = new THREE.Mesh(geo, toon({ map: tex, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }))
        mesh.position.set(x, 0.045, z)
        mesh.rotation.y = rotY
        mesh.receiveShadow = true
        this.scene.add(mesh)
        return mesh
    }

    makeLabelTexture(lines, { bg = '#1b1d24', fg = '#ffffff', accent = '#ffb43a', width = 512, height = 256 } = {})
    {
        const canvas = document.createElement('canvas')
        canvas.width = width; canvas.height = height
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, width, height)
        ctx.fillStyle = accent
        ctx.fillRect(0, height - 14, width, 14)
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const n = lines.length
        lines.forEach((line, i) =>
        {
            const big = i === 0
            ctx.fillStyle = big ? fg : 'rgba(255,255,255,0.75)'
            ctx.font = `${big ? 800 : 600} ${big ? Math.round(height * 0.26) : Math.round(height * 0.14)}px "Inter", "Segoe UI", system-ui, sans-serif`
            const y = n === 1 ? height * 0.46 : big ? height * 0.36 : height * (0.36 + 0.2 * i)
            ctx.fillText(line, width / 2, y, width * 0.92)
        })
        const tex = new THREE.CanvasTexture(canvas)
        tex.colorSpace = THREE.SRGBColorSpace
        tex.anisotropy = 4
        return tex
    }

    addSign({ x, z, rotY = 0, lines, width = 6, height = 3, post = 2.4, accent = '#ffb43a' })
    {
        const group = new THREE.Group()
        const tex = this.makeLabelTexture(lines, { accent })
        const board = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.2), [
            this.mat(0x1b1d24), this.mat(0x1b1d24), this.mat(0x1b1d24), this.mat(0x1b1d24),
            new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }),
            new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })
        ])
        board.position.y = post + height / 2
        board.castShadow = true
        group.add(board)
        for(const s of [-1, 1])
        {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.2, post + height * 0.5, 0.2), this.mat(0x3a3d46))
            p.position.set(s * width * 0.38, (post + height * 0.5) / 2, 0)
            p.castShadow = true
            group.add(p)
        }
        group.position.set(x, 0, z)
        group.rotation.y = rotY
        this.scene.add(group)
        this.addCylinderCollider(x + Math.cos(rotY) * width * 0.38, z - Math.sin(rotY) * width * 0.38, 0.2, 3)
        this.addCylinderCollider(x - Math.cos(rotY) * width * 0.38, z + Math.sin(rotY) * width * 0.38, 0.2, 3)
        return group
    }

    // Start/finish arch spanning a road
    addGate({ x, z, rotY = 0, width = 14, label = 'START', color = 0xffb43a, height = 5.5 })
    {
        const group = new THREE.Group()
        const postMat = this.mat(0x2b2e36)
        for(const s of [-1, 1])
        {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, height, 0.5), postMat)
            p.position.set(s * (width / 2 + 0.6), height / 2, 0)
            p.castShadow = true
            group.add(p)
        }
        const tex = this.makeLabelTexture([label], { accent: '#' + new THREE.Color(color).getHexString(), width: 1024, height: 128 })
        const banner = new THREE.Mesh(new THREE.BoxGeometry(width + 1.7, 1.3, 0.3), [
            postMat, postMat, postMat, postMat,
            new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })
        ])
        banner.position.y = height - 0.4
        banner.castShadow = true
        group.add(banner)
        group.position.set(x, 0, z)
        group.rotation.y = rotY
        this.scene.add(group)
        const cos = Math.cos(rotY), sin = Math.sin(rotY)
        for(const s of [-1, 1])
        {
            const ox = s * (width / 2 + 0.6)
            this.addCylinderCollider(x + ox * cos, z - ox * sin, 0.35, height)
        }
        return group
    }

    // A glowing ring on the ground marking an activity start zone
    addStartPad({ x, z, rotY = 0, color = 0xffb43a })
    {
        const group = new THREE.Group()
        const ring = new THREE.Mesh(new THREE.RingGeometry(3.6, 4.2, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 }))
        ring.rotation.x = - Math.PI / 2
        ring.position.y = 0.06
        group.add(ring)
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.8, 3), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 }))
        arrow.rotation.x = - Math.PI / 2
        arrow.position.set(0, 0.07, -2)
        arrow.scale.set(1, 1, 0.05)
        group.add(arrow)
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(3.9, 3.9, 1.6, 48, 1, true), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }))
        beam.position.y = 0.8
        group.add(beam)
        group.position.set(x, 0, z)
        group.rotation.y = rotY
        this.scene.add(group)
        group.userData.ring = ring
        group.userData.beam = beam
        return group
    }

    addBarrierLine(points, { color = 0xe8e4da, height = 0.9, thickness = 0.6, stripe = 0xd93a32 } = {})
    {
        for(let i = 0; i < points.length - 1; i++)
        {
            const a = points[i], b = points[i + 1]
            const len = Math.hypot(b.x - a.x, b.z - a.z)
            const rotY = Math.atan2(b.x - a.x, b.z - a.z)
            this.addBox({ x: (a.x + b.x) / 2, y: height / 2, z: (a.z + b.z) / 2, w: thickness, h: height, l: len, rotY, color: i % 2 ? color : stripe })
        }
    }

    exclude(x, z, r)
    {
        this.exclusions.push({ x, z, r })
    }
}
