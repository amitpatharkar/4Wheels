import * as THREE from 'three'
import { toonGradient, sharedUniforms } from './toon.js'

// Dense, wind-swept grass that follows the camera.
// One tile of blades is wrapped around the focus point in the vertex shader, so a
// fixed number of instances covers an endless field. Blades are hidden on paved
// areas using a mask texture drawn from the world's surface layout, sway with a
// travelling wind, fade out at the tile edge and bend away from the car.
const EXTENT = 900 // mask covers ±EXTENT metres

function buildMask(world)
{
    const size = 2048
    const c = document.createElement('canvas')
    c.width = c.height = size
    const ctx = c.getContext('2d')
    const s = size / (EXTENT * 2)
    const tx = (x) => (x + EXTENT) * s
    const tz = (z) => (z + EXTENT) * s
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, size, size)
    ctx.fillStyle = '#000'
    ctx.strokeStyle = '#000'
    const mm = world.minimap
    for(const r of mm.rects)
    {
        ctx.save()
        ctx.translate(tx(r.x), tz(r.z))
        ctx.rotate(- r.rotY)
        ctx.fillRect(- (r.w / 2 + 0.8) * s, - (r.l / 2 + 0.8) * s, (r.w + 1.6) * s, (r.l + 1.6) * s)
        ctx.restore()
    }
    for(const r of mm.rings)
    {
        ctx.beginPath()
        ctx.arc(tx(r.x), tz(r.z), (r.r1 + r.r2) / 2 * s, 0, Math.PI * 2)
        ctx.lineWidth = (r.r2 - r.r1 + 1.6) * s
        ctx.stroke()
        if(r.r1 === 0) { ctx.beginPath(); ctx.arc(tx(r.x), tz(r.z), (r.r2 + 0.8) * s, 0, Math.PI * 2); ctx.fill() }
    }
    for(const p of mm.paths)
    {
        ctx.beginPath()
        p.points.forEach((q, i) => i ? ctx.lineTo(tx(q.x), tz(q.z)) : ctx.moveTo(tx(q.x), tz(q.z)))
        if(p.closed) ctx.closePath()
        ctx.lineWidth = (p.width + 3) * s
        ctx.lineJoin = 'round'
        ctx.lineCap = 'round'
        ctx.stroke()
    }
    for(const b of world.grassBlockers || [])
    {
        ctx.save()
        ctx.translate(tx(b.x), tz(b.z))
        ctx.rotate(- (b.rotY || 0))
        ctx.fillRect(- b.w / 2 * s, - b.l / 2 * s, b.w * s, b.l * s)
        ctx.restore()
    }
    const tex = new THREE.CanvasTexture(c)
    tex.minFilter = THREE.LinearFilter
    tex.generateMipmaps = false
    return tex
}

export class Grass
{
    constructor(scene, world, { count = 110000, size = 70 } = {})
    {
        this.size = size
        // Blade: 5 vertices, 3 triangles, tapering to a tip. y in [0, 1] is the height parameter.
        const base = new THREE.BufferGeometry()
        base.setAttribute('position', new THREE.Float32BufferAttribute([
            -0.5, 0, 0, 0.5, 0, 0,
            -0.32, 0.5, 0, 0.32, 0.5, 0,
            0, 1, 0
        ], 3))
        base.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4])
        const geo = new THREE.InstancedBufferGeometry()
        geo.index = base.index
        geo.attributes.position = base.attributes.position
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(15).fill(0).map((_, i) => i % 3 === 1 ? 1 : 0), 3))
        const offsets = new Float32Array(count * 2)
        const rand = new Float32Array(count * 3)
        for(let i = 0; i < count; i++)
        {
            offsets[i * 2] = (Math.random() - 0.5) * size
            offsets[i * 2 + 1] = (Math.random() - 0.5) * size
            rand[i * 3] = 0.45 + Math.random() * 0.75     // height
            rand[i * 3 + 1] = Math.random() * Math.PI * 2 // rotation / phase
            rand[i * 3 + 2] = Math.random()               // colour variation
        }
        geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 2))
        geo.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 3))
        geo.instanceCount = count
        geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6)

        const uniforms = {
            uTime: sharedUniforms.uTime,
            uCar: sharedUniforms.uCar,
            uCenter: { value: new THREE.Vector2() },
            uSize: { value: size },
            uMask: { value: buildMask(world) },
            uBase: { value: new THREE.Color(0x3f7f2c) },
            uTip: { value: new THREE.Color(0x9fcf55) }
        }
        this.uniforms = uniforms
        const mat = new THREE.MeshToonMaterial({ gradientMap: toonGradient(), side: THREE.DoubleSide })
        mat.onBeforeCompile = (shader) =>
        {
            Object.assign(shader.uniforms, uniforms)
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>
                    attribute vec2 aOffset;
                    attribute vec3 aRand;
                    uniform float uTime;
                    uniform vec3 uCar;
                    uniform vec2 uCenter;
                    uniform float uSize;
                    uniform sampler2D uMask;
                    varying float vTip;
                    varying float vVar;`)
                .replace('#include <begin_vertex>', `
                    vec2 wp = aOffset + floor((uCenter - aOffset) / uSize + 0.5) * uSize;
                    float dist = length(wp - uCenter);
                    float fade = 1.0 - smoothstep(uSize * 0.3, uSize * 0.48, dist);
                    vec2 muv = (wp + ${EXTENT.toFixed(1)}) / ${(EXTENT * 2).toFixed(1)};
                    float mask = texture2D(uMask, vec2(muv.x, 1.0 - muv.y)).r;
                    float h = aRand.x * fade * smoothstep(0.35, 0.9, mask) * 0.58;
                    float t = position.y;
                    float c = cos(aRand.y), s = sin(aRand.y);
                    vec2 side = vec2(c, s) * position.x * 0.11;
                    // travelling gusts + per-blade flutter
                    float gust = sin(uTime * 1.3 + wp.x * 0.09 + wp.y * 0.05) * 0.5 + 0.5;
                    vec2 wind = vec2(0.9, 0.35) * (0.15 + gust * 0.45) + vec2(sin(uTime * 4.0 + aRand.y * 6.0), cos(uTime * 3.3 + aRand.y * 5.0)) * 0.06;
                    // pushed away by the car
                    vec2 away = wp - uCar.xz;
                    float push = 1.0 - smoothstep(1.2, 3.2, length(away));
                    wind += normalize(away + 0.001) * push * 1.6;
                    vec2 bend = wind * t * t * h;
                    vec3 transformed = vec3(wp.x + side.x + bend.x, t * h * (1.0 - push * 0.5), wp.y + side.y + bend.y);
                    vTip = t;
                    vVar = aRand.z;`)
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>
                    uniform vec3 uBase;
                    uniform vec3 uTip;
                    varying float vTip;
                    varying float vVar;`)
                .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4(mix(uBase, uTip, vTip) * (0.88 + vVar * 0.24), opacity);`)
        }
        this.mesh = new THREE.Mesh(geo, mat)
        this.mesh.frustumCulled = false
        this.mesh.receiveShadow = true
        scene.add(this.mesh)
    }

    update(focus)
    {
        this.uniforms.uCenter.value.set(focus.x, focus.z)
    }
}
