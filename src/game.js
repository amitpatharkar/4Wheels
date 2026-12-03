import * as THREE from 'three'
import { getVehicle, SURFACES } from './vehicles.js'
import { VehicleSim, GROUP_GROUND } from './physics/vehicle.js'
import { perfModel } from './physics/perf.js'
import { ArcadeVehicle } from './physics/arcade.js'
import { World } from './world/world.js'
import { Environment, buildScenery } from './render/environment.js'
import { createCarModel } from './render/carModel.js'
import { SkidMarks, Particles, Rain } from './render/effects.js'
import { Grass } from './render/grass.js'
import { WindStreaks } from './render/wind.js'
import { buildProps } from './world/props.js'
import { sharedUniforms } from './render/toon.js'
import { CameraRig } from './camera.js'
import { AudioEngine } from './audio.js'
import { Input } from './input.js'
import { ACTIVITY_CLASSES } from './activities/activities.js'
import { medalFor } from './activities/base.js'
import { Hud } from './ui/hud.js'
import { Menus } from './ui/menus.js'

const STEP = 1 / 120

export class Game
{
    constructor({ RAPIER, daily, storage, container })
    {
        this.RAPIER = RAPIER
        this.daily = daily
        this.storage = storage
        this.container = container
        this.spec = getVehicle(daily.vehicleId)
        this.state = 'free' // free | activity | menu
        this.activity = null
        this.paused = true
        this.time = 0
    }

    init()
    {
        // ---------- Renderer ----------
        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
        renderer.setSize(window.innerWidth, window.innerHeight)
        renderer.shadowMap.enabled = true
        renderer.shadowMap.type = THREE.PCFShadowMap
        renderer.outputColorSpace = THREE.SRGBColorSpace
        this.container.appendChild(renderer.domElement)
        this.renderer = renderer
        this.scene = new THREE.Scene()
        this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.3, 6000)
        window.addEventListener('resize', () => this.resize())

        // ---------- Physics ----------
        const R = this.RAPIER
        this.physics = new R.World({ x: 0, y: -9.81, z: 0 })
        this.physics.timestep = STEP
        this.eventQueue = new R.EventQueue(true)

        // ---------- World ----------
        this.environment = new Environment(this.scene, renderer, this.daily)
        this.world = new World(R, this.physics, this.scene)
        this.driveModel = this.storage.settings.drive === 'sim' ? 'sim' : 'arcade'
        this.VehicleClass = this.driveModel === 'arcade' ? ArcadeVehicle : VehicleSim
        this.perf = perfModel(this.spec, this.daily.gripMul, 1, 0.013, this.driveModel)
        this.buildHub()

        // ---------- Car ----------
        this.car = new this.VehicleClass(R, this.physics, this.spec, {
            gripMul: this.daily.gripMul,
            surfaceAt: (x, z, collider) => this.world.surfaceAt(x, z, collider)
        })
        const s = this.storage.settings
        this.car.assists.abs = s.abs
        this.car.assists.tcs = s.tcs
        this.car.assists.esc = s.esc !== false
        this.car.assists.autoGear = s.autoGear
        this.car.assists.steerAssist = s.steerAssist
        this.carModel = createCarModel(this.spec, this.car)
        this.scene.add(this.carModel.root)
        this.prevPos = new THREE.Vector3()
        this.prevQuat = new THREE.Quaternion()
        this.renderPos = new THREE.Vector3()
        this.renderQuat = new THREE.Quaternion()

        // ---------- Activities ----------
        this.activities = ACTIVITY_CLASSES.map((C) =>
        {
            const tmp = new C(this, null)
            const a = new C(this, this.daily.activities[tmp.meta.id])
            a.build()
            const pose = a.startPose()
            a.pad = this.world.addStartPad({ x: a.padPos.x, z: a.padPos.z, rotY: pose.yaw, color: new THREE.Color(a.meta.color).getHex() })
            this.world.minimap.markers.push({ x: a.padPos.x, z: a.padPos.z, color: a.meta.color, icon: a.meta.icon, id: a.meta.id })
            return a
        })
        this.buildConnectors()
        buildProps(this.world, this.scene, this.daily.key, this.activities)
        buildScenery(this.world, this.scene, this.daily.key)
        this.wind = new WindStreaks(this.scene)
        const lowEnd = window.matchMedia('(pointer: coarse)').matches
        this.grass = new Grass(this.scene, this.world, { count: lowEnd ? 45000 : 120000, size: lowEnd ? 55 : 72 })

        // ---------- Effects ----------
        this.skids = new SkidMarks(this.scene)
        this.particles = new Particles(this.scene)
        this.rain = new Rain(this.scene, this.daily.weather.rain)

        // ---------- Systems ----------
        this.rig = new CameraRig(this.camera)
        this.rig.mode = s.camera === 'far' ? 'iso' : (s.camera || 'iso')
        this.audio = new AudioEngine()
        this.audio.setEnabled(s.sound)
        this.input = new Input()
        this.hud = new Hud(this)
        this.menus = new Menus(this)
        this.bindInput()

        this.placeCar(0, 18, 0)
        this.lastTime = performance.now()
        this.accumulator = 0
        this.resize()
        renderer.setAnimationLoop(() => this.frame())
    }

    buildHub()
    {
        const w = this.world
        w.addRing({ x: 0, z: 0, r1: 0, r2: 30, surface: 'concrete', layer: 1 })
        w.addRing({ x: 0, z: 0, r1: 10, r2: 10.6, surface: 'concrete', layer: 2 }).material = w.mat(0xffb43a, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 })
        w.exclude(0, 0, 40)
        // Hub monument: a giant tyre
        const monument = new THREE.Group()
        const tyre = new THREE.Mesh(new THREE.TorusGeometry(3.2, 1.2, 14, 36), new THREE.MeshStandardMaterial({ color: 0x1d1d20, roughness: 0.9 }))
        tyre.castShadow = true
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.2, 24), new THREE.MeshStandardMaterial({ color: 0xffb43a, roughness: 0.3, metalness: 0.7 }))
        rim.rotation.x = Math.PI / 2
        rim.castShadow = true
        monument.add(tyre, rim)
        monument.position.set(0, 4.4, -2)
        this.scene.add(monument)
        this.hubMonument = monument
        w.addCylinderCollider(0, -2, 3.6, 9)
        const label = this.daily.practice ? 'PRACTICE' : `DAILY #${this.daily.number}`
        w.addSign({ x: 0, z: -12, rotY: 0, lines: ['4WHEELS', `${label} · ${this.spec.name}`], width: 8, height: 3.6, post: 1.8 })
    }

    buildConnectors()
    {
        // Simple service roads from the hub plaza to each activity start
        const w = this.world
        for(const a of this.activities)
        {
            const p = a.padPos
            const d = Math.hypot(p.x, p.z)
            if(d < 40 || a.meta.id === 'parking') continue
            const sx = p.x / d * 29, sz = p.z / d * 29
            const pts = [{ x: sx, z: sz }]
            // L-shaped route to avoid diagonals through areas
            const mid = Math.abs(p.x) > Math.abs(p.z) ? { x: p.x * 0.5, z: sz } : { x: sx, z: p.z * 0.5 }
            const corner = { x: Math.abs(p.x) > Math.abs(p.z) ? p.x * 0.5 : p.x, z: Math.abs(p.x) > Math.abs(p.z) ? p.z : p.z * 0.5 }
            // stop short of the start pad
            const lx = p.x - corner.x, lz = p.z - corner.z, ll = Math.hypot(lx, lz)
            const end = ll > 14 ? { x: p.x - lx / ll * 8, z: p.z - lz / ll * 8 } : { x: p.x, z: p.z }
            pts.push(mid, corner, end)
            const clean = pts.filter((q, i) => i === 0 || Math.hypot(q.x - pts[i - 1].x, q.z - pts[i - 1].z) > 1)
            w.addRoad(clean, { width: 8, surface: 'asphalt', layer: 1.5, edgeLines: false, centerLine: true })
        }
    }

    bindInput()
    {
        const inp = this.input
        inp.on('reset', () =>
        {
            if(this.menus.isOpen()) return
            if(this.activity && this.activity.state !== 'idle') this.startActivity(this.activity)
            else this.resetCarHere()
        })
        inp.on('camera', () => { const m = this.rig.cycle(); this.storage.settings.camera = m; this.storage.save(); this.hud.toast('Camera: ' + m, 'info') })
        inp.on('telemetry', () => this.hud.toggleTelemetry())
        inp.on('manual', () =>
        {
            this.car.assists.autoGear = !this.car.assists.autoGear
            this.storage.settings.autoGear = this.car.assists.autoGear
            this.storage.save()
            this.hud.toast(this.car.assists.autoGear ? 'Automatic gearbox' : 'Manual gearbox: Q / E to shift', 'info')
        })
        inp.on('enter', () =>
        {
            if(this.menus.handleEnter()) return
            if(this.state === 'free' && this.nearActivity) this.startActivity(this.nearActivity)
        })
        inp.on('escape', () =>
        {
            if(this.menus.isOpen()) { this.menus.closeAll(); return }
            if(this.activity && this.activity.state !== 'idle' && this.activity.state !== 'done') { this.abortActivity(); return }
            this.menus.openPause()
        })
        inp.on('list', () => this.menus.toggleActivities())
        inp.on('garage', () => this.menus.openGarage())
        inp.on('help', () => this.menus.openHelp())
        inp.on('sound', () =>
        {
            this.storage.settings.sound = !this.storage.settings.sound
            this.audio.setEnabled(this.storage.settings.sound)
            this.storage.save()
            this.hud.toast(this.storage.settings.sound ? 'Sound on' : 'Sound off', 'info')
        })
        inp.on('orbit', () => { this.rig.orbitTarget = this.rig.mode === 'iso' ? this.rig.orbitTarget + Math.PI / 2 : (this.rig.orbitTarget === 0 ? Math.PI : 0) })
        inp.on('teleport', (n) =>
        {
            if(this.menus.isOpen()) return
            if(n === 0) { this.goHub(); return }
            const a = this.activities[n - 1]
            if(a) this.teleportTo(a)
        })
        window.addEventListener('wheel', (e) =>
        {
            if(this.menus.isOpen()) return
            this.rig.zoom = Math.max(0.55, Math.min(2.2, this.rig.zoom * (1 + Math.sign(e.deltaY) * 0.08)))
        }, { passive: true })
    }

    // ---------- Car placement ----------
    placeCar(x, z, yaw)
    {
        this.car.reset(x, 0, z, yaw)
        this.car.steerAngle = 0
        this.input.steer = 0
        this.input.throttle = 0
        this.input.brake = 0
        this.car.readState()
        this.prevPos.copy(this.car.position)
        this.prevQuat.copy(this.car.quaternion)
        this.rig.snap(this.car.position, this.car.forward)
        this.skids.last = [null, null, null, null]
    }

    resetCarHere()
    {
        const p = this.car.position
        const f = this.car.forward
        const yaw = Math.atan2(- f.x, - f.z)
        this.placeCar(p.x, p.z, isFinite(yaw) ? yaw : 0)
        this.hud.toast('Car reset', 'info')
    }

    goHub()
    {
        if(this.activity && this.activity.state !== 'idle') this.abortActivity(true)
        this.placeCar(0, 18, 0)
    }

    teleportTo(a)
    {
        if(this.activity && this.activity.state !== 'idle' && this.activity.state !== 'done') this.abortActivity(true)
        const pose = a.startPose()
        // Park on the start pad, facing the activity
        this.placeCar(a.padPos.x, a.padPos.z, pose.yaw)
        this.hud.toast(`${a.meta.icon} ${a.meta.name}: press ENTER to start`, 'info')
    }

    // ---------- Activities ----------
    startActivity(a)
    {
        if(this.activity && this.activity !== a) this.activity.abort()
        this.menus.closeAll()
        this.activity = a
        this.state = 'activity'
        this.skids.clear()
        a.begin()
        this.hud.showActivity(a)
        this.audio.start(this.spec)
    }

    abortActivity(silent = false)
    {
        if(!this.activity) return
        this.activity.abort()
        this.activity = null
        this.state = 'free'
        this.hud.hideActivity()
        if(!silent) this.hud.toast('Activity cancelled', 'info')
    }

    completeActivity(a, result)
    {
        result.medal = medalFor(result.score)
        let record = null
        if(!result.failed || true) record = this.storage.record(this.daily.key, this.daily.number, a.meta.id, result)
        this.audio.chime(!result.failed && result.score >= 400)
        this.hud.hideActivity()
        this.state = 'free'
        setTimeout(() => this.menus.openResult(a, result, record), result.failed ? 300 : 700)
    }

    // ---------- Main loop ----------
    resize()
    {
        const w = window.innerWidth, h = window.innerHeight
        this.renderer.setSize(w, h)
        this.camera.aspect = w / h
        this.camera.updateProjectionMatrix()
    }

    frame()
    {
        const now = performance.now()
        let dt = (now - this.lastTime) / 1000
        this.lastTime = now
        if(dt > 0.1) dt = 0.1
        this.time += dt
        const car = this.car

        const controls = this.autopilot ? this.autopilot(this, dt) : this.input.sample(dt, car.speed)
        if(this.menus.blocksDriving())
        {
            controls.throttle = 0
            controls.steer = 0
            controls.brake = 0.3
        }

        if(!this.paused)
        {
            this.accumulator += dt
            let steps = 0
            while(this.accumulator >= STEP && steps < 12)
            {
                this.prevPos.copy(car.position)
                this.prevQuat.copy(car.quaternion)
                car.step(STEP, controls)
                controls.shiftUp = controls.shiftDown = false
                if(this.activity && (this.activity.state === 'countdown' || this.activity.state === 'running')) this.activity.step(STEP, controls)
                this.physics.step(this.eventQueue)
                car.readState()
                this.accumulator -= STEP
                steps++
            }
            if(steps === 12) this.accumulator = 0
            this.eventQueue.drainContactForceEvents((ev) =>
            {
                const f = ev.totalForceMagnitude()
                if(f > 6000)
                {
                    this.audio.thud(Math.min(3, f / 20000))
                    this.rig.shake = Math.min(0.5, f / 120000)
                }
            })
        }

        // Interpolated render transform
        const alpha = this.paused ? 1 : this.accumulator / STEP
        this.renderPos.lerpVectors(this.prevPos, car.position, alpha)
        this.renderQuat.slerpQuaternions(this.prevQuat, car.quaternion, alpha)
        this.carModel.update(this.renderPos, this.renderQuat)
        this.world.update()

        // Effects
        this.updateEffects(dt)
        this.rain.update(dt, this.renderPos)
        this.particles.update(dt, this.renderer.domElement.height)

        // Free-roam: activity start zones
        if(this.state === 'free')
        {
            let near = null
            for(const a of this.activities)
            {
                const d = Math.hypot(car.position.x - a.padPos.x, car.position.z - a.padPos.z)
                if(d < 5.5 && car.speed < 6) near = a
            }
            this.nearActivity = near
        }
        else this.nearActivity = null
        for(const a of this.activities)
        {
            const pulse = 0.6 + Math.sin(this.time * 3) * 0.25
            a.pad.userData.ring.material.opacity = pulse
            a.pad.visible = this.state === 'free'
            const dPad = Math.hypot(car.position.x - a.padPos.x, car.position.z - a.padPos.z)
            a.pad.userData.beam.visible = dPad > 7
        }
        this.hubMonument.rotation.y += dt * 0.5

        sharedUniforms.uTime.value = this.time
        this.wind.update(dt, this.time, this.renderPos)
        sharedUniforms.uCar.value.copy(this.renderPos)
        this.grass.update(this.rig.mode === 'iso' ? this.rig.look : this.renderPos)

        // Camera, lighting, audio, HUD
        this.rig.update(dt, car, this.renderPos, this.renderQuat)
        this.environment.update(this.renderPos, this.camera.position)
        this.audio.update(car)
        this.hud.update(dt)
        if(car.position.y < -30) this.resetCarHere()

        this.renderer.render(this.scene, this.camera)
    }

    updateEffects(dt)
    {
        const car = this.car
        const tmp = new THREE.Vector3()
        for(const w of car.wheels)
        {
            if(!w.inContact)
            {
                this.skids.add(w.index, w.contact, this.spec.tire.width, 0)
                continue
            }
            const over = Math.max(0, w.usage - 1.0)
            const sid = w.surface ? w.surface.id : 'grass'
            const loose = sid === 'grass' || sid === 'gravel' || sid === 'dirt'
            const intensity = Math.min(1, over * 0.9)
            const slideSpeed = Math.hypot(w.vLat, w.omega * car.r - w.vLong)
            const mark = (intensity > 0.12 && slideSpeed > 1.5) ? intensity : 0
            this.skids.add(w.index, w.contact, this.spec.tire.width, mark)
            const emitRate = loose ? Math.min(1, car.speed / 12) * 0.6 + intensity * 0.4 : (intensity > 0.3 && slideSpeed > 3 ? intensity : 0)
            if(emitRate > 0 && Math.random() < emitRate * dt * 60 * 0.5)
            {
                tmp.copy(w.contact)
                tmp.y += 0.2
                const v = new THREE.Vector3((Math.random() - 0.5) * 1.5, 0.6 + Math.random(), (Math.random() - 0.5) * 1.5)
                const color = loose ? (sid === 'grass' ? [0.55, 0.5, 0.35] : [0.75, 0.62, 0.45]) : [0.92, 0.92, 0.94]
                this.particles.emit(tmp, v, { size: loose ? 1.4 : 1.1, grow: loose ? 2.5 : 3.2, life: loose ? 1.2 : 2.2, alpha: loose ? 0.45 : 0.4, color })
            }
        }
    }
}
