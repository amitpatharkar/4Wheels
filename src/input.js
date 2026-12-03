// Keyboard, gamepad and touch input → smooth analogue driver controls.
export class Input
{
    constructor()
    {
        this.keys = new Set()
        this.handlers = {}
        this.steer = 0
        this.throttle = 0
        this.brake = 0
        this.touch = { left: false, right: false, gas: false, brake: false, hand: false }
        this.pendingShiftUp = false
        this.pendingShiftDown = false
        this.enabled = true
        this.gamepadPrev = {}

        window.addEventListener('keydown', (e) =>
        {
            if(e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return
            const code = e.code
            if(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) e.preventDefault()
            if(!this.keys.has(code)) this.onPress(code, e)
            this.keys.add(code)
        })
        window.addEventListener('keyup', (e) => this.keys.delete(e.code))
        window.addEventListener('blur', () => this.keys.clear())
    }

    on(action, fn) { (this.handlers[action] ||= []).push(fn) }
    emit(action, arg) { for(const fn of this.handlers[action] || []) fn(arg) }

    onPress(code)
    {
        const map = {
            KeyE: 'shiftUp', KeyQ: 'shiftDown',
            KeyR: 'reset', KeyC: 'camera', KeyT: 'telemetry', KeyM: 'manual',
            Enter: 'enter', Escape: 'escape', KeyP: 'escape', KeyH: 'help', KeyG: 'garage',
            KeyL: 'list', KeyN: 'sound', KeyV: 'orbit'
        }
        if(code === 'KeyE') this.pendingShiftUp = true
        if(code === 'KeyQ') this.pendingShiftDown = true
        if(map[code]) this.emit(map[code])
        const m = code.match(/^Digit([1-9])$/)
        if(m) this.emit('teleport', parseInt(m[1]))
        if(code === 'Digit0') this.emit('teleport', 0)
    }

    pollGamepad()
    {
        const pads = navigator.getGamepads ? navigator.getGamepads() : []
        const gp = pads && [...pads].find((p) => p && p.connected)
        if(!gp) return null
        const btn = (i) => gp.buttons[i] ? gp.buttons[i].value : 0
        const pressed = (i) => gp.buttons[i] && gp.buttons[i].pressed
        const edge = (i, action) =>
        {
            const p = pressed(i)
            if(p && !this.gamepadPrev[i]) this.emit(action)
            this.gamepadPrev[i] = p
        }
        edge(3, 'camera')      // Y
        edge(2, 'reset')       // X
        edge(9, 'escape')      // Start
        edge(8, 'telemetry')   // Select
        edge(0, 'enter')       // A
        if(pressed(5) && !this.gamepadPrev.rb) this.pendingShiftUp = true
        if(pressed(4) && !this.gamepadPrev.lb) this.pendingShiftDown = true
        this.gamepadPrev.rb = pressed(5)
        this.gamepadPrev.lb = pressed(4)
        let sx = gp.axes[0] || 0
        if(Math.abs(sx) < 0.08) sx = 0
        return { steer: Math.sign(sx) * Math.pow(Math.abs(sx), 1.4), throttle: btn(7), brake: btn(6), handbrake: btn(1) }
    }

    // Returns the analogue control state for this frame
    sample(dt, speed)
    {
        const k = this.keys
        const t = this.touch
        const pad = this.pollGamepad()
        let throttleT = (k.has('ArrowUp') || k.has('KeyW') || t.gas) ? 1 : 0
        let brakeT = (k.has('ArrowDown') || k.has('KeyS') || t.brake) ? 1 : 0
        let steerT = ((k.has('ArrowRight') || k.has('KeyD') || t.right) ? 1 : 0) - ((k.has('ArrowLeft') || k.has('KeyA') || t.left) ? 1 : 0)
        let space = k.has('Space') || t.hand
        let handKey = (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyB') || k.has('ControlLeft')) ? 1 : 0
        let hand = (space || handKey) ? 1 : 0
        if(!this.enabled) { throttleT = brakeT = steerT = hand = handKey = 0; space = false }
        let steerRaw = steerT

        if(pad && this.enabled && (pad.throttle > 0.02 || pad.brake > 0.02 || pad.steer !== 0 || pad.handbrake > 0))
        {
            this.steer = pad.steer
            steerRaw = pad.steer
            this.throttle = pad.throttle
            this.brake = pad.brake
            hand = Math.max(hand, pad.handbrake)
            handKey = Math.max(handKey, pad.handbrake)
        }
        else
        {
            // Keyboard: ramp the pedals and the steering like a real driver's hands and feet
            const steerRate = steerT === 0 ? 6.5 : (Math.sign(steerT) !== Math.sign(this.steer) && this.steer !== 0 ? 8 : 4.2 / (1 + speed / 60))
            this.steer += Math.max(- steerRate * dt, Math.min(steerRate * dt, steerT - this.steer))
            this.throttle += Math.max(- 6 * dt, Math.min(4.5 * dt, throttleT - this.throttle))
            this.brake += Math.max(- 8 * dt, Math.min(6 * dt, brakeT - this.brake))
        }
        const out = {
            throttle: this.throttle,
            brake: this.brake,
            steer: this.steer,
            steerRaw,
            handbrake: hand,
            handbrakeKey: handKey,
            jump: space,
            shiftUp: this.pendingShiftUp,
            shiftDown: this.pendingShiftDown
        }
        this.pendingShiftUp = false
        this.pendingShiftDown = false
        return out
    }

    // Wire up on-screen touch controls
    bindTouch(root)
    {
        const bind = (el, key) =>
        {
            const on = (e) => { e.preventDefault(); this.touch[key] = true; el.classList.add('active') }
            const off = (e) => { e.preventDefault(); this.touch[key] = false; el.classList.remove('active') }
            el.addEventListener('pointerdown', on)
            el.addEventListener('pointerup', off)
            el.addEventListener('pointercancel', off)
            el.addEventListener('pointerleave', off)
        }
        for(const el of root.querySelectorAll('[data-touch]')) bind(el, el.dataset.touch)
    }
}
