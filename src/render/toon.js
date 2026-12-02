import * as THREE from 'three'

// Cel-shading: a 4-step light ramp shared by every toon material.
let gradient = null
export function toonGradient()
{
    if(gradient) return gradient
    const steps = new Uint8Array([90, 160, 215, 255])
    gradient = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat)
    gradient.minFilter = THREE.NearestFilter
    gradient.magFilter = THREE.NearestFilter
    gradient.generateMipmaps = false
    gradient.needsUpdate = true
    return gradient
}

const IGNORED = ['roughness', 'metalness', 'flatShading', 'envMapIntensity']

// Drop-in replacement for MeshStandardMaterial params → MeshToonMaterial
export function toon(params = {})
{
    const p = { ...params }
    for(const k of IGNORED) delete p[k]
    return new THREE.MeshToonMaterial({ gradientMap: toonGradient(), ...p })
}

// Shared animated uniforms (wind time) for vegetation shaders
export const sharedUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() }
}
