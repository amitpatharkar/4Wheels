// "Ghost" robot runs: the real vehicle simulation driven flat-out in a private,
// flat physics world. Used to set honest pars for straight-line challenges: the
// par is exactly what this car, on these tyres, in this weather can do with a
// robot pressing the throttle (traction control on, automatic gearbox).
import { VehicleSim, groups, GROUP_GROUND } from './vehicle.js'
import { SURFACES } from '../vehicles.js'

export function ghostStraight(RAPIER, spec, gripMul, distances, VehicleClass = VehicleSim)
{
    const dt = 1 / 120
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
    world.timestep = dt
    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 1, 2000).setTranslation(0, -1, 0).setCollisionGroups(groups(GROUP_GROUND, 0xffff)), ground)
    const car = new VehicleClass(RAPIER, world, spec, { gripMul, surfaceAt: () => SURFACES.asphalt })
    car.reset(0, 0, 0, 0)
    const input = { throttle: 0, brake: 0, steer: 0, handbrake: 0 }
    for(let i = 0; i < 180; i++) { car.step(dt, input); world.step() }
    car.readState()
    const z0 = car.position.z
    input.throttle = 1
    const sorted = [...distances].sort((a, b) => a - b)
    const out = {}
    let t = 0, k = 0
    while(k < sorted.length && t < 60)
    {
        car.step(dt, input)
        world.step()
        car.readState()
        t += dt
        while(k < sorted.length && z0 - car.position.z >= sorted[k])
        {
            out[sorted[k]] = { time: t, speed: car.forwardSpeed }
            k++
        }
    }
    world.free()
    return out
}
