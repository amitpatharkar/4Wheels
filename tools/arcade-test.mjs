// Headless metrics for the arcade driving model: node tools/arcade-test.mjs [vehicleId]
import RAPIER from '@dimforge/rapier3d-compat'
import { VEHICLES, SURFACES } from '../src/vehicles.js'
import { groups, GROUP_GROUND } from '../src/physics/vehicle.js'
import { ArcadeVehicle } from '../src/physics/arcade.js'
await RAPIER.init()
const dt = 1 / 120
function setup(spec)
{
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = dt
    const g = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0).setCollisionGroups(groups(GROUP_GROUND, 0xffff)), g)
    const car = new ArcadeVehicle(RAPIER, world, spec, { gripMul: 1, surfaceAt: () => SURFACES.asphalt })
    car.reset(0, 0, 0, 0)
    const run = (inp, sec, fn) => { for(let i = 0; i < sec * 120; i++) { car.step(dt, { throttle: 0, brake: 0, steer: 0, ...inp }); world.step(); car.readState(); fn && fn() } }
    run({}, 2)
    return { car, run }
}
for(const spec of process.argv[2] ? [VEHICLES.find((v) => v.id === process.argv[2])] : VEHICLES)
{
    const o = []
    let { car, run } = setup(spec)
    o.push(`h=${(car.position.y + car.groundLocalY).toFixed(2)}`)
    const z0 = car.position.z
    let t = 0, t100 = null, t201 = null
    run({ throttle: 1 }, 30, () => { t += dt; if(!t100 && car.forwardSpeed * 3.6 >= 100) t100 = t; if(!t201 && z0 - car.position.z >= 201) t201 = t })
    o.push(`moved=${(z0 - car.position.z).toFixed(0)}m 0-100=${t100 ? t100.toFixed(1) : '-'} 201m=${t201 ? t201.toFixed(1) : '-'} vmax=${(car.speed * 3.6).toFixed(0)}`)
    ;({ car, run } = setup(spec))
    run({ throttle: 1 }, 30, () => {}); 
    ;({ car, run } = setup(spec))
    let tt = 0; while(car.forwardSpeed * 3.6 < 60 && tt < 20) { run({ throttle: 1 }, 1 / 120); tt += dt }
    let lat = 0, yaw = 0
    run({ throttle: 0.5, steer: 1 }, 2, () => { lat = Math.max(lat, Math.abs(car.gLat)); yaw = car.yawRate })
    o.push(`steerRight yaw=${(yaw * 57.3).toFixed(0)}°/s (neg=right) lat=${lat.toFixed(2)}g v=${(car.speed * 3.6).toFixed(0)} R=${(car.speed / Math.abs(yaw)).toFixed(0)}m β=${(car.bodySlip * 57.3).toFixed(0)}°`)
    ;({ car, run } = setup(spec))
    tt = 0; while(car.forwardSpeed * 3.6 < 100 && tt < 30) { run({ throttle: 1 }, 1 / 120); tt += dt }
    const zb = car.position.z; let tb = 0
    while(car.speed > 0.2 && tb < 10) { run({ brake: 1 }, 1 / 120); tb += dt }
    o.push(`brake100=${(zb - car.position.z).toFixed(0)}m`)
    ;({ car, run } = setup(spec))
    tt = 0; while(car.forwardSpeed * 3.6 < 60 && tt < 30) { run({ throttle: 1 }, 1 / 120); tt += dt }
    const v0 = car.speed; run({}, 1)
    o.push(`coast=${((v0 - car.speed) / 9.81).toFixed(2)}g`)
    ;({ car, run } = setup(spec))
    let maxY = 0; const y0 = car.position.y
    run({ jump: true }, 0.4); run({ jump: false }, 1.2, () => { maxY = Math.max(maxY, car.position.y - y0) })
    o.push(`hop=${maxY.toFixed(2)}m`)
    console.log(spec.id.padEnd(9), o.join(' | '))
}
