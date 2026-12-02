// Headless physics test: run with `node tools/physics-test.mjs [vehicleId]`
import RAPIER from '@dimforge/rapier3d-compat'
import { VEHICLES, SURFACES } from '../src/vehicles.js'
import { VehicleSim, groups, GROUP_GROUND } from '../src/physics/vehicle.js'

await RAPIER.init()
const dt = 1 / 120

function makeWorld()
{
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
    world.timestep = dt
    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0).setCollisionGroups(groups(GROUP_GROUND, 0xffff)), ground)
    return world
}

function run(spec, mode)
{
    const world = makeWorld()
    const car = new VehicleSim(RAPIER, world, spec, { gripMul: 1, surfaceAt: () => SURFACES.asphalt })
    car.reset(0, 0, 0, 0)
    const input = { throttle: 0, brake: 0, steer: 0, handbrake: 0 }
    // settle
    for(let i = 0; i < 240; i++) { car.step(dt, input); world.step() }
    car.readState()
    const z0 = car.position.z
    const out = {}
    let t = 0
    if(mode === 'accel')
    {
        input.throttle = 1
        while(t < 40)
        {
            car.step(dt, input); world.step(); t += dt
            car.readState()
            const kmh = car.forwardSpeed * 3.6
            if(!out.t100 && kmh >= 100) out.t100 = t.toFixed(2)
            const dist = z0 - car.position.z
            if(!out.t201 && dist >= 201) { out.t201 = t.toFixed(2); out.v201 = kmh.toFixed(0) }
            if(!out.t402 && dist >= 402) { out.t402 = t.toFixed(2); out.v402 = kmh.toFixed(0) }
        }
        out.v40s = (car.forwardSpeed * 3.6).toFixed(0)
        out.gear = car.drivetrain.gear
        out.drift = (car.position.x).toFixed(2)
        out.pitch = car.forward.y.toFixed(3)
    }
    if(mode === 'brake')
    {
        input.throttle = 1
        while(car.forwardSpeed * 3.6 < 100 && t < 30) { car.step(dt, input); world.step(); t += dt; car.readState() }
        input.throttle = 0; input.brake = 1
        const zb = car.position.z
        t = 0
        while(car.speed > 0.05 && t < 15) { car.step(dt, input); world.step(); t += dt; car.readState() }
        out.brake100 = (zb - car.position.z).toFixed(1) + ' m'
        out.time = t.toFixed(2)
    }
    if(mode === 'circle')
    {
        // steady-state cornering on a 40 m radius using a simple speed controller
        const R = 40
        let vT = 8
        let best = 0
        while(t < 60)
        {
            car.readState()
            const px = car.position.x - R, pz = car.position.z
            const dist = Math.hypot(px, pz)
            // tangent direction (counter-clockwise viewed from top)
            const ang = Math.atan2(pz, px)
            const tx = - Math.sin(ang), tz = Math.cos(ang)
            const err = dist - R
            const desX = tx - px / dist * err * 0.15, desZ = tz - pz / dist * err * 0.15
            const f = car.forward, r = car.right
            const lat = desX * r.x + desZ * r.z, lon = desX * f.x + desZ * f.z
            input.steer = Math.max(-1, Math.min(1, Math.atan2(lat, lon) * 3))
            vT += dt * 0.25
            input.throttle = car.forwardSpeed < vT ? 0.6 : 0
            car.step(dt, input); world.step(); t += dt
            if(Math.abs(err) < 2.5 && t > 5) best = Math.max(best, car.forwardSpeed * car.forwardSpeed / R / 9.81)
            if(Math.abs(err) > 6 && t > 5) break
        }
        out.maxLatG = best.toFixed(2)
    }
    return out
}

const ids = process.argv[2] ? [process.argv[2]] : VEHICLES.map((v) => v.id)
for(const id of ids)
{
    const spec = VEHICLES.find((v) => v.id === id)
    console.log(id.padEnd(9), JSON.stringify(run(spec, 'accel')), JSON.stringify(run(spec, 'brake')), JSON.stringify(run(spec, 'circle')))
}
