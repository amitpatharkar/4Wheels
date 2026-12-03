import * as THREE from 'three'
import { G, GROUP_CAR, GROUP_GROUND, GROUP_PROPS, groups } from './vehicle.js'

// ---------------------------------------------------------------------------
// Arcade driving model.
//
// Handling mechanics ported from Bruno Simon's folio-2025 `PhysicsVehicle` / `Player`
// (https://github.com/brunosimon/folio-2025, MIT licence, © Bruno Simon):
//   • Rapier's DynamicRayCastVehicleController (ray-cast wheels, friction-slip tyres)
//   • tall, soft "toy" suspension with low / mid / high presets (Space = hop)
//   • constant 0.5 rad steering, very high side friction
//   • engine force with a soft top-speed cap, automatic "idle brake" when you lift,
//     automatic braking when you press the opposite direction, then reverse
//   • flip impulse to recover when upside down
// Adapted here to real vehicle masses and to each car's power, weight and drag so
// the seven cars still feel different and the challenges keep their scale.
// ---------------------------------------------------------------------------

const RHO = 1.225
const GRIP = 1.75 // arcade tyres: ~1.4 g of cornering grip (toy-car feel)
const _v = new THREE.Vector3()
const _w = new THREE.Vector3()

const SUSPENSION = {
    low: { rest: 0.42, stiffness: 20 },
    mid: { rest: 0.75, stiffness: 30 },
    high: { rest: 0.95, stiffness: 40 }
}

export class ArcadeVehicle
{
    constructor(RAPIER, world, spec, env)
    {
        this.RAPIER = RAPIER
        this.world = world
        this.spec = spec
        this.env = env
        this.model = 'arcade'
        this.assists = { abs: true, tcs: true, esc: true, autoGear: true, steerAssist: 0.6 }

        const s = spec
        this.mass = s.mass
        this.r = s.tire.radius
        this.a = s.wheelbase * (1 - s.frontWeight)
        this.b = s.wheelbase * s.frontWeight
        this.rest = SUSPENSION.low.rest
        const sag = G / (4 * SUSPENSION.low.stiffness)
        this.groundLocalY = - (this.rest - sag) - this.r
        this.cgLocalY = this.groundLocalY + Math.min(0.42, s.cgHeight * 0.75)

        // Per-car arcade tuning from the real spec
        const power = this.peakPower()
        this.power = power
        this.accel0 = Math.min(9.5, Math.max(3.2, 27.8 / this.zeroToHundred() * 1.25)) // m/s² off the line
        this.split = s.layout === 'FWD' ? 1 : s.layout === 'RWD' ? 0 : s.diff.centerSplit
        this.grip = Math.max(0.75, Math.min(1.3, s.tire.mu * env.gripMul))

        // Suspension display values (spec sheet)
        const mCornerF = s.mass * s.frontWeight / 2, mCornerR = s.mass * (1 - s.frontWeight) / 2
        const kF = mCornerF * Math.pow(2 * Math.PI * s.suspension.freqF, 2), kR = mCornerR * Math.pow(2 * Math.PI * s.suspension.freqR, 2)
        this.springs = { kF, kR, cF: 2 * s.suspension.zeta * Math.sqrt(kF * mCornerF), cR: 2 * s.suspension.zeta * Math.sqrt(kR * mCornerR), mCornerF, mCornerR }

        this.wheels = []
        for(let i = 0; i < 4; i++)
        {
            const front = i < 2, left = i % 2 === 0
            const track = front ? s.trackF : s.trackR
            this.wheels.push({
                index: i, front, left,
                local: new THREE.Vector3((left ? -1 : 1) * track / 2, 0, front ? - this.a : this.b),
                driveShare: front ? this.split / 2 : (1 - this.split) / 2,
                FzNominal: (front ? mCornerF : mCornerR) * G,
                len: this.rest, inContact: false, surface: null,
                contact: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0),
                Fz: 0, Fx: 0, Fy: 0, kappa: 0, alpha: 0, usage: 0, omega: 0, spin: 0, steer: 0,
                vLong: 0, vLat: 0, absActive: false, brakeTorque: 0, driveTorque: 0
            })
        }
        this.drivetrain = {
            gear: 1, rpm: s.engine.idle, throttle: 0, boost: 0, tcsCut: 0, tcsActive: false, absActive: false,
            escActive: false, escCut: 0, limiter: false, clutchLocked: true, engineTorque: 0, wheelTorque: 0, shiftTimer: 0
        }
        this.suspensionState = 'low'
        this.speed = 0; this.forwardSpeed = 0; this.gLong = 0; this.gLat = 0; this.yawRate = 0; this.bodySlip = 0
        this.steerAngle = 0; this.inAirTime = 0; this.airborne = false; this.upsideDownTime = 0; this.distance = 0
        this.downforce = 0; this.hold = false; this.lastBrake = 0; this.lastThrottle = 0
        this.position = new THREE.Vector3(); this.quaternion = new THREE.Quaternion(); this.velocity = new THREE.Vector3()
        this.forward = new THREE.Vector3(0, 0, -1); this.right = new THREE.Vector3(1, 0, 0); this.up = new THREE.Vector3(0, 1, 0)
        this.prevVelocity = new THREE.Vector3()
        this.steerWindow = { left: 0.5, right: 0.5 }
        this.flipCooldown = 0
        this.createBody()
    }

    peakPower()
    {
        const e = this.spec.engine
        if(e.type === 'ev') return e.power
        let best = 0
        for(let rpm = e.idle; rpm <= e.limiter; rpm += 100)
        {
            let t = 0
            const c = e.curve
            for(let i = 1; i < c.length; i++) if(rpm <= c[i][0]) { const k = (rpm - c[i - 1][0]) / (c[i][0] - c[i - 1][0]); t = c[i - 1][1] + (c[i][1] - c[i - 1][1]) * k; break }
            best = Math.max(best, t * rpm * 2 * Math.PI / 60)
        }
        return best
    }

    zeroToHundred()
    {
        // Rough real 0-100 from power-to-weight (used only to give each car its punch)
        const pw = this.peakPower() / this.spec.mass // W/kg
        const t = Math.max(3.2, 11.5 - pw * 0.032)
        return this.spec.engine.type === 'ev' ? Math.max(3.2, t * 0.7) : t // instant motor torque
    }

    createBody()
    {
        const R = this.RAPIER
        const s = this.spec
        const L = s.dims.length, W = s.dims.width, H = s.dims.height
        const bodyDesc = R.RigidBodyDesc.dynamic()
            .setTranslation(0, 3, 0)
            .setCanSleep(false)
            .setCcdEnabled(true)
            .setAngularDamping(0.25)
            .setAdditionalMassProperties(s.mass, { x: 0, y: this.cgLocalY, z: 0 },
                { x: s.mass / 12 * (L * L + H * H) * 0.8, y: s.mass / 12 * (L * L + W * W) * 0.8, z: s.mass / 12 * (W * W + H * H) * 0.8 },
                { x: 0, y: 0, z: 0, w: 1 })
        this.body = this.world.createRigidBody(bodyDesc)
        const yBottom = this.groundLocalY + this.r + 0.12
        const yTop = this.groundLocalY + H * 0.95
        const hy = (yTop - yBottom) / 2
        this.collider = this.world.createCollider(
            R.ColliderDesc.cuboid(W * 0.46, hy, L * 0.47).setTranslation(0, yBottom + hy, 0).setDensity(0).setFriction(0.4).setRestitution(0.05)
                .setCollisionGroups(groups(GROUP_CAR, GROUP_GROUND | GROUP_PROPS))
                .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(2500),
            this.body
        )
        this.colliderBox = { hx: W * 0.46, hy, hz: L * 0.47, y: yBottom + hy }

        const c = this.world.createVehicleController(this.body)
        c.indexUpAxis = 1
        c.setIndexForwardAxis = 2 // (sic: Rapier exposes this setter under that name)
        this.controller = c
        for(const w of this.wheels)
        {
            c.addWheel({ x: w.local.x, y: 0, z: w.local.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, SUSPENSION.low.rest, this.r)
            const i = w.index
            c.setWheelFrictionSlip(i, 0.9 * GRIP * this.grip)
            c.setWheelSideFrictionStiffness(i, 3 * this.grip)
            c.setWheelMaxSuspensionForce(i, 150 * this.mass / 2.5)
            c.setWheelMaxSuspensionTravel(i, 2)
            c.setWheelSuspensionCompression(i, 10)
            c.setWheelSuspensionRelaxation(i, 2.7)
            c.setWheelSuspensionStiffness(i, SUSPENSION.low.stiffness)
        }
        this.rayGroups = groups(GROUP_CAR, GROUP_GROUND)
    }

    reset(x, y, z, yaw)
    {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
        this.body.setTranslation({ x, y: y - this.groundLocalY + 0.05, z }, true)
        this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true)
        this.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
        this.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
        this.drivetrain.gear = 1
        this.prevVelocity.set(0, 0, 0)
        this.upsideDownTime = 0
        this.setSuspension('low')
        this.readState()
    }

    setSuspension(state)
    {
        if(state === this.suspensionState) return
        this.suspensionState = state
        const p = SUSPENSION[state]
        for(let i = 0; i < 4; i++)
        {
            this.controller.setWheelSuspensionRestLength(i, p.rest)
            this.controller.setWheelSuspensionStiffness(i, p.stiffness)
        }
    }

    ratioFor(gear)
    {
        const gb = this.spec.gearbox
        if(gear > 0) return gb.ratios[Math.min(gear, gb.ratios.length) - 1] * gb.final
        if(gear < 0) return - gb.reverse * gb.final
        return 0
    }
    shift() { /* automatic only in arcade mode */ }

    readState()
    {
        const t = this.body.translation(), q = this.body.rotation(), v = this.body.linvel()
        this.position.set(t.x, t.y, t.z)
        this.quaternion.set(q.x, q.y, q.z, q.w)
        this.velocity.set(v.x, v.y, v.z)
        this.forward.set(0, 0, -1).applyQuaternion(this.quaternion)
        this.right.set(1, 0, 0).applyQuaternion(this.quaternion)
        this.up.set(0, 1, 0).applyQuaternion(this.quaternion)
    }

    step(dt, input)
    {
        const s = this.spec
        const c = this.controller
        const d = this.drivetrain
        this.readState()
        const vel = this.velocity
        const vF = vel.dot(this.forward)
        this.forwardSpeed = vF
        this.speed = vel.length()
        const goingForward = vF > -0.3

        // ---- Inputs (Bruno-style: forward / backward, auto brake on direction change) ----
        let acc = (input.throttle || 0) - (input.brake || 0)
        let brakeDecel = 0
        let drive = acc
        if(Math.abs(acc) < 0.1) brakeDecel = 2.4 // idle brake: lift and the car slows down by itself
        if(this.speed > 0.6 && ((acc > 0 && vF < -0.3) || (acc < 0 && vF > 0.3)))
        {
            brakeDecel = 13 * Math.abs(acc) // pressing the opposite direction brakes hard first
            drive = 0
        }
        const handbrake = (input.handbrakeKey || 0) > 0 && !this.hold
        if(this.hold) { brakeDecel = 20; drive = 0 }
        d.gear = vF < -0.3 && acc < 0 ? -1 : (d.gear < 0 && acc > 0 ? 1 : d.gear === -1 && acc < 0 ? -1 : Math.max(1, d.gear))
        this.lastThrottle = Math.max(0, drive * (vF >= -0.3 ? 1 : -1))
        this.lastBrake = brakeDecel > 3 ? Math.min(1, brakeDecel / 13) : 0

        // ---- Engine force: punchy off the line, power-limited at speed, soft top-speed cap ----
        const v = Math.max(1, Math.abs(vF))
        const reverse = drive < 0
        let force = Math.min(this.mass * this.accel0, this.power * 0.85 / v) * Math.abs(drive)
        if(reverse) force = Math.min(force, this.mass * 4) * (Math.abs(vF) > 9 ? 0 : 1)
        const sign = reverse ? -1 : 1
        const perWheel = (share) => - sign * force * share // controller forward axis is +Z, car forward is -Z

        // ---- Steering: constant lock (0.5 rad), gently reduced at very high speed ----
        const lock = 0.5 / (1 + Math.max(0, Math.abs(vF) - 22) / 30)
        this.steerWindow = { left: lock, right: lock }
        const target = (input.steerRaw !== undefined ? input.steerRaw : input.steer) * lock
        this.steerAngle += Math.max(- dt * 9, Math.min(dt * 9, target - this.steerAngle))

        // ---- Suspension presets: hold Space to raise (release = hop) / flip when upside down ----
        this.flipCooldown = Math.max(0, this.flipCooldown - dt)
        if(input.jump && this.up.y < 0.35 && this.flipCooldown === 0 && this.speed < 6)
        {
            this.flip()
            this.flipCooldown = 1
        }
        this.setSuspension(input.jump && !this.hold ? 'high' : 'low')

        const brakeImpulse = this.mass * brakeDecel * dt / 4
        for(const w of this.wheels)
        {
            const i = w.index
            c.setWheelSteering(i, w.front ? - this.steerAngle : 0)
            c.setWheelEngineForce(i, perWheel(w.driveShare))
            c.setWheelBrake(i, brakeImpulse)
            // Surface grip (grass / gravel slide more)
            const ground = c.wheelGroundObject(i)
            const surf = w.surface
            let mu = this.grip * (surf ? surf.mu : 1)
            let side = 3 * Math.min(1.2, mu * 1.1)
            // Handbrake: lock the rears and drop their grip so the tail swings out (drift)
            if(handbrake && !w.front) { mu *= 0.32; side *= 0.35; c.setWheelBrake(i, this.mass * 3 * dt / 4) }
            c.setWheelFrictionSlip(i, 0.9 * GRIP * mu)
            c.setWheelSideFrictionStiffness(i, side)
            w.driveTorque = perWheel(w.driveShare) * this.r
            w.brakeTorque = brakeImpulse / dt * this.r
            void ground
        }
        c.updateVehicle(dt, undefined, this.rayGroups)

        // ---- Aerodynamic drag and rolling resistance ----
        if(this.speed > 0.3)
        {
            const dragF = 0.5 * RHO * s.aero.Cd * s.aero.area * this.speed * this.speed + 0.012 * this.mass * G
            _v.copy(vel).normalize().multiplyScalar(- dragF * dt)
            this.body.applyImpulse({ x: _v.x, y: _v.y, z: _v.z }, true)
        }

        // ---- Telemetry ----
        let contacts = 0
        const com = this.body.worldCom()
        const av = this.body.angvel()
        const angVel = _w.set(av.x, av.y, av.z).clone()
        for(const w of this.wheels)
        {
            const i = w.index
            w.inContact = c.wheelIsInContact(i)
            const len = c.wheelSuspensionLength(i)
            w.len = len === null ? this.rest : len
            w.steer = w.front ? this.steerAngle : 0
            if(w.inContact)
            {
                contacts++
                const cp = c.wheelContactPoint(i)
                w.contact.set(cp.x, cp.y, cp.z)
                const n = c.wheelContactNormal(i)
                if(n) w.normal.set(n.x, n.y, n.z)
                w.surface = this.env.surfaceAt(cp.x, cp.z, c.wheelGroundObject(i))
                w.Fz = Math.max(0, c.wheelSuspensionForce(i) || 0)
                w.Fx = (c.wheelForwardImpulse(i) || 0) / dt
                w.Fy = (c.wheelSideImpulse(i) || 0) / dt
                const heading = _v.copy(this.forward)
                if(w.front) heading.applyAxisAngle(this.up, - this.steerAngle)
                const pv = new THREE.Vector3().crossVectors(angVel, new THREE.Vector3().copy(w.contact).sub(com)).add(vel)
                w.vLong = pv.dot(heading)
                const side = new THREE.Vector3().crossVectors(heading, this.up)
                w.vLat = pv.dot(side)
                w.alpha = Math.atan2(w.vLat, Math.max(1, Math.abs(w.vLong)))
                const muFz = Math.max(1, GRIP * this.grip * (w.surface ? w.surface.mu : 1) * Math.max(w.Fz, w.FzNominal * 0.3))
                w.usage = Math.hypot(w.Fx, w.Fy) / muFz + Math.max(0, Math.abs(w.alpha) - 0.15) * 4
                w.kappa = 0
            }
            else
            {
                w.Fz = w.Fx = w.Fy = 0
                w.usage = 0
                w.surface = null
            }
            w.omega = vF / this.r
            w.spin += w.omega * dt
        }
        this.airborne = contacts === 0
        this.inAirTime = this.airborne ? this.inAirTime + dt : 0

        // Simulated automatic gearbox for the HUD and engine sound
        const e = s.engine
        const gb = s.gearbox
        const wheelRpm = (g) => Math.abs(vF) / this.r * this.ratioFor(g) * 60 / (2 * Math.PI)
        if(d.gear > 0)
        {
            while(d.gear < gb.ratios.length && wheelRpm(d.gear) > e.redline * 0.9) d.gear++
            while(d.gear > 1 && wheelRpm(d.gear - 1) < e.redline * 0.55) d.gear--
        }
        const rpmGear = d.gear === 0 ? 1 : d.gear
        d.rpm = Math.max(e.idle || 0, Math.min(e.limiter, e.type === 'ev' ? Math.abs(vF) / this.r * gb.final * 60 / (2 * Math.PI) : Math.max(wheelRpm(rpmGear), e.idle + Math.abs(drive) * 1500 * (Math.abs(vF) < 4 ? 1 : 0))))
        d.throttle = Math.abs(drive)
        d.engineTorque = force * this.r / Math.max(1, Math.abs(this.ratioFor(rpmGear)))
        d.wheelTorque = force * this.r
        d.limiter = d.rpm >= e.limiter - 10

        const accel = _v.copy(vel).sub(this.prevVelocity).divideScalar(dt)
        this.prevVelocity.copy(vel)
        this.gLong += (accel.dot(this.forward) / G - this.gLong) * Math.min(1, dt * 10)
        this.gLat += (accel.dot(this.right) / G - this.gLat) * Math.min(1, dt * 10)
        this.yawRate = angVel.dot(this.up)
        this.bodySlip = this.speed > 2 ? Math.atan2(vel.dot(this.right), Math.abs(vF)) : 0
        this.distance += Math.hypot(vel.x, vel.z) * dt
        this.upsideDownTime = this.up.y < 0.25 ? this.upsideDownTime + dt : 0
    }

    // Recover from a roll: pop the car up and torque it back onto its wheels
    flip()
    {
        const m = this.mass
        this.body.applyImpulse({ x: 0, y: 5 * m, z: 0 }, true)
        const up = new THREE.Vector3(0, 1, 0)
        const sd = up.dot(this.right), fd = up.dot(this.forward)
        const torque = Math.abs(this.up.y) > Math.max(Math.abs(sd), Math.abs(fd))
            ? new THREE.Vector3(0, 0, 0.8 * m * 1.6)
            : new THREE.Vector3(- fd * 0.8 * m * 1.6, 0, - sd * 0.8 * m * 1.6)
        torque.applyQuaternion(this.quaternion)
        this.body.applyTorqueImpulse({ x: torque.x, y: torque.y, z: torque.z }, true)
    }

    wheelCenter(w, target)
    {
        return target.copy(w.local).add(_w.set(0, - w.len, 0)).applyQuaternion(this.quaternion).add(this.position)
    }

    dispose() { this.world.removeRigidBody(this.body) }
}

// Shared with the performance model used for par times
export function arcadeParams(spec)
{
    const proto = Object.create(ArcadeVehicle.prototype)
    proto.spec = spec
    const power = proto.peakPower()
    proto.peakPower = () => power
    const accel0 = Math.min(9.5, Math.max(3.2, 27.8 / proto.zeroToHundred() * 1.25))
    return { power, accel0 }
}
