import * as THREE from 'three'

const _target = new THREE.Vector3()
const _desired = new THREE.Vector3()
const _flatFwd = new THREE.Vector3()

export const CAMERA_MODES = ['chase', 'far', 'hood', 'drone']

export class CameraRig
{
    constructor(camera)
    {
        this.camera = camera
        this.mode = 'chase'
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
        this.position.copy(pos).addScaledVector(this.heading, -9).add(new THREE.Vector3(0, 3.5, 0))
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

        if(this.mode === 'chase')
        {
            const dist = (7.2 + speed * 0.07) * this.zoom
            const height = (2.6 + speed * 0.012) * this.zoom
            _target.copy(pos).add(new THREE.Vector3(0, 1.0, 0))
            _desired.copy(_target).addScaledVector(h, - dist).add(new THREE.Vector3(0, height, 0))
            this.position.lerp(_desired, 1 - Math.exp(- dt * 9))
            this.look.lerp(_target.clone().addScaledVector(h, 4), 1 - Math.exp(- dt * 14))
            cam.fov += ((62 + Math.min(18, speed * 0.25)) - cam.fov) * (1 - Math.exp(- dt * 3))
        }
        else if(this.mode === 'far')
        {
            // High, fixed-orientation isometric-ish view
            const offset = new THREE.Vector3(14, 18, 18).multiplyScalar(this.zoom * (1 + speed * 0.008))
            _desired.copy(pos).add(offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.orbit))
            this.position.lerp(_desired, 1 - Math.exp(- dt * 5))
            this.look.lerp(pos, 1 - Math.exp(- dt * 8))
            cam.fov += (45 - cam.fov) * (1 - Math.exp(- dt * 3))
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
