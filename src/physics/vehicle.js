import * as THREE from 'three'
import { torqueAt } from '../vehicles.js'
import { combinedSlip, loadSensitiveMu, TIRE_SLOPE_X } from './tire.js'

export const G = 9.81
const RHO = 1.225 // air density kg/m³

export const GROUP_GROUND = 0x0001
export const GROUP_CAR = 0x0002
export const GROUP_PROPS = 0x0004
export const groups = (membership, filter) => ((membership & 0xffff) << 16) | (filter & 0xffff)

const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _v3 = new THREE.Vector3()
const _v4 = new THREE.Vector3()
const _v5 = new THREE.Vector3()
const _v6 = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _tire = { fx: 0, fy: 0, usage: 0 }

/**
 * A full vehicle-dynamics model running on top of a Rapier rigid body (the sprung mass).
 *
 * Per physics step:
 *  1. Ray-cast each wheel to find the ground → suspension compression.
 *  2. Spring + damper (+ bump stop) + anti-roll bar → vertical load Fz on each tyre.
 *  3. Engine (torque curve, turbo, rev limiter) → clutch → gearbox → final drive →
 *     centre / axle differentials → drive torque on each wheel.
 *  4. Wheel spin is integrated; slip ratio κ and slip angle α give tyre forces
 *     from the combined-slip Pacejka model, limited by the friction circle.
 *  5. Brakes (with bias, ABS), handbrake, traction control.
 *  6. Aerodynamic drag and downforce, rolling resistance.
 * All forces are applied as impulses at their real points of action, so weight
 * transfer, body roll, squat, dive and oversteer/understeer emerge on their own.
 */
export class VehicleSim
{
    constructor(RAPIER, world, spec, env)
    {
        this.RAPIER = RAPIER
        this.world = world
        this.spec = spec
        this.env = env // { gripMul, surfaceAt(x, z, collider) }

        this.assists = { abs: true, tcs: true, esc: true, autoGear: true, steerAssist: 0.6 }

        const s = spec
        this.mass = s.mass
        this.a = s.wheelbase * (1 - s.frontWeight) // CoG → front axle
        this.b = s.wheelbase * s.frontWeight       // CoG → rear axle
        this.r = s.tire.radius

        // Suspension sized from ride frequency: k = m·(2πf)², c = 2ζ√(k·m)
        const mCornerF = s.mass * s.frontWeight / 2
        const mCornerR = s.mass * (1 - s.frontWeight) / 2
        const kF = mCornerF * Math.pow(2 * Math.PI * s.suspension.freqF, 2)
        const kR = mCornerR * Math.pow(2 * Math.PI * s.suspension.freqR, 2)
        const cF = 2 * s.suspension.zeta * Math.sqrt(kF * mCornerF)
        const cR = 2 * s.suspension.zeta * Math.sqrt(kR * mCornerR)
        this.springs = { kF, kR, cF, cR, mCornerF, mCornerR }

        // Roll-stiffness distribution. Springs give k·t²/2 of roll stiffness per axle; the
        // anti-roll bars add arb·t². The bars' total is split so the front axle carries
        // (front weight share + balance) of the roll stiffness. The front axle then takes more
        // of the lateral load transfer and saturates first: stable, progressive understeer at
        // the limit instead of snap oversteer.
        const tF = s.trackF, tR = s.trackR
        const ksF = kF * tF * tF / 2, ksR = kR * tR * tR / 2
        const kArb = s.suspension.arbF * tF * tF + s.suspension.arbR * tR * tR
        const total = ksF + ksR + kArb
        const share = Math.min(0.75, s.frontWeight + (s.suspension.balance ?? 0.08))
        const arbF = Math.max(0, share * total - ksF) / (tF * tF)
        const arbR = Math.max(0, (1 - share) * total - ksR) / (tR * tR)
        this.arb = { front: arbF, rear: arbR, rollShareFront: (ksF + arbF * tF * tF) / (ksF + ksR + arbF * tF * tF + arbR * tR * tR), rollStiffness: total }
        const sagF = mCornerF * G / kF
        const sagR = mCornerR * G / kR
        this.rest = s.suspension.rest
        this.groundLocalY = - (this.rest - (sagF + sagR) / 2) - this.r // ground height at rest in body frame
        this.cgLocalY = this.groundLocalY + s.cgHeight

        // Wheels: 0 FL, 1 FR, 2 RL, 3 RR. Body frame: +X right, +Y up, -Z forward.
        const split = s.layout === 'FWD' ? 1 : s.layout === 'RWD' ? 0 : s.diff.centerSplit
        this.split = split
        this.wheels = []
        for(let i = 0; i < 4; i++)
        {
            const front = i < 2
            const left = i % 2 === 0
            const track = front ? s.trackF : s.trackR
            this.wheels.push({
                index: i,
                front,
                left,
                local: new THREE.Vector3((left ? -1 : 1) * track / 2, 0, front ? - this.a : this.b),
                k: front ? kF : kR,
                cBump: (front ? cF : cR) * 0.75,
                cRebound: (front ? cF : cR) * 1.35,
                FzNominal: (front ? mCornerF : mCornerR) * G,
                driveShare: front ? split / 2 : (1 - split) / 2,
                len: this.rest,
                prevLen: this.rest,
                compression: 0,
                inContact: false,
                Fz: 0, Fx: 0, Fy: 0,
                kappa: 0, alpha: 0, usage: 0,
                omega: 0, spin: 0,
                steer: 0,
                driveTorque: 0, brakeTorque: 0,
                absActive: false,
                surface: null,
                contact: new THREE.Vector3(),
                normal: new THREE.Vector3(0, 1, 0),
                vLong: 0, vLat: 0
            })
        }

        // Drivetrain state
        const e = s.engine
        this.drivetrain = {
            gear: 1,
            rpm: e.idle,
            shiftTimer: 0,
            clutchLocked: false,
            boost: 0,
            throttle: 0,
            tcsCut: 0,
            tcsActive: false,
            absActive: false,
            reverseTimer: 0,
            engineTorque: 0,
            wheelTorque: 0,
            limiter: false
        }

        // Live telemetry
        this.speed = 0
        this.forwardSpeed = 0
        this.gLong = 0
        this.gLat = 0
        this.yawRate = 0
        this.bodySlip = 0
        this.steerAngle = 0
        this.inAirTime = 0
        this.airborne = false
        this.upsideDownTime = 0
        this.distance = 0
        this.position = new THREE.Vector3()
        this.quaternion = new THREE.Quaternion()
        this.velocity = new THREE.Vector3()
        this.forward = new THREE.Vector3(0, 0, -1)
        this.right = new THREE.Vector3(1, 0, 0)
        this.up = new THREE.Vector3(0, 1, 0)
        this.prevVelocity = new THREE.Vector3()
        this.hold = false

        this.createBody()
    }

    createBody()
    {
        const R = this.RAPIER
        const s = this.spec
        const L = s.dims.length, W = s.dims.width, H = s.dims.height
        const Ix = s.mass / 12 * (L * L + H * H) * 0.85 // pitch
        const Iy = s.mass / 12 * (L * L + W * W) * 0.9  // yaw
        const Iz = s.mass / 12 * (W * W + H * H) * 0.9  // roll

        const bodyDesc = R.RigidBodyDesc.dynamic()
            .setTranslation(0, 3, 0)
            .setCanSleep(false)
            .setCcdEnabled(true)
            .setAngularDamping(0.05)
            .setLinearDamping(0)
            .setAdditionalMassProperties(s.mass, { x: 0, y: this.cgLocalY, z: 0 }, { x: Ix, y: Iy, z: Iz }, { x: 0, y: 0, z: 0, w: 1 })
        this.body = this.world.createRigidBody(bodyDesc)

        const clearance = Math.max(0.14, this.rest * 0.45)
        const yBottom = this.groundLocalY + this.r * 0.5 + clearance
        const yTop = this.groundLocalY + H * 0.92
        const hy = (yTop - yBottom) / 2
        const colDesc = R.ColliderDesc.cuboid(W * 0.47, hy, L * 0.48)
            .setTranslation(0, yBottom + hy, 0)
            .setDensity(0)
            .setFriction(0.3)
            .setRestitution(0.05)
            .setCollisionGroups(groups(GROUP_CAR, GROUP_GROUND | GROUP_PROPS))
            .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
            .setContactForceEventThreshold(2500)
        this.collider = this.world.createCollider(colDesc, this.body)
        this.colliderBox = { hx: W * 0.47, hy, hz: L * 0.48, y: yBottom + hy }

        this.ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
        this.rayGroups = groups(GROUP_CAR, GROUP_GROUND)
    }

    // Place the car on the ground at (x, z) facing yaw.
    reset(x, y, z, yaw)
    {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
        const lift = - this.groundLocalY + 0.05
        this.body.setTranslation({ x, y: y + lift, z }, true)
        this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true)
        this.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
        this.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
        for(const w of this.wheels)
        {
            w.omega = 0
            w.len = w.prevLen = this.rest
        }
        const d = this.drivetrain
        d.gear = 1
        d.rpm = this.spec.engine.idle
        d.shiftTimer = 0
        d.boost = 0
        this.prevVelocity.set(0, 0, 0)
        this.upsideDownTime = 0
        this.readState()
    }

    ratioFor(gear)
    {
        const gb = this.spec.gearbox
        if(gear > 0) return gb.ratios[gear - 1] * gb.final
        if(gear < 0) return - gb.reverse * gb.final
        return 0
    }

    shift(gear)
    {
        const gb = this.spec.gearbox
        const max = gb.ratios.length
        gear = Math.max(-1, Math.min(max, gear))
        if(gear === this.drivetrain.gear) return
        this.drivetrain.gear = gear
        this.drivetrain.shiftTimer = gb.shiftTime
        if(this.onShift) this.onShift(gear)
    }

    readState()
    {
        const t = this.body.translation()
        const q = this.body.rotation()
        const v = this.body.linvel()
        this.position.set(t.x, t.y, t.z)
        this.quaternion.set(q.x, q.y, q.z, q.w)
        this.velocity.set(v.x, v.y, v.z)
        this.forward.set(0, 0, -1).applyQuaternion(this.quaternion)
        this.right.set(1, 0, 0).applyQuaternion(this.quaternion)
        this.up.set(0, 1, 0).applyQuaternion(this.quaternion)
    }

    /**
     * @param dt fixed step (s)
     * @param input { throttle 0..1, brake 0..1, steer -1..1 (right +), handbrake 0..1, shiftUp, shiftDown }
     */
    step(dt, input)
    {
        const R = this.RAPIER
        const s = this.spec
        const body = this.body
        const d = this.drivetrain
        const e = s.engine

        this.readState()
        const com = body.worldCom()
        const av = body.angvel()
        const angVel = _v3.set(av.x, av.y, av.z).clone()
        const fwd = this.forward, right = this.right, up = this.up
        const vel = this.velocity
        const vF = vel.dot(fwd)
        this.forwardSpeed = vF
        this.speed = vel.length()

        // ---------- Driver inputs → pedals, gear selection ----------
        let throttle = input.throttle
        let brake = input.brake
        if(this.assists.autoGear || e.type === 'ev')
        {
            // "Automatic" convention: brake pedal at standstill selects reverse. If the car
            // was braked to a stop, the pedal must be released and pressed again first,
            // so holding the brake simply keeps the car stopped.
            if(brake < 0.1) d.reverseLatch = false
            else if(Math.abs(vF) > 1.5) d.reverseLatch = true
            if(d.gear >= 1 && vF < 0.6 && brake > 0.3 && throttle < 0.05 && !this.hold && !d.reverseLatch)
            {
                d.reverseTimer += dt
                if(d.reverseTimer > 0.25) { this.shift(-1); d.reverseTimer = 0 }
            }
            else if(d.gear === -1 && vF > -0.6 && throttle > 0.3)
            {
                d.reverseTimer += dt
                if(d.reverseTimer > 0.15) { this.shift(1); d.reverseTimer = 0 }
            }
            else d.reverseTimer = 0

            if(d.gear === -1)
            {
                const t = throttle
                throttle = brake
                brake = t
            }
        }
        else
        {
            if(input.shiftUp) this.shift(d.gear + 1)
            if(input.shiftDown) this.shift(d.gear - 1)
        }
        if(this.hold)
        {
            brake = 1
        }
        this.lastBrake = brake
        this.lastThrottle = throttle

        // ---------- Steering: speed-sensitive lock, self-aligning, Ackermann ----------
        const lock = s.steer.lock / (1 + Math.abs(vF) / s.steer.speedFalloff)
        let steerTarget = input.steer * lock
        this.steerWindow = { left: lock, right: lock }
        if(this.assists.steerAssist > 0 && vF > 3 && !this.airborne)
        {
            // Steering limiter. A driver feels the grip peak through the wheel; a keyboard
            // can't. Cap the steer angle at the steady-state optimum from the bicycle model,
            // δ = atan(L·a_max / v²) + α_opt, so full input = peak cornering force instead of
            // ploughing at 20° of slip. It uses no yaw-rate feedback, so the yaw damping
            // of the front axle is preserved. When the car is sliding (body slip β), the
            // window opens by β in the counter-steer direction.
            const aOpt = 0.12
            const latMax = s.tire.mu * this.env.gripMul * G
            const geo = Math.atan(s.wheelbase * latMax / Math.max(1, vF * vF)) + aOpt
            const beta = this.bodySlip
            const maxRight = Math.min(lock, Math.max(geo, beta + aOpt))
            const maxLeft = Math.min(lock, Math.max(geo, - beta + aOpt))
            const fade = Math.min(1, (vF - 3) / 6)
            this.steerWindow = { left: maxLeft * fade + lock * (1 - fade), right: maxRight * fade + lock * (1 - fade) }
            const limited = input.steer * (input.steer > 0 ? maxRight : maxLeft)
            steerTarget += (limited - steerTarget) * fade
            // Slide catch: only in a genuine slide (body slip beyond ~7°) do the released front
            // wheels follow the front axle's direction of travel, like a driver letting the
            // wheel self-align into counter-steer. In normal driving the wheel returns to
            // centre, so the tyres pull the car straight instead of letting it float.
            const slide = Math.max(0, Math.min(1, (Math.abs(beta) - 0.12) / 0.15))
            if(slide > 0)
            {
                const vFront = _v1.copy(angVel).cross(_v2.copy(fwd).multiplyScalar(this.a)).add(vel)
                const align = Math.atan2(vFront.dot(right), Math.abs(vFront.dot(fwd)))
                const free = 1 - Math.min(1, Math.abs(input.steer) * 1.6)
                steerTarget += free * slide * this.assists.steerAssist * Math.max(-lock * 1.4, Math.min(lock * 1.4, align))
            }
        }
        this.steerAngle += (steerTarget - this.steerAngle) * Math.min(1, dt * 14)
        const delta = this.steerAngle
        // Ackermann geometry: inner wheel steers more than the outer one
        if(Math.abs(delta) > 1e-4)
        {
            const Rturn = s.wheelbase / Math.tan(Math.abs(delta))
            const inner = Math.atan(s.wheelbase / (Rturn - s.trackF / 2))
            const outer = Math.atan(s.wheelbase / (Rturn + s.trackF / 2))
            const sign = Math.sign(delta)
            // Turning right (delta > 0): right wheel (index 1) is inner
            this.wheels[0].steer = sign * (sign > 0 ? outer : inner)
            this.wheels[1].steer = sign * (sign > 0 ? inner : outer)
        }
        else
        {
            this.wheels[0].steer = this.wheels[1].steer = 0
        }

        // ---------- Suspension: ray casts, springs, dampers ----------
        const ray = this.ray
        let contacts = 0
        for(const w of this.wheels)
        {
            const mount = _v1.copy(w.local).applyQuaternion(this.quaternion).add(this.position)
            ray.origin.x = mount.x; ray.origin.y = mount.y; ray.origin.z = mount.z
            ray.dir.x = - up.x; ray.dir.y = - up.y; ray.dir.z = - up.z
            const maxToi = this.rest + this.r
            const hit = this.world.castRayAndGetNormal(ray, maxToi, true, undefined, this.rayGroups, undefined, body)
            w.prevLen = w.len
            if(hit)
            {
                const toi = hit.timeOfImpact
                w.inContact = true
                w.len = Math.max(0, toi - this.r)
                w.contact.set(mount.x - up.x * toi, mount.y - up.y * toi, mount.z - up.z * toi)
                w.normal.set(hit.normal.x, hit.normal.y, hit.normal.z)
                w.surface = this.env.surfaceAt(w.contact.x, w.contact.z, hit.collider)
                w.compression = this.rest - w.len
                const compVel = (w.prevLen - w.len) / dt
                let Fs = w.k * w.compression + (compVel > 0 ? w.cBump : w.cRebound) * compVel
                // Bump stop: the tyre itself is squashed when the suspension runs out of travel
                const over = this.r - toi
                if(over > 0) Fs += w.k * 12 * over + w.cBump * 2 * Math.max(0, compVel)
                w.Fs = Math.max(0, Fs)
                contacts++
            }
            else
            {
                w.inContact = false
                w.len = this.rest
                w.compression = 0
                w.Fs = 0
                w.surface = null
            }
        }
        // Anti-roll bars: transfer load across an axle in proportion to the difference in compression
        for(const [l, r_, arb] of [[0, 1, this.arb.front], [2, 3, this.arb.rear]])
        {
            const wl = this.wheels[l], wr = this.wheels[r_]
            if(wl.inContact && wr.inContact)
            {
                const f = arb * (wl.compression - wr.compression)
                wl.Fs = Math.max(0, wl.Fs + f)
                wr.Fs = Math.max(0, wr.Fs - f)
            }
        }
        this.airborne = contacts === 0
        this.inAirTime = this.airborne ? this.inAirTime + dt : 0

        // ---------- Engine & drivetrain ----------
        const ratio = this.ratioFor(d.gear)
        if(d.shiftTimer > 0) d.shiftTimer -= dt
        const shifting = d.shiftTimer > 0
        const omegaF = (this.wheels[0].omega + this.wheels[1].omega) / 2
        const omegaR = (this.wheels[2].omega + this.wheels[3].omega) / 2
        const omegaProp = this.split * omegaF + (1 - this.split) * omegaR
        const wheelRpm = omegaProp * ratio * 60 / (2 * Math.PI) // engine speed implied by the wheels

        // Traction control: cut throttle when driven wheels spin past the peak slip
        let tcsCut = 0
        if(this.assists.tcs && throttle > 0)
        {
            let maxSlip = 0
            for(const w of this.wheels)
                if(w.driveShare > 0 && w.inContact) maxSlip = Math.max(maxSlip, w.kappa * Math.sign(d.gear || 1), w.kappa > 0.03 ? w.usage * 0.14 : 0)
            // Acts on longitudinal slip, and on combined slip (usage > 1 = beyond the friction
            // circle) once the wheel is driving, so it also tames power oversteer mid-corner.
            tcsCut = Math.max(0, Math.min(0.75, (maxSlip - 0.14) * 4))
        }
        d.tcsCut += (tcsCut - d.tcsCut) * Math.min(1, dt * 12)
        d.tcsActive = d.tcsCut > 0.05
        // Electronic stability control: detect over-rotation (oversteer) from body slip β and
        // yaw rate r. Normal cornering carries a few degrees of β with the same sign as r; past
        // that, or when r exceeds what the tyres can sustain (μg/v), ESC cuts torque and brakes
        // the outside front wheel to create a correcting yaw moment.
        d.escCut = 0
        d.escWheel = -1
        d.escTorque = 0
        if(this.assists.esc && vF > 6 && !this.airborne)
        {
            const r = this.yawRate
            const beta = this.bodySlip
            const rMax = s.tire.mu * this.env.gripMul * G / vF
            const slideOver = beta * r > 0 ? Math.max(0, (Math.abs(beta) - 0.09) / 0.12) : 0
            const yawOver = Math.max(0, (Math.abs(r) - rMax * 1.12) / (rMax * 0.5))
            const k = Math.min(1, Math.max(slideOver, yawOver))
            if(k > 0)
            {
                d.escCut = k
                d.escWheel = r > 0 ? 1 : 0 // rotating left → brake front-right, and vice versa
                d.escTorque = k * s.brakes.torque * 0.3
            }
        }
        d.escActive = d.escCut > 0.05
        const throttleEff = throttle * (1 - Math.max(d.tcsCut, d.escCut * 0.9))
        d.throttle = throttleEff

        let engineTorque = 0
        let clutchTorque = 0
        let engineCoupled = false
        d.limiter = false
        if(e.type === 'ev')
        {
            const motorRpm = Math.abs(omegaProp * s.gearbox.final) * 60 / (2 * Math.PI)
            d.rpm = motorRpm
            const dir = d.gear < 0 ? -1 : 1
            if(throttleEff > 0.01)
            {
                engineTorque = throttleEff * torqueAt(e, motorRpm)
                if(motorRpm > e.limiter) { engineTorque = 0; d.limiter = true }
            }
            else if(Math.abs(vF) > 0.5)
            {
                // Regenerative braking on lift-off
                engineTorque = - e.regen * e.peakTorque * Math.min(1, Math.abs(vF) / 4) * Math.sign(omegaProp * dir)
            }
            clutchTorque = engineTorque
            engineCoupled = true
            d.clutchLocked = true
        }
        else
        {
            const turbo = e.turbo
            if(turbo)
            {
                const spool = Math.max(0, Math.min(1, (d.rpm - turbo.spool * 0.5) / (turbo.spool * 0.7)))
                const target = throttleEff * spool
                d.boost += (target - d.boost) * Math.min(1, dt / turbo.lag * (target > d.boost ? 1 : 2.5))
            }
            const boostMul = turbo ? turbo.base + (1 - turbo.base) * d.boost : 1
            const full = (rpm) => torqueAt(e, rpm) * boostMul
            const drag = (rpm) => e.friction * (0.5 + 1.8 * rpm / e.redline)

            if(d.gear === 0 || shifting)
            {
                // Clutch open: engine revs freely
                const net = throttleEff * full(d.rpm) - drag(d.rpm)
                d.rpm += net / e.inertia * dt * 60 / (2 * Math.PI)
                d.clutchLocked = false
            }
            else
            {
                // Clutch: slips while the wheels are too slow for the engine (launch / stall prevention)
                const slipTarget = throttleEff > 0.05 ? e.idle + throttleEff * (e.launch - e.idle) : e.idle
                if(wheelRpm >= slipTarget)
                {
                    d.rpm = wheelRpm
                    d.clutchLocked = true
                    engineCoupled = true
                }
                else
                {
                    d.rpm += (slipTarget - d.rpm) * Math.min(1, dt * 8)
                    d.clutchLocked = false
                }
                if(d.rpm >= e.limiter) d.limiter = true
                if(d.clutchLocked)
                {
                    engineTorque = d.limiter ? - drag(d.rpm) : throttleEff * full(d.rpm) - (1 - throttleEff) * drag(d.rpm)
                }
                else
                {
                    engineTorque = throttleEff > 0.05 ? throttleEff * full(d.rpm) * 0.95 : 0
                }
                clutchTorque = engineTorque
            }
            d.rpm = Math.max(e.idle * 0.95, Math.min(e.limiter + 100, d.rpm))
            if(d.rpm >= e.limiter) d.limiter = true
        }
        d.engineTorque = engineTorque
        const axleTorque = (shifting && e.type !== 'ev') ? 0 : clutchTorque * Math.abs(ratio) * Math.sign(ratio || 1) * s.gearbox.efficiency
        d.wheelTorque = axleTorque
        const engineInertiaAtWheels = engineCoupled && ratio !== 0 ? e.inertia * ratio * ratio : 0

        // ---------- Brakes (bias, ABS) & handbrake ----------
        d.absActive = false
        for(const w of this.wheels)
        {
            const bias = w.front ? s.brakes.bias : 1 - s.brakes.bias
            let Tb = brake * s.brakes.torque * bias / 2
            if(this.assists.abs && brake > 0.05 && w.kappa < -0.14 && Math.abs(w.vLong) > 2.5)
            {
                Tb *= 0.3
                w.absActive = true
                d.absActive = true
            }
            else w.absActive = false
            if(!w.front && input.handbrake > 0) Tb += input.handbrake * s.brakes.handbrake
            if(w.index === d.escWheel) Tb += d.escTorque
            w.brakeTorque = Tb
            w.driveTorque = axleTorque * w.driveShare // open diff: equal split; LSD/locked coupling below
        }

        // ---------- Tyres ----------
        const gripMul = this.env.gripMul
        let reactionTorque = 0
        const impulse = _v2
        for(const w of this.wheels)
        {
            const I = s.tire.inertia + engineInertiaAtWheels * w.driveShare
            const omegaBefore = w.omega
            // 1) Drive torque spins the wheel up, brake torque slows it (never reverses it)
            w.omega += w.driveTorque / I * dt
            const dwBrake = w.brakeTorque / I * dt
            const locked = w.brakeTorque > 0 && Math.abs(w.omega) <= dwBrake
            if(locked) w.omega = 0
            else w.omega -= Math.sign(w.omega) * dwBrake

            w.Fx = w.Fy = 0
            w.Fz = 0
            if(w.inContact)
            {
                const n = w.normal
                // Wheel heading: chassis forward rotated by the steer angle, projected on the ground plane
                const heading = _v1.copy(fwd)
                if(w.steer !== 0) heading.applyAxisAngle(up, - w.steer)
                heading.addScaledVector(n, - heading.dot(n)).normalize()
                const side = _v4.crossVectors(heading, n) // points right
                // Velocity of the contact patch
                const rel = _v5.copy(w.contact).sub(com)
                const pv = _v6.crossVectors(angVel, rel).add(vel)
                const vLong = pv.dot(heading)
                const vLat = pv.dot(side)
                w.vLong = vLong
                w.vLat = vLat

                const Fz = w.Fs * Math.max(0, n.dot(up))
                w.Fz = Fz
                const surf = w.surface
                const muBase = s.tire.mu * gripMul * (surf ? surf.mu : 1)
                const mu = loadSensitiveMu(muBase, Fz, w.FzNominal)
                const mC = Math.max(Fz / G, 40) // chassis mass carried by this corner

                // 2) Semi-implicit slip estimate. Low-speed floors keep κ and α finite near standstill.
                const vDen = Math.max(Math.abs(vLong), 3)
                const slipPred = w.omega * this.r - vLong
                const Kx = mu * Fz * TIRE_SLOPE_X / vDen // initial slope dFx/d(slip velocity)
                const inv = (locked ? 0 : this.r * this.r / I) + 1 / mC
                const slipEst = slipPred / (1 + dt * Kx * inv)
                const kappa = slipEst / vDen
                const tanA = vLat / Math.max(Math.abs(vLong), 1.2)
                w.alpha = Math.atan(tanA)
                combinedSlip(kappa, tanA, Fz, mu, _tire)
                let Fx = _tire.fx
                let Fy = _tire.fy
                w.usage = _tire.usage

                // 3) Stability limits: in one step a tyre can at most bring the wheel and the
                //    chassis corner to the same speed (no overshoot).
                const syncFx = Math.abs(slipPred) / dt / inv
                if(Math.abs(Fx) > syncFx) Fx = Math.sign(Fx) * syncFx
                const syncFy = mC * Math.abs(vLat) / dt
                if(Math.abs(Fy) > syncFy) Fy = Math.sign(Fy) * syncFy

                // 4) Tyre force reacts on the wheel (a locked wheel stays locked while the brake can hold it)
                if(locked && Math.abs(Fx) * this.r <= w.brakeTorque) w.omega = 0
                else w.omega -= Fx * this.r / I * dt
                w.kappa = (w.omega * this.r - vLong) / vDen

                // Rolling resistance (hysteresis in the rubber; much higher on soft ground)
                const crr = surf ? surf.crr : 0.013
                const Frr = - crr * Fz * Math.max(-1, Math.min(1, vLong / 0.5))

                w.Fx = Fx
                w.Fy = Fy
                impulse.set(0, 0, 0)
                    .addScaledVector(heading, (Fx + Frr) * dt)
                    .addScaledVector(side, Fy * dt)
                    .addScaledVector(up, w.Fs * dt)
                body.applyImpulseAtPoint({ x: impulse.x, y: impulse.y, z: impulse.z }, { x: w.contact.x, y: w.contact.y, z: w.contact.z }, true)
            }
            else
            {
                w.kappa = 0
                w.alpha = 0
                w.usage = 0
                // Bearing/air drag on a free wheel
                w.omega *= 1 - 0.2 * dt
            }

            // Reaction of wheel angular acceleration on the chassis (e.g. pitch when braking in the air)
            reactionTorque += s.tire.inertia * (w.omega - omegaBefore)
            w.spin += w.omega * dt
        }

        // ---------- Differentials (viscous coupling model) ----------
        const couple = (a, b, lambda) =>
        {
            const avg = (a.omega + b.omega) / 2
            a.omega += (avg - a.omega) * lambda
            b.omega += (avg - b.omega) * lambda
        }
        const diffLambda = (type, k) => type === 'locked' ? 1 : type === 'lsd' ? Math.min(0.6, (k || 40) * dt / 3) : 0
        const lf = diffLambda(s.diff.front, s.diff.lsd)
        const lr = diffLambda(s.diff.rear, s.diff.lsd)
        if(lf > 0 && this.split > 0) couple(this.wheels[0], this.wheels[1], lf)
        if(lr > 0 && this.split < 1) couple(this.wheels[2], this.wheels[3], lr)
        if(s.layout === 'AWD' && s.diff.center)
        {
            const fAvg = (this.wheels[0].omega + this.wheels[1].omega) / 2
            const rAvg = (this.wheels[2].omega + this.wheels[3].omega) / 2
            const lam = Math.min(0.5, s.diff.center * dt / 4)
            const delta2 = (rAvg - fAvg) * lam / 2
            for(const i of [0, 1]) this.wheels[i].omega += delta2
            for(const i of [2, 3]) this.wheels[i].omega -= delta2
        }

        if(Math.abs(reactionTorque) > 0)
        {
            body.applyTorqueImpulse({ x: right.x * reactionTorque, y: right.y * reactionTorque, z: right.z * reactionTorque }, true)
        }

        // ---------- Aerodynamics ----------
        const v2 = this.speed * this.speed
        if(this.speed > 0.5)
        {
            const dragF = 0.5 * RHO * s.aero.Cd * s.aero.area * v2
            impulse.copy(vel).normalize().multiplyScalar(- dragF * dt)
            body.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true)
            const vf2 = vF * vF
            const dfF = 0.5 * RHO * s.aero.ClF * s.aero.area * vf2
            const dfR = 0.5 * RHO * s.aero.ClR * s.aero.area * vf2
            this.downforce = dfF + dfR
            for(const [z, f] of [[- this.a, dfF], [this.b, dfR]])
            {
                const p = _v1.set(0, this.cgLocalY, z).applyQuaternion(this.quaternion).add(this.position)
                body.applyImpulseAtPoint({ x: - up.x * f * dt, y: - up.y * f * dt, z: - up.z * f * dt }, { x: p.x, y: p.y, z: p.z }, true)
            }
        }
        else this.downforce = 0

        // ---------- Auto gearbox ----------
        if(this.assists.autoGear && e.type !== 'ev' && !shifting && d.gear >= 1)
        {
            const n = s.gearbox.ratios.length
            const upRpm = (0.5 + 0.44 * Math.min(1, throttle * 1.2)) * e.redline
            if(d.gear < n && d.rpm >= upRpm && d.clutchLocked && vF > 2) this.shift(d.gear + 1)
            else if(d.gear > 1)
            {
                const lowerRpm = wheelRpm * this.ratioFor(d.gear - 1) / ratio
                const downRpm = (0.28 + 0.3 * throttle + 0.2 * brake) * e.redline
                if(lowerRpm < e.redline * 0.86 && d.rpm < downRpm) this.shift(d.gear - 1)
            }
        }

        // ---------- Telemetry ----------
        const accel = _v1.copy(vel).sub(this.prevVelocity).divideScalar(dt)
        this.prevVelocity.copy(vel)
        const gl = accel.dot(fwd) / G
        const gt = accel.dot(right) / G
        this.gLong += (gl - this.gLong) * Math.min(1, dt * 10)
        this.gLat += (gt - this.gLat) * Math.min(1, dt * 10)
        this.yawRate = angVel.dot(up)
        this.bodySlip = this.speed > 2 ? Math.atan2(vel.dot(right), Math.abs(vF)) : 0
        this.distance += Math.hypot(vel.x, vel.z) * dt
        if(up.y < 0.25) this.upsideDownTime += dt
        else this.upsideDownTime = 0
    }

    // Wheel centre in world space (for rendering)
    wheelCenter(w, target)
    {
        return target.copy(w.local).add(_v3.set(0, - w.len, 0)).applyQuaternion(this.quaternion).add(this.position)
    }

    dispose()
    {
        this.world.removeRigidBody(this.body)
    }
}
