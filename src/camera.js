import * as THREE from 'three'

const _target = new THREE.Vector3()
const _desired = new THREE.Vector3()
const _flatFwd = new THREE.Vector3()

export const CAMERA_MODES = ['iso', 'chase', 'hood', 'drone']

export class CameraRig
{
    constructor(camera)
    {
        this.camera = camera
        this.mode = 'iso'
        this.position = new THREE.Vector3(0, 6, 12)
        this.look = new THREE.Vector3()
        this.heading = new THREE.Vector3(0, 0, -1)
        this.zoom = 1
        this.shake = 0
        this.orbit = 0
        this.orbitTarget = 0
    }

    cycle()
    {
        const i = CAMERA_MODES.indexOf(this.mode)
        this.mode = CAMERA_MODES[(i + 1) % CAMERA_MODES.length]
        return this.mode
    }

    snap(pos, forward)
    {
        this.heading.set(forward.x, 0, forward.z).normalize()
        this.look.copy(pos)
        if(this.mode === 'iso')
        {
            const az = Math.PI * 0.25 + this.orbit, el = 0.74, dist = 21 * this.zoom
            this.position.copy(pos).add(new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(dist))
        }
        else this.position.copy(pos).addScaledVector(this.heading, -9).add(new THREE.Vector3(0, 3.5, 0))
    }

    update(dt, car, pos, quat)
    {
        const cam = this.camera
        const speed = car.speed
        const fwd = car.forward
        _flatFwd.set(fwd.x, 0, fwd.z)
        if(_flatFwd.lengthSq() < 1e-4) _flatFwd.copy(this.heading)
        _flatFwd.normalize()

        // Heading follows the direction of travel when moving fast (shows drift angle), else the body
        const vel = car.velocity
        const vFlat = new THREE.Vector3(vel.x, 0, vel.z)
        let dir = _flatFwd.clone()
        if(vFlat.length() > 4 && car.forwardSpeed > 0)
        {
            vFlat.normalize()
            dir.lerp(vFlat, 0.55).normalize()
        }
        else if(car.forwardSpeed < -2)
        {
            dir.copy(_flatFwd)
        }
        this.heading.lerp(dir, 1 - Math.exp(- dt * (car.airborne ? 0.8 : 3.2))).normalize()
        this.orbit += (this.orbitTarget - this.orbit) * (1 - Math.exp(- dt * 6))
        const h = this.heading.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.orbit)

        if(this.mode === 'iso' || this.mode === 'far')
        {
            // High, diagonal follow camera (fixed compass orientation, toy-diorama look).
            // Leads the car slightly in its direction of travel and pulls back with speed.
            const az = Math.PI * 0.25 + this.orbit
            const el = 0.74
            const dist = (21 + Math.min(14, speed * 0.16)) * this.zoom
            // Small, smoothed look-ahead; the camera itself is rigidly attached to that point,
            // so the car never appears to float or slide against the view.
            const lead = new THREE.Vector3(vel.x, 0, vel.z).multiplyScalar(0.12)
            if(lead.length() > 4) lead.setLength(4)
            this.lead = (this.lead || new THREE.Vector3()).lerp(lead, 1 - Math.exp(- dt * 3))
            this.look.copy(pos).add(this.lead)
            this.position.copy(this.look).add(new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(this.dist = (this.dist || dist) + (dist - (this.dist || dist)) * (1 - Math.exp(- dt * 2))))
            cam.fov += (38 - cam.fov) * (1 - Math.exp(- dt * 3))
        }
        else if(this.mode === 'chase')
        {
            const dist = (7.2 + speed * 0.07) * this.zoom
            const height = (2.6 + speed * 0.012) * this.zoom
            _target.copy(pos).add(new THREE.Vector3(0, 1.0, 0))
            _desired.copy(_target).addScaledVector(h, - dist).add(new THREE.Vector3(0, height, 0))
            this.position.lerp(_desired, 1 - Math.exp(- dt * 9))
            this.look.lerp(_target.clone().addScaledVector(h, 4), 1 - Math.exp(- dt * 14))
            cam.fov += ((62 + Math.min(18, speed * 0.25)) - cam.fov) * (1 - Math.exp(- dt * 3))
        }
        else if(this.mode === 'hood')
        {
            const p = new THREE.Vector3(0, car.cgLocalY + 0.7, - car.spec.dims.length * 0.12).applyQuaternion(quat).add(pos)
            this.position.copy(p)
            const ahead = new THREE.Vector3(0, car.cgLocalY + 0.55, - 20).applyQuaternion(quat).add(pos)
            this.look.copy(ahead)
            cam.fov += (72 - cam.fov) * (1 - Math.exp(- dt * 3))
        }
        else if(this.mode === 'drone')
        {
            _desired.copy(pos).add(new THREE.Vector3(0, 55 * this.zoom, 0.01)).addScaledVector(h, -8)
            this.position.lerp(_desired, 1 - Math.exp(- dt * 4))
            this.look.lerp(pos.clone().addScaledVector(h, 8), 1 - Math.exp(- dt * 6))
            cam.fov += (50 - cam.fov) * (1 - Math.exp(- dt * 3))
        }

        // Keep the camera above ground
        if(this.position.y < 0.6) this.position.y = 0.6
        cam.position.copy(this.position)
        if(this.shake > 0)
        {
            cam.position.x += (Math.random() - 0.5) * this.shake
            cam.position.y += (Math.random() - 0.5) * this.shake
            this.shake *= Math.exp(- dt * 8)
        }
        if(this.mode === 'hood')
        {
            cam.up.set(0, 1, 0).applyQuaternion(quat)
        }
        else cam.up.set(0, 1, 0)
        cam.lookAt(this.look)
        cam.updateProjectionMatrix()
    }
}
