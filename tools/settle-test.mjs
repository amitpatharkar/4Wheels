// "Butter" test: steer 1 s at speed with the keyboard, release, measure how the car settles.
// node tools/settle-test.mjs [vehicleId] [assist 0|1]
import RAPIER from '@dimforge/rapier3d-compat'
import { VEHICLES, SURFACES } from '../src/vehicles.js'
import { VehicleSim, groups, GROUP_GROUND } from '../src/physics/vehicle.js'
import { Input } from '../src/input.js'
await RAPIER.init()
const dt = 1 / 120
function test(spec, kmh, assist)
{
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = dt
    const g = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0).setCollisionGroups(groups(GROUP_GROUND, 0xffff)), g)
    const car = new VehicleSim(RAPIER, world, spec, { gripMul: 1, surfaceAt: () => SURFACES.asphalt })
    car.assists.steerAssist = assist
    car.reset(0, 0, 0, 0)
    globalThis.window = { addEventListener() {} }; const input = new Input(); delete globalThis.window
    input.pollGamepad = () => null
    const drive = (keys, sec, fn) => { input.keys = new Set(keys); for(let i = 0; i < sec * 120; i++) { const c = input.sample(dt, car.speed); c.throttle = car.forwardSpeed * 3.6 < kmh ? 0.45 : 0; fn && fn(); car.step(dt, c); world.step() } }
    let t = 0; while(car.forwardSpeed * 3.6 < kmh && t < 30) { input.keys = new Set(['ArrowUp']); car.step(dt, input.sample(dt, car.speed)); world.step(); t += dt }
    drive(['ArrowRight'], 1.0)
    const yaw0 = Math.abs(car.yawRate)
    // after release: time until yaw rate < 10 % and body slip < 1.5°, and max overshoot (opposite yaw)
    let settle = null, over = 0, k = 0, maxBeta = 0
    drive([], 3, () =>
    {
        k++
        const y = car.yawRate
        if(y > 0) over = Math.max(over, y) // turning right is negative yaw; positive = swinging back the other way
        maxBeta = Math.max(maxBeta, Math.abs(car.bodySlip))
        if(settle === null && Math.abs(y) < 0.1 * yaw0 && Math.abs(car.bodySlip) < 0.026) settle = k / 120
    })
    return `${kmh}: settle=${settle === null ? '>3' : settle.toFixed(2)}s overshoot=${(over * 57.3).toFixed(0)}°/s`
}
const ids = process.argv[2] && process.argv[2] !== 'all' ? [process.argv[2]] : VEHICLES.map((v) => v.id)
const assist = process.argv[3] !== undefined ? Number(process.argv[3]) : 0.6
for(const id of ids) console.log(id.padEnd(9), 'assist', assist, '|', [40, 80, 130].map((k) => test(VEHICLES.find((v) => v.id === id), k, assist)).join(' | '))
