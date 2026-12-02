// Keyboard-style handling metrics. node tools/handling-test.mjs [vehicleId]
import RAPIER from '@dimforge/rapier3d-compat'
import { VEHICLES, SURFACES } from '../src/vehicles.js'
import { VehicleSim, groups, GROUP_GROUND } from '../src/physics/vehicle.js'
import { Input } from '../src/input.js'
await RAPIER.init()
const dt = 1 / 120
function setup(spec)
{
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = dt
    const g = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0).setCollisionGroups(groups(GROUP_GROUND, 0xffff)), g)
    const car = new VehicleSim(RAPIER, world, spec, { gripMul: 1, surfaceAt: () => SURFACES.asphalt })
    if(process.env.ASSIST !== undefined) car.assists.steerAssist = Number(process.env.ASSIST)
    car.reset(0, 0, 0, 0)
    globalThis.window = { addEventListener() {} }
    const input = new Input()
    delete globalThis.window
    input.pollGamepad = () => null
    for(let i = 0; i < 240; i++) { car.step(dt, input.sample(dt, 0)); world.step() }
    const drive = (keys, seconds, fn) => { input.keys = new Set(keys); for(let i = 0; i < seconds * 120; i++) { const c = input.sample(dt, car.speed); if(fn) fn(c); car.step(dt, c); world.step() } }
    const toSpeed = (kmh) => { let t = 0; while(car.forwardSpeed * 3.6 < kmh && t < 30) { drive(['ArrowUp'], 1 / 120); t += dt } }
    return { car, drive, toSpeed }
}
function turnIn(spec, kmh)
{
    const { car, drive, toSpeed } = setup(spec)
    toSpeed(kmh)
    let t = 0, t90 = null, peak = 0, rates = []
    drive(['ArrowRight'], 2.0, (c) => { c.throttle = car.forwardSpeed * 3.6 < kmh ? 0.5 : 0; rates.push(Math.abs(car.yawRate)) })
    peak = Math.max(...rates)
    t90 = rates.findIndex((r) => r >= 0.9 * peak) / 120
    const last = rates.slice(-120)
    const mean = last.reduce((a, b) => a + b, 0) / last.length
    const wob = (Math.max(...last) - Math.min(...last)) * 57.3
    let lat = 0
    drive(['ArrowRight'], 1, (c) => { c.throttle = car.forwardSpeed * 3.6 < kmh ? 0.5 : 0; lat += Math.abs(car.gLat) / 120 })
    return `${kmh}: t90=${t90.toFixed(2)}s ${lat.toFixed(2)}g wobble=${wob.toFixed(0)}°/s β=${Math.abs(car.bodySlip * 57.3).toFixed(0)}°`
}
function liftOff(spec)
{
    const { car, drive, toSpeed } = setup(spec)
    toSpeed(110)
    let maxB = 0
    drive(['ArrowRight', 'ArrowUp'], 1.2, (c) => { c.throttle = 0.6 })
    drive(['ArrowRight'], 1.5, () => { maxB = Math.max(maxB, Math.abs(car.bodySlip)) })
    return `lift-off β=${(maxB * 57.3).toFixed(0)}°`
}
function powerOver(spec)
{
    const { car, drive, toSpeed } = setup(spec)
    toSpeed(40)
    let maxB = 0
    drive(['ArrowRight'], 0.8)
    drive(['ArrowRight', 'ArrowUp'], 2, () => { maxB = Math.max(maxB, Math.abs(car.bodySlip)) })
    return `power β=${(maxB * 57.3).toFixed(0)}° ${maxB > 0.6 ? 'SPIN' : ''}`
}
const ids = process.argv[2] ? [process.argv[2]] : VEHICLES.map((v) => v.id)
for(const id of ids)
{
    const spec = VEHICLES.find((v) => v.id === id)
    console.log(id.padEnd(9), [30, 70, 120].map((k) => turnIn(spec, k)).join(' | '), '|', liftOff(spec), '|', powerOver(spec))
}
