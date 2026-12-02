import RAPIER from '@dimforge/rapier3d-compat'
import { VEHICLES, SURFACES } from '../src/vehicles.js'
import { VehicleSim, groups, GROUP_GROUND } from '../src/physics/vehicle.js'
await RAPIER.init()
const dt = 1 / 120
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = dt
const g = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0).setCollisionGroups(groups(GROUP_GROUND, 0xffff)), g)
const car = new VehicleSim(RAPIER, world, VEHICLES.find((v) => v.id === process.argv[2]), { gripMul: 1, surfaceAt: () => SURFACES.asphalt })
car.reset(0, 0, 0, 0)
const inp = { throttle: 1, brake: 0, steer: 0, handbrake: 0 }
while(car.forwardSpeed * 3.6 < 120) { car.step(dt, inp); world.step() }
let steer = 0
for(let k = 0; k < 300; k++)
{
    steer = Math.min(1, steer + dt * 4.2 / (1 + car.speed / 60))
    inp.steer = steer; inp.throttle = car.forwardSpeed * 3.6 < 120 ? 0.5 : 0
    car.step(dt, inp); world.step()
    if(k % 20 === 0) { const w = car.wheels; console.log(`t=${(k * dt).toFixed(2)} in=${steer.toFixed(2)} δ=${(car.steerAngle * 57.3).toFixed(1)} v=${(car.speed * 3.6).toFixed(0)} yaw=${(car.yawRate * 57.3).toFixed(0)} latG=${car.gLat.toFixed(2)} β=${(car.bodySlip * 57.3).toFixed(1)} αF=${(w[0].alpha * 57.3).toFixed(1)},${(w[1].alpha * 57.3).toFixed(1)} αR=${(w[2].alpha * 57.3).toFixed(1)} Fy=${w.map((x) => Math.round(x.Fy)).join(',')} Fz=${w.map((x) => Math.round(x.Fz)).join(',')} gear=${car.drivetrain.gear}`) }
}
