import * as THREE from 'three'

// ---------- Skid marks: ring buffer of flat quads ----------
export class SkidMarks
{
    constructor(scene, max = 3000)
    {
        this.max = max
        const geo = new THREE.PlaneGeometry(1, 1)
        geo.rotateX(- Math.PI / 2)
        this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({
            color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false,
            polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -16
        }), max)
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        this.mesh.frustumCulled = false
        this.mesh.count = 0
        this.index = 0
        this.last = [null, null, null, null]
        this.dummy = new THREE.Object3D()
        this.color = new THREE.Color()
        const zero = new THREE.Matrix4().makeScale(0, 0, 0)
        for(let i = 0; i < max; i++) { this.mesh.setMatrixAt(i, zero); this.mesh.setColorAt(i, this.color.set(0x000000)) }
        scene.add(this.mesh)
    }

    // intensity 0..1, colour depends on surface
    add(wheelIndex, point, width, intensity, surfaceId)
    {
        const last = this.last[wheelIndex]
        if(!last || intensity <= 0)
        {
            this.last[wheelIndex] = intensity > 0 ? point.clone() : null
            return
        }
        const dx = point.x - last.x, dz = point.z - last.z
        const len = Math.hypot(dx, dz)
        if(len < 0.25) return
        if(len > 3) { this.last[wheelIndex] = point.clone(); return }
        const d = this.dummy
        d.position.set((point.x + last.x) / 2, Math.max(point.y, last.y) + 0.035, (point.z + last.z) / 2)
        d.rotation.set(0, Math.atan2(dx, dz), 0)
        d.scale.set(width, 1, len + 0.05)
        d.updateMatrix()
        this.mesh.setMatrixAt(this.index, d.matrix)
        const dirt = surfaceId === 'grass' || surfaceId === 'gravel' || surfaceId === 'dirt'
        const shade = dirt ? 0.32 : 0.08 + (1 - intensity) * 0.25
        this.color.setRGB(shade * (dirt ? 1.15 : 1), shade * (dirt ? 0.95 : 1), shade * (dirt ? 0.7 : 1))
        this.mesh.setColorAt(this.index, this.color)
        this.index = (this.index + 1) % this.max
        this.mesh.count = Math.min(this.max, this.mesh.count + 1)
        this.mesh.instanceMatrix.needsUpdate = true
        this.mesh.instanceColor.needsUpdate = true
        last.copy(point)
    }

    clear()
    {
        const zero = new THREE.Matrix4().makeScale(0, 0, 0)
        for(let i = 0; i < this.max; i++) this.mesh.setMatrixAt(i, zero)
        this.mesh.instanceMatrix.needsUpdate = true
        this.last = [null, null, null, null]
    }
}

// ---------- Smoke & dust particles ----------
const particleVertex = /* glsl */`
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
uniform float uScale;
void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uScale / -mv.z;
    vAlpha = aAlpha;
    vColor = aColor;
}`
const particleFragment = /* glsl */`
varying float vAlpha;
varying vec3 vColor;
void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if(d > 0.5) discard;
    float a = smoothstep(0.5, 0.15, d) * vAlpha;
    gl_FragColor = vec4(vColor, a);
}`

export class Particles
{
    constructor(scene, max = 1200)
    {
        this.max = max
        this.pos = new Float32Array(max * 3)
        this.vel = new Float32Array(max * 3)
        this.life = new Float32Array(max)
        this.maxLife = new Float32Array(max)
        this.size = new Float32Array(max)
        this.grow = new Float32Array(max)
        this.alpha = new Float32Array(max)
        this.alpha0 = new Float32Array(max)
        this.color = new Float32Array(max * 3)
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage))
        geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage))
        geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage))
        geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage))
        this.material = new THREE.ShaderMaterial({
            vertexShader: particleVertex,
            fragmentShader: particleFragment,
            transparent: true,
            depthWrite: false,
            uniforms: { uScale: { value: 400 } }
        })
        this.points = new THREE.Points(geo, this.material)
        this.points.frustumCulled = false
        scene.add(this.points)
        this.cursor = 0
    }

    emit(p, v, { size = 1, grow = 2, life = 1.5, alpha = 0.5, color = [0.9, 0.9, 0.9] } = {})
    {
        const i = this.cursor
        this.cursor = (this.cursor + 1) % this.max
        this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z
        this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z
        this.life[i] = life
        this.maxLife[i] = life
        this.size[i] = size
        this.grow[i] = grow
        this.alpha0[i] = alpha
        this.alpha[i] = alpha
        this.color[i * 3] = color[0]; this.color[i * 3 + 1] = color[1]; this.color[i * 3 + 2] = color[2]
    }

    update(dt, viewportHeight)
    {
        this.material.uniforms.uScale.value = viewportHeight * 0.9
        for(let i = 0; i < this.max; i++)
        {
            if(this.life[i] <= 0) { this.alpha[i] = 0; continue }
            this.life[i] -= dt
            const k = Math.max(0, this.life[i] / this.maxLife[i])
            this.vel[i * 3] *= 1 - dt * 1.5
            this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * (1 - dt * 1.5) + dt * 0.6
            this.vel[i * 3 + 2] *= 1 - dt * 1.5
            this.pos[i * 3] += this.vel[i * 3] * dt
            this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt
            this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt
            this.size[i] += this.grow[i] * dt
            this.alpha[i] = this.alpha0[i] * k * Math.min(1, (this.maxLife[i] - this.life[i]) * 8)
        }
        const g = this.points.geometry
        g.attributes.position.needsUpdate = true
        g.attributes.aSize.needsUpdate = true
        g.attributes.aAlpha.needsUpdate = true
        g.attributes.aColor.needsUpdate = true
    }
}

// ---------- Rain ----------
export class Rain
{
    constructor(scene, intensity)
    {
        this.intensity = intensity
        this.count = Math.floor(5000 * intensity)
        this.positions = new Float32Array(this.count * 6)
        this.speed = new Float32Array(this.count)
        for(let i = 0; i < this.count; i++) this.reset(i, null, true)
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage))
        this.lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xaab8cc, transparent: true, opacity: 0.45 }))
        this.lines.frustumCulled = false
        this.visible = intensity > 0
        this.lines.visible = this.visible
        scene.add(this.lines)
    }

    reset(i, center, initial)
    {
        const cx = center ? center.x : 0, cz = center ? center.z : 0
        const x = cx + (Math.random() - 0.5) * 80
        const z = cz + (Math.random() - 0.5) * 80
        const y = initial ? Math.random() * 30 : 30 + Math.random() * 5
        const p = this.positions
        p[i * 6] = x; p[i * 6 + 1] = y; p[i * 6 + 2] = z
        p[i * 6 + 3] = x + 0.05; p[i * 6 + 4] = y - 0.7; p[i * 6 + 5] = z + 0.05
        this.speed[i] = 22 + Math.random() * 8
    }

    update(dt, center)
    {
        if(!this.visible) return
        const p = this.positions
        for(let i = 0; i < this.count; i++)
        {
            const dy = this.speed[i] * dt
            p[i * 6 + 1] -= dy
            p[i * 6 + 4] -= dy
            const dx = p[i * 6] - center.x, dz = p[i * 6 + 2] - center.z
            if(p[i * 6 + 4] < 0 || Math.abs(dx) > 45 || Math.abs(dz) > 45) this.reset(i, center, false)
        }
        this.lines.geometry.attributes.position.needsUpdate = true
    }
}
