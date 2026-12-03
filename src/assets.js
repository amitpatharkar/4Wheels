import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

// 3D models: Kenney "Car Kit" and "Nature Kit" (CC0 1.0, www.kenney.nl), in public/models.
export const CAR_MODELS = ['hatchback-sports', 'sedan-sports', 'race', 'race-future', 'sedan', 'truck', 'suv-luxury', 'cone', 'box', 'debris-tire']
export const NATURE_MODELS = [
    'tree_oak', 'tree_default', 'tree_fat', 'tree_detailed', 'tree_simple',
    'tree_pineRoundA', 'tree_pineRoundC', 'tree_pineTallA',
    'plant_bushLarge', 'plant_bushDetailed', 'plant_bush',
    'rock_largeA', 'rock_largeC', 'rock_largeE', 'rock_smallA', 'rock_smallC',
    'flower_redA', 'flower_yellowA', 'flower_purpleA',
    'fence_simple', 'fence_planks', 'log', 'log_large', 'log_stack', 'stump_round', 'stump_roundDetailed', 'stump_old',
    'mushroom_redGroup', 'mushroom_tanGroup', 'campfire_logs', 'campfire_stones', 'tent_detailedOpen', 'tent_smallClosed',
    'lily_large', 'lily_small', 'crop_pumpkin', 'pot_large'
]

export const assets = { car: {}, nature: {} }

export async function loadAssets(onProgress)
{
    const loader = new GLTFLoader()
    const jobs = [
        ...CAR_MODELS.map((n) => ['car', n]),
        ...NATURE_MODELS.map((n) => ['nature', n])
    ]
    let done = 0
    await Promise.all(jobs.map(([dir, name]) => loader.loadAsync(`./models/${dir}/${name}.glb`)
        .then((g) => { assets[dir][name] = g.scene })
        .catch((e) => console.warn('Model failed to load', name, e))
        .finally(() => { done++; onProgress && onProgress(done / jobs.length) })))
    return assets
}

// Bake a model into one geometry per material (in model space), for instancing.
export function bakeByMaterial(scene)
{
    scene.updateMatrixWorld(true)
    const groups = new Map()
    scene.traverse((o) =>
    {
        if(!o.isMesh) return
        const mats = Array.isArray(o.material) ? o.material : [o.material]
        const geo = o.geometry
        if(mats.length === 1 || !geo.groups.length)
        {
            const g = geo.clone().applyMatrix4(o.matrixWorld)
            const key = mats[0].name || 'default'
            if(!groups.has(key)) groups.set(key, { material: mats[0], geos: [] })
            groups.get(key).geos.push(g)
        }
        else
        {
            for(const grp of geo.groups)
            {
                const mat = mats[grp.materialIndex]
                const sub = extractGroup(geo, grp).applyMatrix4(o.matrixWorld)
                const key = mat.name || 'default'
                if(!groups.has(key)) groups.set(key, { material: mat, geos: [] })
                groups.get(key).geos.push(sub)
            }
        }
    })
    const out = []
    for(const [name, { material, geos }] of groups) out.push({ name, material, geometry: mergeSimple(geos) })
    return out
}

function extractGroup(geo, grp)
{
    const g = new THREE.BufferGeometry()
    const idx = geo.index.array.slice(grp.start, grp.start + grp.count)
    for(const [k, attr] of Object.entries(geo.attributes)) g.setAttribute(k, attr.clone())
    g.setIndex(Array.from(idx))
    return g
}

function mergeSimple(geos)
{
    if(geos.length === 1) return geos[0]
    // concatenate position/normal(/uv) with re-based indices
    const keys = ['position', 'normal', 'uv'].filter((k) => geos.every((g) => g.attributes[k]))
    const out = new THREE.BufferGeometry()
    let offset = 0
    const index = []
    const arrays = Object.fromEntries(keys.map((k) => [k, []]))
    for(const g of geos)
    {
        for(const k of keys) arrays[k].push(...g.attributes[k].array)
        const idx = g.index ? g.index.array : [...Array(g.attributes.position.count).keys()]
        for(const i of idx) index.push(i + offset)
        offset += g.attributes.position.count
    }
    for(const k of keys) out.setAttribute(k, new THREE.Float32BufferAttribute(arrays[k], k === 'uv' ? 2 : 3))
    out.setIndex(index)
    return out
}
