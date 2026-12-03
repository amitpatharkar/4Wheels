import * as THREE from 'three'
import { Activity, timeScore, yawFromDir, fmtTime, kmh } from './base.js'
import { straightRun, preparePath, simulatePath, perfModel, racingLine } from '../physics/perf.js'
import { SURFACES } from '../vehicles.js'
import { ghostStraight } from '../physics/ghost.js'
import { G } from '../physics/vehicle.js'

const PI = Math.PI

function catmull(points, samples = 8)
{
    const out = []
    const n = points.length
    for(let i = 0; i < n - 1; i++)
    {
        const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(n - 1, i + 2)]
        for(let j = 0; j < samples; j++)
        {
            const t = j / samples, t2 = t * t, t3 = t2 * t
            const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
            out.push({ x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) })
        }
    }
    out.push(points[n - 1])
    return out
}

// =====================================================================
// 1. DRAG RACE
// =====================================================================
export class DragActivity extends Activity
{
    meta = {
        id: 'drag', name: 'Drag Race', icon: '🏁', color: '#ff5a4e',
        tagline: 'Standing start, straight line, fastest elapsed time.',
        rules: 'When the three ambers light, hold <kbd>Space</kbd> (transbrake) and floor the throttle to build revs and boost. Release <kbd>Space</kbd> the instant the light turns green. Pressing the throttle without the transbrake rolls the car = red light. Reaction time + ET is your time.',
        engineering: '<b>Traction vs. power limited.</b> Off the line, acceleration is capped by tyre grip on the driven axle: F ≤ μ·(W<sub>driven</sub> ± m·a·h/L). Weight transfers rearward under acceleration, helping RWD and hurting FWD. Once the tyres can hook up, you are power-limited: a = P / (m·v) minus drag. Gear ratios multiply torque; the engine\'s inertia (×ratio²) makes the car feel heavier in first gear.'
    }

    build()
    {
        const w = this.world
        this.z = -70
        this.x0 = -360
        this.dist = this.cfg.distance
        this.finishX = this.x0 + this.dist
        const endX = 260
        w.addRect({ x: (this.x0 - 60 + endX) / 2, z: this.z, w: 20, l: endX - this.x0 + 60, rotY: PI / 2, surface: 'asphalt', layer: 2 })
        w.addRect({ x: (this.x0 - 60 + endX) / 2, z: this.z, w: 0.3, l: endX - this.x0 + 60, rotY: PI / 2, surface: 'asphalt', layer: 3, color: 0xf2efe6, minimap: false })
        for(const s of [-1, 1]) w.addRect({ x: (this.x0 - 60 + endX) / 2, z: this.z + s * 9.4, w: 0.35, l: endX - this.x0 + 60, rotY: PI / 2, layer: 3, color: 0xf2efe6, minimap: false })
        w.addRect({ x: this.x0 + 30, z: this.z, w: 19, l: 60, rotY: PI / 2, layer: 3, color: 0x34363d, minimap: false }) // rubbered-in launch pad
        w.addPaint({ x: this.x0, z: this.z, w: 0.4, l: 19, color: 0xffffff })
        w.addCheckerLine({ x: this.finishX, z: this.z, w: 19, rotY: PI / 2 })
        w.addGate({ x: this.finishX, z: this.z, rotY: PI / 2, width: 20, label: `FINISH · ${this.dist} m`, color: 0xff5a4e })
        w.addSign({ x: this.x0 - 6, z: this.z - 15, rotY: 0, lines: ['DRAG STRIP', `${this.dist} m · standing start`], accent: '#ff5a4e' })
        for(let d = 100; d < this.dist; d += 100)
            w.addSign({ x: this.x0 + d, z: this.z - 12.5, rotY: 0, lines: [`${d} m`], width: 3, height: 1.4, post: 1.2, accent: '#ff5a4e' })

        // Christmas tree
        const tree = new THREE.Group()
        const pole = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4, 0.3), w.mat(0x2b2e36))
        pole.position.y = 2
        tree.add(pole)
        this.lights = []
        const colors = [0xffb020, 0xffb020, 0xffb020, 0x30ff60, 0xff2020]
        colors.forEach((c, i) =>
        {
            const m = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: c, emissiveIntensity: 0 })
            const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), m)
            bulb.position.set(0, 3.8 - i * 0.55, 0.3)
            tree.add(bulb)
            this.lights.push(m)
        })
        tree.position.set(this.x0 + 3, 0, this.z)
        tree.rotation.y = - PI / 2
        w.scene.add(tree)
        w.addCylinderCollider(this.x0 + 3, this.z, 0.3, 4)
        this.padPos = { x: this.x0 - 26, z: this.z + 4.5 }
        w.exclude((this.x0 + endX) / 2, this.z, 0)
        // Par = the real simulation driven flat-out by a robot (TCS on, auto box) + a 0.2 s reaction.
        // A good transbrake launch (pre-spooled turbo, engine at launch rpm) beats it.
        const ghost = ghostStraight(this.game.RAPIER, this.spec, this.game.daily.gripMul, [this.dist], this.game.VehicleClass)[this.dist]
        this.ideal = ghost ? ghost.time : straightRun(this.game.perf, this.dist).time * 1.06
        this.ghostTrap = ghost ? ghost.speed : null
        this.par = this.ideal + 0.2
    }

    startPose() { return { x: this.x0 - this.spec.dims.length / 2 - 0.25, z: this.z + 4.5, yaw: - PI / 2 } }

    setLights(a, b, c, green, red)
    {
        const v = [a, b, c, green, red]
        this.lights.forEach((m, i) => { m.emissiveIntensity = v[i] ? 3 : 0 })
    }

    onBegin()
    {
        this.countdownTime = 99
        this.countdown = 99
        this.phase = 'stage'
        this.stageT = 0
        this.greenAt = 1.6 + 0.4 + Math.random() * 0.7
        this.startX = this.car.position.x
        this.green = false
        this.rt = null
        this.t100 = null
        this.peakG = 0
        this.setLights(0, 0, 0, 0, 0)
        this.holdDuringCountdown = false
    }

    onCountdown(dt, input)
    {
        this.stageT += dt
        // Pre-stage: the car is held. Once the ambers light, only the transbrake (Space) holds it:
        // press the throttle without it and the car rolls through the beam = red light.
        const ambers = this.stageT > 1.6
        if(ambers) this.setLights(1, 1, 1, 0, 0)
        this.car.hold = !ambers || input.handbrake > 0 || input.throttle < 0.05
        const moved = this.car.position.x - this.startX
        if(moved > 0.3)
        {
            this.setLights(0, 0, 0, 0, 1)
            this.state = 'running'
            this.fail('Red light: the car rolled before the green. Hold Space (transbrake) while revving.')
            return
        }
        if(this.stageT >= this.greenAt)
        {
            this.setLights(0, 0, 0, 1, 0)
            this.go()
        }
    }

    onGo() { this.green = true }

    onStep(dt, input)
    {
        if(input.handbrake > 0 && this.rt === null) this.car.hold = true
        else this.car.hold = false
        const moved = this.car.position.x - this.startX
        if(this.rt === null && moved > 0.15) this.rt = this.elapsed
        if(this.t100 === null && this.car.forwardSpeed >= 100 / 3.6) this.t100 = this.elapsed - (this.rt || 0)
        this.peakG = Math.max(this.peakG, this.car.gLong)
        const front = this.frontPoint()
        if(front.x >= this.finishX)
        {
            const total = this.elapsed
            const rt = this.rt ?? 0
            const et = total - rt
            this.finish({
                score: timeScore(total, this.par, { gold: 1.03, silver: 1.07, bronze: 1.14, zero: 1.5 }),
                primary: { label: 'Total time', value: fmtTime(total) },
                details: [
                    ['Reaction time', fmtTime(rt)],
                    ['Elapsed time (ET)', fmtTime(et)],
                    ['Trap speed', kmh(this.car.speed) + ' km/h'],
                    ['0-100 km/h', this.t100 ? fmtTime(this.t100) : '--'],
                    ['Peak accel', this.peakG.toFixed(2) + ' g'],
                    ['Par (robot run + 0.2 s)', fmtTime(this.par)]
                ],
                metric: total,
                insight: this.meta.engineering
            })
        }
        if(this.elapsed > 60) this.fail('Too slow.')
    }

    status()
    {
        const lines = []
        if(this.state === 'countdown') lines.push(['', this.stageT > 1.6 ? 'Hold Space + ↑ … release on GREEN' : 'Pre-staging…'])
        if(this.state === 'running') lines.push(['Speed', kmh(this.car.speed) + ' km/h'], ['Distance', Math.max(0, Math.round(this.frontPoint().x - this.x0)) + ` / ${this.dist} m`])
        return { timer: this.state === 'running' ? this.elapsed : null, lines, hideCountdown: true }
    }
}

// =====================================================================
// 2. BRAKE TEST
// =====================================================================
export class BrakeActivity extends Activity
{
    meta = {
        id: 'brake', name: 'Brake Test', icon: '🛑', color: '#ffb43a',
        tagline: 'Cross the speed trap fast, stop on the line.',
        rules: 'Be at or above the target speed when you cross the yellow speed trap, then brake and stop with your front bumper as close to the STOP line as you can.',
        engineering: '<b>Peak friction lives at ~10-15 % slip.</b> A locked tyre slides at a lower friction coefficient than a rolling one, and has no steering grip left. ABS releases the brake whenever a wheel\'s slip ratio exceeds the peak. Ideal stopping distance d = v² / (2·μ·g); weight transfer onto the front axle is why brake bias is set front-heavy (~60-70 %).'
    }

    build()
    {
        const w = this.world
        this.z = -112
        this.x0 = -360
        this.target = this.cfg.targetKmh / 3.6
        // Approach long enough to reach the target speed with margin (from the performance model)
        const pts = preparePath([{ x: 0, z: 0 }, { x: 700, z: 0 }], { step: 2 })
        const sim = simulatePath(this.game.perf, pts, {})
        let need = 700
        for(let i = 0; i < pts.length; i++) if(sim.vProfile[i] >= this.target * 1.12) { need = i * 2; break }
        this.approach = Math.min(560, Math.max(120, need + 50))
        this.lineX = this.x0 + this.approach
        const mu = this.game.perf.mu
        this.stopDist = this.target * this.target / (2 * 0.8 * mu * G) + this.cfg.margin
        this.targetX = this.lineX + this.stopDist
        const endX = this.targetX + 80
        w.addRect({ x: (this.x0 - 40 + endX) / 2, z: this.z, w: 16, l: endX - this.x0 + 40, rotY: PI / 2, surface: 'concrete', layer: 2 })
        w.addPaint({ x: this.x0, z: this.z, w: 0.4, l: 15, color: 0xffffff })
        // speed trap
        w.addRect({ x: this.lineX, z: this.z, w: 15.6, l: 1.2, rotY: PI / 2, layer: 4, color: 0xffcc2a, minimap: false })
        w.addSign({ x: this.lineX, z: this.z - 11, lines: ['SPEED TRAP', `min ${this.cfg.targetKmh} km/h`], accent: '#ffb43a' })
        // Target box with markers every 2 m
        w.addRect({ x: this.targetX - 5, z: this.z, w: 15.6, l: 10, rotY: PI / 2, layer: 3, color: 0x9b4a3c, minimap: false })
        w.addRect({ x: this.targetX, z: this.z, w: 15.6, l: 0.45, rotY: PI / 2, layer: 4, color: 0xffffff, minimap: false })
        for(let d = -10; d <= 6; d += 2) if(d !== 0) w.addPaint({ x: this.targetX + d, z: this.z + 7, w: 0.25, l: 1.4, color: 0xffffff })
        w.addSign({ x: this.targetX + 4, z: this.z - 11, lines: ['STOP LINE', `${Math.round(this.stopDist)} m after the trap`], accent: '#d93a32' })
        this.padPos = { x: this.x0 - 24, z: this.z }
    }

    startPose() { return { x: this.x0 - this.spec.dims.length / 2 - 0.2, z: this.z, yaw: - PI / 2 } }

    onBegin() { this.vCross = null; this.stoppedT = 0; this.absCount = 0; this.wasAbs = false; this.brakeStart = null }

    onStep(dt)
    {
        const f = this.frontPoint()
        const car = this.car
        if(this.vCross === null && f.x >= this.lineX)
        {
            this.vCross = car.forwardSpeed
            this.message(this.vCross >= this.target ? `Trap: ${kmh(this.vCross)} km/h ✓ BRAKE!` : `Trap: ${kmh(this.vCross)} km/h (too slow)`, this.vCross >= this.target ? 'good' : 'bad')
        }
        if(car.drivetrain.absActive && !this.wasAbs) this.absCount++
        this.wasAbs = car.drivetrain.absActive
        if(this.vCross !== null && this.brakeStart === null && car.lastBrake > 0.3) this.brakeStart = f.x
        if(this.vCross !== null && car.speed < 0.15) this.stoppedT += dt
        else this.stoppedT = 0
        if(this.vCross !== null && (this.stoppedT > 0.6 || f.x > this.targetX + 60))
        {
            const err = f.x - this.targetX
            let score = Math.max(0, 1000 - Math.abs(err) * (err > 0 ? 200 : 140))
            if(this.vCross < this.target) score *= Math.max(0, 1 - (this.target - this.vCross) / this.target * 5)
            const bd = this.brakeStart !== null ? f.x - this.brakeStart : null
            const decel = bd ? this.vCross * this.vCross / (2 * bd) / G : null
            this.finish({
                score,
                primary: { label: 'Stopped', value: (err >= 0 ? '+' : '') + err.toFixed(2) + ' m' },
                details: [
                    ['Trap speed', `${kmh(this.vCross)} km/h (min ${this.cfg.targetKmh})`],
                    ['Braking distance', bd ? bd.toFixed(1) + ' m' : '--'],
                    ['Mean deceleration', decel ? decel.toFixed(2) + ' g' : '--'],
                    ['Physics minimum (μ·g)', (this.vCross * this.vCross / (2 * this.game.perf.mu * G)).toFixed(1) + ' m'],
                    ['ABS interventions', String(this.absCount)]
                ],
                metric: Math.abs(err),
                insight: this.meta.engineering
            })
        }
        if(this.elapsed > 70) this.fail('Out of time.')
    }

    status()
    {
        const lines = []
        if(this.state === 'running')
        {
            lines.push(['Speed', kmh(this.car.speed) + ' km/h'])
            lines.push([this.vCross === null ? 'Trap in' : 'Stop line in', Math.round((this.vCross === null ? this.lineX : this.targetX) - this.frontPoint().x) + ' m'])
            lines.push(['Target', this.cfg.targetKmh + ' km/h'])
        }
        return { timer: this.state === 'running' ? this.elapsed : null, lines }
    }
}

// =====================================================================
// 3. SLALOM
// =====================================================================
export class SlalomActivity extends Activity
{
    meta = {
        id: 'slalom', name: 'Slalom', icon: '🚧', color: '#ff8c1a',
        tagline: 'Weave through the cones. Transient handling.',
        rules: 'Pass the first cone on its left, then alternate sides. Each hit cone is +2 s, each missed gate +3 s.',
        engineering: '<b>Transient response.</b> Each direction change transfers load from one side to the other. Roll stiffness (springs + anti-roll bars) and damping decide how fast the tyres take a set; yaw inertia decides how fast the car rotates. Smooth, early inputs keep the slip angles near the peak (~8°) instead of overshooting it.'
    }

    build()
    {
        const w = this.world
        this.xC = -110
        this.z0 = 30
        const n = this.cfg.cones
        this.cones = []
        this.gates = []
        for(let i = 0; i < n; i++)
        {
            const side = i % 2 === 0 ? 1 : -1 // required sign of (carX - coneX)
            const x = this.xC + side * this.cfg.offset * 0.5
            const z = this.z0 + 45 + i * this.cfg.spacing
            this.gates.push({ x, z, side })
            this.cones.push(w.addCone(x, z, { tag: 'slalom' }))
        }
        this.zEnd = this.z0 + 45 + (n - 1) * this.cfg.spacing + 40
        const len = this.zEnd - this.z0 + 60
        w.addRect({ x: this.xC, z: this.z0 - 20 + len / 2, w: 32, l: len, surface: 'asphalt', layer: 2 })
        w.addPaint({ x: this.xC, z: this.z0, w: 30, l: 0.4 })
        w.addCheckerLine({ x: this.xC, z: this.zEnd, w: 30 })
        w.addGate({ x: this.xC, z: this.zEnd, rotY: 0, width: 31, label: 'SLALOM FINISH', color: 0xff8c1a })
        w.addSign({ x: this.xC + 19, z: this.z0 + 2, rotY: - PI / 2, lines: ['SLALOM', `${n} cones · ${this.cfg.spacing} m`], accent: '#ff8c1a' })
        // Arrows painted showing which side to pass
        for(const g of this.gates) w.addPaint({ x: g.x + g.side * 2.2, z: g.z, w: 1.2, l: 0.3, color: 0xfff0a0 })
        this.padPos = { x: this.xC, z: this.z0 - 14 }

        // Ideal line through the gates, simulated
        const pts = [{ x: this.xC, z: this.z0 - 3 }, { x: this.xC, z: this.z0 + 15 }]
        for(const g of this.gates) pts.push({ x: g.x + g.side * 1.9, z: g.z })
        pts.push({ x: this.xC, z: this.zEnd })
        const path = preparePath(catmull(pts, 10), { step: 1.5 })
        this.ideal = simulatePath(this.game.perf, path, { vStart: 0 }).time
    }

    startPose() { return { x: this.xC, z: this.z0 - this.spec.dims.length / 2 - 0.3, yaw: PI } }

    onBegin()
    {
        for(const c of this.cones) this.world.resetProp(c)
        this.next = 0
        this.missed = 0
        this.peakLat = 0
    }

    onStep()
    {
        const car = this.car
        this.peakLat = Math.max(this.peakLat, Math.abs(car.gLat))
        while(this.next < this.gates.length && car.position.z >= this.gates[this.next].z)
        {
            const g = this.gates[this.next]
            const ok = Math.sign(car.position.x - g.x) === g.side
            if(!ok) { this.missed++; this.message('Missed gate +3 s', 'bad') }
            this.next++
        }
        if(Math.abs(car.position.x - this.xC) > 30 || car.position.z < this.z0 - 30) this.fail('Left the slalom course.')
        if(car.position.z >= this.zEnd)
        {
            const hits = this.cones.filter((c) => this.world.propDisplaced(c)).length
            const total = this.elapsed + hits * 2 + this.missed * 3
            this.finish({
                score: timeScore(total, this.ideal, { gold: 1.12, silver: 1.25, bronze: 1.45, zero: 2.3 }),
                primary: { label: 'Time', value: fmtTime(total) },
                details: [
                    ['Raw time', fmtTime(this.elapsed)],
                    ['Cones hit', `${hits} (+${hits * 2} s)`],
                    ['Gates missed', `${this.missed} (+${this.missed * 3} s)`],
                    ['Peak lateral', this.peakLat.toFixed(2) + ' g'],
                    ['Ideal (lap sim)', fmtTime(this.ideal)]
                ],
                metric: total,
                insight: this.meta.engineering
            })
        }
        if(this.elapsed > 90) this.fail('Out of time.')
    }

    status()
    {
        const hits = this.state === 'running' ? this.cones.filter((c) => this.world.propDisplaced(c)).length : 0
        return { timer: this.state === 'running' ? this.elapsed : null, lines: this.state === 'running' ? [['Gate', `${Math.min(this.next + 1, this.gates.length)} / ${this.gates.length}`], ['Hits', String(hits)], ['Missed', String(this.missed || 0)]] : [] }
    }
}

// =====================================================================
// 4. SKIDPAD
// =====================================================================
export class SkidpadActivity extends Activity
{
    meta = {
        id: 'skidpad', name: 'Skidpad', icon: '⭕', color: '#4fc3f7',
        tagline: 'One timed lap of the circle. Measures lateral g.',
        rules: 'Drive anticlockwise around the circle. The lap is timed from the far side of the circle; stay inside the lane or the lap restarts. Lateral g = 4π²R / (g·t²).',
        engineering: '<b>Steady-state cornering.</b> Max lateral acceleration ≈ μ·g (plus downforce). Load transfer to the outside tyres, ΔW = m·a<sub>y</sub>·h / track, reduces total grip because tyre friction falls with load (load sensitivity). Lower CoG, wider track and balanced roll stiffness all raise the limit. Understeer means the front saturates first.'
    }

    build()
    {
        const w = this.world
        this.c = { x: 215, z: 175 }
        this.R = this.cfg.radius
        this.lane = 5
        w.addRing({ x: this.c.x, z: this.c.z, r1: this.R - this.lane, r2: this.R + this.lane, surface: 'asphalt', layer: 2 })
        w.addRing({ x: this.c.x, z: this.c.z, r1: this.R - 0.15, r2: this.R + 0.15, surface: 'asphalt', layer: 3 }).material = w.mat(0xf2efe6, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })
        this.cones = []
        const nCones = Math.round(2 * PI * (this.R - this.lane - 0.8) / 7)
        for(let i = 0; i < nCones; i++)
        {
            const a = i / nCones * PI * 2
            this.cones.push(w.addCone(this.c.x + Math.cos(a) * (this.R - this.lane - 0.8), this.c.z + Math.sin(a) * (this.R - this.lane - 0.8)))
        }
        // timing line at angle -90° (north)
        this.lineAngle = - PI / 2
        w.addRect({ x: this.c.x, z: this.c.z - this.R, w: 0.5, l: this.lane * 2, rotY: 0, layer: 4, color: 0xffffff, minimap: false })
        w.addSign({ x: this.c.x, z: this.c.z, lines: ['SKIDPAD', `R = ${this.R} m`], accent: '#4fc3f7' })
        w.addCylinderCollider(this.c.x, this.c.z, 0.5, 3)
        w.exclude(this.c.x, this.c.z, this.R + 10)
        this.padPos = { x: this.c.x + 6, z: this.c.z + this.R }
        const v = this.game.perf.cornerSpeed(1 / this.R)
        this.ideal = 2 * PI * this.R / v
    }

    // Anticlockwise when viewed from above = increasing atan2(z, x) in this frame
    startPose()
    {
        return { x: this.c.x + 2, z: this.c.z + this.R, yaw: yawFromDir(-1, 0) }
    }

    angle() { return Math.atan2(this.car.position.z - this.c.z, this.car.position.x - this.c.x) }

    onBegin()
    {
        for(const c of this.cones) this.world.resetProp(c)
        this.prevAngle = this.angle()
        this.progress = 0
        this.timing = false
        this.lapStart = 0
        this.valid = true
        this.restarts = 0
        this.bestLap = null
    }

    onStep()
    {
        const a = this.angle()
        let da = a - this.prevAngle
        if(da > PI) da -= 2 * PI
        if(da < - PI) da += 2 * PI
        this.prevAngle = a
        this.progress += da
        const dist = Math.hypot(this.car.position.x - this.c.x, this.car.position.z - this.c.z)
        const inLane = Math.abs(dist - this.R) <= this.lane + 0.3
        // crossing the timing line (north point): the angle increases through -π/2
        const crossed = this.prevA2 !== undefined && this.prevA2 < this.lineAngle && a >= this.lineAngle && Math.abs(a - this.lineAngle) < 1
        this.prevA2 = a
        if(crossed)
        {
            if(this.timing && this.valid)
            {
                const lap = this.elapsed - this.lapStart
                this.finishLap(lap)
                return
            }
            this.timing = true
            this.valid = inLane
            this.lapStart = this.elapsed
            this.message('Timed lap started', 'info')
        }
        if(this.timing && this.valid && !inLane)
        {
            this.valid = false
            this.restarts++
            this.message('Left the lane — lap restarts at the line', 'bad')
        }
        if(dist > this.R + 40) this.fail('Left the skidpad.')
        if(this.elapsed > 120) this.fail('Out of time.')
    }

    finishLap(lap)
    {
        const hits = this.cones.filter((c) => this.world.propDisplaced(c)).length
        const total = lap + hits * 0.5
        const latG = 4 * PI * PI * this.R / (G * total * total)
        this.finish({
            score: timeScore(total, this.ideal, { gold: 1.07, silver: 1.14, bronze: 1.25, zero: 1.7 }),
            primary: { label: 'Lateral grip', value: latG.toFixed(2) + ' g' },
            details: [
                ['Lap time', fmtTime(total)],
                ['Average speed', kmh(2 * PI * this.R / total) + ' km/h'],
                ['Cones hit', `${hits} (+${(hits * 0.5).toFixed(1)} s)`],
                ['Model limit', (4 * PI * PI * this.R / (G * this.ideal * this.ideal)).toFixed(2) + ' g'],
                ['Restarted laps', String(this.restarts)]
            ],
            metric: latG,
            insight: this.meta.engineering
        })
    }

    status()
    {
        if(this.state !== 'running') return { timer: null, lines: [] }
        const v = this.car.speed
        return {
            timer: this.timing ? this.elapsed - this.lapStart : null,
            lines: [
                ['Lateral', (v * v / this.R / G).toFixed(2) + ' g'],
                ['Speed', kmh(v) + ' km/h'],
                ['Lap', this.timing ? (this.valid ? 'timing' : 'invalid') : 'warm-up']
            ]
        }
    }
}

// =====================================================================
// 5. DRIFT
// =====================================================================
export class DriftActivity extends Activity
{
    meta = {
        id: 'drift', name: 'Drift Run', icon: '💨', color: '#c77dff',
        tagline: 'Slide through the valley road. Angle × speed × combo.',
        rules: 'Points flow while the car is sliding (body slip > 10°) above 25 km/h on the road. Keep a chain going to raise the multiplier; leaving the road loses the current chain.',
        engineering: '<b>Slip angle & the friction circle.</b> A tyre can give its grip either along or across its direction of travel, not both at full strength. Spinning the rear tyres (throttle) or locking them (handbrake) uses up their grip longitudinally, so the rear slides out. Counter-steer points the fronts where the car is going; the limited-slip diff keeps both rears spinning together.'
    }

    build()
    {
        const w = this.world
        this.path = w.addRoad(this.cfg.points, { width: this.cfg.width, surface: 'asphalt', layer: 2, edgeLines: true, centerLine: false })
        const p0 = this.path.pointAt(0), pe = this.path.pointAt(this.path.length)
        w.addGate({ x: pe.x, z: pe.z, rotY: Math.atan2(pe.tx, pe.tz), width: this.cfg.width + 1, label: 'DRIFT FINISH', color: 0xc77dff })
        const p1 = this.path.pointAt(18)
        w.addGate({ x: p1.x, z: p1.z, rotY: Math.atan2(p1.tx, p1.tz), width: this.cfg.width + 1, label: 'DRIFT ZONE', color: 0xc77dff })
        w.addSign({ x: p0.x + 14, z: p0.z, rotY: - PI / 2, lines: ['DRIFT RUN', `${Math.round(this.path.length)} m of corners`], accent: '#c77dff' })
        this.padPos = { x: p0.x, z: p0.z }
        this.par = this.path.length * 2.2
    }

    startPose()
    {
        const p = this.path.pointAt(4)
        return { x: p.x, z: p.z, yaw: yawFromDir(p.tx, p.tz) }
    }

    onEnd()
    {
        if(this.savedTcs !== undefined) this.car.assists.tcs = this.savedTcs
        if(this.savedEsc !== undefined) this.car.assists.esc = this.savedEsc
        this.savedTcs = undefined
        this.savedEsc = undefined
    }

    onBegin()
    {
        // Traction control fights a drift: switch it off for the run, restore it afterwards
        if(this.savedTcs === undefined) { this.savedTcs = this.car.assists.tcs; this.savedEsc = this.car.assists.esc }
        if(this.car.assists.tcs || this.car.assists.esc) { this.car.assists.tcs = false; this.car.assists.esc = false; this.message('Traction & stability control off for the drift run', 'info') }
        this.points = 0
        this.chain = 0
        this.comboT = 0
        this.mult = 1
        this.idleT = 0
        this.maxAngle = 0
        this.longest = 0
        this.driftDist = 0
        this.offT = 0
    }

    bank()
    {
        if(this.chain > 0)
        {
            const gained = this.chain * this.mult
            this.points += gained
            if(gained > 30) this.message(`+${Math.round(gained)} (×${this.mult})`, 'good')
        }
        this.chain = 0
        this.comboT = 0
        this.mult = 1
    }

    onStep(dt)
    {
        const car = this.car
        const n = this.path.nearest(car.position.x, car.position.z)
        const inside = n.dist < this.cfg.width / 2 + 0.6
        const slip = Math.abs(car.bodySlip) * 180 / PI
        const v = car.speed * 3.6
        const drifting = inside && !car.airborne && v > 25 && slip > 10 && slip < 100 && car.forwardSpeed > 0
        if(drifting)
        {
            this.idleT = 0
            this.comboT += dt
            this.mult = 1 + Math.min(4, Math.floor(this.comboT / 2))
            this.chain += (Math.min(slip, 60) - 8) * v * 0.012 * dt
            this.maxAngle = Math.max(this.maxAngle, slip)
            this.longest = Math.max(this.longest, this.comboT)
            this.driftDist += car.speed * dt
        }
        else
        {
            this.idleT += dt
            if(this.idleT > 0.9) this.bank()
        }
        if(!inside)
        {
            this.offT += dt
            if(this.chain > 0 && this.offT > 0.3) { this.chain = 0; this.comboT = 0; this.mult = 1; this.message('Off the road — chain lost', 'bad') }
        }
        else this.offT = 0
        if(n.s >= this.path.length - 6 && inside) this.done()
        if(n.dist > 60) this.fail('Lost the course.')
        if(this.elapsed > 150) this.done()
    }

    done()
    {
        this.bank()
        const ratio = Math.max(0, this.points / this.par)
        this.finish({
            score: 1000 * Math.min(1, Math.pow(ratio, 0.8)),
            primary: { label: 'Drift points', value: String(Math.round(this.points)) },
            details: [
                ['Max drift angle', Math.round(this.maxAngle) + '°'],
                ['Longest chain', fmtTime(this.longest)],
                ['Distance sideways', Math.round(this.driftDist) + ' m of ' + Math.round(this.path.length)],
                ['Time', fmtTime(this.elapsed)],
                ['Par', String(Math.round(this.par))]
            ],
            metric: this.points,
            insight: this.meta.engineering
        })
    }

    status()
    {
        if(this.state !== 'running') return { timer: null, lines: [] }
        const slip = Math.abs(this.car.bodySlip) * 180 / PI
        return {
            timer: this.elapsed,
            lines: [['Points', String(Math.round(this.points))], ['Chain', this.chain > 0 ? `${Math.round(this.chain)} ×${this.mult}` : '-'], ['Angle', Math.round(slip) + '°']],
            big: this.chain > 0 ? `${Math.round(this.chain)} ×${this.mult}` : null
        }
    }
}

// =====================================================================
// 6. LONG JUMP
// =====================================================================
export class JumpActivity extends Activity
{
    meta = {
        id: 'jump', name: 'Long Jump', icon: '🦘', color: '#7bd389',
        tagline: 'Hit the kicker flat out. Land it on four wheels.',
        rules: 'Build as much speed as you can on the run-up, launch off the ramp, and land cleanly on all four wheels. A crash landing scores 60 %.',
        engineering: '<b>Projectile motion & suspension.</b> Range = v·cosθ·t where the flight time comes from v·sinθ and the lip height: in a vacuum 45° is optimal, but here speed matters most. The suspension compresses on the ramp face and rebounds at the lip, pitching the car. In the air, braking or accelerating the spinning wheels pitches the body the opposite way (conservation of angular momentum).'
    }

    build()
    {
        const w = this.world
        this.x = 40
        this.z0 = 40
        const th = this.cfg.angle * PI / 180
        const h = this.cfg.height
        this.zLip = this.z0 + this.cfg.runup
        this.h = h
        this.th = th
        const Lr = h / Math.tan(th)
        const slope = h / Math.sin(th)
        const thick = 0.6
        const mid = { z: this.zLip - Lr / 2, y: h / 2 }
        const nrm = { y: Math.cos(th), z: - Math.sin(th) }
        const rampMat = w.mat(0xd8d2c4, { flatShading: true })
        w.addBox({ x: this.x, y: mid.y - nrm.y * thick / 2, z: mid.z - nrm.z * thick / 2, w: 9, h: thick, l: slope, rotX: - th, surface: 'concrete', material: rampMat })
        w.addBox({ x: this.x, y: h / 2 - 0.05, z: this.zLip - 0.35, w: 9, h: h - 0.1, l: 0.6, color: 0x8a8578 })
        for(const s of [-1, 1])
        {
            w.addBox({ x: this.x + s * 4.7, y: mid.y + 0.15, z: mid.z, w: 0.4, h: 0.5, l: slope, rotX: - th, color: 0xffd23f })
        }
        w.addRect({ x: this.x, z: (this.z0 - 25 + this.zLip) / 2, w: 12, l: this.zLip - this.z0 + 25, surface: 'asphalt', layer: 2 })
        const landStart = this.zLip + 4, landEnd = this.zLip + 170
        w.addRect({ x: this.x, z: (landStart + landEnd) / 2, w: 26, l: landEnd - landStart, surface: 'asphalt', layer: 2 })
        for(let d = 10; d <= 160; d += 10)
        {
            w.addPaint({ x: this.x, z: this.zLip + d, w: d % 50 === 0 ? 25 : 12, l: 0.3, color: d % 50 === 0 ? 0xffd23f : 0xffffff })
            if(d % 20 === 0) w.addSign({ x: this.x - 15.5, z: this.zLip + d, rotY: PI / 2, lines: [`${d} m`], width: 3, height: 1.4, post: 1, accent: '#7bd389' })
        }
        w.addSign({ x: this.x + 10, z: this.z0 - 4, rotY: - PI / 2, lines: ['LONG JUMP', `${this.cfg.angle}° kicker · ${this.cfg.height} m`], accent: '#7bd389' })
        w.exclude(this.x, (this.z0 + landEnd) / 2, 0)
        this.padPos = { x: this.x, z: this.z0 - 12 }

        // Ideal: max speed at the lip from the run-up, then a ballistic arc
        const runDist = Math.round(this.cfg.runup - Lr * 0.5)
        const ghost = ghostStraight(this.game.RAPIER, this.spec, this.game.daily.gripMul, [runDist], this.game.VehicleClass)[runDist]
        const v = ghost ? ghost.speed * Math.sqrt(Math.max(0.5, 1 - 2 * G * h / (ghost.speed * ghost.speed))) : straightRun(this.game.perf, runDist).vMax * 0.95
        const vx = v * Math.cos(th), vy = v * Math.sin(th)
        const h0 = h + 0.4
        const t = (vy + Math.sqrt(vy * vy + 2 * G * h0)) / G
        this.idealDist = vx * t
        this.idealSpeed = v
    }

    startPose() { return { x: this.x, z: this.z0 - this.spec.dims.length / 2, yaw: PI } }

    onBegin()
    {
        this.phase = 'run'
        this.takeoffV = null
        this.landZ = null
        this.maxH = 0
        this.afterT = 0
        this.contacts = new Set()
        this.airTime = 0
    }

    onStep(dt)
    {
        const car = this.car
        const z = car.position.z
        if(this.phase === 'run')
        {
            if(z > this.zLip - 1 && car.airborne)
            {
                this.phase = 'air'
                this.takeoffV = car.speed
            }
            if(z > this.zLip + 4 && !car.airborne) { this.phase = 'air'; this.takeoffV = car.speed }
            if(this.elapsed > 45) this.fail('Never reached the ramp.')
        }
        else if(this.phase === 'air')
        {
            this.airTime += dt
            this.maxH = Math.max(this.maxH, car.position.y - car.cgLocalY * 0)
            if(!car.airborne || car.position.y < 0.5)
            {
                this.phase = 'landed'
                this.landZ = z
                this.afterT = 0
            }
        }
        else if(this.phase === 'landed')
        {
            this.afterT += dt
            for(const w of car.wheels) if(w.inContact) this.contacts.add(w.index)
            if(this.afterT > 2.2 || (this.afterT > 1 && car.speed < 1))
            {
                const clean = this.contacts.size === 4 && car.up.y > 0.8 && car.upsideDownTime === 0
                const dist = Math.max(0, this.landZ - this.zLip)
                const base = 1000 * Math.min(1, Math.pow(dist / this.idealDist, 1.3))
                this.finish({
                    score: base * (clean ? 1 : 0.6),
                    primary: { label: 'Distance', value: dist.toFixed(1) + ' m' },
                    details: [
                        ['Landing', clean ? 'Clean ✓' : 'Crash ✗ (×0.6)'],
                        ['Take-off speed', kmh(this.takeoffV || 0) + ' km/h'],
                        ['Air time', fmtTime(this.airTime)],
                        ['Ideal speed at lip', kmh(this.idealSpeed) + ' km/h'],
                        ['Ballistic ideal', this.idealDist.toFixed(1) + ' m']
                    ],
                    metric: dist,
                    insight: this.meta.engineering
                })
            }
        }
    }

    status()
    {
        if(this.state !== 'running') return { timer: null, lines: [] }
        const lines = [['Speed', kmh(this.car.speed) + ' km/h']]
        if(this.phase === 'run') lines.push(['To ramp', Math.max(0, Math.round(this.zLip - this.car.position.z)) + ' m'])
        if(this.phase !== 'run') lines.push(['Distance', Math.max(0, this.car.position.z - this.zLip).toFixed(1) + ' m'])
        return { timer: this.elapsed, lines }
    }
}

// =====================================================================
// 7. HILL CLIMB
// =====================================================================
export class HillActivity extends Activity
{
    meta = {
        id: 'hill', name: 'Hill Climb', icon: '⛰️', color: '#a1887f',
        tagline: 'Standing start up a steep ramp. Traction is everything.',
        rules: 'Get from the start line to the finish on the plateau as fast as possible. Don\'t fall off the sides.',
        engineering: '<b>Grade resistance & weight transfer.</b> Climbing needs an extra m·g·sinθ of force: a 25 % grade adds a quarter of the car\'s weight as drag. On a slope, and under acceleration, load moves to the rear axle, so RWD and AWD cars hook up while FWD cars lose front grip. Loose surfaces have lower μ and higher rolling resistance.'
    }

    build()
    {
        const w = this.world
        this.x = 330
        this.zS = 60
        this.zR = 30
        const Lh = this.cfg.length
        const g = this.cfg.gradient
        const H = Lh * g
        const th = Math.atan(g)
        this.H = H
        this.zTop = this.zR - Lh
        this.zFinish = this.zTop - 15
        const surf = this.cfg.surface
        const colors = { gravel: 0xc9a777, asphalt: 0x4a4d56, dirt: 0x96673f }
        const mat = w.mat(colors[surf], { flatShading: true })
        const thick = 1
        const slope = Math.hypot(Lh, H)
        const mid = { z: this.zR - Lh / 2, y: H / 2 }
        const nrm = { y: Math.cos(th), z: Math.sin(th) }
        w.addBox({ x: this.x, y: mid.y - nrm.y * thick / 2, z: mid.z - nrm.z * thick / 2, w: 12, h: thick, l: slope, rotX: th, surface: surf, material: mat })
        // Plateau
        w.addBox({ x: this.x, y: H / 2, z: this.zTop - 25, w: 12, h: H, l: 50, surface: surf, material: mat })
        // Walls
        const wallMat = w.mat(0x8d8a83, { flatShading: true })
        for(const s of [-1, 1])
        {
            w.addBox({ x: this.x + s * 6.4, y: mid.y + 0.6, z: mid.z, w: 0.8, h: 1.4, l: slope, rotX: th, material: wallMat })
            w.addBox({ x: this.x + s * 6.4, y: H + 0.7, z: this.zTop - 25, w: 0.8, h: 1.4, l: 50, material: wallMat })
            // Earth embankment under the ramp walls (visual mass)
            w.addBox({ x: this.x + s * 9, y: H / 4, z: mid.z - 2, w: 4.5, h: H / 2, l: Lh * 0.9, rotX: 0, color: 0x7c8c4c, castShadow: false })
        }
        w.addBox({ x: this.x, y: H + 0.9, z: this.zTop - 50, w: 12, h: 1.8, l: 0.8, material: wallMat })
        w.addRect({ x: this.x, z: (this.zS + 25 + this.zR) / 2, w: 12, l: this.zS + 25 - this.zR, surface: 'asphalt', layer: 2 })
        w.addPaint({ x: this.x, z: this.zS, w: 11.5, l: 0.4 })
        const fin = w.addCheckerLine({ x: this.x, z: this.zFinish, w: 11.6 })
        fin.position.y = H + 0.03
        const gate = w.addGate({ x: this.x, z: this.zFinish, width: 13, label: 'SUMMIT', color: 0xa1887f })
        gate.position.y = H
        w.addSign({ x: this.x - 12, z: this.zS + 4, rotY: PI / 2, lines: ['HILL CLIMB', `${Math.round(g * 100)} % · ${surf} · ${Lh} m`], accent: '#a1887f' })
        w.exclude(this.x, (this.zS + this.zTop) / 2, 0)
        this.padPos = { x: this.x, z: this.zS + 16 }

        const sm = SURFACES[surf]
        const perf = perfModel(this.spec, this.game.daily.gripMul, sm.mu, sm.crr, this.game.driveModel)
        const pts = preparePath([{ x: 0, z: 0, y: 0 }, { x: this.zS - this.zR, z: 0, y: 0 }, { x: this.zS - this.zR + Lh, z: 0, y: H }, { x: this.zS - this.zFinish, z: 0, y: H }], { step: 1 })
        this.ideal = simulatePath(perf, pts, { vStart: 0 }).time
    }

    startPose() { return { x: this.x, z: this.zS + this.spec.dims.length / 2 + 0.2, yaw: 0 } }

    onBegin() { this.topSpeed = 0; this.wheelspin = 0 }

    onStep(dt)
    {
        const car = this.car
        this.topSpeed = Math.max(this.topSpeed, car.speed)
        for(const w of car.wheels) if(w.driveShare > 0 && w.kappa > 0.25) this.wheelspin += dt / 4
        const f = this.frontPoint()
        if(f.z <= this.zFinish && car.position.y > this.H * 0.7)
        {
            this.finish({
                score: timeScore(this.elapsed, this.ideal, { gold: 1.16, silver: 1.27, bronze: 1.42, zero: 2.1 }),
                primary: { label: 'Time', value: fmtTime(this.elapsed) },
                details: [
                    ['Gradient', `${Math.round(this.cfg.gradient * 100)} % (${(Math.atan(this.cfg.gradient) * 180 / PI).toFixed(1)}°)`],
                    ['Surface', this.cfg.surface],
                    ['Top speed', kmh(this.topSpeed) + ' km/h'],
                    ['Wheelspin time', fmtTime(this.wheelspin)],
                    ['Ideal (with grade)', fmtTime(this.ideal)]
                ],
                metric: this.elapsed,
                insight: this.meta.engineering
            })
        }
        if(car.position.y < 0.3 && car.position.z < this.zR - 10) this.fail('Fell off the hill.')
        if(this.elapsed > 90) this.fail('Out of time.')
    }

    status()
    {
        if(this.state !== 'running') return { timer: null, lines: [] }
        const pitch = Math.asin(Math.max(-1, Math.min(1, this.car.forward.y))) * 180 / PI
        return { timer: this.elapsed, lines: [['Speed', kmh(this.car.speed) + ' km/h'], ['Pitch', pitch.toFixed(1) + '°'], ['Altitude', this.car.position.y.toFixed(1) + ' m']] }
    }
}

// =====================================================================
// 8. CIRCUIT TIME TRIAL
// =====================================================================
export class CircuitActivity extends Activity
{
    meta = {
        id: 'circuit', name: 'Time Trial', icon: '🏎️', color: '#e8ff59',
        tagline: 'One standing-start lap of today\'s circuit.',
        rules: 'Complete one lap through every sector checkpoint. Cutting across the grass is allowed but slow: grass has about half the grip of asphalt.',
        engineering: '<b>The racing line.</b> Cornering speed v = √(μ·g·R): a wider radius (outside-inside-outside) means a faster corner. Lap-time simulators split the lap into braking, cornering and acceleration phases, all limited by the friction circle. Braking in a straight line before turning in uses the full grip for deceleration.'
    }

    build()
    {
        const w = this.world
        this.path = w.addRoad(this.cfg.points, { closed: true, width: this.cfg.width, surface: 'asphalt', layer: 2, kerbs: true })
        const p = this.path.pointAt(0)
        const rot = Math.atan2(p.tx, p.tz)
        w.addCheckerLine({ x: p.x, z: p.z, w: this.cfg.width, rotY: rot })
        w.addGate({ x: p.x, z: p.z, rotY: rot, width: this.cfg.width + 3, label: 'START / FINISH', color: 0xe8ff59 })
        this.sectors = 10
        this.checkpoints = []
        for(let i = 1; i < this.sectors; i++) this.checkpoints.push(this.path.length * i / this.sectors)
        // Sector boards
        for(let i = 1; i < this.sectors; i++)
        {
            const q = this.path.pointAt(this.checkpoints[i - 1])
            const rx = - q.tz, rz = q.tx
            w.addSign({ x: q.x + rx * (this.cfg.width / 2 + 4), z: q.z + rz * (this.cfg.width / 2 + 4), rotY: Math.atan2(q.tx, q.tz), lines: [`S${i}`], width: 1.8, height: 1.2, post: 1, accent: '#e8ff59' })
        }
        // Grid box
        const g = this.path.pointAt(- 14)
        w.addRect({ x: g.x, z: g.z, w: 5, l: 7, rotY: Math.atan2(g.tx, g.tz), layer: 4, color: 0xf2efe6, minimap: false })
        w.addRect({ x: g.x, z: g.z, w: 4.4, l: 6.4, rotY: Math.atan2(g.tx, g.tz), layer: 5, color: 0x4a4d56, minimap: false })
        this.padPos = { x: g.x, z: g.z }
        w.addSign({ x: p.x - p.tz * 16, z: p.z + p.tx * 16, rotY: Math.atan2(p.tx, p.tz) + PI / 2, lines: ['TIME TRIAL', `${Math.round(this.path.length)} m · ${this.sectors} sectors`], accent: '#e8ff59' })

        // Ideal standing-start lap on a minimum-curvature racing line (1.4 m margin from the edges)
        const dense = []
        for(let s = 0; s < this.path.length; s += 3) { const q = this.path.pointAt(s); dense.push({ x: q.x, z: q.z }) }
        const line = racingLine(dense, this.cfg.width / 2 - 1.4)
        this.racingLine = line
        const prep = preparePath([...line, line[0]], { step: 2 })
        this.ideal = simulatePath(this.game.perf, prep, { vStart: 0 }).time
    }

    startPose()
    {
        const g = this.path.pointAt(- 14)
        return { x: g.x, z: g.z, yaw: yawFromDir(g.tx, g.tz) }
    }

    onBegin()
    {
        this.cp = 0
        this.offTrack = 0
        this.topSpeed = 0
        this.splits = []
        this.lastS = this.path.length - 14
    }

    onStep(dt)
    {
        const car = this.car
        this.topSpeed = Math.max(this.topSpeed, car.speed)
        const n = this.path.nearest(car.position.x, car.position.z)
        if(car.wheels.every((w) => !w.inContact || (w.surface && w.surface.id === 'grass'))) this.offTrack += dt
        if(n.dist < this.cfg.width / 2 + 14)
        {
            if(this.cp < this.checkpoints.length)
            {
                const target = this.checkpoints[this.cp]
                if(n.s >= target && n.s < target + 60)
                {
                    this.cp++
                    this.splits.push(this.elapsed)
                    this.game.hud.toast(`S${this.cp}  ${fmtTime(this.elapsed)}`, 'info')
                }
            }
            else if(n.s < 40 && this.lastS > this.path.length - 60)
            {
                this.done()
                return
            }
            this.lastS = n.s
        }
        if(n.dist > 120) this.fail('Lost the track.')
        if(this.elapsed > 300) this.fail('Out of time.')
    }

    done()
    {
        const total = this.elapsed
        this.finish({
            score: timeScore(total, this.ideal, { gold: 1.08, silver: 1.17, bronze: 1.32, zero: 2.0 }),
            primary: { label: 'Lap time', value: fmtTime(total) },
            details: [
                ['Track length', Math.round(this.path.length) + ' m'],
                ['Average speed', kmh(this.path.length / total) + ' km/h'],
                ['Top speed', kmh(this.topSpeed) + ' km/h'],
                ['Time off track', fmtTime(this.offTrack)],
                ['Ideal (lap sim)', fmtTime(this.ideal)]
            ],
            metric: total,
            insight: this.meta.engineering
        })
    }

    status()
    {
        if(this.state !== 'running') return { timer: null, lines: [] }
        return { timer: this.elapsed, lines: [['Sector', `${Math.min(this.cp + 1, this.sectors)} / ${this.sectors}`], ['Speed', kmh(this.car.speed) + ' km/h'], ['Ideal lap', fmtTime(this.ideal)]] }
    }
}

// =====================================================================
// 9. PARKING
// =====================================================================
export class ParkingActivity extends Activity
{
    meta = {
        id: 'parking', name: 'Precision Park', icon: '🅿️', color: '#64b5f6',
        tagline: 'Low-speed precision. Ackermann geometry in action.',
        rules: 'Park in the highlighted bay and come to a stop. Score depends on lateral and longitudinal offset, heading error, time and contacts. Reverse with ↓ when stopped.',
        engineering: '<b>Low-speed steering geometry.</b> At parking speeds the tyres barely slip, so the car follows pure geometry: turning radius R = L / tan δ. Ackermann steering angles the inner front wheel more than the outer so both roll around the same centre. A longer wheelbase means a bigger turning circle; in reverse the rear axle traces the tighter arc.'
    }

    build()
    {
        const w = this.world
        this.c = { x: 112, z: 0 }
        w.addRect({ x: this.c.x, z: this.c.z, w: 70, l: 48, rotY: PI / 2, surface: 'concrete', layer: 2 })
        w.addSign({ x: this.c.x - 30, z: this.c.z - 27, rotY: 0, lines: ['PARKING', this.cfg.type.replace('-', ' ')], accent: '#64b5f6' })
        const L = this.spec.dims.length, W = this.spec.dims.width
        const type = this.cfg.type
        this.parked = []
        const parkedColors = [0x8d99ae, 0xe9c46a, 0x2a9d8f, 0xe76f51, 0x6d597a, 0xf1faee]
        const addParked = (x, z, rotY, i) =>
        {
            const len = 4.4, wid = 1.85, hgt = 1.45
            const col = parkedColors[i % parkedColors.length]
            const b = w.addBox({ x, y: hgt * 0.32, z, w: wid, h: hgt * 0.64, l: len, rotY, color: col })
            const cabin = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.85, hgt * 0.36, len * 0.5), w.mat(0x2a3440))
            cabin.position.set(x, hgt * 0.82, z)
            cabin.rotation.y = rotY
            cabin.castShadow = true
            w.scene.add(cabin)
            this.parked.push(b.collider)
        }
        const lineMat = 0xf2efe6
        if(type === 'reverse-bay' || type === 'angled')
        {
            const bw = W + 0.55 + this.cfg.gap * 0.6
            const depth = Math.max(5.2, L + 0.6)
            const rowZ = this.c.z + 12
            const ang = type === 'angled' ? this.cfg.angle * PI / 180 : PI / 2
            const pitch = bw / Math.sin(ang)
            const target = 3
            for(let i = 0; i < 7; i++)
            {
                const bx = this.c.x - 3 * pitch + i * pitch
                // bay axis direction pointing out of the bay towards the aisle (z negative)
                const dir = { x: - Math.cos(ang), z: - Math.sin(ang) }
                const cz = rowZ + depth / 2 * Math.sin(ang)
                const cx = bx + depth / 2 * Math.cos(ang)
                const rotY = Math.atan2(dir.x, dir.z)
                // separator lines
                for(const s of [-1, 1])
                {
                    const ox = Math.cos(rotY) * s * bw / 2, oz = - Math.sin(rotY) * s * bw / 2
                    w.addRect({ x: cx + ox, z: cz + oz, w: 0.14, l: depth, rotY, layer: 4, color: lineMat, minimap: false })
                }
                if(i === target)
                {
                    w.addRect({ x: cx, z: cz, w: bw - 0.3, l: depth - 0.3, rotY, layer: 3, color: 0x4f86c6, minimap: false })
                    const facing = type === 'reverse-bay' ? rotY + PI : rotY // car yaw: forward = (-sin, -cos); reverse-bay = nose out
                    this.target = { x: cx, z: cz, rotY, yaw: facing, bw, depth }
                }
                else if(i !== target + 2 || type === 'angled') { if(i === target - 1 || i === target + 1 || i === 0 || i === 5) addParked(cx, cz, rotY, i) }
            }
            this.startPos = { x: this.c.x - 22, z: this.c.z - 4, yaw: - PI / 2 }
        }
        else
        {
            // Parallel: kerb along z = c.z + 14, cars parked heading +X
            const kerbZ = this.c.z + 14
            w.addRect({ x: this.c.x, z: kerbZ + 0.5, w: 70, l: 1, rotY: PI / 2, layer: 4, color: 0xd9d4c7, minimap: false })
            const gapLen = L + 1.1 + this.cfg.gap * 1.6
            const laneZ = kerbZ - 1.25
            const frontCarX = this.c.x + gapLen / 2 + 2.2
            const backCarX = this.c.x - gapLen / 2 - 2.2
            addParked(frontCarX, laneZ, PI / 2, 0)
            addParked(backCarX, laneZ, PI / 2, 1)
            addParked(frontCarX + 6, laneZ, PI / 2, 2)
            addParked(backCarX - 6.5, laneZ, PI / 2, 3)
            w.addRect({ x: this.c.x, z: laneZ, w: 2.1, l: gapLen - 0.3, rotY: PI / 2, layer: 3, color: 0x4f86c6, minimap: false })
            this.target = { x: this.c.x, z: laneZ, yaw: - PI / 2, either: true, bw: 2.1, depth: gapLen }
            this.startPos = { x: frontCarX + 1, z: laneZ - 3.4, yaw: - PI / 2 }
        }
        this.padPos = { x: this.startPos.x, z: this.startPos.z }
        this.par = type === 'parallel' ? 22 : type === 'reverse-bay' ? 18 : 12
    }

    startPose() { return this.startPos }

    onBegin() { this.stillT = 0; this.hits = 0; this.touching = false }

    errors()
    {
        const car = this.car
        const t = this.target
        const dx = car.position.x - t.x, dz = car.position.z - t.z
        // target frame: forward = (-sin yaw, -cos yaw)
        const fx = - Math.sin(t.yaw), fz = - Math.cos(t.yaw)
        const lon = dx * fx + dz * fz
        const lat = dx * (- fz) + dz * fx
        const carYaw = Math.atan2(- car.forward.x, - car.forward.z)
        let dh = carYaw - t.yaw
        dh = Math.atan2(Math.sin(dh), Math.cos(dh))
        if(t.either) dh = Math.atan2(Math.sin(dh * 2), Math.cos(dh * 2)) / 2
        return { lat: Math.abs(lat), lon: Math.abs(lon), head: Math.abs(dh) * 180 / PI }
    }

    onStep(dt)
    {
        const car = this.car
        let touching = false
        for(const pc of this.parked)
        {
            this.world.physics.contactPair(car.collider, pc, (manifold) => { if(manifold.numContacts() > 0) touching = true })
        }
        if(touching && !this.touching) { this.hits++; this.message('Contact! −180', 'bad'); this.game.audio.thud(1) }
        this.touching = touching
        const e = this.errors()
        if(car.speed < 0.15 && e.lat < 1.2 && e.lon < 2) this.stillT += dt
        else this.stillT = 0
        if(this.stillT > 1.5)
        {
            const score = 1000 - Math.max(0, e.lat - 0.12) * 280 - Math.max(0, e.lon - 0.25) * 110 - Math.max(0, e.head - 1.5) * 14 - this.hits * 180 - Math.max(0, this.elapsed - this.par) * 7
            this.finish({
                score,
                primary: { label: 'Park quality', value: `${e.lat.toFixed(2)} m · ${e.head.toFixed(1)}°` },
                details: [
                    ['Lateral offset', e.lat.toFixed(2) + ' m'],
                    ['Fore/aft offset', e.lon.toFixed(2) + ' m'],
                    ['Heading error', e.head.toFixed(1) + '°'],
                    ['Contacts', String(this.hits)],
                    ['Time', `${fmtTime(this.elapsed)} (par ${this.par} s)`],
                    ['Turning circle (kerb)', (2 * this.spec.wheelbase / Math.tan(this.spec.steer.lock) + this.spec.trackF).toFixed(1) + ' m']
                ],
                metric: score,
                insight: this.meta.engineering
            })
        }
        if(this.elapsed > 90) this.fail('Out of time.')
    }

    status()
    {
        if(this.state !== 'running') return { timer: null, lines: [] }
        const e = this.errors()
        return { timer: this.elapsed, lines: [['Offset', e.lat.toFixed(2) + ' m'], ['Heading', e.head.toFixed(1) + '°'], ['Hold still', this.stillT > 0 ? (1.5 - this.stillT).toFixed(1) + ' s' : '-']] }
    }
}

export const ACTIVITY_CLASSES = [DragActivity, BrakeActivity, SlalomActivity, SkidpadActivity, DriftActivity, JumpActivity, HillActivity, CircuitActivity, ParkingActivity]
