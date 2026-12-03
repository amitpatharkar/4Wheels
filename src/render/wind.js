import * as THREE from 'three'

// Wind streaks: short white ribbons that drift through the air around the camera,
// visualising the same breeze that sways the grass and trees.
export class WindStreaks
{
    constructor(scene, count = 36)
    {
        this.count = count
        this.segs = 14
        const n = count * this.segs * 2
        this.positions = new Float32Array(n * 3)
        this.alphas = new Float32Array(n)
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage))
        geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage))
        const mat = new THREE.ShaderMaterial({
            transparent: true, depthWrite: false,
            vertexShader: 'attribute float aAlpha; varying float vA; void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: 'varying float vA; void main(){ gl_FragColor = vec4(1.0, 1.0, 1.0, vA * 0.55); }'
        })
        this.lines = new THREE.LineSegments(geo, mat)
        this.lines.frustumCulled = false
        scene.add(this.lines)
        this.items = Array.from({ length: count }, () => this.spawn(null))
        this.dir = new THREE.Vector2(0.92, 0.38).normalize()
    }

    spawn(center)
    {
        const c = center || { x: 0, z: 0 }
        return {
            x: c.x + (Math.random() - 0.5) * 90, z: c.z + (Math.random() - 0.5) * 90, y: 1 + Math.random() * 7,
            life: 0, maxLife: 2.5 + Math.random() * 2.5, len: 4 + Math.random() * 5, phase: Math.random() * 6, speed: 7 + Math.random() * 5
        }
    }

    update(dt, time, center)
    {
        let p = 0
        for(let i = 0; i < this.count; i++)
        {
            let it = this.items[i]
            it.life += dt
            if(it.life > it.maxLife || Math.abs(it.x - center.x) > 60 || Math.abs(it.z - center.z) > 60) it = this.items[i] = this.spawn(center)
            it.x += this.dir.x * it.speed * dt
            it.z += this.dir.y * it.speed * dt
            const fade = Math.sin(Math.PI * it.life / it.maxLife)
            let prev = null
            for(let k = 0; k <= this.segs; k++)
            {
                const u = k / this.segs
                const back = (1 - u) * it.len
                const wob = Math.sin(time * 2 + it.phase + u * 4) * 0.35
                const pt = [it.x - this.dir.x * back - this.dir.y * wob, it.y + Math.sin(time * 1.3 + it.phase + u * 3) * 0.25, it.z - this.dir.y * back + this.dir.x * wob]
                const a = fade * Math.sin(Math.PI * u)
                if(prev)
                {
                    this.positions.set(prev.pt, p * 3); this.alphas[p++] = prev.a
                    this.positions.set(pt, p * 3); this.alphas[p++] = a
                }
                prev = { pt, a }
            }
        }
        this.lines.geometry.attributes.position.needsUpdate = true
        this.lines.geometry.attributes.aAlpha.needsUpdate = true
    }
}
